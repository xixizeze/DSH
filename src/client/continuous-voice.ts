import {
  MAX_PCM_BYTES, MAX_TRANSCRIPT_CHARS, LISTEN_PATH, VAD_FRAME_BYTES, WORKLET_PATH,
  type Interaction, type TurnEvent, type EndpointMode, type VoiceReply,
} from '../shared/contract'
import { getJson } from './panel-api'
import { microphoneOptions, StreamingPlayback } from './voice-audio'
import { VoiceActivity } from './voice-activity'
import { cancelVoiceTurn, type VoiceTurnOptions } from './voice-turn-api'

import { closeOnlineAsr, onlineAsr, streamAudioTurn, streamReply } from './streaming-api'

export type ContinuousPhase = 'listening' | 'recording' | 'processing' | 'speaking'

interface Settings extends VoiceTurnOptions {
  native?: boolean
  interaction?(request: Interaction): void
  interrupt: boolean
  getReasoningEffort(): string | undefined
  phase(value: ContinuousPhase): void
  level?(value: number): void
  progress?(detail: string): void
  result(answer: VoiceReply): void
  error(error: unknown): void
  disconnected(error: unknown): void
}

interface Round {
  controller: AbortController
  id: string
  segments: Promise<void>
  frames: ArrayBuffer[]
  pcm: Uint8Array[]
  bytes: number
  pending: number
  sequence: number
  transcript: string
  carry: string
  ended: boolean
  cloud: boolean
  draft?: { controller: AbortController; id: string }
  timer?: ReturnType<typeof setTimeout>
}

const silence = new ArrayBuffer(VAD_FRAME_BYTES)
// Cold GPU model loading can briefly stall audio traffic on Windows.
const maxQueuedFrames = 128
// 停顿后的合并窗口：在这段时间内重新开口，会并入上一轮而不是重新起一轮。
const mergeGraceMs = 1200
const tailFramesByEndpoint: Record<EndpointMode, number> = { short: 2, normal: 5, long: 9 }

