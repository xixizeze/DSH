import assert from 'node:assert/strict'
import { build } from 'esbuild'

const compiled = await build({ entryPoints: ['src/client/continuous-voice.ts'], bundle: true, write: false, format: 'esm' })
const { startContinuousVoice } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].contents).toString('base64'))
let mic, audioStopped = 0, audioStarted = 0, trackStopped = 0
const scheduled = []
const turnRequests = [], asrRequests = [], cancelRequests = [], errors = [], results = []
const track = { addEventListener() {}, stop() { trackStopped++ } }
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
  mediaDevices: { async getUserMedia() { return { getTracks: () => [track], getAudioTracks: () => [track] } } },
} })
globalThis.AudioWorkletNode = class {
  constructor() { mic = this; this.port = { onmessage: null, close() {} } }
  connect() {} disconnect() {} addEventListener() {}
}
globalThis.AudioContext = class {
  audioWorklet = { async addModule() {} }
  destination = {}
  currentTime = 0
  async resume() {} async close() {}
  createMediaStreamSource() { return { connect: (node) => node, disconnect() {} } }
  async decodeAudioData() { return { duration: 1 } }
  createBufferSource() {
    return { connect() {}, disconnect() {}, start(when = 0) { scheduled.push(when); audioStarted++ }, stop() { audioStopped++ }, onended: null }
  }
}
const encoder = new TextEncoder()
globalThis.fetch = async (path, options = {}) => {
  const url = new URL(path, 'http://localhost')
  if (url.pathname.endsWith('/listen')) {
    const speech = options.method !== 'DELETE' && new Int16Array(options.body)[0] !== 0
    return Response.json({ speech })
  }
  if (url.pathname.endsWith('/stream-asr')) {
    if (options.method === 'DELETE') return Response.json({})
    asrRequests.push({ id: url.searchParams.get('session'), sequence: Number(url.searchParams.get('sequence')), final: url.searchParams.get('final') === '1' })
    return Response.json({ transcript: '测试语音' })
  }
  if (url.pathname.endsWith('/cancel-turn')) {
    cancelRequests.push(url.searchParams.get('turnId'))
    return Response.json({})
  }
  if (url.pathname.endsWith('/turn')) {
    assert.equal(url.searchParams.get('projectId'), 'bound-project')
    const state = { id: url.searchParams.get('turnId'), draft: url.searchParams.get('draft') === '1', signal: options.signal }
    turnRequests.push(state)
    return new Response(new ReadableStream({
      start(controller) {
        state.output = controller
        if (!state.draft) controller.enqueue(encoder.encode(JSON.stringify({ type: 'work', detail: '读取文件' }) + '\n'))
        controller.enqueue(encoder.encode(JSON.stringify({ type: 'text', delta: '回答。' }) + '\n'))
        if (!state.draft) {
          // Two queued chunks: only the first may start before barge-in.
          controller.enqueue(encoder.encode((JSON.stringify({ type: 'audio', audio: 'AAAA' }) + '\n').repeat(2)))
        }
        options.signal.addEventListener('abort', () => controller.error(options.signal.reason), { once: true })
      },
    }))
  }
  throw new Error('Unexpected route ' + path)
}
const controller = new AbortController()
let phase = ''
const progress = []
await startContinuousVoice({
  provider: 'test', model: 'test', speech: { asr: 'local', tts: 'local', localVoice: 48, cloudVoice: 'stella', endpoint: 'short' },
  projectId: 'bound-project', progress: detail => progress.push(detail),
  interrupt: true, getReasoningEffort() {}, phase(value) { phase = value },
  result(value) { results.push(value) }, error(error) { errors.push(error) }, disconnected(error) { errors.push(error) },
}, controller.signal)
const tick = () => new Promise(setImmediate)
async function feed(speaking, count) {
  for (let i = 0; i < count; i++) {
    const samples = new Int16Array(1536)
    if (speaking) samples.fill(2000)
    mic.port.onmessage({ data: samples.buffer })
    await tick()
  }
}
// Avoid the startup echo guard based on performance.now().
await new Promise((resolve) => setTimeout(resolve, 250))
try {
  await feed(true, 8)
  assert.equal(phase, 'recording')
  assert.ok(asrRequests.length > 0, 'Audio must reach online ASR before end-of-speech')
  assert.equal(asrRequests.some((r) => r.final), false)
  assert.equal(results.at(-1).transcript, '测试语音')
  await new Promise((resolve) => setTimeout(resolve, 380))
  assert.equal(turnRequests.length, 1, 'Stable partial should start speculative LLM')
  assert.equal(turnRequests[0].draft, true)
  await feed(false, 2)
  // 停顿后先进入合并窗口；窗口结束才取消草稿并提交最终回答。
  await new Promise((resolve) => setTimeout(resolve, 1400))
  for (let i = 0; i < 50 && audioStarted === 0; i++) await tick()
  assert.equal(turnRequests[0].signal.aborted, true, 'Endpoint must cancel obsolete draft')
  assert.equal(asrRequests.at(-1).final, true)
  assert.equal(phase, 'speaking')
  assert.deepEqual(progress, ['读取文件'])
  assert.equal(audioStarted, 2)
  assert.deepEqual(scheduled, [0, 1], 'Audio chunks should be scheduled without decode gaps')
  const old = turnRequests.at(-1)
  const oldId = asrRequests[0].id
  await feed(true, 4)
  await tick()
  assert.equal(old.signal.aborted, true, 'Barge-in must abort LLM response transport')
  assert.ok(cancelRequests.includes(old.id))
  assert.equal(audioStopped, 2, 'Barge-in must stop active audio immediately')
  assert.equal(audioStarted, 2, 'No additional old audio may be scheduled after cancellation')
  assert.equal(phase, 'recording')
  const next = asrRequests.find((r) => r.id !== oldId)
  assert.ok(next, 'New audio must start a new online recognition session')
  assert.equal(next.sequence, 0)
  assert.deepEqual(errors, [])
} finally {
  controller.abort()
}
assert.equal(trackStopped, 1)
console.log('Continuous scheduler passed: live ASR, speculative LLM, endpoint, barge-in, queued-audio discard and microphone cleanup.')
