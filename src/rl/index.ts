/**
 * RL Pipeline — barrel exports + initialization.
 *
 * Components:
 * - Rollout Collector: captures conversation sessions + next-state reward signals
 * - Training Scheduler: triggers LoRA fine-tuning during off-peak hours
 * - A/B Test Manager: evaluates new adapters before promotion
 */

export { RolloutCollector } from './rollout-collector.js';
export type { RolloutCollectorConfig, Trajectory, TrajectoryTurn, IncomingMessage } from './rollout-collector.js';
export { TrainingScheduler } from './training-scheduler.js';
export type { TrainingSchedulerConfig, TrainingSchedulerDB, TrainingRun } from './training-scheduler.js';
export { ABTestManager, defaultMetrics } from './ab-test.js';
export type { ABTestConfig, ABTestDB, ABTest, ABTestMetrics } from './ab-test.js';

import { RolloutCollector, type RolloutCollectorConfig } from './rollout-collector.js';
import { TrainingScheduler, type TrainingSchedulerConfig } from './training-scheduler.js';
import { ABTestManager, type ABTestConfig } from './ab-test.js';

let rolloutCollector: RolloutCollector | null = null;
let trainingScheduler: TrainingScheduler | null = null;
let abTestManager: ABTestManager | null = null;

export interface RLPipelineConfig {
  rolloutCollector?: RolloutCollectorConfig;
  trainingScheduler?: Omit<TrainingSchedulerConfig, 'rolloutCollector'>;
  abTest?: ABTestConfig;
}

/** Start all RL pipeline components. Call once during app startup. */
export function initializeRLPipeline(config: RLPipelineConfig = {}): {
  rolloutCollector: RolloutCollector;
  trainingScheduler: TrainingScheduler | null;
  abTestManager: ABTestManager | null;
} {
  rolloutCollector = new RolloutCollector(config.rolloutCollector);
  rolloutCollector.start();

  if (config.trainingScheduler || config.rolloutCollector) {
    trainingScheduler = new TrainingScheduler({
      ...config.trainingScheduler,
      rolloutCollector,
    });
    trainingScheduler.start();
  }

  if (config.abTest) {
    abTestManager = new ABTestManager(config.abTest);
    abTestManager.start();
  }

  return { rolloutCollector, trainingScheduler, abTestManager };
}

/** Stop all RL pipeline components. Call during app shutdown. */
export function stopRLPipeline(): void {
  abTestManager?.stop();
  trainingScheduler?.stop();
  rolloutCollector?.stop();

  abTestManager = null;
  trainingScheduler = null;
  rolloutCollector = null;
}

/** Access singleton instances for monitoring/API endpoints. */
export function getRolloutCollector(): RolloutCollector | null {
  return rolloutCollector;
}

export function getTrainingScheduler(): TrainingScheduler | null {
  return trainingScheduler;
}

export function getABTestManager(): ABTestManager | null {
  return abTestManager;
}
