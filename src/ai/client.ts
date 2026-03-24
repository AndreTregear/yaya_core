/**
 * AI Client utilities — Whisper transcription and OpenAI-compatible clients.
 *
 * All URLs/keys are configurable — no hardcoded config imports.
 */

// ── Types ──

export interface WhisperConfig {
  /** Base URL for the Whisper API (e.g. 'https://api.openai.com/v1') */
  baseUrl: string;
  /** API key for authentication */
  apiKey: string;
  /** Model name (default: 'whisper-1') */
  model?: string;
  /** Language hint (default: 'es') */
  language?: string;
}

export interface TranscriptionLogger {
  debug(obj: Record<string, unknown>, msg: string): void;
  error(obj: Record<string, unknown>, msg: string): void;
}

const noopLogger: TranscriptionLogger = {
  debug() {}, error() {},
};

// ── Whisper Transcription ──

/**
 * Create a transcribeAudio function bound to the given Whisper config.
 * Returns a function compatible with TenantManagerConfig.transcribeAudio.
 */
export function createTranscriber(config: WhisperConfig, logger?: TranscriptionLogger) {
  const log = logger || noopLogger;
  const model = config.model || 'whisper-1';
  const language = config.language || 'es';

  return async function transcribeAudio(buffer: Buffer, mimetype: string): Promise<string> {
    const ext = mimetype.includes('ogg') ? 'ogg'
      : mimetype.includes('mp4') ? 'm4a'
      : mimetype.includes('mpeg') ? 'mp3'
      : 'ogg';

    log.debug({ mimetype, ext, bufferSize: buffer.length, model, baseUrl: config.baseUrl }, 'Transcribing audio via Whisper');
    const startTime = Date.now();

    const formData = new FormData();
    const arrayBuf = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
    const blob = new Blob([arrayBuf], { type: mimetype });
    formData.append('file', blob, `audio.${ext}`);
    formData.append('model', model);
    formData.append('language', language);

    const response = await fetch(`${config.baseUrl}/audio/transcriptions`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${config.apiKey}` },
      body: formData,
    });

    if (!response.ok) {
      const err = await response.text();
      log.error({ status: response.status, error: err, latencyMs: Date.now() - startTime }, 'Whisper API error');
      throw new Error(`Whisper API error ${response.status}: ${err}`);
    }

    const result = await response.json() as { text: string };
    log.debug({ transcriptionLength: result.text.length, latencyMs: Date.now() - startTime }, 'Whisper transcription complete');
    return result.text;
  };
}

/**
 * One-shot transcription — for consumers who don't want to create a reusable transcriber.
 */
export async function transcribeAudio(
  buffer: Buffer,
  mimetype: string,
  config: WhisperConfig,
  logger?: TranscriptionLogger,
): Promise<string> {
  const transcriber = createTranscriber(config, logger);
  return transcriber(buffer, mimetype);
}
