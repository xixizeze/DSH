// 自动沉淀由定时器触发，会让命令断言的模型调用次数不稳定；测试里只验证显式命令。
process.env.DSH_VOICE_PET_NO_AUTO_DISTILL = '1'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { join, dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { homedir, tmpdir } from 'node:os'
import { build } from 'esbuild'

async function source(path) {
  const result = await build({ entryPoints: [path], bundle: true, write: false, platform: 'node', format: 'esm' })
  return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'))
}

const { StreamingSpeech } = await source('src/host/streaming-output.ts')
const phrases = []
const speech = new StreamingSpeech(async (text) => { phrases.push(text) })
await speech.push('你好，后面')
await new Promise(setImmediate)
assert.deepEqual(phrases, ['你好，'])
await speech.push('还有内容。最后一句')
await speech.finish()
assert.deepEqual(phrases, ['你好，', '后面还有内容。', '最后一句'])
const gate = Promise.withResolvers()
let entered = 0
const bounded = new StreamingSpeech(async () => { entered++; await gate.promise })
let finished = false
const pushing = bounded.push('一。二。三。四。').then(() => { finished = true })
await new Promise(setImmediate)
assert.equal(entered, 1)
assert.equal(finished, false, 'Synthesis queue must apply backpressure')
gate.resolve()
await pushing
await bounded.finish()
const failure = new StreamingSpeech(async () => { throw new Error('synthesis failed') })
await failure.push('测试。')
await assert.rejects(failure.finish(), /synthesis failed/)

const { VoiceActivity } = await source('src/client/voice-activity.ts')
const frames = []
let starts = 0, ends = 0
const activity = new VoiceActivity({ start() { starts++ }, frame(pcm) { frames.push(pcm) }, segment() { assert.fail() }, end() { ends++ } })
for (let n = 0; n < 20; n++) {
  const frame = new ArrayBuffer(3072)
  new DataView(frame).setUint32(0, n)
  activity.feed(frame, n >= 8 && n < 19, 2)
}
assert.equal(starts, 1)
assert.equal(ends, 1)
assert.deepEqual(frames.map((pcm) => new DataView(pcm).getUint32(0)), Array.from({ length: 16 }, (_, i) => i + 4))

const temp = await mkdtemp(join(tmpdir(), 'dsh-stream-test-'))
const priorAgentPath = process.env.DSH_VOICE_PET_AGENT_PATH
process.env.DSH_VOICE_PET_AGENT_PATH = join(temp, 'agent.json')
const host = await import('../dist/host.js')
const routes = new Map()
let dispose
const nativeFetch = globalThis.fetch
const release = Promise.withResolvers()
let generatedAll = false
let calls = 0
let cancelled = false
const requests = []
const key = 'sk-test-streaming'
globalThis.fetch = async (url, options) => {
  if (!String(url).startsWith('https://api.deepseek.com/')) return nativeFetch(url, options)
  assert.ok(String(url).endsWith('/tts'))
  options.signal.throwIfAborted()
  return new Response(new Uint8Array(4800), { headers: { 'Content-Type': 'audio/pcm' } })
}
host.apply({
  effect(start) { dispose = start() },
  webServer: { register({ path, handler }) { routes.set(path, handler); return () => routes.delete(path) } },
  get: () => ({ async resolve() { return { value: key } }, async describe() { return { configured: true, writable: true } } }),
  llm: {
    listProviders: () => [{ id: 'test' }], listModels: async () => [{ id: 'test' }],
    async *stream({ messages, signal, system }) {
      calls++
      requests.push({ messages: structuredClone(messages), system })
      const prompt = messages.at(-1).content[0].text
      if (prompt === '今天吃什么') {
        yield { type: 'text-delta', text: '今天吃' }
        await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
        signal.throwIfAborted()
      }
      if (prompt === '尚未出字的问题') {
        await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
        signal.throwIfAborted()
      }
      if (prompt === 'interrupt') {
        yield { type: 'text-delta', text: '即将取消。' }
        await new Promise((resolve) => signal.addEventListener('abort', () => { cancelled = true; resolve() }, { once: true }))
        signal.throwIfAborted()
      }
      yield { type: 'text-delta', text: '第一句。' }
      if (prompt === 'stream') await release.promise
      yield { type: 'text-delta', text: '第二句。' }
      generatedAll = true
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  },
})
const server = createServer((req, res) => {
  const handler = routes.get(req.url.split('?')[0])
  if (handler) void handler(req, res)
  else res.writeHead(404).end()
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://127.0.0.1:' + server.address().port
const send = (text, extra = '', tts = 'deepseek') => fetch(base + '/voice-pet/v1/turn?provider=test&model=test&tts=' + tts + '&stream=1' + extra, {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Voice-Pet-Request': 'turn' },
  body: JSON.stringify({ transcript: text }), signal: AbortSignal.timeout(10_000),
})
async function* events(response) {
  assert.equal(response.status, 200, await (response.status !== 200 ? response.text() : ''))
  let text = ''
  const decoder = new TextDecoder()
  for await (const chunk of response.body) {
    text += decoder.decode(chunk, { stream: true })
    let newline
    while ((newline = text.indexOf('\n')) >= 0) {
      yield JSON.parse(text.slice(0, newline)); text = text.slice(newline + 1)
    }
  }
}
try {
  const stream = events(await send('stream'))
  assert.equal((await stream.next()).value.type, 'text')
  const audio = (await stream.next()).value
  assert.equal(audio.type, 'audio')
  assert.equal(generatedAll, false, 'First audio must arrive before LLM completion')
  const busySwitch = await fetch(base + '/voice-pet/v1/workspace', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Voice-Pet-Request': 'workspace' },
    body: JSON.stringify({ action: 'create-agent', name: 'Cannot switch mid-turn' }),
  })
  assert.equal(busySwitch.status, 409)
  assert.equal(Buffer.from(audio.audio, 'base64').toString('ascii', 0, 4), 'RIFF')
  release.resolve()
  const rest = []
  for await (const event of stream) rest.push(event)
  assert.equal(rest.at(-1).type, 'done')
  assert.equal(rest.at(-1).result.reply, '第一句。第二句。')
  assert.equal(rest.at(-1).result.turns.length, 1)

  const draft = []
  for await (const event of events(await send('draft', '&draft=1'))) draft.push(event)
  assert.equal(draft.some((event) => event.type === 'audio'), false)
  assert.equal(draft.at(-1).result.turns, undefined)
  const before = calls
  const reused = []
  for await (const event of events(await send('draft'))) reused.push(event)
  assert.equal(calls, before, 'Matching completed speculative reply should be reused')
  assert.equal(reused.at(-1).result.turns.length, 2)

  const interrupt = events(await send('interrupt', '&turnId=test-cancel'))
  assert.equal((await interrupt.next()).value.type, 'text')
  await fetch(base + '/voice-pet/v1/cancel-turn?turnId=test-cancel', {
    method: 'POST', headers: { 'X-Voice-Pet-Request': 'cancel-turn' },
  })
  // Cancellation preserves the user question and marks generated text as interrupted.
  try { for await (const _ of interrupt) {} } catch {}
  assert.equal(cancelled, true)
  const catalog = await (await fetch(base + '/voice-pet/v1/models')).json()
  assert.equal(catalog.agent.turns.length, 3)
  assert.equal(catalog.agent.turns.at(-1).transcript, 'interrupt')
  assert.equal(catalog.agent.turns.at(-1).reply, '即将取消。')
  assert.equal(catalog.agent.turns.at(-1).interrupted, true)

  const cancel = async (id) => {
    const response = await fetch(base + '/voice-pet/v1/cancel-turn?turnId=' + id, {
      method: 'POST', headers: { 'X-Voice-Pet-Request': 'cancel-turn' },
    })
    return response.json()
  }
  const collect = async (text, suffix = '') => {
    const output = []
    for await (const event of events(await send(text, suffix))) output.push(event)
    return output
  }
  const reset = async () => {
    const response = await fetch(base + '/voice-pet/v1/agent', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Voice-Pet-Request': 'agent' },
      body: JSON.stringify({ action: 'reset' }),
    })
    assert.equal(response.status, 200)
  }
  await reset()
  const food = events(await send('今天吃什么', '&turnId=food'))
  assert.equal((await food.next()).value.delta, '今天吃')
  assert.equal((await cancel('food')).cancelled, true)
  for await (const _ of food) {}
  // The pause command must see the original question and partial generation.
  await collect('你先不要回答', '&turnId=pause')
  const pausedPrompt = requests.at(-1)
  assert.equal(pausedPrompt.messages[0].content[0].text, '今天吃什么')
  assert.match(pausedPrompt.messages[1].content[0].text, /中断.*\n今天吃/s)
  assert.match(pausedPrompt.system, /继续回答/)
  const resumed = await collect('继续回答', '&turnId=resume')
  const context = requests.at(-1).messages
  assert.deepEqual(context.filter((m) => m.role === 'user').map((m) => m.content[0].text),
    ['今天吃什么', '你先不要回答', '继续回答'])
  assert.equal(resumed.at(-1).result.turns.length, 3)
  assert.equal(resumed.at(-1).result.turns[0].interrupted, true)
  // Playback may be cancelled after the server already emitted done.
  assert.equal((await cancel('resume')).cancelled, true)
  assert.equal((await cancel('resume')).cancelled, true)
  const afterPlayback = await (await fetch(base + '/voice-pet/v1/models')).json()
  assert.equal(afterPlayback.agent.turns.length, 3, 'Repeated cancellation must not duplicate history')
  assert.equal(afterPlayback.agent.turns.at(-1).interrupted, true)

  // A cancelled hypothesis is not confirmed user speech and must stay out of history.
  const speculative = events(await send('今天吃什么', '&turnId=speculative&draft=1'))
  await speculative.next()
  await cancel('speculative')
  for await (const _ of speculative) {}
  assert.equal((await (await fetch(base + '/voice-pet/v1/models')).json()).agent.turns.length, 3)

  // Disconnect before the first token must preserve a confirmed user question too.
  const disconnected = await send('尚未出字的问题', '&turnId=disconnect')
  await disconnected.body.cancel()
  for (let n = 0; n < 30; n++) {
    const state = await (await fetch(base + '/voice-pet/v1/models')).json()
    if (state.agent.turns.at(-1)?.transcript === '尚未出字的问题') break
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  const saved = (await (await fetch(base + '/voice-pet/v1/models')).json()).agent.turns.at(-1)
  assert.equal(saved.transcript, '尚未出字的问题')
  assert.equal(saved.reply, '')
  assert.equal(saved.interrupted, true)
  await collect('新问题：明天天气如何')
  assert.equal(requests.at(-1).messages.at(-1).content[0].text, '新问题：明天天气如何')
  await reset()
  assert.equal((await cancel('resume')).cancelled, false, 'Reset must discard old turn IDs')
  await collect('开启新话题')
  assert.equal(requests.at(-1).messages.length, 1, 'Reset must remove interrupted context')
  console.log('Interruption context passed: original question → pause → resume, late playback cancel, draft isolation, disconnect and reset.')
  const workspaceUrl = base + '/voice-pet/v1/workspace'
  const workspaceBefore = await (await fetch(workspaceUrl)).json()
  const oldAgentId = workspaceBefore.activeId
  const createAgent = await fetch(workspaceUrl, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Voice-Pet-Request': 'workspace' },
    body: JSON.stringify({ action: 'create-agent', name: '独立 B', agentId: oldAgentId }),
  })
  assert.equal(createAgent.status, 200)
  const independent = await createAgent.json()
  assert.notEqual(independent.activeId, oldAgentId)
  const beforeStale = calls
  assert.equal((await send('过期 A 请求', '&agentId=' + oldAgentId)).status, 412)
  assert.equal(calls, beforeStale)
  await collect('B 的问题', '&agentId=' + independent.activeId)
  assert.equal(requests.at(-1).messages.length, 1, 'Agent B must not receive Agent A conversation')
  assert.equal(requests.at(-1).messages[0].content[0].text, 'B 的问题')
  const callsBeforeCommands = calls
  await collect('\u538B\u7F29\u4E0A\u4E0B\u6587', '&agentId=' + independent.activeId)
  assert.equal(calls, callsBeforeCommands, 'Compression must not call the model')
  await collect('\u6C89\u6DC0\u8BB0\u5FC6', '&agentId=' + independent.activeId)
  for (let i = 0; i < 100 && calls === callsBeforeCommands; i++) await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(calls, callsBeforeCommands + 1, 'Explicit memory distillation runs one background model call')
  const forbiddenWorkspace = await fetch(workspaceUrl, { method: 'POST', headers: { Origin: 'https://example.org' } })
  assert.equal(forbiddenWorkspace.status, 403)
  assert.equal((await fetch(workspaceUrl, { method: 'POST' })).status, 415)
  console.log('Workspace HTTP passed: busy/stale-agent protection, context isolation and local voice maintenance commands.')

  if (process.argv.includes('--speech')) {
    assert.equal(catalog.speech.streamingAsr, true, 'Install online ASR before native test')
    const files = JSON.parse(await readFile('src/host/model-files.json', 'utf8'))
    const root = process.env.DSH_VOICE_PET_MODELS || join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'dsh-voice-pet', 'models')
    const wav = await readFile(join(root, files.onlineAsr.folder, 'test_wavs', '0.wav'))
    let pcm
    for (let i = 12; i + 8 <= wav.length;) {
      const n = wav.readUInt32LE(i + 4)
      if (wav.toString('ascii', i, i + 4) === 'data') { pcm = wav.subarray(i + 8, i + 8 + n); break }
      i += 8 + n + (n % 2)
    }
    assert.ok(pcm)
    if (process.argv.includes('--benchmark')) {
      const result = await fetch(base + '/voice-pet/v1/acceleration?test=zipformer', {
        method: 'POST', headers: { 'X-Voice-Pet-Request': 'accelerator' },
      })
      const status = await result.json()
      assert.equal(result.status, 200, JSON.stringify(status))
      const { cpuMs, cudaMs, selected } = status.timing
      assert.ok(cpuMs > 0 && cudaMs > 0)
      assert.equal(selected, cudaMs < cpuMs * 0.9 ? 'cuda' : 'cpu')
      console.log('Zipformer measurements', status.timing)
    }
    const session = '11111111-1111-1111-1111-111111111111'
    const listen = base + '/voice-pet/v1/listen?session=' + session + '&asr=local'
    const headers = { 'X-Voice-Pet-Request': 'listen', 'Content-Type': 'application/octet-stream' }
    const prewarm = await fetch(listen, { method: 'POST', headers, body: Buffer.alloc(3072) })
    assert.equal(prewarm.status, 200)
    assert.equal((await prewarm.json()).speech, false)
    let partialBeforeEnd = false, previous = '', sequence = 0
    for (let offset = 0; offset < pcm.length; offset += 9216) {
      const final = offset + 9216 >= pcm.length
      const response = await fetch(base + `/voice-pet/v1/stream-asr?session=${session}&sequence=${sequence++}&final=${final ? 1 : 0}`, {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Voice-Pet-Request': 'stream-asr' },
        body: pcm.subarray(offset, offset + 9216), signal: AbortSignal.timeout(25_000),
      })
      const result = await response.json()
      assert.equal(response.status, 200, JSON.stringify(result))
      if (result.transcript && !final) partialBeforeEnd = true
      previous = result.transcript
    }
    assert.equal((await fetch(listen, { method: 'DELETE', headers })).status, 200)
    assert.equal(partialBeforeEnd, true, 'Native ASR must produce text before audio ends')
    assert.ok(previous.length > 0)
    const devices = await (await fetch(base + '/voice-pet/v1/acceleration')).json()
    assert.equal(devices.online, devices.timing?.selected ?? 'cpu')
    console.log('Online backend', devices.online)
    console.log('Native online ASR partial/final passed: ' + previous)
    if (process.argv.includes('--benchmark')) {
      // Drop only the test worker midway. CPU recovery must include the first half.
      const probe = join(resolve('dist'), 'stream-probe-' + process.pid + '.mjs')
      await build({
        stdin: { contents: "export { SpeechProcess } from './src/host/speech-process'; export { SpeechCuda } from './src/host/speech-cuda'", resolveDir: resolve('.') },
        platform: 'node', bundle: true, format: 'esm', outfile: probe,
      })
      try {
        const { SpeechProcess, SpeechCuda } = await import(pathToFileURL(probe).href)
        const worker = new SpeechProcess()
        const gpu = await new SpeechCuda().worker()
        const signal = AbortSignal.timeout(30000)
        try {
          await worker.runOnline(pcm.subarray(0, 147456), true, false, signal, gpu)
          assert.equal(worker.hardware().device, 'cuda')
          worker.stopChild()
          const recovered = await worker.runOnline(pcm.subarray(147456), false, true, signal)
          assert.deepEqual(worker.hardware(), { device: 'cpu', fallback: true })
          assert.equal(recovered, previous)
          console.log('Native Zipformer CUDA interruption and CPU replay passed.')
        } finally { worker.stop() }
      } finally { await rm(probe, { force: true }) }
    }
    const local = []
    for await (const event of events(await send('native-tts', '', 'local'))) local.push(event)
    const audioChunks = local.filter((event) => event.type === 'audio')
    assert.equal(audioChunks.length, 2)
    for (const { audio } of audioChunks) {
      const wave = Buffer.from(audio, 'base64')
      assert.equal(wave.toString('ascii', 0, 4), 'RIFF')
      assert.ok(wave.length > 1000)
    }
    assert.equal(local.at(-1).type, 'done')
    console.log('Native Kokoro streaming passed: two independently generated WAV phrases.')
  }
  console.log('Streaming checks passed: early audio, token deltas, bounded synthesis, pre-roll, draft reuse, cancellation and history isolation.')
} finally {
  release.resolve()
  dispose?.()
  globalThis.fetch = nativeFetch
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
  if (priorAgentPath === undefined) delete process.env.DSH_VOICE_PET_AGENT_PATH
  else process.env.DSH_VOICE_PET_AGENT_PATH = priorAgentPath
  assert.equal(dirname(temp), resolve(tmpdir()))
  await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}
