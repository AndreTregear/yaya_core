/**
 * Training Scheduler — triggers LoRA fine-tuning during off-peak hours.
 *
 * Generic version: training command, schedule, and thresholds are all configurable.
 * No hardcoded database queries — uses injected callbacks for persistence.
 */

import { execFile } from 'node:child_process';
import type { RolloutCollector } from './rollout-collector.js';

// ── Types ──

export interface TrainingRun {
  id: number;
  startedAt: string;
  completedAt: string | null;
  status: string;
  trajectoriesCount: number;
  adapterPath: string | null;
  baseModel: string;
  metrics: Record<string, unknown>;
  error: string | null;
}

export interface TrainingSchedulerDB {
  /** Check if a training run exists within the lookback window. */
  hasRecentRun(lookbackMs: number): Promise<boolean>;
  /** Record a new training run starting. Returns the run ID. */
  createRun(trajectoriesCount: number, baseModel: string): Promise<number>;
  /** Mark a run as completed with the adapter path. */
  completeRun(runId: number, adapterPath: string): Promise<void>;
  /** Mark a run as failed with an error message. */
  failRun(runId: number, error: string): Promise<void>;
  /** Get recent training runs for monitoring. */
  getRecentRuns?(limit: number): Promise<TrainingRun[]>;
}

export interface TrainingSchedulerConfig {
  /** The rollout collector to check scored turn count. */
  rolloutCollector: RolloutCollector;
  /** Database adapter for training run persistence. Optional — runs without DB if omitted. */
  db?: TrainingSchedulerDB;
  /** Check interval in ms. Default: 1 hour */
  checkIntervalMs?: number;
  /** Minimum scored turns needed before training. Default: 50 */
  minScoredTurns?: number;
  /** Off-peak start hour (0-23). Default: 3 (3 AM) */
  offPeakStartHour?: number;
  /** Off-peak end hour (0-23). Default: 6 (6 AM) */
  offPeakEndHour?: number;
  /** Timezone for off-peak check (IANA). Default: UTC */
  timezone?: string;
  /** Training script path. Default: env RL_TRAINING_SCRIPT or '/opt/rl/train_lora.sh' */
  trainingScript?: string;
  /** Base model identifier. Default: env RL_BASE_MODEL or 'Qwen/Qwen3.5-27B-AWQ' */
  baseModel?: string;
  /** Adapter output directory template. {runId} is replaced. Default: '/opt/rl/adapters/run-{runId}' */
  adapterPathTemplate?: string;
  /** Training script timeout in ms. Default: 4 hours */
  trainingTimeoutMs?: number;
}

// ── Scheduler ──

export class TrainingScheduler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private trainingInProgress = false;

  private readonly rolloutCollector: RolloutCollector;
  private readonly db?: TrainingSchedulerDB;
  private readonly checkIntervalMs: number;
  private readonly minScoredTurns: number;
  private readonly offPeakStartHour: number;
  private readonly offPeakEndHour: number;
  private readonly timezone: string;
  private readonly trainingScript: string;
  private readonly baseModel: string;
  private readonly adapterPathTemplate: string;
  private readonly trainingTimeoutMs: number;

  constructor(config: TrainingSchedulerConfig) {
    this.rolloutCollector = config.rolloutCollector;
    this.db = config.db;
    this.checkIntervalMs = config.checkIntervalMs || 60 * 60 * 1000;
    this.minScoredTurns = config.minScoredTurns || 50;
    this.offPeakStartHour = config.offPeakStartHour ?? 3;
    this.offPeakEndHour = config.offPeakEndHour ?? 6;
    this.timezone = config.timezone || 'UTC';
    this.trainingScript = config.trainingScript || process.env.RL_TRAINING_SCRIPT || '/opt/rl/train_lora.sh';
    this.baseModel = config.baseModel || process.env.RL_BASE_MODEL || 'Qwen/Qwen3.5-27B-AWQ';
    this.adapterPathTemplate = config.adapterPathTemplate || '/opt/rl/adapters/run-{runId}';
    this.trainingTimeoutMs = config.trainingTimeoutMs || 4 * 60 * 60 * 1000;
  }

  start(): void {
    if (this.running) return;
    this.running = true;

    // Check immediately on start, then at interval
    this.check();
    this.timer = setInterval(() => this.check(), this.checkIntervalMs);
    this.timer.unref();
  }

  stop(): void {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Main check: should we train now? */
  private async check(): Promise<void> {
    try {
      if (this.trainingInProgress) return;
      if (!this.isOffPeak()) return;

      const scoredTurns = this.rolloutCollector.countScoredTurnsToday();
      if (scoredTurns < this.minScoredTurns) return;

      // Check if there's already a recent run
      if (this.db) {
        const hasRecent = await this.db.hasRecentRun(24 * 60 * 60 * 1000);
        if (hasRecent) return;
      }

      await this.launchTraining(scoredTurns);
    } catch {
      // Silently continue — scheduler should never crash
    }
  }

  /** Check if current time is within off-peak hours. */
  private isOffPeak(): boolean {
    const hourStr = new Date().toLocaleString('en-US', {
      timeZone: this.timezone,
      hour: 'numeric',
      hour12: false,
    });
    const hour = parseInt(hourStr, 10);
    return hour >= this.offPeakStartHour && hour < this.offPeakEndHour;
  }

  /** Launch the training script and track it. */
  private async launchTraining(trajectoriesCount: number): Promise<void> {
    this.trainingInProgress = true;

    let runId = Date.now(); // fallback ID if no DB
    if (this.db) {
      runId = await this.db.createRun(trajectoriesCount, this.baseModel);
    }

    try {
      const adapterPath = await this.executeTraining(runId);

      if (this.db) {
        await this.db.completeRun(runId, adapterPath);
      }
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      if (this.db) {
        await this.db.failRun(runId, errorMsg);
      }
    } finally {
      this.trainingInProgress = false;
    }
  }

  /** Execute the training script. Returns the adapter output path. */
  private executeTraining(runId: number): Promise<string> {
    return new Promise((resolve, reject) => {
      const adapterPath = this.adapterPathTemplate.replace('{runId}', String(runId));

      execFile(
        this.trainingScript,
        [
          '--base-model', this.baseModel,
          '--output', adapterPath,
          '--run-id', String(runId),
        ],
        { timeout: this.trainingTimeoutMs },
        (error, _stdout, _stderr) => {
          if (error) {
            reject(error);
            return;
          }
          resolve(adapterPath);
        },
      );
    });
  }

  /** Get recent training runs (requires DB adapter with getRecentRuns). */
  async getRecentRuns(limit = 10): Promise<TrainingRun[]> {
    if (this.db?.getRecentRuns) {
      return this.db.getRecentRuns(limit);
    }
    return [];
  }
}
