import { STREAM_ASR_PATH, TURN_PATH, type TurnEvent, type VoiceReply } from '../shared/contract'
import { getJson, RequestError } from './panel-api'
import type { VoiceTurnOptions } from './voice-turn-api'

export async function onlineAsr(id: string, sequence: number, pcm: ArrayBuffer, final: boolean, signal: AbortSignal) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await getJson<{ transcript: string }>(STREAM_ASR_PATH + '?' + new URLSearchParams({
    session: id, sequence: String(sequence), final: final ? '1' : '0',
  }), {
    method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(25_000)]), body: pcm,
    headers: { 'X-Voice-Pet-Request': 'stream-asr', 'Content-Type': 'application/octet-stream' },
  })
    } catch (error) {
      if (!(error instanceof RequestError) || error.status !== 409 || attempt >= 10) throw error
      signal.throwIfAborted()
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }
}

export function closeOnlineAsr(id: string) {
  void fetch(STREAM_ASR_PATH + '?' + new URLSearchParams({ session: id }), {
    method: 'DELETE', keepalive: true, headers: { 'X-Voice-Pet-Request': 'stream-asr' },
  }).catch(() => {})
}

function turnParams(options: VoiceTurnOptions, id: string, draft: boolean): URLSearchParams {
  const params = new URLSearchParams({
    turnId: id, provider: options.provider, model: options.model, stream: '1', draft: draft ? '1' : '0',
    asr: options.speech.asr, tts: options.speech.tts, localVoice: String(options.speech.localVoice),
    cloudVoice: options.speech.cloudVoice,
  })
  if (options.workId) params.set('workId', options.workId)
  if (options.agentId) params.set('agentId', options.agentId)
  if (options.reasoningEffort) params.set('reasoningEffort', options.reasoningEffort)
  return params
}

async function streamTurn(
  params: URLSearchParams, init: { body: BodyInit; headers: Record<string, string> }, signal: AbortSignal,
  onEvent: (event: TurnEvent) => Promise<void>,
): Promise<VoiceReply> {
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(params.has('workId') ? 190_000 : 95_000)])
  let response: Response
  for (let attempt = 0; ; attempt++) {
    requestSignal.throwIfAborted()
    response = await fetch(TURN_PATH + '?' + params, { method: 'POST', signal: requestSignal, ...init })
    if (params.has('workId') || response.status !== 409 || attempt >= 20) break
    await response.body?.cancel()
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  if (!response.ok) {
    const body = await response.json()
    throw new Error(body.error || '流式回复请求失败。')
  }
  if (!response.body) throw new Error('回复没有数据流。')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let result: VoiceReply | undefined
  try {
    for (;;) {
      const { value, done } = await reader.read()
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true })
      if (buffer.length > 8_000_000) throw new Error('流式音频帧过大。')
      let end: number
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end)
        buffer = buffer.slice(end + 1)
        if (!line.trim()) continue
        const event = JSON.parse(line) as TurnEvent
        requestSignal.throwIfAborted()
        if (event.type === 'error') throw new Error(event.error)
        if (event.type === 'done') result = event.result
        await onEvent(event)
      }
      if (done) break
    }
    if (!result || buffer.trim()) throw new Error('回复流意外中断。')
    return result
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

export async function streamReply(
  transcript: string, options: VoiceTurnOptions, id: string, signal: AbortSignal,
  onEvent: (event: TurnEvent) => Promise<void>, draft = false,
): Promise<VoiceReply> {
  return await streamTurn(turnParams(options, id, draft), {
    body: JSON.stringify({ transcript }),
    headers: { 'Content-Type': 'application/json', 'X-Voice-Pet-Request': 'turn' },
  }, signal, onEvent)
}

/**
 * 云端识别只支持整段音频：连续模式先把整句 PCM 攒起来，停顿后一次性提交。
 * 返回的 done 事件里带最终转写，界面上会在回答开始时补上。
 */
export async function streamAudioTurn(
  pcm: ArrayBuffer, options: VoiceTurnOptions, id: string, signal: AbortSignal,
  onEvent: (event: TurnEvent) => Promise<void>,
): Promise<VoiceReply> {
  return await streamTurn(turnParams(options, id, false), {
    body: pcm,
    headers: { 'Content-Type': 'application/octet-stream', 'X-Voice-Pet-Request': 'turn' },
  }, signal, onEvent)
}
