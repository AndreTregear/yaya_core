import pg from 'pg';
import { logger } from '../shared/logger.js';

const { Pool } = pg;

let pool: pg.Pool | null = null;

export interface PoolConfig {
  connectionString: string;
  max?: number;
  idleTimeoutMillis?: number;
  connectionTimeoutMillis?: number;
  statementTimeout?: number;
  queryTimeout?: number;
  allowExitOnIdle?: boolean;
}

/**
 * Initialize the pool with a connection string.
 * Call once at startup; subsequent calls to getPool() return the same instance.
 */
export function initPool(config: PoolConfig): pg.Pool {
  if (pool) return pool;

  const poolConfig = {
    connectionString: config.connectionString,
    max: config.max ?? 20,
    idleTimeoutMillis: config.idleTimeoutMillis ?? 30_000,
    connectionTimeoutMillis: config.connectionTimeoutMillis ?? 5_000,
    statement_timeout: config.statementTimeout ?? 10_000,
    query_timeout: config.queryTimeout ?? 15_000,
    allowExitOnIdle: config.allowExitOnIdle ?? true,
  };

  const masked = config.connectionString.replace(/\/\/.*:.*@/, '//***:***@');
  logger.debug({ ...poolConfig, connectionString: masked }, 'Creating PG connection pool');

  pool = new Pool(poolConfig);

  pool.on('error', (err) => {
    logger.error({ err: err.message }, 'Unexpected pg pool error');
  });

  pool.on('connect', () => {
    logger.debug(
      { totalCount: pool!.totalCount, idleCount: pool!.idleCount, waitingCount: pool!.waitingCount },
      'PG pool: new connection',
    );
  });

  return pool;
}

export function getPool(): pg.Pool {
  if (!pool) {
    // Auto-init from DATABASE_URL env var as fallback
    const connStr = process.env.DATABASE_URL;
    if (!connStr) throw new Error('Pool not initialized. Call initPool() or set DATABASE_URL env var.');
    return initPool({ connectionString: connStr });
  }
  return pool;
}

export async function closePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

export async function query<T extends pg.QueryResultRow = Record<string, unknown>>(
  text: string,
  params?: unknown[],
): Promise<pg.QueryResult<T>> {
  return getPool().query<T>(text, params);
}

export async function queryOne<T extends pg.QueryResultRow = Record<string, unknown>>(
  text: string,
  params?: unknown[],
): Promise<T | null> {
  const result = await getPool().query<T>(text, params);
  return result.rows[0] ?? null;
}

export async function transaction<T>(
  fn: (client: pg.PoolClient) => Promise<T>,
  tenantId?: string,
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    if (tenantId) {
      await client.query(`SET LOCAL app.tenant_id = '${tenantId}'`);
    }
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
