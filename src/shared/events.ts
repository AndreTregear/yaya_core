import { EventEmitter } from 'node:events';

/**
 * Application-wide typed event bus.
 *
 * Core events (shared across all consumers):
 *  - 'qr': QR data URL for WhatsApp pairing
 *  - 'connection-update': (tenantId, status)
 *  - 'message-logged': message log entry
 *  - 'send-message': { tenantId, jid, text }
 *  - 'ai-job-enqueued': { tenantId, jid }
 *  - 'ai-job-completed': { tenantId, jid }
 *  - 'ai-job-failed': { tenantId, jid, reason }
 *  - 'ai-rate-limited': { tenantId, jid }
 *  - 'tenant-started': (tenantId)
 *  - 'tenant-stopped': (tenantId)
 *  - 'tenant-error': (tenantId, errorMsg)
 *  - 'tenant-health-alert': (tenantId, reason)
 *  - 'reminder-check': { timestamp }
 *  - 'bot-started' / 'bot-stopped'
 *
 * Consumers can extend with domain-specific events via appBus.emit/on
 * using arbitrary string keys.
 */
export const appBus = new EventEmitter();
appBus.setMaxListeners(50);
