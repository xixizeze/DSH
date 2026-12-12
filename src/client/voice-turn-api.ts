import {
  CANCEL_TURN_PATH, MAX_PCM_BYTES, MAX_TRANSCRIPT_CHARS, TRANSCRIBE_PATH, TURN_PATH, VAD_FRAME_BYTES,
  type SpeechPreferences, type VoiceReply,
} from '../shared/contract'
import { getJson, RequestError } from './panel-api'

export interface VoiceTurnOptions {
  agentId?: string
  projectId?: string
  provider: string
  model: string
  speech: SpeechPreferences
  reasoningEffort?: string
}

export const segmentOverlap = 3 * VAD_FRAME_BYTES

async function duringTurn<T>(
  path: string, headers: Record<string, string>, body: BodyInit, signal: AbortSignal,
): Promise<T> {
  // Allow a just-cancelled request to finish releasing the worker.
  for (let attempt = 0; ; attempt++) {
    try {
      return await getJson<T>(path, { method: 'POST', headers, body, signal })
    } catch (error) {
      if (!(error instanceof RequestError) || error.status !== 409 || attempt === 6) throw error
      signal.throwIfAborted()
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
  }
}

export async function transcribeSegment(pcm: ArrayBuffer, engine: SpeechPreferences['asr'], signal: AbortSignal) {
  const result = await duringTurn<{ transcript: string }>(
    TRANSCRIBE_PATH + '?' + new URLSearchParams({ asr: engine }),
    { 'Content-Type': 'application/octet-stream', 'X-Voice-Pet-Request': 'transcribe' },
    pcm, AbortSignal.any([signal, AbortSignal.timeout(53_000)]),
  )
  return result.transcript
}

export function appendTranscript(previous: string, next: string): string {
  const text = next.trim()
  if (!text || !previous) return previous || text

  // Consecutive audio segments share 288 ms. Only remove exact overlapping text.
  for (let size = Math.min(previous.length, text.length, 18); size >= 3; size--) {
    if (previous.endsWith(text.slice(0, size))) return previous + text.slice(size)
  }
  const space = /[a-z\d,.;!?]$/i.test(previous) && /^[a-z\d]/i.test(text) ? ' ' : ''
  return previous + space + text
}

export async function transcribeRecording(pcm: ArrayBuffer, engine: SpeechPreferences['asr'], signal: AbortSignal) {
  let transcript = ''
  let start = 0
  while (start < pcm.byteLength) {
    const end = Math.min(start + MAX_PCM_BYTES, pcm.byteLength)
    transcript = appendTranscript(transcript, await transcribeSegment(pcm.slice(start, end), engine, signal))
    if (end === pcm.byteLength) break
    start = end - segmentOverlap
  }
  return transcript
}

export function replyToText(transcript: string, { provider, model, speech, reasoningEffort }: VoiceTurnOptions, id: string, signal: AbortSignal) {
  if (!transcript) throw new Error('没听清楚，请靠近麦克风再说一次。')
  if (transcript.length > MAX_TRANSCRIPT_CHARS) throw new Error('这次说的话超出了单轮文本容量，请分成几轮。')
  const params = new URLSearchParams({
    turnId: id, provider, model, asr: speech.asr, tts: speech.tts,
    localVoice: String(speech.localVoice), cloudVoice: speech.cloudVoice,
  })
  if (reasoningEffort !== undefined) params.set('reasoningEffort', reasoningEffort)
  return duringTurn<VoiceReply>(
    TURN_PATH + '?' + params,
    { 'Content-Type': 'application/json', 'X-Voice-Pet-Request': 'turn' },
    JSON.stringify({ transcript }), AbortSignal.any([signal, AbortSignal.timeout(95_000)]),
  )
}

export function cancelVoiceTurn(id: string) {
  void fetch(CANCEL_TURN_PATH + '?' + new URLSearchParams({ turnId: id }), {
    method: 'POST', headers: { 'X-Voice-Pet-Request': 'cancel-turn' }, keepalive: true,
  }).catch(() => {})
}