export async function startContinuousVoice(settings: Settings, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === 'undefined') {
    throw new Error('当前 DSH 页面不支持连续录音。')
  }
  const cloud = settings.speech.asr === 'deepseek'

  const context = new AudioContext({ latencyHint: 'interactive' })
  const ready = context.resume()
  void ready.catch(() => {})
  const listenPath = LISTEN_PATH + '?' + new URLSearchParams({ session: crypto.randomUUID(), asr: settings.speech.asr })
  const queue: ArrayBuffer[] = []
  let checking = false
  let stream: MediaStream | undefined
  let input: MediaStreamAudioSourceNode | undefined
  let mic: AudioWorkletNode | undefined
  let started = false
  let round: Round | undefined
  let graceTimer: ReturnType<typeof setTimeout> | undefined
  let phase: ContinuousPhase = 'listening'
  let playbackEnded = 0

  function update(value: ContinuousPhase) {
    phase = value
    settings.phase(value)
  }

  function createRound(carry: string): Round {
    return {
      id: crypto.randomUUID(), controller: new AbortController(), segments: Promise.resolve(),
      frames: [], pcm: [], bytes: 0, pending: 0, sequence: 0,
      transcript: carry, carry, ended: false, cloud,
    }
  }

  function clearGrace() {
    if (graceTimer === undefined) return
    clearTimeout(graceTimer)
    graceTimer = undefined
  }

  function cancelRound() {
    clearGrace()
    if (!round) return
    round.controller.abort()
    cancelVoiceTurn(round.id)
    closeOnlineAsr(round.id)
    cancelDraft(round)
    round = undefined
  }

  function dispose() {
    signal.removeEventListener('abort', dispose)
    cancelRound()
    queue.length = 0
    input?.disconnect()
    if (mic) {
      mic.port.onmessage = null
      mic.port.close()
      mic.disconnect()
    }
    stream?.getTracks().forEach((track) => track.stop())
    void context.close().catch(() => {})
    if (started) void fetch(listenPath, {
      method: 'DELETE', headers: { 'X-Voice-Pet-Request': 'listen' }, keepalive: true,
    }).catch(() => {})
  }

  function cancelDraft(current: Round) {
    clearTimeout(current.timer)
    if (current.draft) {
      current.draft.controller.abort()
      cancelVoiceTurn(current.draft.id)
      current.draft = undefined
    }
  }

  function partial(current: Round, transcript: string) {
    if (round !== current || current.controller.signal.aborted) return
    const merged = current.carry + transcript
    if (merged.length > MAX_TRANSCRIPT_CHARS) throw new Error('本轮语音过长，请分成几轮。')
    if (current.transcript === merged) return
    current.transcript = merged
    settings.result({ transcript: merged, reply: '' })
    cancelDraft(current)
    if (settings.native || current.ended || !transcript) return
    // Chat APIs cannot append input to an in-flight prompt: replace the speculative
    // generation whenever the online hypothesis changes. Never speak or remember drafts.
    current.timer = setTimeout(() => {
      if (round !== current || current.ended) return
      const draft = { controller: new AbortController(), id: crypto.randomUUID() }
      current.draft = draft
      void streamReply(merged, { ...settings, reasoningEffort: settings.getReasoningEffort() },
        draft.id, AbortSignal.any([current.controller.signal, draft.controller.signal]), async () => {}, true,
      ).catch(() => { /* Final generation reports actionable errors. */ })
    }, 350)
  }

  function sendFrames(current: Round, final = false) {
    if (current.cloud) {
      for (const frame of current.frames) {
        current.bytes += frame.byteLength
        if (current.bytes > MAX_PCM_BYTES) {
          failRound(current, new Error('本轮录音过长，请分成几轮。'))
          return
        }
        current.pcm.push(new Uint8Array(frame))
      }
      current.frames = []
      return
    }
    if (!final && current.frames.length < 3) return
    const pcm = new Uint8Array(current.frames.length * VAD_FRAME_BYTES)
    current.frames.forEach((frame, i) => pcm.set(new Uint8Array(frame), i * VAD_FRAME_BYTES))
    current.frames = []
    if (++current.pending > 32) {
      failRound(current, new Error('在线识别跟不上录音，请检查本机负载。'))
      return
    }
    const sequence = current.sequence++
    current.segments = current.segments.then(async () => {
      current.controller.signal.throwIfAborted()
      const result = await onlineAsr(current.id, sequence, pcm.buffer, final, current.controller.signal)
      partial(current, result.transcript)
    }).finally(() => current.pending--)
    void current.segments.catch((error: unknown) => failRound(current, error))
  }

  const activity = new VoiceActivity({
    start() {
      if (round?.ended && graceTimer !== undefined) {
        // 停顿窗口内又开口：沿用上一轮文本继续这一轮，避免把一句话切成两轮。
        clearGrace()
        const previous = round
        previous.controller.abort()
        closeOnlineAsr(previous.id)
        round = createRound(previous.transcript)
        update('recording')
        return
      }
      cancelRound()
      round = createRound('')
      update('recording')
    },
    frame(pcm) {
      if (!round) return
      round.frames.push(pcm)
      sendFrames(round)
    },
    segment() {},
    end() {
      if (!round) return
      round.ended = true
      cancelDraft(round)
      if (!round.cloud) sendFrames(round, true)
      const current = round
      graceTimer = setTimeout(() => {
        graceTimer = undefined
        if (round !== current) return
        void answer(current)
      }, mergeGraceMs)
    },
  })
  activity.setTailFrames(tailFramesByEndpoint[settings.speech.endpoint] ?? tailFramesByEndpoint.normal)

  function failRound(current: Round, error: unknown) {
    if (signal.aborted || round !== current || current.controller.signal.aborted) return
    cancelRound()
    activity.clear()
    settings.error(error)
    update('listening')
  }

  async function answer(current: Round) {
    update('processing')
    const playback = new StreamingPlayback(context, current.controller.signal, (error) => failRound(current, error))
    let replyText = ''
    try {
      if (!current.cloud) {
        await current.segments
        current.controller.signal.throwIfAborted()
        if (round !== current) return
        if (!current.transcript) throw new Error('这次没有听清，请再说一次。')
      } else if (!current.pcm.length) {
        throw new Error('这次没有听到声音，请再说一次。')
      }
      const onEvent = async (event: TurnEvent) => {
        if (round !== current) return
        if (event.type === 'interaction') settings.interaction?.(event.request)
        if (event.type === 'preview') settings.result({ transcript: current.transcript, reply: event.text })
        if (event.type === 'work' && event.detail) settings.progress?.(event.detail)
        if (event.type === 'transcript' && event.text) {
          // 云端识别没有增量字幕，服务端在整句识别完成后单独回传一次。
          current.transcript = current.carry + event.text
          settings.result({ transcript: current.transcript, reply: replyText })
        } else if (event.type === 'text') {
          replyText += event.delta ?? ''
          settings.result({ transcript: current.transcript, reply: replyText })
        } else if (event.type === 'audio' && event.audio) {
          update('speaking')
          await playback.enqueue(event.audio)
        } else if (event.type === 'done' && event.result) {
          // 播报还在排队时也先把完整文字和会话记录交给界面。
          settings.result(event.result)
        }
      }
      const options = { ...settings, reasoningEffort: settings.getReasoningEffort() }
      const reply = current.cloud
        ? await streamAudioTurn(concat(current.pcm), options, current.id, current.controller.signal, onEvent)
        : await streamReply(current.transcript, options, current.id, current.controller.signal, onEvent)
      await playback.finish()
      if (round === current) settings.result(reply)
    } catch (error) {
      failRound(current, error)
    } finally {
      if (!signal.aborted && current === round) {
        playbackEnded = performance.now()
        round = undefined
        update('listening')
      }
    }
  }

  async function detect() {
    checking = true
    try {
      while (queue.length && !signal.aborted) {
        const frame = queue.shift()!
        const muted = (phase === 'speaking' && !settings.interrupt) || performance.now() - playbackEnded < 240
        const { speech } = await getJson<{ speech: boolean }>(listenPath, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream', 'X-Voice-Pet-Request': 'listen' },
          body: muted ? silence : frame,
          signal: AbortSignal.any([signal, AbortSignal.timeout(9500)]),
        })
        if (signal.aborted) return
        const playing = phase === 'speaking'
        if (muted || (playing && !settings.interrupt)) activity.clear()
        else activity.feed(frame, speech && (!playing || audible(frame)), playing ? 3 : 2)
      }
    } catch (error) {
      if (!signal.aborted) settings.disconnected(error)
    } finally {
      checking = false
    }
  }

  signal.addEventListener('abort', dispose, { once: true })
  try {
    stream = await navigator.mediaDevices.getUserMedia(microphoneOptions)
    signal.throwIfAborted()
    for (const track of stream.getAudioTracks()) {
      track.addEventListener('ended', () => {
        if (!signal.aborted) settings.disconnected(new Error('麦克风已断开。'))
      }, { once: true })
    }
    await Promise.all([context.audioWorklet.addModule(WORKLET_PATH), ready])
    signal.throwIfAborted()
    input = context.createMediaStreamSource(stream)
    mic = new AudioWorkletNode(context, 'dsh-voice-pet-microphone', { channelCount: 1, channelCountMode: 'explicit' })
    mic.port.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
      if (queue.length >= maxQueuedFrames) {
        settings.disconnected(new Error('本机人声检测响应太慢，请重新开启连续对话。'))
        return
      }
      settings.level?.(levelOf(data))
      queue.push(data)
      if (!checking) void detect()
    }
    mic.addEventListener('processorerror', () => {
      if (!signal.aborted) settings.disconnected(new Error('实时录音模块已停止。'))
    })
    // Worklet 输出全为零，麦克风声音不会经由这条连接播出。
    input.connect(mic).connect(context.destination)
    started = true
    update('listening')
  } catch (error) {
    dispose()
    throw error
  }
}

function concat(frames: Uint8Array[]): ArrayBuffer {
  const total = frames.reduce((sum, frame) => sum + frame.byteLength, 0)
  const pcm = new Uint8Array(total)
  let offset = 0
  for (const frame of frames) {
    pcm.set(frame, offset)
    offset += frame.byteLength
  }
  return pcm.buffer
}

function audible(pcm: ArrayBuffer): boolean {
  const samples = new Int16Array(pcm)
  let squared = 0
  for (const value of samples) squared += (value / 32768) ** 2
  return Math.sqrt(squared / samples.length) >= 0.012
}

/** 0–1 的输入音量，用于连续对话时展示能量条。 */
function levelOf(pcm: ArrayBuffer): number {
  const samples = new Int16Array(pcm)
  let squared = 0
  let count = 0
  for (let i = 0; i < samples.length; i += 8) {
    squared += (samples[i] / 32768) ** 2
    count++
  }
  const rms = Math.sqrt(squared / Math.max(1, count))
  return Math.min(1, rms * 5)
}
