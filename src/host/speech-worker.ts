import { createRequire, Module } from 'node:module'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { SAMPLE_RATE, VAD_FRAME_SAMPLES } from '../shared/contract'
import files from './model-files.json'
import { encodeWav } from './wave'
import type { SpeechRequest, SpeechResult } from './speech-process'

interface Wave {
  samples: Float32Array
  sampleRate: number
}

interface RecognitionStream {
  acceptWaveform(wave: Wave): void
}

interface Recognizer {
  createStream(): RecognitionStream
  decode(stream: RecognitionStream): void
  getResult(stream: RecognitionStream): { text: string }
}

interface OnlineStream extends RecognitionStream { inputFinished(): void }
interface OnlineRecognizer extends Recognizer {
  createStream(): OnlineStream
  isReady(stream: OnlineStream): boolean
}

interface Vad {
  acceptWaveform(samples: Float32Array): void
  isDetected(): boolean
  isEmpty(): boolean
  pop(): void
  flush(): void
}

interface Synthesizer {
  generate(options: { text: string; generationConfig: object }): Wave
}

const root = process.argv[2]
const cuda = process.argv[3]
const provider = cuda ? 'cuda' : 'cpu'
const require = createRequire(import.meta.url)
if (cuda) {
  // Load the matching Sherpa addon beside the CUDA-enabled ORT DLLs in this child.
  const addonPath = createRequire(require.resolve('sherpa-onnx-node')).resolve('./addon.js')
  const addon = new Module(addonPath)
  addon.filename = addonPath
  addon.exports = require(join(cuda, 'sherpa-onnx.node'))
  addon.loaded = true
  require.cache[addonPath] = addon
}
const sherpa = require('sherpa-onnx-node') as {
  Vad: new (config: object, bufferSizeInSeconds: number) => Vad
  OnlineRecognizer: new (config: object) => OnlineRecognizer
  OfflineRecognizer: new (config: object) => Recognizer
  OfflineTts: new (config: object) => Synthesizer
  GenerationConfig: new (config: object) => object
}

const asr = join(root, files.asr.folder)
const tts = join(root, files.tts.folder)
const vadBufferFrames = Math.ceil(8 * SAMPLE_RATE / VAD_FRAME_SAMPLES)
let speakingFrames = 0
let detector: Vad | undefined
let recognizer: Recognizer | undefined
let synthesizer: Synthesizer | undefined

process.on('disconnect', () => process.exit(0))
process.on('message', (request: SpeechRequest) => {
  let result: SpeechResult
  try {
    switch (request.operation) {
      case 'vad':
        result = { value: detectVoice(request.audio) }
        break
      case 'online-asr':
        result = { value: transcribeOnline(request.audio, request.reset, request.final) }
        break
      case 'asr':
        result = { value: transcribe(request.audio) }
        break
      case 'tts':
        result = { value: speak(request.text, request.voice) }
        break
    }
  } catch (error) {
    result = { error: error instanceof Error ? error.message : '语音推理失败。' }
  }
  process.send?.(result)
})

function decodePcm(audio: string): Float32Array {
  const pcm = Buffer.from(audio, 'base64')
  const samples = new Float32Array(pcm.length / 2)
  for (let i = 0; i < samples.length; i++) samples[i] = pcm.readInt16LE(i * 2) / 32768
  return samples
}

function detectVoice(audio: string): string {
  detector ??= new sherpa.Vad({
    sileroVad: {
      model: fileURLToPath(new URL('../assets/silero_vad.onnx', import.meta.url)),
      threshold: 0.53,
      windowSize: 512,
      minSpeechDuration: 0.16,
      minSilenceDuration: 0.3,
      maxSpeechDuration: 20,
    },
    sampleRate: SAMPLE_RATE,
    numThreads: 1,
    provider: 'cpu',
  }, 24)
  detector.acceptWaveform(decodePcm(audio))
  const detected = detector.isDetected()
  speakingFrames = detected ? speakingFrames + 1 : 0
  // Release buffered PCM periodically without resetting the model or ending the frontend turn.
  if (speakingFrames >= vadBufferFrames) {
    detector.flush()
    speakingFrames = 0
  }
  while (!detector.isEmpty()) detector.pop()
  return detected ? 'speech' : 'silence'
}

