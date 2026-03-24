import fs from 'node:fs';
import path from 'node:path';
import { getPool } from './pool.js';
import { logger } from '../shared/logger.js';

/**
 * Generic migration runner. Takes a list of SQL file paths (absolute or relative to cwd)
 * and executes them in order. All statements should be idempotent (IF NOT EXISTS, etc.).
 *
 * Usage:
 *   await runMigrations([
 *     'schema.sql',
 *     'schema-extensions.sql',
 *     'seed-data.sql',
 *   ]);
 *
 *   // Or with a base directory:
 *   await runMigrations(['schema.sql', 'schema-rls.sql'], '/app/sql');
 */
export async function runMigrations(
  files: string[],
  baseDir?: string,
): Promise<void> {
  const pool = getPool();
  const root = baseDir ?? process.cwd();

  logger.info({ files, baseDir: root }, 'Running database migrations');

  for (const file of files) {
    const filePath = path.isAbsolute(file) ? file : path.join(root, file);
    if (!fs.existsSync(filePath)) {
      logger.warn({ file: filePath }, 'Schema file not found, skipping');
      continue;
    }

    const sql = fs.readFileSync(filePath, 'utf-8');
    try {
      await pool.query(sql);
      logger.info({ filename: path.basename(filePath) }, 'Applied schema');
    } catch (err) {
      logger.error({ err, filename: path.basename(filePath) }, 'Schema apply failed');
      throw err;
    }
  }

  logger.info('Database schema applied successfully');
}

/**
 * Auto-discover and run schema*.sql files in a directory.
 * Runs schema.sql first (if exists), then schema-*.sql alphabetically,
 * then seed-*.sql alphabetically.
 */
export async function runAutoMigrations(baseDir?: string): Promise<void> {
  const root = baseDir ?? process.cwd();
  const allFiles = fs.readdirSync(root).sort();

  const schemaBase = allFiles.filter(f => f === 'schema.sql');
  const schemaExt = allFiles.filter(f => /^schema-.+\.sql$/.test(f));
  const seeds = allFiles.filter(f => /^seed-.+\.sql$/.test(f));

  const orderedFiles = [...schemaBase, ...schemaExt, ...seeds];

  if (orderedFiles.length === 0) {
    logger.warn({ baseDir: root }, 'No schema files found');
    return;
  }

  await runMigrations(orderedFiles, root);
}
