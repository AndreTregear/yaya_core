/**
 * TenantManager — orchestrates all tenant workers from the main thread.
 *
 * Generic implementation: domain-specific behavior (message processing,
 * media storage, audio transcription) is injected via callbacks.
 */
import { WorkerBridge, type WorkerBridgeOptions } from './worker-bridge.js';
import { clearAuthState, type AuthStateDb } from './providers/pg-auth-state.js';
import type { IncomingMessage, Channel } from './providers/types.js';
import type { TenantSession } from './types.js';

// ── Logger interface ──

export interface TenantManagerLogger {
  info(obj: Record<string, unknown> | string, msg?: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
  debug(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
}

// ── Tenant info returned by the tenant repository ──

export interface TenantInfo {
  id: string;
  status: string;
  [key: string]: unknown;
}

// ── Message payload sent to onMessage callback ──

export interface ProcessedMessage {
  tenantId: string;
  channel: Channel;
  jid: string;
  pushName: string | null;
  text: string;
  timestamp: number;
  imageMediaPath?: string;
  audioTranscription?: string;
  /** Raw audio buffer for omni-mode processing (audio sent directly to model) */
  audioBuffer?: Buffer;
  /** Audio mimetype (e.g. 'audio/ogg') */
  audioMimetype?: string;
  fromMe: boolean;
}

// ── Configuration ──

export interface TenantManagerConfig {
  /** Database URL for worker threads */
  databaseUrl: string;

  /** Logger instance */
  logger?: TenantManagerLogger;

  /** Options forwarded to WorkerBridge instances */
  workerBridgeOptions?: Omit<WorkerBridgeOptions, 'logger'>;

  /** Database adapter for auth state operations (reset/clear) */
  db: AuthStateDb;

  // ── Repository callbacks ──

  /** Fetch a tenant by ID. Must return null if not found. */
  getTenantById: (tenantId: string) => Promise<TenantInfo | null>;

  /** Fetch all active tenants (for auto-start). */
  getActiveTenants: () => Promise<TenantInfo[]>;

  /** Fetch session info for status reporting. */
  getSession?: (tenantId: string) => Promise<TenantSession | null>;

  // ── Message processing callbacks ──

  /**
   * Called for each incoming message after media processing.
   * This is where consumers enqueue AI jobs, route to handlers, etc.
   */
  onMessage: (msg: ProcessedMessage) => Promise<void>;

  /**
   * Optional: transcribe audio buffer to text.
   * If not provided, audio messages are ignored.
   */
  transcribeAudio?: (buffer: Buffer, mimetype: string) => Promise<string>;

  /**
   * Optional: save media (image/audio) to storage.
   * Returns a media path/key for reference.
   */
  saveMedia?: (tenantId: string, category: string, buffer: Buffer, ext: string, mimetype: string) => Promise<string>;
}

// ── Helpers ──

function mimetypeToExtension(mimetype: string): string {
  if (mimetype.includes('jpeg')) return '.jpg';
  if (mimetype.includes('png')) return '.png';
  if (mimetype.includes('gif')) return '.gif';
  if (mimetype.includes('webp')) return '.webp';
  if (mimetype.includes('ogg')) return '.ogg';
  if (mimetype.includes('mp4')) return '.m4a';
  if (mimetype.includes('mpeg')) return '.mp3';
  return '.bin';
}

const noopLogger: TenantManagerLogger = {
  info() {}, warn() {}, debug() {}, error() {},
};

// ── TenantManager class ──

export class TenantManager {
  private bridges = new Map<string, WorkerBridge>();
  private config: TenantManagerConfig;
  private log: TenantManagerLogger;

  constructor(config: TenantManagerConfig) {
    this.config = config;
    this.log = config.logger || noopLogger;
  }

  getBridge(tenantId: string): WorkerBridge | undefined {
    return this.bridges.get(tenantId);
  }

  getAllBridges(): Map<string, WorkerBridge> {
    return this.bridges;
  }

  async startTenant(tenantId: string): Promise<void> {
    const startTime = Date.now();
    this.log.debug({ tenantId }, 'Starting tenant...');

    const tenant = await this.config.getTenantById(tenantId);
    if (!tenant) throw new Error(`Tenant ${tenantId} not found`);
    if (tenant.status !== 'active') throw new Error(`Tenant ${tenantId} is ${tenant.status}`);

    let bridge = this.bridges.get(tenantId);
    if (bridge?.isRunning()) {
      this.log.warn({ tenantId }, 'Tenant already running');
      return;
    }

    bridge = new WorkerBridge(tenantId, {
      logger: this.log,
      ...this.config.workerBridgeOptions,
    });

    bridge.setMessageHandler((tid, msg) => {
      const hasText = !!msg.text;
      const hasImage = !!msg.image;
      const hasAudio = !!msg.audio;
      this.log.debug({ tenantId: tid, contactId: msg.contactId, channel: msg.channel, hasText, hasImage, hasAudio, fromMe: msg.fromMe }, 'Incoming message received');

      if (!msg.text && !msg.image && !msg.audio) return;

      (async () => {
        let imageMediaPath: string | undefined;
        let audioTranscription: string | undefined;

        // Save image if present and saveMedia callback is provided
        if (msg.image?.buffer && this.config.saveMedia) {
          try {
            const ext = mimetypeToExtension(msg.image.mimetype);
            imageMediaPath = await this.config.saveMedia(tid, 'image', msg.image.buffer, ext, msg.image.mimetype);
            this.log.debug({ tenantId: tid, key: imageMediaPath }, 'Saved image media');
          } catch (err) {
            this.log.warn({ tenantId: tid, err: err as Record<string, unknown> }, 'Failed to save image media');
          }
        }

        // Save and transcribe audio if present
        if (msg.audio?.buffer) {
          // Save audio if saveMedia callback is provided
          if (this.config.saveMedia) {
            try {
              const ext = mimetypeToExtension(msg.audio.mimetype);
              await this.config.saveMedia(tid, 'voice', msg.audio.buffer, ext, msg.audio.mimetype);
            } catch (err) {
              this.log.warn({ tenantId: tid, err: err as Record<string, unknown> }, 'Failed to save audio media');
            }
          }

          // Transcribe audio if callback is provided
          if (this.config.transcribeAudio) {
            try {
              audioTranscription = await this.config.transcribeAudio(msg.audio.buffer, msg.audio.mimetype);
              this.log.debug({ tenantId: tid, transcriptionLength: audioTranscription.length }, 'Transcribed audio');
            } catch (err) {
              this.log.warn({ tenantId: tid, err: err as Record<string, unknown> }, 'Failed to transcribe audio');
            }
          }
        }

        // Combine text: audio transcription takes precedence, then image caption
        let combinedText = msg.text || '';
        if (audioTranscription) {
          combinedText = audioTranscription + (combinedText ? ' ' + combinedText : '');
        }

        // For images without text, note it
        if (msg.image && !combinedText) {
          combinedText = '[Imagen recibida]';
        }

        await this.config.onMessage({
          tenantId: tid,
          channel: msg.channel,
          jid: msg.contactId,
          pushName: msg.contactName,
          text: combinedText,
          timestamp: Date.now(),
          imageMediaPath,
          audioTranscription,
          audioBuffer: msg.audio?.buffer,
          audioMimetype: msg.audio?.mimetype,
          fromMe: msg.fromMe,
        });
      })().catch(err => this.log.error({ tenantId: tid, err: err as Record<string, unknown> }, 'Failed to process incoming message'));
    });

    this.bridges.set(tenantId, bridge);

    await bridge.start(this.config.databaseUrl);
    await bridge.startSession();
    this.log.info({ tenantId, latencyMs: Date.now() - startTime }, 'Tenant started');
  }

  async stopTenant(tenantId: string): Promise<void> {
    this.log.debug({ tenantId }, 'Stopping tenant...');
    const bridge = this.bridges.get(tenantId);
    if (!bridge) return;

    try {
      await bridge.stopSession();
      // Give the worker a moment to clean up, then terminate
      await new Promise(resolve => setTimeout(resolve, 2000));
      await bridge.terminate();
    } catch (err) {
      this.log.warn({ tenantId, err: err as Record<string, unknown> }, 'stopSession failed, forcing terminate');
      await bridge.terminate();
    }

    this.bridges.delete(tenantId);
    this.log.info({ tenantId }, 'Tenant stopped');
  }

  async resetTenant(tenantId: string): Promise<void> {
    await this.stopTenant(tenantId);
    await clearAuthState(tenantId, this.config.db);
    this.log.info({ tenantId }, 'Tenant auth cleared');
    await this.startTenant(tenantId);
  }

  async sendMessage(tenantId: string, jid: string, text: string): Promise<void> {
    this.log.debug({ tenantId, jid, textLength: text.length }, 'Sending message');
    const bridge = this.bridges.get(tenantId);
    if (!bridge?.isRunning()) throw new Error(`Tenant ${tenantId} is not running`);
    await bridge.sendMessage(jid, text);
  }

  async sendImage(tenantId: string, jid: string, imagePath: string, caption?: string): Promise<void> {
    const bridge = this.bridges.get(tenantId);
    if (!bridge?.isRunning()) throw new Error(`Tenant ${tenantId} is not running`);
    await bridge.sendImage(jid, imagePath, caption);
  }

  async sendVoiceNote(tenantId: string, jid: string, audioBuffer: Buffer, mimetype?: string): Promise<void> {
    this.log.debug({ tenantId, jid, audioBytes: audioBuffer.length }, 'Sending voice note');
    const bridge = this.bridges.get(tenantId);
    if (!bridge?.isRunning()) throw new Error(`Tenant ${tenantId} is not running`);
    await bridge.sendVoiceNote(jid, audioBuffer, mimetype);
  }

  sendPresenceUpdate(tenantId: string, jid: string, type: 'composing' | 'paused'): void {
    const bridge = this.bridges.get(tenantId);
    if (bridge?.isRunning()) {
      bridge.sendPresenceUpdate(jid, type);
    }
  }

  async getStatus(tenantId: string): Promise<{
    running: boolean;
    session: TenantSession | null;
    startedAt: Date | null;
    messagesHandled: number;
    qrAvailable: boolean;
  }> {
    const bridge = this.bridges.get(tenantId);
    const session = this.config.getSession
      ? await this.config.getSession(tenantId)
      : null;

    return {
      running: bridge?.isRunning() ?? false,
      session,
      startedAt: bridge?.getStartedAt() ?? null,
      messagesHandled: bridge?.getMessagesHandled() ?? 0,
      qrAvailable: bridge?.getLatestQr() !== null,
    };
  }

  getQr(tenantId: string): string | null {
    return this.bridges.get(tenantId)?.getLatestQr() ?? null;
  }

  /**
   * Auto-start all active tenants that were previously connected.
   * Called once on server boot.
   */
  async autoStartTenants(): Promise<void> {
    const tenants = await this.config.getActiveTenants();
    this.log.info(`Auto-starting ${tenants.length} active tenant(s)`);

    for (const tenant of tenants) {
      try {
        await this.startTenant(tenant.id);
      } catch (err) {
        this.log.error({ tenantId: tenant.id, err: err as Record<string, unknown> }, 'Failed to auto-start tenant');
      }
    }
  }

  async shutdownAll(): Promise<void> {
    const ids = Array.from(this.bridges.keys());
    this.log.debug({ tenantCount: ids.length, tenantIds: ids }, 'Shutting down all tenants');
    await Promise.allSettled(ids.map(id => this.stopTenant(id)));
    this.log.info('All tenants shut down');
  }
}