function transcribe(audio: string): string {
  const samples = decodePcm(audio)
  const squared = samples.reduce((sum, sample) => sum + sample * sample, 0)
  if (Math.sqrt(squared / samples.length) < 0.002) return ''

  recognizer ??= new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
    modelConfig: {
      senseVoice: { model: cuda ? join(cuda, 'asr.onnx') : join(asr, 'model.int8.onnx'), useInverseTextNormalization: 1 },
      tokens: join(asr, 'tokens.txt'),
      numThreads: 2,
      provider,
    },
  })
  const stream = recognizer.createStream()
  stream.acceptWaveform({ samples, sampleRate: SAMPLE_RATE })
  recognizer.decode(stream)
  return recognizer.getResult(stream).text.trim()
}

function speak(text: string, voice: number): string {
  const dictionaries = ['lexicon-us-en.txt', 'lexicon-zh.txt'].map((name) => join(tts, name))
  const ruleFsts = ['date-zh.fst', 'phone-zh.fst', 'number-zh.fst']
    .map((name) => join(tts, name)).filter(existsSync).join(',')
  synthesizer ??= new sherpa.OfflineTts({
    model: {
      kokoro: {
        model: cuda ? join(cuda, 'tts.onnx') : join(tts, 'model.int8.onnx'),
        voices: join(tts, 'voices.bin'),
        tokens: join(tts, 'tokens.txt'),
        lexicon: dictionaries.join(','),
      },
      numThreads: 2,
      provider,
    },
    ruleFsts,
    maxNumSentences: 1,
  })

  const audio = synthesizer.generate({
    text,
    generationConfig: new sherpa.GenerationConfig({ sid: voice, speed: 1, silenceScale: 0.35 }),
  })
  if (!audio.samples.length || audio.samples.length > audio.sampleRate * 90) {
    throw new Error('语音合成输出为空或过长。')
  }
  const pcm = Buffer.alloc(audio.samples.length * 2)
  for (let i = 0; i < audio.samples.length; i++) {
    const sample = Math.round(Math.max(-1, Math.min(1, audio.samples[i])) * 32767)
    pcm.writeInt16LE(sample, i * 2)
  }
  return encodeWav(pcm, audio.sampleRate).toString('base64')
}

const weights = files.onlineAsr.required.map(name => cuda ? name.replace('.int8.', '.') : name)
let onlineRecognizer: OnlineRecognizer | undefined
let onlineStream: OnlineStream | undefined
function transcribeOnline(audio: string, reset: boolean, final: boolean): string {
  const folder = join(root, files.onlineAsr.folder)
  onlineRecognizer ??= new sherpa.OnlineRecognizer({
    featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
    modelConfig: {
      transducer: {
        encoder: join(folder, weights[0]),
        decoder: join(folder, weights[1]),
        joiner: join(folder, weights[2]),
      },
      tokens: join(folder, 'tokens.txt'), numThreads: 2, provider, modelType: 'zipformer',
    },
    decodingMethod: 'greedy_search', enableEndpoint: false,
  })
  if (reset) onlineStream = onlineRecognizer.createStream()
  if (!onlineStream) throw new Error('Online stream has not been started')
  onlineStream.acceptWaveform({ samples: decodePcm(audio), sampleRate: SAMPLE_RATE })
  if (final) {
    // Flush the encoder's right context so the last syllable is not lost.
    onlineStream.acceptWaveform({ samples: new Float32Array(SAMPLE_RATE / 2), sampleRate: SAMPLE_RATE })
    onlineStream.inputFinished()
  }
  while (onlineRecognizer.isReady(onlineStream)) onlineRecognizer.decode(onlineStream)
  const text = onlineRecognizer.getResult(onlineStream).text.trim()
  if (final) onlineStream = undefined
  return text
}
