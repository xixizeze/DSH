import type { KnowledgeSource } from './workspace'
export const PANEL_ID = 'dsh-voice-pet'
export const HEALTH_PATH = '/voice-pet/v1/health'
export const ACCELERATION_PATH = '/voice-pet/v1/acceleration'
export type LocalSpeechDevice = 'cpu' | 'cuda'

export interface StreamTiming { cpuMs: number; cudaMs: number; selected: LocalSpeechDevice }

export interface AccelerationStatus {
  state: 'cpu-only' | 'forced-cpu' | 'missing-libraries' | 'available' | 'installing' | 'ready' | 'install-failed'
  gpu?: string
  online?: LocalSpeechDevice
  onlineFallback?: boolean
  timing?: StreamTiming
  asr?: LocalSpeechDevice
  tts?: LocalSpeechDevice
  asrFallback?: boolean
  ttsFallback?: boolean
}

export const MODELS_PATH = '/voice-pet/v1/models'
export const REASONING_PATH = '/voice-pet/v1/reasoning'
export const TURN_PATH = '/voice-pet/v1/turn'
export const TRANSCRIBE_PATH = '/voice-pet/v1/transcribe'
export const CANCEL_TURN_PATH = '/voice-pet/v1/cancel-turn'
export const LISTEN_PATH = '/voice-pet/v1/listen'
export const WORKLET_PATH = '/voice-pet/v1/microphone.js'
export const AGENT_PATH = '/voice-pet/v1/agent'
export const MAX_PERSONA_CHARS = 1800
export const MAX_AGENT_TURNS = 6
export const CREDENTIAL_PATH = '/voice-pet/v1/credential'
export const SAMPLE_RATE = 16_000
export const ASR_SEGMENT_SECONDS = 24
export const MAX_PCM_BYTES = SAMPLE_RATE * ASR_SEGMENT_SECONDS * 2
export const VAD_FRAME_SAMPLES = 1536
export const VAD_FRAME_BYTES = VAD_FRAME_SAMPLES * 2
export const MAX_TRANSCRIPT_CHARS = 24000

export type SpeechEngine = 'local' | 'deepseek' | 'off'
export type CloudVoice = 'stella' | 'tide'
export type EndpointMode = 'short' | 'normal' | 'long'

export interface SpeechPreferences {
  asr: SpeechEngine
  tts: SpeechEngine
  localVoice: number
  cloudVoice: CloudVoice
  endpoint: EndpointMode
}

export const defaultSpeech: SpeechPreferences = {
  asr: 'local', tts: 'local', localVoice: 48, cloudVoice: 'stella', endpoint: 'normal',
}

export function isSpeechEngine(value: unknown): value is SpeechEngine {
  return value === 'local' || value === 'deepseek' || value === 'off'
}

export function isCloudVoice(value: unknown): value is CloudVoice {
  return value === 'stella' || value === 'tide'
}

export function isLocalVoice(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 3 && value <= 102
}

export function isEndpointMode(value: unknown): value is EndpointMode {
  return value === 'short' || value === 'normal' || value === 'long'
}

export interface HostHealth {
  plugin: typeof PANEL_ID
  status: 'ready'
}

export interface ModelOption {
  id: string
  name: string
}

export interface ReasoningOptions {
  efforts: readonly ModelOption[]
  defaultEffort?: string
}

export type CredentialSource = 'plugin' | 'dsh' | 'none'

export interface SpeechAvailability {
  localAsr: boolean
  streamingAsr?: boolean
  vadReady: boolean
  localTts: boolean
  credentialSource: CredentialSource
  credentialWritable: boolean
}

export interface ModelCatalog {
  teamEnabled?: boolean
  native?: boolean
  defaultCwd?: string
  project?: WorkItem
  agentId?: string
  provider: string
  providers: ModelOption[]
  models: ModelOption[]
  speechReady: boolean
  speech: SpeechAvailability
  agent: AgentState
}

export interface AgentTurn {
  petId?: import('./desktop-pet').PetId
  id?: string
  transcript: string
  reply: string
  usedClock?: boolean
  interrupted?: boolean
}

export interface AgentState {
  persona: string
  turns: AgentTurn[]
}

export interface VoiceReply extends AgentTurn {
  aside?: { speaker: string; sleeping?: boolean; screenId?: string }
  sources?: KnowledgeSource[]
  turns?: AgentTurn[]
  audio?: string
  error?: string
}

export const STREAM_ASR_PATH = '/voice-pet/v1/stream-asr'
export const WORK_PATH = '/voice-pet/v1/work'
export const REVEAL_PATH = '/voice-pet/v1/reveal'
export interface WorkItem { id: string; cwd: string; title: string }
export interface WorkState { linked?: string; error?: string; items: WorkItem[]; selected?: string; history: AgentTurn[] }
export interface WorkQuestion {
  id: string; question: string; detail?: string; multiSelect?: boolean
  options?: { label: string; description?: string }[]
  intent?: { kind: string }
}
export interface Interaction {
  nonce: string
  tool?: string
  reason?: string
  args?: string
  questions?: WorkQuestion[]
}
export type TurnEvent =
  | { type: 'screen-countdown'; seconds: 3 }
  | { type: 'interaction'; request: Interaction }
  | { type: 'preview'; text: string }
  | { type: 'work'; detail: string }
  | { type: 'transcript'; text: string }
  | { type: 'text'; delta: string }
  | { type: 'audio'; audio: string }
  | { type: 'done'; result: VoiceReply }
  | { type: 'error'; error: string }
