/**
 * ETL Job Runner — generic incremental ETL with checkpointing.
 *
 * Consumers define ETL jobs (source query → transform → destination insert).
 * The runner handles scheduling, checkpointing, and batch processing.
 */

// ── Types ──

export interface ETLCheckpoint {
  lastId: number;
  lastTimestamp: string | null;
  rowsProcessed: number;
}

export interface ETLJob {
  /** Unique name for this job (used as checkpoint key). */
  name: string;
  /** Execute one batch of ETL. Returns the number of rows processed. */
  execute(checkpoint: ETLCheckpoint): Promise<{ rowsProcessed: number; lastId: number }>;
}

export interface ETLRunnerDB {
  /** Get checkpoint for a source table/job. */
  getCheckpoint(jobName: string): Promise<ETLCheckpoint>;
  /** Update checkpoint after a batch. */
  updateCheckpoint(jobName: string, lastId: number, count: number): Promise<void>;
}

export interface ETLRunnerConfig {
  /** Database adapter for checkpoint persistence. */
  db: ETLRunnerDB;
  /** ETL jobs to run each cycle. */
  jobs: ETLJob[];
  /** Interval between ETL cycles in ms. Default: 15 minutes */
  intervalMs?: number;
  /** Startup delay in ms. Default: 10 seconds */
  startupDelayMs?: number;
  /** Optional callback after each cycle with results. */
  onCycleComplete?: (results: Record<string, number>, elapsedMs: number) => void;
  /** Optional post-ETL hook (e.g., refresh materialized views). */
  postCycleHook?: () => Promise<void>;
}

// ── Runner ──

let etlTimer: ReturnType<typeof setInterval> | null = null;

export class ETLRunner {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  private readonly db: ETLRunnerDB;
  private readonly jobs: ETLJob[];
  private readonly intervalMs: number;
  private readonly startupDelayMs: number;
  private readonly onCycleComplete?: ETLRunnerConfig['onCycleComplete'];
  private readonly postCycleHook?: ETLRunnerConfig['postCycleHook'];

  constructor(config: ETLRunnerConfig) {
    this.db = config.db;
    this.jobs = config.jobs;
    this.intervalMs = config.intervalMs || 15 * 60 * 1000;
    this.startupDelayMs = config.startupDelayMs ?? 10_000;
    this.onCycleComplete = config.onCycleComplete;
    this.postCycleHook = config.postCycleHook;
  }

  start(): void {
    if (this.running) return;
    this.running = true;

    // Run first ETL after a short delay (let DB settle)
    setTimeout(() => {
      this.runCycle().catch(() => {});
    }, this.startupDelayMs);

    this.timer = setInterval(() => {
      this.runCycle().catch(() => {});
    }, this.intervalMs);
    this.timer.unref();
  }

  stop(): void {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Run one full ETL cycle across all jobs. */
  async runCycle(): Promise<void> {
    const start = Date.now();
    const results: Record<string, number> = {};

    try {
      for (const job of this.jobs) {
        try {
          const checkpoint = await this.db.getCheckpoint(job.name);
          const { rowsProcessed, lastId } = await job.execute(checkpoint);

          if (rowsProcessed > 0) {
            await this.db.updateCheckpoint(job.name, lastId, rowsProcessed);
          }

          results[job.name] = rowsProcessed;
        } catch {
          results[job.name] = -1; // indicate failure
        }
      }

      if (this.postCycleHook) {
        await this.postCycleHook();
      }

      const elapsed = Date.now() - start;
      if (this.onCycleComplete) {
        this.onCycleComplete(results, elapsed);
      }
    } catch {
      // Cycle-level failure — continue on next interval
    }
  }
}

// ── Convenience: standalone start/stop (for backward compat) ──

let sharedRunner: ETLRunner | null = null;

export function startETLRunner(config: ETLRunnerConfig): ETLRunner {
  sharedRunner = new ETLRunner(config);
  sharedRunner.start();
  return sharedRunner;
}

export function stopETLRunner(): void {
  if (sharedRunner) {
    sharedRunner.stop();
    sharedRunner = null;
  }
}
