/**
 * vLLM-Omni client for Qwen3-Omni audio-native conversations.
 *
 * Supports:
 * - Audio input via base64-encoded `input_audio` content blocks
 * - Audio output via `modalities: ["text", "audio"]`
 * - Tool call loops with automatic audio deferral
 * - WAV↔OGG/Opus conversion via ffmpeg
 *
 * All URLs/keys are configurable — no hardcoded config imports.
 */

import { spawn } from 'child_process';

// ── Types ──

export interface OmniConfig {
  /** vLLM-Omni API base URL (e.g. 'http://localhost:8091/v1') */
  baseUrl: string;
  /** API key (default: 'EMPTY' for local vLLM) */
  apiKey?: string;
  /** Model name (default: 'Qwen/Qwen3-Omni-30B-A3B-Instruct') */
  model?: string;
  /** TTS speaker voice (default: 'chelsie') */
  speaker?: string;
  /** Max tool call iterations (default: 5) */
  maxToolIterations?: number;
  /** Temperature for generation (default: 0.7) */
  temperature?: number;
  /** Max tokens (default: 2048) */
  maxTokens?: number;
}

export interface OmniMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | OmniContentBlock[];
  tool_calls?: OmniToolCall[];
  tool_call_id?: string;
}

export interface OmniContentBlock {
  type: 'text' | 'input_audio';
  text?: string;
  input_audio?: {
    data: string;  // base64-encoded audio
    format: string; // wav, ogg, mp3, etc.
  };
}

export interface OmniToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export interface OmniToolDef {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface OmniResponse {
  /** Text content from the model */
  text: string;
  /** Base64-encoded WAV audio (if audio modality was requested) */
  audioBase64?: string;
  /** Audio format (always 'wav' from vLLM-Omni) */
  audioFormat?: string;
  /** Tool calls made during the conversation */
  toolCallsMade?: string[];
}

export interface OmniLogger {
  debug(obj: Record<string, unknown>, msg: string): void;
  info(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
}

const noopLogger: OmniLogger = {
  debug() {}, info() {}, error() {},
};

// ── Audio Conversion Utilities ──

/**
 * Convert OGG/Opus audio to WAV via ffmpeg (for model input).
 */
export async function convertOggToWav(oggBuffer: Buffer): Promise<Buffer> {
  return ffmpegConvert(oggBuffer, [
    '-f', 'wav', '-ar', '16000', '-ac', '1', '-acodec', 'pcm_s16le',
  ]);
}

/**
 * Convert base64-encoded WAV to OGG/Opus buffer (for WhatsApp voice notes).
 */
export async function convertWavToOpus(wavBase64: string): Promise<Buffer> {
  const wavBuffer = Buffer.from(wavBase64, 'base64');
  return ffmpegConvert(wavBuffer, [
    '-f', 'ogg', '-acodec', 'libopus', '-ar', '16000', '-ac', '1', '-b:a', '32k',
  ]);
}

/**
 * Generic ffmpeg piped conversion.
 */
function ffmpegConvert(input: Buffer, outputArgs: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const proc = spawn('ffmpeg', ['-i', 'pipe:0', '-y', ...outputArgs, 'pipe:1']);

    const chunks: Buffer[] = [];
    let stderr = '';

    proc.stdout.on('data', (chunk) => chunks.push(chunk));
    proc.stderr.on('data', (chunk) => { stderr += chunk.toString(); });

    proc.on('close', (code) => {
      if (code === 0) {
        resolve(Buffer.concat(chunks));
      } else {
        reject(new Error(`ffmpeg exited with code ${code}: ${stderr.slice(0, 500)}`));
      }
    });

    proc.on('error', (err) => reject(new Error(`ffmpeg spawn failed: ${err.message}`)));

    proc.stdin.write(input);
    proc.stdin.end();
  });
}

// ── Omni Client ──

/**
 * Create a chat function bound to the given vLLM-Omni config.
 * 
 * Usage:
 * ```ts
 * const omniChat = createOmniChat({
 *   baseUrl: 'http://localhost:8091/v1',
 *   speaker: 'chelsie',
 * });
 * 
 * const result = await omniChat({
 *   messages: [...],
 *   tools: [...],
 *   executeTool: (name, args) => JSON.stringify({...}),
 *   wantAudio: true,
 * });
 * ```
 */
