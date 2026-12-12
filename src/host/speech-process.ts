import { nodeExecutable } from './node-runtime'
import { fork, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import files from './model-files.json'
import { speechModelRoot, type CudaWorker, type SpeechCuda } from './speech-cuda'
import { SAMPLE_RATE, type LocalSpeechDevice } from '../shared/contract'

export type SpeechRequest = { operation: 'online-asr'; audio: string; reset: boolean; final: boolean } | { operation: 'asr' | 'vad'; audio: string } | { operation: 'tts'; text: string; voice: number }
export type SpeechResult = { value: string } | { error: string }

const workerPath = fileURLToPath(new URL('./speech-worker.js', import.meta.url))

export class SpeechProcess {
  private child?: ChildProcess
  private cudaChild = false
  private nativeStderr = ''
  private cudaFailed = false
  private onlineCuda?: CudaWorker
  private replay?: Buffer[]
  private replayBytes = 0
  private lastDevice?: LocalSpeechDevice

  readonly root = speechModelRoot()

  constructor(private readonly acceleration?: SpeechCuda) {}

  hardware() {
    return { device: this.lastDevice, fallback: this.cudaFailed }
  }

  available(stage: keyof typeof files): boolean {
    const asset = files[stage]
    return asset.required.every((file) => existsSync(join(this.root, asset.folder, file)))
  }

  resetOnlineFallback() {
    this.cudaFailed = false
    this.lastDevice = undefined
  }

  // Pin the backend for an utterance. A new worker must replay from the start.
  async runOnline(pcm: Buffer, reset: boolean, final: boolean, signal: AbortSignal, gpu?: CudaWorker) {
    signal.throwIfAborted()
    if (reset) {
      this.onlineCuda = this.cudaFailed ? undefined : gpu
      this.replay = this.onlineCuda ? [] : undefined
      this.replayBytes = 0
    }
    const request = { operation: 'online-asr' as const, audio: pcm.toString('base64'), reset, final }
    if (this.onlineCuda) {
      this.replayBytes += pcm.length
      if (this.replayBytes > 60 * SAMPLE_RATE * 2) this.replay = undefined
      this.replay?.push(pcm)
      try {
        const value = await this.onGpu(request, signal, this.onlineCuda)
        this.lastDevice = 'cuda'
        if (final) this.replay = undefined
        return value
      } catch (error) {
        signal.throwIfAborted()
        const frames = this.replay
        if (!this.onlineCuda) throw error // Cancelled by the session owner.
        this.stop()
        this.cudaFailed = true
        if (!frames) throw error
        request.reset = true
        request.audio = Buffer.concat(frames).toString('base64')
      }
    }
    const value = await this.invoke(request, signal)
    this.lastDevice = 'cpu'
    return value
  }

  private async onGpu(request: SpeechRequest, signal: AbortSignal, cuda: CudaWorker) {
    const output = await this.invoke(request, AbortSignal.any([signal, AbortSignal.timeout(18_000)]), cuda)
    if (/Failed to enable CUDA|fallback to cpu|CUDA provider is disabled/i.test(this.nativeStderr)) {
      throw new Error('语音模型未启用 CUDA。')
    }
    return output
  }

  async run(request: Exclude<SpeechRequest, { operation: 'online-asr' }>, signal: AbortSignal): Promise<string> {
    signal.throwIfAborted()
    const cuda = request.operation !== 'vad' && !this.cudaFailed ? await this.acceleration?.worker() : undefined
    signal.throwIfAborted()
    if (cuda) {
      try {
        const output = await this.onGpu(request, signal, cuda)
        if (request.operation !== 'asr' || output) this.lastDevice = 'cuda'
        return output
      } catch {
        signal.throwIfAborted()
        this.cudaFailed = true
        this.stop()
      }
    }
    const output = await this.invoke(request, signal)
    if (request.operation === 'tts' || (request.operation === 'asr' && output)) this.lastDevice = 'cpu'
    return output
  }

  private async invoke(request: SpeechRequest, signal: AbortSignal, cuda?: CudaWorker): Promise<string> {
    signal.throwIfAborted()
    const child = this.child?.connected && this.cudaChild === !!cuda ? this.child : this.start(cuda)
    return await new Promise((resolve, reject) => {
      let settled = false
      const cleanup = () => {
        if (settled) return false
        settled = true
        signal.removeEventListener('abort', onAbort)
        child.off('message', onMessage)
        child.off('exit', onExit)
        child.off('error', onError)
        return true
      }
      const onError = (error: Error) => {
        if (!cleanup()) return
        if (this.child === child) this.stopChild()
        reject(error)
      }
      const onExit = () => onError(new Error('语音子进程已退出。'))
      const onAbort = () => onError(signal.reason)
      const onMessage = (message: SpeechResult) => {
        // Give native stderr written before the reply a turn to reach the parent.
        if (cuda) setImmediate(() => finish(message))
        else finish(message)
      }
      const finish = (message: SpeechResult) => {
        if (!cleanup()) return
        if ('error' in message) reject(new Error(message.error))
        else resolve(message.value)
      }

      child.once('message', onMessage)
      child.once('exit', onExit)
      child.once('error', onError)
      signal.addEventListener('abort', onAbort, { once: true })
      child.send(request, (error) => { if (error) onError(error) })
    })
  }

  stop(): void {
    this.onlineCuda = undefined
    this.replay = undefined
    this.stopChild()
  }

  private stopChild(): void {
    const child = this.child
    this.child = undefined
    this.cudaChild = false
    this.nativeStderr = ''
    child?.kill()
  }

  private nodeExecutable(): string {
    return nodeExecutable(this.root)
  }

  private start(cuda?: CudaWorker): ChildProcess {
    this.stopChild()
    const args = cuda ? [this.root, cuda.folder] : [this.root]
    const child = fork(workerPath, args, {
      execPath: this.nodeExecutable(),
      execArgv: [],
      serialization: 'json',
      stdio: ['ignore', 'ignore', cuda ? 'pipe' : 'ignore', 'ipc'],
      windowsHide: true,
      ...(cuda ? { env: { ...process.env, PATH: cuda.path, CUDA_VISIBLE_DEVICES: cuda.gpu.uuid } } : {}),
    })
    child.on('error', () => {
      if (this.child === child) this.stopChild()
    })
    this.child = child
    this.cudaChild = !!cuda
    child.stderr?.on('data', (chunk: Buffer) => {
      if (this.child === child) this.nativeStderr = (this.nativeStderr + chunk.toString()).slice(-8192)
    })
    return child
  }
}
