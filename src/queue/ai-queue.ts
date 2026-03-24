/**
 * Generic AI job queue with offline delays, concurrency slots, and rate limiting.
 * Consumers provide their own processMessage implementation and tenant manager.
 *
 * Usage:
 *   const { enqueue, startWorker, close } = createAIQueue({
 *     processMessage: async (job) => { ... return { reply, chunksSent }; },
 *     isTenantOnline: (tenantId) => bridge?.isAlive() ?? true,
 *     concurrency: 10,
 *   });
 */
import { DelayedError, type Job } from 'bullmq';
import { QueueFactory, registerQueue } from './queue-factory.js';
import { acquireTenantSlot, releaseTenantSlot, checkAndIncrementRateLimit } from './rate-limiter.js';
import { appBus } from '../shared/events.js';
import { logger } from '../shared/logger.js';
import { AI_QUEUE_NAME, type AIJobData, type AIJobResult } from './types.js';

const MAX_OFFLINE_DELAYS = 3;
const OFFLINE_DELAY_MS = 30_000;
const CONCURRENCY_DELAY_MS = 5_000;

export interface AIQueueConfig {
  /** Process the AI job and return the result. This is where consumers add their domain logic. */
  processMessage: (job: Job<AIJobData, AIJobResult>) => Promise<AIJobResult>;
  /** Check if a tenant's connection is alive. If not provided, jobs are never delayed for offline. */
  isTenantOnline?: (tenantId: string) => boolean;
  /** Whether to skip rate limiting for this job. */
  shouldSkipRateLimit?: (job: Job<AIJobData, AIJobResult>) => boolean;
  /** Whether to skip concurrency limiting for this job. */
  shouldSkipConcurrency?: (job: Job<AIJobData, AIJobResult>) => boolean;
  /** Global queue concurrency. Default: 10 */
  concurrency?: number;
  /** Queue name override. Default: 'ai-processing' */
  queueName?: string;
}

export function createAIQueue(config: AIQueueConfig) {
  const {
    processMessage,
    isTenantOnline,
    shouldSkipRateLimit,
    shouldSkipConcurrency,
    concurrency = Number(process.env.QUEUE_CONCURRENCY) || 10,
    queueName = AI_QUEUE_NAME,
  } = config;

  async function processAIJob(job: Job<AIJobData, AIJobResult>): Promise<AIJobResult> {
    const { tenantId, jid } = job.data;
    const token = job.id;

    logger.info(
      { tenantId, jid, jobId: job.id, attempt: job.attemptsMade + 1, textLength: job.data.text.length },
      'Processing AI job',
    );

    // Connection-aware routing — delay if tenant is offline
    if (isTenantOnline && !isTenantOnline(tenantId)) {
      const delayCount = job.data._delayCount ?? 0;
      if (delayCount >= MAX_OFFLINE_DELAYS) {
        logger.error({ tenantId, jid, jobId: job.id, delayCount }, 'Tenant offline, AI reply undeliverable');
        appBus.emit('ai-job-failed', tenantId, jid, 'Tenant offline after max delay attempts');
        return { reply: '', chunksSent: 0 };
      }
      await job.updateData({ ...job.data, _delayCount: delayCount + 1 });
      try {
        await job.moveToDelayed(Date.now() + OFFLINE_DELAY_MS, token);
        logger.warn({ tenantId, jid, jobId: job.id, delayCount: delayCount + 1 }, 'Tenant offline, delaying AI job');
        throw new DelayedError();
      } catch (err) {
        if (err instanceof DelayedError) throw err;
        logger.warn({ tenantId, jid, jobId: job.id, err }, 'Could not delay job (lock lost), dropping');
        return { reply: '', chunksSent: 0 };
      }
    }

    // Per-tenant rate limiting
    const skipRateLimit = shouldSkipRateLimit?.(job) ?? false;
    if (!skipRateLimit) {
      const withinLimit = await checkAndIncrementRateLimit(tenantId);
      if (!withinLimit) {
        logger.warn({ tenantId, jid, jobId: job.id }, 'Rate limit exceeded for tenant');
        appBus.emit('ai-rate-limited' as any, tenantId, jid);
        return { reply: '', chunksSent: 0 };
      }
    }

    // Per-tenant concurrency
    const skipConcurrency = shouldSkipConcurrency?.(job) ?? false;
    if (!skipConcurrency) {
      const slotAcquired = await acquireTenantSlot(tenantId, job.id!);
      if (!slotAcquired) {
        await job.moveToDelayed(Date.now() + CONCURRENCY_DELAY_MS, token);
        logger.debug({ tenantId, jid, jobId: job.id }, 'Tenant concurrency limit reached, delaying job');
        throw new DelayedError();
      }
    }

    try {
      return await processMessage(job);
    } finally {
      if (!skipConcurrency) {
        await releaseTenantSlot(tenantId, job.id!);
      }
    }
  }

  const factory = new QueueFactory({
    name: queueName,
    processor: processAIJob,
    concurrency,
  });

  registerQueue(queueName, factory);

  return {
    getQueue: () => factory.getQueue(),

    async enqueue(data: AIJobData, jobIdPrefix?: string): Promise<void> {
      const prefix = jobIdPrefix ?? data.channel ?? 'ai';
      const jobId = `${prefix}_${data.tenantId}_${data.jid}_${data.timestamp}`;
      await factory.add('process-ai', data, { jobId });
      appBus.emit('ai-job-enqueued' as any, data.tenantId, data.jid);
      logger.debug({ tenantId: data.tenantId, jid: data.jid, jobId }, 'AI job enqueued');
    },

    startWorker(): void {
      const worker = factory.getWorker();
      if (!worker) return;

      worker.on('completed', (job) => {
        if (job) logger.debug({ jobId: job.id, tenantId: job.data.tenantId }, 'AI job completed');
      });

      worker.on('failed', (job, err) => {
        if (!job) return;
        const isExhausted = job.attemptsMade >= (job.opts?.attempts ?? 3);
        if (isExhausted) {
          logger.error({ jobId: job.id, tenantId: job.data.tenantId, err, attempts: job.attemptsMade }, 'AI job moved to DLQ');
          appBus.emit('ai-job-failed' as any, job.data.tenantId, job.data.jid, String(err));
        } else {
          logger.warn({ jobId: job.id, tenantId: job.data.tenantId, err, attempt: job.attemptsMade }, 'AI job failed, will retry');
        }
      });

      worker.on('error', (err) => {
        logger.error({ err }, 'AI queue worker error');
      });

      logger.info({ concurrency, queueName }, 'AI queue worker started');
    },

    async close(): Promise<void> {
      await factory.close();
      logger.info({ queueName }, 'AI queue closed');
    },
  };
}
