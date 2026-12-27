import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

// No native window, speech, screen or real model. The host reads and writes only a fresh workspace.
const bundle = await build({ entryPoints: ['src/host/voice-routes.ts'], platform: 'node', format: 'esm', bundle: true, write: false })
const root = await mkdtemp(join(tmpdir(), 'dsh-shared-chat-'))
process.env.DSH_HOME = root
process.env.DSH_VOICE_PET_AGENT_PATH = join(root, 'agent.json')
process.env.DSH_VOICE_PET_DATA_ROOT = join(root, 'workspace')
process.env.DSH_VOICE_PET_NO_AUTO_DISTILL = '1'
const probe = join(root, 'probe.mjs')
await writeFile(probe, bundle.outputFiles[0].contents)
const { createVoiceRoutes } = await import(pathToFileURL(probe))
const primary = { provider: 'test', model: 'main-model' }
const solo = { provider: 'test', model: 'private-model' }
const calls = [], windows = {}, observations = []
const gate = Promise.withResolvers()
const pendingMain = Promise.withResolvers(), pendingWindow = Promise.withResolvers()
const llm = {
  listProviders: () => [{ id: 'test' }], listModels: async () => [primary, solo].map(m => ({ id: m.model })),
  async *stream(req) {
    const messages = req.messages.map(m => m.content[0].text)
    const raw = messages.at(-1)
    const local = raw.startsWith('{') ? JSON.parse(raw) : undefined
    const input = local?.当前消息 ?? raw
    calls.push({ req, messages, input, local })
    if (input === 'Hold-321') await gate.promise // Deliberately ignore a late cancellation.
    if (input === 'Main-105') await pendingMain.promise
    if (input === 'Shared-106') await pendingWindow.promise
    yield { type: 'text-delta', text: '回答-' + input }
    yield { type: 'finish', reason: { kind: 'completed' } }
  },
}
function launch(emit, exit) {
  const events = []
  const win = {
    emit, events, closed: false,
    write(event) {
      assert.ok(!win.closed)
      if (!events.length) {
        assert.equal(event.type, 'state')
        windows[event.petId] = win
        queueMicrotask(() => emit({ type: 'ready' }))
      }
      events.push(structuredClone(event))
    },
    close() { win.closed = true; queueMicrotask(exit) },
    last(type) { return events.findLast(msg => msg.type === type) },
    get state() { return win.last('state') },
    show(open, chatKey = win.state.chatKey) { emit({ type: 'chat', open, chatKey }) },
    ask(text, chatKey = win.state.chatKey) { emit({ type: 'ask', text, chatKey }) },
  }
  return win
}
const start = (agents, runtime = {}) => createVoiceRoutes(llm, () => undefined, () => agents, runtime, launch, async mode => {
  observations.push(mode)
  return { app: '', background: [], idleSeconds: 0, blocked: true }
})
let host = start(), agentId
const server = createServer((req, res) => {
  const route = host.routes.find(r => r.path === req.url.split('?')[0])
  if (!route) return res.writeHead(404).end()
  return route.handler(req, res)
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://127.0.0.1:' + server.address().port + '/voice-pet/v1/'
async function request(path, data, params = {}, headers = {}) {
  const query = new URLSearchParams({ ...(agentId && { agentId }), ...params })
  const res = await fetch(base + path + '?' + query, {
    method: data ? 'POST' : 'GET', signal: AbortSignal.timeout(6000),
    headers: { 'X-Voice-Pet-Request': path, 'Content-Type': 'application/json', ...headers },
    body: data && JSON.stringify({ agentId, ...data }),
  })
  return { status: res.status, text: await res.text() }
}
async function json(path, data) {
  for (let i = 0; ; i++) {
    const { status, text } = await request(path, data)
    if (path === 'workspace' && status === 409 && i < 25) { await delay(40); continue }
    assert.equal(status, 200, text)
    return JSON.parse(text)
  }
}
const agent = () => json('agent')
const overview = data => json('desktop-pet', data)
const settings = (petId, patch) => overview({ action: 'settings', petId, ...patch })
const choose = () => overview({ action: 'chat-model', ...primary })
const turn = transcript => request('turn', { transcript }, {
  ...primary, asr: 'off', tts: 'off', stream: '1', turnId: randomUUID(),
})
async function say(text) {
  const result = await turn(text)
  assert.equal(result.status, 200, result.text)
  assert.equal(JSON.parse(result.text.trim().split('\n').at(-1)).result?.reply, '回答-' + text)
}
async function until(check, label) {
  for (let n = 0; n < 140; n++) {
    if (check()) return
    await delay(20)
  }
  assert.fail(label)
}
async function ask(win, text) {
  const before = win.last('reply')
  win.ask(text)
  await until(() => win.last('reply') !== before && !win.state.busy, 'No pet reply: ' + text)
  assert.equal(win.last('reply').text, '回答-' + text)
  return calls.at(-1)
}
async function history(win, lines) {
  await until(() => {
    const h = win.last('history')
    return h?.chatKey === win.state.chatKey && h.turns.length === lines.length
  }, 'No synchronized history: ' + lines)
  const turns = win.last('history').turns
  assert.deepEqual(turns.map(t => [t.transcript, t.reply]), lines.map(t => [t, '回答-' + t]))
  assert.ok(turns.every(t => Object.keys(t).every(k => ['transcript', 'reply', 'interrupted'].includes(k))))
}
async function stale(win, oldKey) {
  assert.notEqual(win.state.chatKey, oldKey)
  const before = calls.length
  win.show(true, oldKey)
  win.ask('Stale-432', oldKey)
  win.show(true)
  win.ask('Stale-765', oldKey)
  await delay(40)
  assert.equal(calls.length, before)
  assert.doesNotMatch(JSON.stringify(await agent()), /Stale-/)
}
const shared = /Main-|Shared-|Guest-/
const privateOnly = /Private-|Stale-|Duplicate-/

// A live native DSH session already has its own user and assistant events.
// Later pet exchanges must reach it as context without starting a native turn.
async function nativeChat() {
  const runs = [], live = new Map()
  const agents = {
    get: id => live.get(id),
    async create({ sessionId, setup, meta }) {
      const events = []
      let section
      await setup({ systemPrompt: { section: value => { section = value } }, tools: { register() {} } })
      const current = {
        status: 'idle', session: { header: { id: sessionId, cwd: meta.cwd }, snapshotEvents: () => [...events] },
        model: { select: route => assert.equal(route.model, primary.model) },
        followup(message) {
          const input = message.content[0].text
          runs.push({ sessionId, input, prompt: section.text() })
          const content = [{ type: 'text', text: '回答-' + input }]
          events.push({ type: 'user/message', data: message },
            { type: 'assistant/message', data: { message: { content } } },
            { type: 'turn/end', data: { reason: { kind: 'completed' } } })
        },
        async whenIdle() {}, cancel() {},
      }
      live.set(sessionId, current)
      return { agent: current, dispose: async () => { live.delete(sessionId) } }
    },
  }
  host.dispose()
  host = start(agents, { events: { on() {} },
    presets: () => ({ resolve: async () => ({ id: 'default' }), mount: async () => {} }) })
  await overview()
  agentId = (await json('workspace', { action: 'create-agent', name: '原生伙伴' })).activeId
  await choose()
  const { deepseek, penguin } = windows
  deepseek.show(true)
  penguin.show(true)
  const count = calls.length
  await say('Native-701')
  assert.equal(calls.length, count)
  await history(deepseek, ['Native-701'])
  const sharedCall = await ask(deepseek, 'Shared-702')
  assert.equal(sharedCall.req.tools, undefined)
  assert.deepEqual(sharedCall.messages, ['Native-701', '回答-Native-701', 'Shared-702'])
  const isolated = await ask(penguin, 'Private-703')
  assert.doesNotMatch(JSON.stringify(isolated.req), /Native-701|Shared-702/)
  assert.equal(runs.length, 1)
  await say('Native-704')
  assert.equal(calls.length, count + 2)
  assert.deepEqual(runs.map(r => r.input), ['Native-701', 'Native-704'])
  assert.equal(runs[0].sessionId, runs[1].sessionId)
  assert.match(runs[1].prompt, /Shared-702[\s\S]*回答-Shared-702/)
  assert.doesNotMatch(runs[1].prompt, privateOnly)
  assert.deepEqual((await agent()).turns.map(t => t.transcript), ['Native-701', 'Shared-702', 'Native-704'])
}

try {
  agentId = (await json('workspace')).activeId
  const firstId = agentId
  const initial = await overview()
  assert.ok(Object.values(initial.pets).every(pet => pet.sharedChat && !pet.enabled))
  assert.equal(typeof initial.chatVersion, 'string')
  assert.equal(initial.chatBusy, false)
  assert.deepEqual((await agent()).turns, [])
  assert.equal((await request('agent', undefined, {}, { 'X-Voice-Pet-Request': '' })).status, 415)
  assert.equal((await request('agent', undefined, {}, { Origin: 'https://example.org' })).status, 403)
  assert.equal((await request('desktop-pet', { action: 'settings', petId: 'cat', sharedChat: 'yes' })).status, 400)
  assert.equal((await request('desktop-pet', { action: 'chat-model', provider: 'unknown', model: 'test' })).status, 400)
  for (const petId of ['cat', 'deepseek', 'penguin']) await settings(petId, { enabled: true, ...solo })
  await settings('penguin', { sharedChat: false })
  await choose()
  const { cat, deepseek, penguin } = windows
  assert.ok(cat.state.sharedChat && deepseek.state.sharedChat && !penguin.state.sharedChat)
  assert.ok(cat.state.chatKey && cat.state.leader)
  assert.equal(cat.state.model, primary.model)
  assert.equal(penguin.state.model, solo.model)

  // A closed window must not receive transcripts even though its settings say "shared".
  const v0 = (await overview()).chatVersion
  await say('Main-101')
  cat.ask('Duplicate-folded')
  await delay(20)
  assert.equal(calls.length, 1)
  assert.notEqual((await overview()).chatVersion, v0)
  for (const win of Object.values(windows)) assert.doesNotMatch(JSON.stringify(win.events), shared)
  cat.show(true)
  await history(cat, ['Main-101'])
  const v1 = (await overview()).chatVersion
  const catCall = await ask(cat, 'Shared-102')
  assert.equal(catCall.req.model, primary.model)
  assert.equal(catCall.req.tools, undefined)
  assert.deepEqual(catCall.messages, ['Main-101', '回答-Main-101', 'Shared-102'])
  assert.notEqual((await overview()).chatVersion, v1)
  assert.deepEqual((await agent()).turns.map(t => t.petId), [undefined, 'cat'])
  await history(cat, ['Main-101', 'Shared-102'])
  assert.doesNotMatch(JSON.stringify(deepseek.events), shared)
  deepseek.show(true)
  await history(deepseek, ['Main-101', 'Shared-102'])
  assert.equal((await ask(deepseek, 'Shared-103')).req.tools, undefined)
  const lines = ['Main-101', 'Shared-102', 'Shared-103']
  await history(cat, lines)
  assert.deepEqual((await agent()).turns.map(t => t.petId), [undefined, 'cat', 'deepseek'])
  cat.show(false)
  const closedAt = cat.events.length
  await say('Main-104')
  assert.deepEqual(calls.at(-1).messages, [...lines.flatMap(t => [t, '回答-' + t]), 'Main-104'])
  lines.push('Main-104')
  await history(deepseek, lines)
  assert.doesNotMatch(JSON.stringify(cat.events.slice(closedAt)), shared)

  // Independent mode has its own model, JSON history and no workspace turns.
  penguin.show(true)
  const v2 = (await overview()).chatVersion
  const local = await ask(penguin, 'Private-510')
  assert.equal(local.req.model, solo.model)
  assert.deepEqual(local.local.最近聊天, [])
  assert.equal(local.messages.length, 1)
  const next = await ask(penguin, 'Private-511')
  assert.equal(next.local.最近聊天[0].question, 'Private-510')
  assert.doesNotMatch(JSON.stringify(next.req), shared)
  assert.doesNotMatch(JSON.stringify(penguin.events), shared)
  assert.doesNotMatch(JSON.stringify(deepseek.events), privateOnly)
  assert.equal((await overview()).chatVersion, v2)
  assert.deepEqual((await agent()).turns.map(t => t.transcript), lines)

  // A shared pet turn holds the main turn lock, even when another window submits.
  cat.show(true)
  await history(cat, lines)
  const before = calls.length
  cat.ask('Hold-321')
  await until(() => calls.length > before && cat.state.busy, 'No busy state')
  const pending = calls.at(-1)
  assert.equal((await overview()).chatBusy, true)
  deepseek.ask('Duplicate-1')
  assert.equal((await turn('Duplicate-2')).status, 409)
  assert.equal((await request('agent', { action: 'reset' })).status, 409)
  assert.equal((await request('workspace', { action: 'create-agent', name: '不应切换' })).status, 409)
  assert.equal(calls.length, before + 1)
  cat.emit({ type: 'cancel', chatKey: cat.state.chatKey })
  await until(() => pending.req.signal.aborted && !cat.state.busy, 'Cancellation did not release the turn')
  gate.resolve()
  await delay(30)
  assert.equal((await overview()).chatBusy, false)
  assert.doesNotMatch(JSON.stringify(cat.events), /回答-Hold-321/)
  assert.deepEqual((await agent()).turns.map(t => t.transcript), lines)

  const inFlight = turn('Main-105')
  await until(() => calls.at(-1)?.input === 'Main-105', 'No main turn')
  const during = calls.length
  cat.ask('Duplicate-3')
  assert.equal(cat.last('reply').retry, true)
  await delay(20)
  assert.equal(calls.length, during)
  pendingMain.resolve()
  assert.equal((await inFlight).status, 200)
  lines.push('Main-105')
  await history(cat, lines)
  cat.ask('Shared-106')
  await until(() => calls.at(-1)?.input === 'Shared-106', 'No pet turn')
  cat.show(false)
  const folded = cat.events.length
  pendingWindow.resolve()
  lines.push('Shared-106')
  await history(deepseek, lines)
  assert.doesNotMatch(JSON.stringify(cat.events.slice(folded)), shared)
  cat.show(true)
  await history(cat, lines)

  // Restart restores shared turns and per-pet isolation, never a window's private history.
  const saved = await readFile(join(root, 'desktop-pet.json'), 'utf8')
  assert.doesNotMatch(saved, shared)
  assert.doesNotMatch(saved, privateOnly)
  assert.doesNotMatch(await readFile(join(root, 'workspace', 'agents', firstId + '.json'), 'utf8'), privateOnly)
  host.dispose()
  assert.ok([cat, deepseek, penguin].every(win => win.closed))
  host = start()
  const restored = await overview()
  assert.equal(restored.pets.penguin.sharedChat, false)
  assert.ok(restored.pets.deepseek.sharedChat && restored.pets.cat.sharedChat)
  await choose()
  const restoredCat = windows.cat
  assert.notEqual(restoredCat, cat)
  assert.doesNotMatch(JSON.stringify(restoredCat.events), shared)
  assert.deepEqual((await agent()).turns.map(t => t.transcript), lines)
  restoredCat.show(true)
  await history(restoredCat, lines)
  windows.penguin.show(true)
  assert.deepEqual((await ask(windows.penguin, 'Private-512')).local.最近聊天, [])

  // Ignore messages crossing the pipe during a profile switch or conversation reset.
  const oldKey = restoredCat.state.chatKey
  agentId = (await json('workspace', { action: 'create-agent', name: '第二位伙伴' })).activeId
  assert.notEqual(agentId, firstId)
  assert.equal(restoredCat.last('history').chatKey, oldKey, 'Changed chat leaked history before resubscription')
  const old = await request('agent', undefined, { agentId: firstId })
  assert.ok(old.status >= 400 && old.status < 500)
  assert.doesNotMatch(old.text, shared)
  assert.equal((await request('agent', { action: 'reset', agentId: firstId })).status, 412)
  await stale(restoredCat, oldKey)
  assert.deepEqual((await agent()).turns, [])
  await choose()
  const guest = await ask(restoredCat, 'Guest-201')
  assert.deepEqual(guest.messages, ['Guest-201'])
  // A large main-window message is shortened only on the native display pipe.
  const long = 'Long-' + 'x'.repeat(8200) + '-tail'
  assert.equal((await turn(long)).status, 200)
  await until(() => restoredCat.last('history')?.turns.at(-1)?.transcript.startsWith('Long-'), 'No long preview')
  const preview = restoredCat.last('history')
  assert.ok(preview.turns.at(-1).transcript.length < long.length)
  assert.ok(JSON.stringify(preview).length < 131072)
  assert.equal((await agent()).turns.at(-1).transcript, long)
  const oldConversation = restoredCat.state.chatKey
  assert.deepEqual((await json('agent', { action: 'reset' })).turns, [])
  await stale(restoredCat, oldConversation)
  assert.deepEqual((await agent()).turns, [])
  agentId = (await json('workspace', { action: 'switch-agent', id: firstId })).activeId
  assert.deepEqual((await agent()).turns.map(t => t.transcript), lines)
  await nativeChat()
  assert.deepEqual(observations, [])
  console.log('Shared chat passed: bidirectional context, native session, window visibility, isolation, cancellation, restart, profile switch and reset.')
} finally {
  gate.resolve()
  pendingMain.resolve()
  pendingWindow.resolve()
  host.dispose()
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
  await rm(root, { recursive: true, force: true, maxRetries: 4 })
}
