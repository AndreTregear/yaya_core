/**
 * Time-based partition management for warehouse fact tables.
 *
 * Generic version: partition table names are configurable.
 * Creates monthly partitions and runs periodic maintenance.
 */

// ── Types ──

export interface PartitionDB {
  /** Execute a DDL statement (CREATE TABLE IF NOT EXISTS partition ...). */
  execute(sql: string): Promise<void>;
}

export interface PartitionManagerConfig {
  /** Database adapter for DDL execution. */
  db: PartitionDB;
  /** Table names that are partitioned by created_at. */
  partitionedTables: string[];
  /** Months ahead to create partitions for. Default: 3 */
  monthsAhead?: number;
  /** Check interval in ms. Default: 24 hours */
  checkIntervalMs?: number;
}

// ── Partition Management ──

/**
 * Ensure monthly partitions exist for the specified tables.
 * Creates partitions from 1 month ago to N months ahead.
 */
export async function ensurePartitions(
  db: PartitionDB,
  tables: string[],
  monthsAhead: number = 3,
): Promise<void> {
  const now = new Date();

  for (const table of tables) {
    for (let offset = -1; offset <= monthsAhead; offset++) {
      const date = new Date(now.getFullYear(), now.getMonth() + offset, 1);
      const nextDate = new Date(date.getFullYear(), date.getMonth() + 1, 1);

      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, '0');
      const partitionName = `${table}_${year}_${month}`;

      const from = date.toISOString().split('T')[0];
      const to = nextDate.toISOString().split('T')[0];

      try {
        await db.execute(
          `CREATE TABLE IF NOT EXISTS ${partitionName}
           PARTITION OF ${table}
           FOR VALUES FROM ('${from}') TO ('${to}')`,
        );
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.includes('already exists') && !msg.includes('overlap')) {
          // Log but don't throw — other partitions may still succeed
        }
      }
    }
  }
}

// ── Manager ──

export class PartitionManager {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  private readonly db: PartitionDB;
  private readonly tables: string[];
  private readonly monthsAhead: number;
  private readonly checkIntervalMs: number;

  constructor(config: PartitionManagerConfig) {
    this.db = config.db;
    this.tables = config.partitionedTables;
    this.monthsAhead = config.monthsAhead ?? 3;
    this.checkIntervalMs = config.checkIntervalMs ?? 24 * 60 * 60 * 1000;
  }

  start(): void {
    if (this.running) return;
    this.running = true;

    // Run immediately on startup
    ensurePartitions(this.db, this.tables, this.monthsAhead).catch(() => {});

    // Then check periodically
    this.timer = setInterval(() => {
      ensurePartitions(this.db, this.tables, this.monthsAhead).catch(() => {});
    }, this.checkIntervalMs);
    this.timer.unref();
  }

  stop(): void {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

// ── Convenience: standalone start/stop ──

let sharedManager: PartitionManager | null = null;

export function startPartitionManager(config: PartitionManagerConfig): PartitionManager {
  sharedManager = new PartitionManager(config);
  sharedManager.start();
  return sharedManager;
}

export function stopPartitionManager(): void {
  if (sharedManager) {
    sharedManager.stop();
    sharedManager = null;
  }
}
