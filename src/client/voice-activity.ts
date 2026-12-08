import { MAX_PCM_BYTES, VAD_FRAME_BYTES } from '../shared/contract'
import { segmentOverlap } from './voice-turn-api'

interface Events {
  frame?(pcm: ArrayBuffer): void
  start(): void
  segment(pcm: ArrayBuffer): void
  end(): void
}

const framesPerSegment = MAX_PCM_BYTES / VAD_FRAME_BYTES
const overlapFrames = segmentOverlap / VAD_FRAME_BYTES
const preRollFrames = 6

/**
 * 把 VAD 的逐帧结果聚合成一次发言。
 *
 * 连接词曲库的 raw Silero 判定在句间停顿时会立刻返回 silence；本类要求连续
 * `tailFrames` 个静音帧才结束这一轮，避免“嗯”“对”这类自然停顿被切成两轮。
 */
export class VoiceActivity {
  private frames: ArrayBuffer[] = []
  private speaking = false
  private positives = 0
  private newFrames = 0
  private silentFrames = 0
  private tailFrames = 1

  constructor(private readonly events: Events) {}

  setTailFrames(count: number) {
    this.tailFrames = Math.max(1, Math.round(count))
  }

  feed(frame: ArrayBuffer, speech: boolean, onsetFrames: number) {
    this.frames.push(frame)
    if (!this.speaking) {
      if (this.frames.length > preRollFrames) this.frames.shift()
      this.positives = speech ? this.positives + 1 : 0
      if (this.positives < onsetFrames) return
      this.speaking = true
      this.silentFrames = 0
      this.newFrames = this.frames.length
      this.events.start()
      if (this.events.frame) {
        for (const buffered of this.frames) this.events.frame(buffered)
        this.frames = []
      }
      return
    }
    if (this.events.frame) {
      this.events.frame(frame)
      this.frames = []
      if (speech) {
        this.silentFrames = 0
      } else if (++this.silentFrames >= this.tailFrames) {
        this.clear()
        this.events.end()
      }
      return
    }
    this.newFrames++
    if (speech) {
      this.silentFrames = 0
      if (this.frames.length === framesPerSegment) {
        this.emitSegment()
        this.frames = this.frames.slice(-overlapFrames)
        this.newFrames = 0
      }
      return
    }
    if (++this.silentFrames < this.tailFrames) return
    // Skip a tail made up of the previous segment's overlap and this silent frame.
    if (this.newFrames > 1) this.emitSegment()
    this.clear()
    this.events.end()
  }

  clear() {
    this.frames = []
    this.speaking = false
    this.newFrames = 0
    this.silentFrames = 0
    this.positives = 0
  }

  private emitSegment() {
    const pcm = new Uint8Array(this.frames.length * VAD_FRAME_BYTES)
    for (const [index, frame] of this.frames.entries()) pcm.set(new Uint8Array(frame), index * VAD_FRAME_BYTES)
    this.events.segment(pcm.buffer)
  }
}
