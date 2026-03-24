/**
 * Generic reminder scheduler.
 * Emits 'reminder-check' events on a configurable interval.
 * Consumers attach listeners to perform domain-specific reminder logic.
 *
 * For more advanced use cases (DB-backed scanning, BullMQ processing),
 * use SchedulerFactory directly.
 */
import { appBus } from '../shared/events.js';
import { logger } from '../shared/logger.js';

let intervalId: ReturnType<typeof setInterval> | null = null;

export interface ReminderSchedulerConfig {
  /** Check interval in milliseconds. Default: 60_000 (1 minute) */
  intervalMs?: number;
}

/**
 * Start the reminder scheduler. Emits 'reminder-check' on appBus at each interval.
 */
export function startReminderScheduler(config?: ReminderSchedulerConfig): void {
  const intervalMs = config?.intervalMs ?? 60_000;

  intervalId = setInterval(() => {
    try {
      appBus.emit('reminder-check' as any, { timestamp: new Date() });
    } catch (err) {
      logger.error({ err }, 'Reminder scheduler error');
    }
  }, intervalMs);

  logger.info({ intervalMs }, 'Reminder scheduler started');
}

export async function stopReminderScheduler(): Promise<void> {
  if (intervalId) {
    clearInterval(intervalId);
    intervalId = null;
  }
}
