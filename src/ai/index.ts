// AI module barrel export

export {
  createTranscriber,
  transcribeAudio,
  type WhisperConfig,
  type TranscriptionLogger,
} from './client.js';

export {
  createOmniChat,
  convertOggToWav,
  convertWavToOpus,
  buildOmniContent,
  type OmniConfig,
  type OmniMessage,
  type OmniContentBlock,
  type OmniToolCall,
  type OmniToolDef,
  type OmniResponse,
  type OmniLogger,
} from './omni-client.js';
