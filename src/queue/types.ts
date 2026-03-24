import type { Channel } from '../shared/types.js';

/**
 * Default queue name for AI processing. Consumers can override.
 */
export const AI_QUEUE_NAME = 'ai-processing';

/**
 * Generic AI job data. Consumers extend this with domain-specific fields.
 */
export interface AIJobData {
  tenantId: string;
  /** Messaging channel (whatsapp, etc.) */
  channel?: Channel;
  /** Contact identifier (WhatsApp JID, etc.) */
  jid: string;
  /** Display name of the sender */
  pushName: string | null;
  /** Message text */
  text: string;
  /** Message timestamp (epoch ms) */
  timestamp: number;
  /** Detected intent from message handler */
  intent?: string;
  /** Media type if message contains media */
  mediaType?: 'image' | 'audio' | 'video' | 'document';
  /** URL/path to media attachment */
  mediaPath?: string;
  /** Already-transcribed audio text (processed via Whisper before enqueue) */
  audioTranscription?: string;
  /** True when the message was sent from the owner's own device (self-chat) */
  fromMe?: boolean;
  /** Internal counter for offline delay retries */
  _delayCount?: number;
  /** Allow consumers to attach extra data */
  [key: string]: unknown;
}

/**
 * Generic AI job result.
 */
export interface AIJobResult {
  reply: string;
  chunksSent: number;
}
