import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

// Real local HTTP routes in a private workspace. Inject all windows, observations and model replies.
const bundle = await build({ entryPoints: ['src/host/voice-routes.ts'], platform: 'node', format: 'esm', bundle: true, write: false })
const root = await mkdtemp(join(tmpdir(), 'dsh-scene-'))
process.env.DSH_HOME = root
process.env.DSH_VOICE_PET_AGENT_PATH = join(root, 'agent.json')
process.env.DSH_VOICE_PET_DATA_ROOT = join(root, 'workspace')
process.env.DSH_VOICE_PET_NO_AUTO_DISTILL = '1'
const probe = join(root, 'scene-test.mjs')
await writeFile(probe, bundle.outputFiles[0].contents)
const { createVoiceRoutes } = await import(pathToFileURL(probe))

const primary = { provider: 'test', model: 'first' }
const calls = [], reads = [], windows = {}
const privateText = /OnlyScreen-\d+|OnlyAnswer-\d+/
const rawNames = /matlab|winword|OnlyBackground/i
const privateGoals = /OnlyGoal-94|写会议摘要/
const widgetRead = '帮我看看电脑屏幕，我在干什么？'
const mainRead = '看看屏幕我在干什么'
const follow = '刚才屏幕里的错误是什么'
const next = '那下一步呢'
let app = 'matlab', agentId
const llm = {
  listProviders: () => [{ id: 'test' }, { id: 'other' }],
  listModels: async () => [{ id: 'first' }, { id: 'second' }],
  async *stream({ messages, system, tools, provider, model }) {
    const input = JSON.stringify(messages)
    const reply = privateText.test(input) ? 'OnlyAnswer-' + (calls.length + 1) :
      system.includes('判断用户想做什么') && input.includes('检查温差曲线') ? '你可能在核对曲线，先看单位。' : '普通回答'
    calls.push({ system, input, tools, provider, model, reply })
    yield { type: 'text-delta', text: reply }
    yield { type: 'finish', reason: { kind: 'completed' } }
  },
}
async function observe(mode, signal) {
  signal.throwIfAborted()
  const sample = { app, idleSeconds: 0, background: mode === 'apps-background' ? ['OnlyBackground'] : [] }
  if (mode !== 'read') return sample
  reads.push(performance.now())
  return { ...sample, text: 'OnlyScreen-' + reads.length + ' 页面显示测试错误' }
}
function launch(emit, exit) {
  const events = []
  const win = {
    events,
    write(event) {
      if (!events.length) {
        assert.equal(event.type, 'state')
        windows[event.petId] = win
        queueMicrotask(() => emit({ type: 'ready' }))
      }
      events.push(structuredClone(event))
    },
    close() { queueMicrotask(exit) },
    last(type) { return events.findLast(msg => msg.type === type) },
    send(type, data) { emit({ type, chatKey: win.last('state').chatKey, ...data }) },
    open() { win.send('chat', { open: true }) },
    ask(text) { win.send('ask', { text }) },
  }
  return win
}
const host = createVoiceRoutes(llm, () => undefined, undefined, {}, launch, observe)
const server = createServer((req, res) => {
  const route = host.routes.find(r => r.path === req.url.split('?')[0])
  if (!route) return res.writeHead(404).end()
  return route.handler(req, res)
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://127.0.0.1:' + server.address().port + '/voice-pet/v1/'
function request(path, data, query = {}) {
  const params = new URLSearchParams({ ...(agentId && { agentId }), ...query })
  return fetch(base + path + '?' + params, {
    method: data ? 'POST' : 'GET', signal: AbortSignal.timeout(9000),
    headers: { 'X-Voice-Pet-Request': path, 'Content-Type': 'application/json' },
    body: data && JSON.stringify({ agentId, ...data }),
  })
}
async function json(path, data) {
  for (let n = 0; ; n++) {
    const response = await request(path, data)
    const text = await response.text()
    if (path === 'workspace' && response.status === 409 && n < 20) { await delay(40); continue }
    assert.equal(response.status, 200, text)
    return JSON.parse(text)
  }
}
const view = () => json('companion')
const command = (action, args) => json('companion', { action, ...args })
const settings = async changes => command('settings', { options: { ...(await view()).options, ...changes } })
const turns = async () => (await json('agent')).turns
async function rejectGoal(goal) {
  const response = await request('companion', { action: 'goal', goal })
  assert.ok(response.status >= 400 && response.status < 500, await response.text())
}
async function waitFor(check, label) {
  for (let i = 0; i < 350; i++) {
    if (await check()) return
    await delay(20)
  }
  assert.fail(label)
}
async function ask(win, text) {
  const start = win.events.length
  win.ask(text)
  await waitFor(() => win.events.slice(start).some(e => e.type === 'reply') && !win.last('state').busy, text)
  const events = win.events.slice(start)
  return { events, ...events.find(e => e.type === 'reply') }
}
async function say(transcript, extra = {}) {
  const count = reads.length
  const response = await request('turn', { transcript }, {
    ...primary, stream: '1', tts: 'off', asr: 'off', turnId: randomUUID(), ...extra,
  })
  assert.equal(response.status, 200, transcript)
  // Consume incrementally to prove the countdown is visible before the read.
  const events = []
  let pending = ''
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (pending + chunk).split('\n')
    pending = lines.pop()
    for (const line of lines.filter(Boolean)) {
      const event = JSON.parse(line)
      if (event.type === 'screen-countdown') assert.equal(reads.length, count)
      events.push(event)
    }
  }
  if (pending.trim()) events.push(JSON.parse(pending))
  const result = events.at(-1)?.result
  assert.ok(result && !result.error, JSON.stringify(events))
  return { ...result, events }
}
function countdown(events) {
  assert.deepEqual(events.filter(e => e.type === 'screen-countdown').map(e => e.seconds), [3])
}
function checkScene(call) {
  assert.match(call.system, /OnlyGoal-94/)
  assert.match(call.system, /数据分析/)
  assert.match(call.system, /写作/)
  assert.doesNotMatch(JSON.stringify(call), rawNames)
  assert.doesNotMatch(JSON.stringify(call), privateText)
}
function checkAnswer(text, expected) {
  const call = calls.at(-1)
  assert.equal(call.tools, undefined)
  assert.equal(call.provider, primary.provider)
  assert.equal(call.model, primary.model)
  assert.ok(call.input.includes(expected), call.input)
  if (expected.startsWith('OnlyAnswer-')) assert.doesNotMatch(call.input, /OnlyScreen-/)
  assert.match(call.reply, /OnlyAnswer-/)
  assert.ok(text.includes(call.reply), text)
  assert.doesNotMatch(call.system, privateText)
  return call.reply
}
async function noReuse(extra = {}) {
  const n = reads.length, count = calls.length
  const result = await say(follow, extra)
  assert.equal(reads.length, n)
  assert.doesNotMatch(JSON.stringify([result.reply, calls.slice(count)]), privateText)
}
async function checkSaved() {
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue
    const path = join(entry.parentPath, entry.name)
    const content = await readFile(path, 'utf8')
    assert.doesNotMatch(content, privateText, path)
    assert.doesNotMatch(content, privateGoals, path)
    assert.doesNotMatch(content, rawNames, path)
  }
}
const continuous = { continuous: randomUUID() }
async function continuousRead() {
  const before = reads.length
  const result = await say(mainRead, continuous)
  assert.ok(!result.events.some(e => e.type === 'screen-countdown'))
  assert.equal(reads.length, before + 1)
  checkAnswer(result.reply, 'OnlyScreen-' + reads.length)
}
try {
  agentId = (await json('workspace')).activeId
  await rejectGoal('OnlyGoal-94')
  await settings({ enabled: true, background: true, voiceRead: true, voiceExplain: true, share: false })
  await waitFor(async () => (await view()).status === 'active', 'No scene sample')
  await rejectGoal(42)
  await rejectGoal('a'.repeat(201))
  const initial = await command('goal', { goal: 'OnlyGoal-94' })
  assert.equal(initial.scene.goal, 'OnlyGoal-94')
  assert.ok(initial.scene.until > Date.now())
  await say('随便聊聊')
  // The explicitly supplied goal is separate from automatic activity sharing.
  assert.match(calls.at(-1).system, /OnlyGoal-94/)
  assert.doesNotMatch(JSON.stringify(calls.at(-1)), /数据分析|matlab|OnlyBackground/i)
  assert.ok(!(await command('goal', { goal: '' })).scene?.goal)
  await settings({ share: true })
  await say('我准备检查温差曲线的单位。')
  app = 'winword'
  const guess = await say('你知道我现在想要做什么吗？')
  assert.match(guess.reply, /核对曲线/)
  assert.equal(calls.at(-1).tools, undefined)
  assert.match(calls.at(-1).system, /数据分析/)
  assert.match(calls.at(-1).system, /写作/)
  assert.doesNotMatch(JSON.stringify(calls.at(-1)), rawNames)
  assert.equal(reads.length, 0)
  assert.ok(!(await turns()).some(t => t.reply.includes('核对曲线')))
  const first = await turns()
  await say('当前目标是写会议摘要')
  assert.equal((await view()).scene.goal, '写会议摘要')
  await say('清除当前目标')
  assert.ok(!(await view()).scene?.goal)
  assert.deepEqual(await turns(), first)
  await command('goal', { goal: 'OnlyGoal-94' })
  await settings({ seconds: 30 })
  assert.equal((await view()).scene.goal, 'OnlyGoal-94')
  await say('我现在在做什么')
  const { scene } = await view()
  assert.ok(scene.recent.every(r => Number.isFinite(r.at)))
  assert.ok(['数据分析', '写作'].every(c => scene.recent.some(r => r.category === c)))
  assert.doesNotMatch(JSON.stringify(scene), rawNames)
  for (const petId of ['deepseek', 'cat']) {
    await json('desktop-pet', { action: 'settings', petId, enabled: true, sharedChat: petId === 'deepseek', ...primary })
    windows[petId].open()
  }
  await json('desktop-pet', { action: 'chat-model', ...primary })
  const { deepseek: pet, cat: isolated } = windows
  await say('接着聊一聊')
  checkScene(calls.at(-1))
  await ask(pet, '说说你的建议')
  checkScene(calls.at(-1))
  await ask(isolated, widgetRead)
  assert.doesNotMatch(JSON.stringify(calls.at(-1)), privateGoals)
  assert.ok(!isolated.last('screen-countdown'))
  assert.equal(reads.length, 0)
  const persisted = await turns()

  // Cancel the first countdown. The next one runs beyond the cancelled timer's deadline.
  pet.ask(widgetRead)
  await waitFor(() => pet.last('screen-countdown'), 'Missing widget countdown')
  assert.equal(reads.length, 0)
  pet.send('cancel')
  await waitFor(() => !pet.last('state').busy, 'Widget stayed busy after cancellation')
  const widgetStart = performance.now()
  const widget = await ask(pet, widgetRead)
  countdown(widget.events)
  assert.equal(reads.length, 1)
  assert.ok(reads[0] - widgetStart >= 2850, 'Read before widget countdown finished')
  assert.equal(widget.ephemeral, true)
  checkAnswer(widget.text, 'OnlyScreen-1')
  const afterWidget = calls.length
  const again = await say(follow)
  const previous = checkAnswer(again.reply, 'OnlyScreen-1')
  const advice = await ask(pet, next)
  assert.equal(advice.ephemeral, true)
  checkAnswer(advice.text, previous)
  assert.equal(calls.length, afterWidget + 2)
  assert.equal(reads.length, 1)
  assert.deepEqual(await turns(), persisted)
  await checkSaved()

  const mainStart = performance.now()
  const main = await say(mainRead)
  countdown(main.events)
  assert.equal(reads.length, 2)
  assert.ok(reads[1] - mainStart >= 2850, 'Read before main countdown finished')
  checkAnswer(main.reply, 'OnlyScreen-2')
  const afterMain = calls.length
  const other = await ask(pet, follow)
  assert.equal(other.ephemeral, true)
  const prior = checkAnswer(other.text, 'OnlyScreen-2')
  checkAnswer((await say(next)).reply, prior)
  assert.equal(calls.length, afterMain + 2)
  assert.equal(reads.length, 2)
  assert.deepEqual(await turns(), persisted)
  assert.doesNotMatch(JSON.stringify(isolated.events), privateText)
  assert.doesNotMatch(JSON.stringify(pet.events.filter(e => e.type === 'history')), privateText)
  await say('周末聊点别的')
  checkScene(calls.at(-1))
  await ask(pet, '讲个小故事')
  checkScene(calls.at(-1))
  await checkSaved()

  // Continuous voice reads immediately. Cross-model and stale follow-ups must never reread.
  await continuousRead()
  await noReuse({ model: 'second' })
  await continuousRead()
  await noReuse({ provider: 'other' })
  await continuousRead()
  await command('forget-screen')
  await noReuse()
  await continuousRead()
  const now = Date.now
  try {
    Date.now = () => now() + 121000
    assert.ok(!(await view()).screen)
    await noReuse()
    Date.now = () => now() + 16 * 60000
    assert.equal((await view()).scene.recent.length, 0)
    assert.equal((await view()).scene.goal, 'OnlyGoal-94')
    Date.now = () => now() + 121 * 60000
    assert.ok(!(await view()).scene.goal)
  } finally { Date.now = now }

  await command('goal', { goal: 'OnlyGoal-94' })
  await continuousRead()
  await json('agent', { action: 'reset' })
  const reset = await view()
  assert.ok(!reset.screen && !reset.answer && !reset.scene?.goal)
  await noReuse()
  await command('pause')
  await rejectGoal('OnlyGoal-94')
  await command('resume')
  await continuousRead()
  await settings({ enabled: false })
  const off = await view()
  assert.ok(!off.screen && !off.answer && !off.scene?.goal && !off.scene?.recent.length)
  await rejectGoal('OnlyGoal-94')
  await noReuse()
  const n = reads.length
  await say(mainRead, continuous)
  assert.equal(reads.length, n)
  await say('聊一聊日常')
  assert.doesNotMatch(JSON.stringify(calls.at(-1)), privateGoals)

  await settings({ enabled: true, voiceRead: true, voiceExplain: true, share: true })
  await command('goal', { goal: 'OnlyGoal-94' })
  await continuousRead()
  const previousAgent = agentId
  agentId = (await json('workspace', { action: 'create-agent', name: '另一位主代理' })).activeId
  assert.notEqual(agentId, previousAgent)
  const fresh = await view()
  assert.ok(!fresh.screen && !fresh.answer && !fresh.scene?.goal)
  assert.deepEqual(await turns(), [])
  await noReuse()
  await say('欢迎新伙伴')
  assert.doesNotMatch(JSON.stringify(calls.at(-1)), privateGoals)
  assert.doesNotMatch(JSON.stringify(calls.at(-1)), privateText)
  await checkSaved()
  console.log('Scene passed: goal and category sharing, countdown, cancellation, isolated windows, private follow-ups and expiry.')
} finally {
  host.dispose()
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
  await rm(root, { recursive: true, force: true, maxRetries: 4 })
}
