/**
 * Warehouse — barrel exports.
 *
 * Components:
 * - ETL Runner: incremental ETL with checkpointing
 * - Partition Manager: time-based partition maintenance
 * - Training Export: conversation pair export for AI training
 */

export { ETLRunner, startETLRunner, stopETLRunner } from './etl-runner.js';
export type { ETLRunnerConfig, ETLRunnerDB, ETLJob, ETLCheckpoint } from './etl-runner.js';

export { PartitionManager, ensurePartitions, startPartitionManager, stopPartitionManager } from './partitions.js';
export type { PartitionManagerConfig, PartitionDB } from './partitions.js';

export { exportTrainingData, exportAndUpload } from './training-export.js';
export type { TrainingExportDB, StorageBackend, ExportOptions, ExportResult, ConversationPair } from './training-export.js';
