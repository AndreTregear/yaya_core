/**
 * OpenClaw Bridge — calls an OpenClaw agent via CLI.
 *
 * Generic implementation: domain-specific context building is injected
 * via the `buildContext` callback in the config.
 *
 * Uses `openclaw agent --agent <name> --message "..." --json`
 * to invoke a local OpenClaw agent.
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

// ── Types ──

export interface OpenClawBridgeResult {
  reply: string;
  imagesToSend: Array<{ imagePath: string; caption: string }>;
}

export interface OpenClawBridgeConfig {
  /** Agent name (e.g. 'yaya-platform', 'yaya-health') */
  agent: string;
  /** Timeout in ms for the CLI call (default: 120_000) */
  timeoutMs?: number;
  /** Path to the openclaw binary (default: 'openclaw') */
  bin?: string;
  /**
   * Build context string for the agent.
   * Consumers inject domain-specific context (business info, patient data, etc.)
   */
  buildContext: (tenantId: string, jid: string, contactName?: string) => Promise<string>;
  /** Optional logger */
  logger?: OpenClawLogger;
}

export interface OpenClawLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
  debug(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
}

interface OpenClawResponse {
  result?: {
    payloads?: Array<{ text: string; mediaUrl?: string | null }>;
    meta?: {
      durationMs?: number;
      agentMeta?: { model?: string; sessionId?: string };
    };
  };
  error?: string;
}

type CallErrorType = 'timeout' | 'empty' | 'parse_error' | 'agent_error';

const noopLogger: OpenClawLogger = {
  info() {}, warn() {}, debug() {}, error() {},
};

// ── Factory ──

export interface OpenClawBridge {
  /**
   * Process a message through the OpenClaw agent.
   * Never throws — all errors return a friendly fallback.
   */
  processMessage(
    tenantId: string,
    channel: string,
    jid: string,
    text: string,
    onChunk: (chunk: string) => Promise<void>,
    contactName?: string,
    imagePath?: string,
  ): Promise<OpenClawBridgeResult>;
}

/**
 * Create an OpenClaw bridge instance with the given configuration.
 */
export function createOpenClawBridge(config: OpenClawBridgeConfig): OpenClawBridge {
  const log = config.logger || noopLogger;
  const bin = config.bin || process.env.OPENCLAW_BIN || 'openclaw';
  const agent = config.agent;
  const timeoutMs = config.timeoutMs ?? (Number(process.env.OPENCLAW_TIMEOUT_MS) || 120_000);

  /**
   * Call the OpenClaw agent and return its reply.
   */
  async function callOpenClaw(message: string, sessionId?: string): Promise<{ reply: string; durationMs: number; error?: CallErrorType }> {
    const startTime = Date.now();

    const args = [
      'agent',
      '--agent', agent,
      '--message', message,
      '--json',
    ];

    if (sessionId) {
      args.push('--session-id', sessionId);
    }

    try {
      log.debug({ agent, messageLength: message.length, sessionId }, 'Calling OpenClaw agent');

      const { stdout, stderr } = await execFileAsync(bin, args, {
        timeout: timeoutMs,
        maxBuffer: 1024 * 1024, // 1MB
        env: { ...process.env },
      });

      if (stderr) {
        log.debug({ stderr: stderr.slice(0, 500) }, 'OpenClaw stderr');
      }

      // Parse JSON — openclaw may output non-JSON before the JSON (warnings, config writes)
      const jsonStart = stdout.indexOf('{');
      if (jsonStart === -1) {
        log.error({ stdout: stdout.slice(0, 500) }, 'OpenClaw returned no JSON');
        return { reply: '', durationMs: Date.now() - startTime, error: 'empty' };
      }

      const jsonStr = stdout.slice(jsonStart);
      let data: OpenClawResponse;
      try {
        data = JSON.parse(jsonStr);
      } catch {
        log.error({ jsonStr: jsonStr.slice(0, 500) }, 'OpenClaw returned invalid JSON');
        return { reply: '', durationMs: Date.now() - startTime, error: 'parse_error' };
      }

      if (data.error) {
        log.error({ error: data.error }, 'OpenClaw agent error');
        return { reply: '', durationMs: Date.now() - startTime, error: 'agent_error' };
      }

      const text = data.result?.payloads?.[0]?.text || '';
      const modelDuration = data.result?.meta?.durationMs || 0;

      // Check for empty/garbage reply
      if (!text || text.trim().length === 0) {
        log.warn({ agent }, 'OpenClaw returned empty reply');
        return { reply: '', durationMs: Date.now() - startTime, error: 'empty' };
      }

      log.info({
        agent,
        model: data.result?.meta?.agentMeta?.model,
        replyLength: text.length,
        modelDurationMs: modelDuration,
        totalDurationMs: Date.now() - startTime,
      }, 'OpenClaw agent replied');

      return { reply: text, durationMs: Date.now() - startTime };
    } catch (err: unknown) {
      const error = err as { killed?: boolean; message?: string; code?: string };
      if (error.killed) {
        log.error({ timeoutMs }, 'OpenClaw agent timed out');
        return { reply: '', durationMs: Date.now() - startTime, error: 'timeout' };
      }
      log.error({ err: error.message, code: error.code }, 'OpenClaw agent call failed');
      return { reply: '', durationMs: Date.now() - startTime, error: 'agent_error' };
    }
  }

  /**
   * Get the appropriate Spanish fallback message for an error type.
   */
  function getFallbackMessage(error?: CallErrorType): string {
    switch (error) {
      case 'timeout':
        return 'Estoy procesando tu solicitud, dame un momento...';
      case 'empty':
      case 'parse_error':
      case 'agent_error':
      default:
        return 'Lo siento, tuve un problema. \u00bfPodr\u00edas repetirme?';
    }
  }

  return {
    async processMessage(
      tenantId: string,
      channel: string,
      jid: string,
      text: string,
      onChunk: (chunk: string) => Promise<void>,
      contactName?: string,
      imagePath?: string,
    ): Promise<OpenClawBridgeResult> {
      try {
        const context = await config.buildContext(tenantId, jid, contactName);
        const sessionId = `t-${tenantId.slice(0, 8)}-${Date.now()}`;

        let fullMessage = text;
        if (imagePath) {
          fullMessage += `\n[Imagen enviada: ${imagePath}]`;
        }

        const messageWithContext = `${context}\n\nMensaje: ${fullMessage}`;

        const { reply, error } = await callOpenClaw(messageWithContext, sessionId);

        if (!reply) {
          const fallback = getFallbackMessage(error);
          await onChunk(fallback);
          return { reply: fallback, imagesToSend: [] };
        }

        // Send as single chunk (OpenClaw CLI doesn't stream)
        await onChunk(reply);
        return { reply, imagesToSend: [] };
      } catch (err) {
        log.error({ err: (err as Error).message, tenantId, jid }, 'OpenClaw bridge processMessage failed');
        const fallback = getFallbackMessage();
        try { await onChunk(fallback); } catch { /* best effort */ }
        return { reply: fallback, imagesToSend: [] };
      }
    },
  };
}
