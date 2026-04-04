/**
 * Shared types for the bot worker system.
 * These types define the communication protocol between main thread and worker threads.
 */

import type { IncomingMessage } from './providers/types.js';

// Re-export for convenience
export type { IncomingMessage };

// ── Tenant Session ──

export interface TenantSession {
  tenantId: string;
  connectionStatus: 'disconnected' | 'connecting' | 'connected';
  lastConnectedAt: string | null;
  lastQrAt: string | null;
  reconnectAttempts: number;
  errorMessage: string | null;
  updatedAt: string;
}

// ── Worker Commands (main thread → worker) ──

export type WorkerCommand =
  | { type: 'start' }
  | { type: 'stop' }
  | { type: 'send-message'; jid: string; text: string; requestId?: string }
  | { type: 'send-image'; jid: string; imagePath: string; caption?: string; requestId?: string }
  | { type: 'send-voice-note'; jid: string; audioBase64: string; mimetype?: string; requestId?: string }
  | { type: 'send-presence'; jid: string; presenceType: 'composing' | 'paused' }
  | { type: 'health-check' };

// ── Worker Events (worker → main thread) ──

export type WorkerEvent =
  | { type: 'ready' }
  | { type: 'qr'; dataUrl: string }
  | { type: 'connection-update'; status: 'open' | 'connecting' | 'close'; phone?: string }
  | { type: 'message'; message: IncomingMessage }
  | { type: 'error'; error: string }
  | { type: 'heartbeat'; timestamp: number }
  | { type: 'send-result'; requestId: string; success: boolean; error?: string }
  | { type: 'stopped' };