export function createOmniChat(config: OmniConfig, logger?: OmniLogger) {
  const log = logger || noopLogger;
  const baseUrl = config.baseUrl;
  const apiKey = config.apiKey || 'EMPTY';
  const model = config.model || 'Qwen/Qwen3-Omni-30B-A3B-Instruct';
  const speaker = config.speaker || 'chelsie';
  const maxIterations = config.maxToolIterations || 5;
  const temperature = config.temperature || 0.7;
  const maxTokens = config.maxTokens || 2048;

  return async function omniChat(params: {
    messages: OmniMessage[];
    tools?: OmniToolDef[];
    executeTool?: (name: string, args: Record<string, unknown>) => string;
    wantAudio?: boolean;
  }): Promise<OmniResponse> {
    const { messages, tools, executeTool, wantAudio = false } = params;
    const toolCallsMade: string[] = [];

    let iterations = 0;

    while (iterations < maxIterations) {
      const modalities = wantAudio ? ['text', 'audio'] : ['text'];

      const body: Record<string, unknown> = {
        model,
        messages,
        modalities,
        speaker,
        temperature,
        max_tokens: maxTokens,
      };

      if (tools && tools.length > 0) {
        body.tools = tools;
      }

      log.debug({ iteration: iterations, modalities, messageCount: messages.length }, 'Sending omni request');

      const startTime = Date.now();
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        const errText = await response.text().catch(() => 'unknown');
        log.error({ status: response.status, error: errText, latencyMs: Date.now() - startTime }, 'vLLM-Omni API error');
        throw new Error(`vLLM-Omni API error ${response.status}: ${errText.slice(0, 200)}`);
      }

      const result = await response.json() as any;
      log.debug({ latencyMs: Date.now() - startTime, choiceCount: result.choices?.length }, 'Omni response received');

      const choice = result.choices?.[0];
      if (!choice) {
        throw new Error('No response choice from vLLM-Omni');
      }

      const assistantMsg = choice.message;

      // Handle tool calls
      if (assistantMsg.tool_calls?.length > 0 && executeTool) {
        iterations++;
        log.info(
          { iteration: iterations, tools: assistantMsg.tool_calls.map((tc: any) => tc.function.name) },
          'Processing tool calls'
        );

        messages.push(assistantMsg);

        for (const tc of assistantMsg.tool_calls) {
          const fnName = tc.function.name;
          toolCallsMade.push(fnName);
          try {
            const args = JSON.parse(tc.function.arguments || '{}');
            const toolResult = executeTool(fnName, args);
            messages.push({ role: 'tool', content: toolResult, tool_call_id: tc.id });
          } catch (err: any) {
            log.error({ tool: fnName, error: err.message }, 'Tool execution error');
            messages.push({
              role: 'tool',
              content: JSON.stringify({ error: `Tool error: ${err.message}` }),
              tool_call_id: tc.id,
            });
          }
        }

        continue; // Loop back to get final response (with audio if wanted)
      }

      // Final response — extract text and optional audio
      const text = assistantMsg.content || '';
      let audioBase64: string | undefined;
      let audioFormat: string | undefined;

      // Audio is in choices[1] per vLLM-Omni protocol
      if (result.choices.length > 1 && result.choices[1]?.message?.audio?.data) {
        audioBase64 = result.choices[1].message.audio.data;
        audioFormat = 'wav';
      }

      return { text, audioBase64, audioFormat, toolCallsMade };
    }

    throw new Error(`Maximum tool call iterations (${maxIterations}) exceeded`);
  };
}

// ── Convenience: Build audio content block ──

/**
 * Build a user message content array with optional audio.
 */
export function buildOmniContent(text: string, audioBase64?: string, audioFormat?: string): OmniContentBlock[] {
  const content: OmniContentBlock[] = [];
  if (text.trim()) {
    content.push({ type: 'text', text });
  }
  if (audioBase64 && audioFormat) {
    content.push({
      type: 'input_audio',
      input_audio: { data: audioBase64, format: audioFormat },
    });
  }
  if (content.length === 0) {
    content.push({ type: 'text', text: 'Hola' });
  }
  return content;
}
