import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { VAD_FRAME_BYTES, type StreamTiming } from '../shared/contract'
import files from './model-files.json'
import { speechModelRoot, type CudaWorker, type SpeechCuda } from './speech-cuda'
import { SpeechProcess } from './speech-process'

const root = speechModelRoot()
const folder = join(root, files.onlineAsr.folder)
const cache = join(root, 'zipformer-benchmark-v1.json')
const choose = (cpuMs: number, cudaMs: number): StreamTiming =>
  ({ cpuMs, cudaMs, selected: cudaMs < cpuMs * 0.9 ? 'cuda' : 'cpu' })

export class StreamingDevice {
  private saved?: { uuid: string; timing: StreamTiming }
  private loaded = readFile(cache, 'utf8').then(text => {
    const { uuid, cpuMs, cudaMs } = JSON.parse(text)
    if (typeof uuid === 'string' && Number.isSafeInteger(cpuMs) && cpuMs > 0 && Number.isSafeInteger(cudaMs) && cudaMs > 0)
      this.saved = { uuid, timing: choose(cpuMs, cudaMs) }
  }).catch(() => {}) // No calibration yet.
  testing = false

  constructor(private acceleration: SpeechCuda) {}

  private async compatible() {
    if (!files.onlineAsr.required.every(name => existsSync(join(folder, name.replace('.int8.', '.'))))) return
    return this.acceleration.worker()
  }

  async timing() {
    await this.loaded
    if (this.saved && this.saved.uuid === (await this.compatible())?.gpu.uuid) return this.saved.timing
  }

  async device() {
    await this.loaded
    if (this.saved?.timing.selected !== 'cuda') return
    const gpu = await this.compatible()
    if (gpu?.gpu.uuid === this.saved.uuid) return gpu
  }

  async benchmark(signal: AbortSignal) {
    if (this.testing) throw new Error('测速正在进行。')
    this.testing = true
    try {
      await this.loaded
      const gpu = await this.compatible()
      if (!gpu) throw new Error('请检查 CUDA 组件和完整的 Zipformer 模型。')
      const wav = await readFile(join(folder, 'test_wavs', '0.wav'))
      // Only use the known 16 kHz mono PCM fixture from the model archive.
      if (createHash('sha256').update(wav).digest('hex') !== '7d93384ca14702cc584a7a33fe2fed92e89e708549161cb12ea38c916882103b')
        throw new Error('模型测试音频校验失败。')
      const pcm = wav.subarray(wav.indexOf('data') + 8)
      const cpu = await measure(pcm, signal)
      const cuda = await measure(pcm, signal, gpu)
      if (cpu.text !== cuda.text) throw new Error('两种设备的样本转写不一致，保留原配置。')
      const timing = choose(cpu.ms, cuda.ms)
      signal.throwIfAborted()
      await writeFile(cache, JSON.stringify({ uuid: gpu.gpu.uuid, ...timing }))
      this.saved = { uuid: gpu.gpu.uuid, timing }
    } finally {
      this.testing = false
    }
  }
}

async function measure(pcm: Buffer, signal: AbortSignal, gpu?: CudaWorker) {
  const worker = new SpeechProcess()
  const times: number[] = []
  const step = 3 * VAD_FRAME_BYTES
  let text = ''
  try {
    for (let run = 0; run < 4; run++) {
      const start = performance.now()
      for (let i = 0; i < pcm.length; i += step) {
        text = await worker.runOnline(pcm.subarray(i, i + step), i === 0, i + step >= pcm.length, signal, gpu)
        if (worker.hardware().fallback) throw new Error('CUDA 测速失败，未采用回退后的计时。')
      }
      if (!text) throw new Error('测试音频未识别出文字。')
      if (run) times.push(Math.round(performance.now() - start))
    }
    return { ms: times.sort((a, b) => a - b)[1], text }
  } finally {
    worker.stop()
  }
}
