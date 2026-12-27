import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate as tick } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

// No real windows, user workspace, remote model, or messages.
const bundle = await build({ entryPoints: ['src/host/desktop-pet.ts'], platform: 'node', format: 'esm', bundle: true, write: false })
const anchor = await mkdtemp(join(tmpdir(), 'dsh-pet-'))
const file = join(anchor, 'desktop-pet.json')
const dist = join(anchor, 'dist')
await mkdir(dist)
const probe = join(dist, 'probe.mjs')
await writeFile(probe, bundle.outputFiles[0].contents)
const { DesktopPet } = await import(pathToFileURL(probe))
const workspace = { anchor, ready: Promise.resolve(), activeId: 'main', get active() {
  return { id: this.activeId, name: '测试代理', persona: 'persona-' + this.activeId }
} }
const jobs = { all: [{ id: 'a', name: '小文', title: 'private-task', result: 'private-result', status: 'running' }] }
const windows = {}, calls = []
let now = Date.now(), failNext = false
function launch(emit, exit) {
  if (failNext) { failNext = false; throw Error('private-error') }
  const messages = []
  const win = {
    emit, exit, messages, closed: false,
    write(data) {
      assert.ok(!win.closed)
      if (!messages.length) {
        assert.equal(data.type, 'state')
        windows[data.petId] = win
        queueMicrotask(() => emit({ type: 'ready' }))
      }
      messages.push(data)
    },
    close() { win.closed = true; queueMicrotask(exit) },
    last(type) { return messages.findLast(m => m.type === type) },
    get state() { return win.last('state') },
    get reply() { return win.last('reply')?.text },
    ask(text) { emit({ type: 'ask', text, chatKey: win.state.chatKey }) },
  }
  return win
}
const complete = async req => {
  const input = JSON.parse(req.user)
  const wait = input.当前消息 === '稍等' ? Promise.withResolvers() : undefined
  calls.push({ ...req, ...input, wait })
  return wait ? wait.promise : '回答-' + input.当前消息
}
const start = () => new DesktopPet(workspace, jobs, complete, launch, () => now)
let host = start()
const server = createServer((req, res) => host.route(req, res))
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://127.0.0.1:' + server.address().port + '/voice-pet/v1/desktop-pet'
const path = () => base + '?agentId=' + workspace.activeId
async function request(data, expected = 200, id = workspace.activeId) {
  const res = await fetch(base + '?agentId=' + id, {
    method: data ? 'POST' : 'GET', body: data && JSON.stringify(data),
    headers: { 'Content-Type': 'application/json', 'X-Voice-Pet-Request': 'desktop-pet' },
  })
  const body = await res.text()
  assert.equal(res.status, expected, body)
  assert.doesNotMatch(body, /private-|provider|persona-|question|answer/)
  return JSON.parse(body)
}
const set = (petId, changes, status) => request({ action: 'settings', petId, ...changes }, status)
const open = petId => set(petId, { sharedChat: false, enabled: true, provider: 'private-provider', model: 'model-' + petId })
const bubbles = () => Object.values(windows).flatMap(w => w.messages).filter(m => m.type === 'bubble')
const ids = ['cat', 'penguin', 'deepseek']
try {
  const initial = await request()
  assert.equal(initial.selected, 'deepseek')
  assert.deepEqual(Object.keys(initial.pets), ids)
  assert.ok(Object.values(initial.pets).every(p => !p.enabled && !p.running))
  assert.ok(Object.values(initial.pets).every(p => p.idleMode === 'keep' && p.idleMinutes === 3))
  assert.equal(host.isQuiet(), false)
  assert.equal(host.nudge('未打开挂件'), false)
  assert.equal((await fetch(path())).status, 415)
  assert.equal((await fetch(path(), { headers: { origin: 'https://example.org' } })).status, 403)
  await request(undefined, 409, 'old')
  for (const id of ['__proto__', '../cat', 'toString', 0, '', null]) await set(id, { enabled: true }, 400)
  for (const bad of [{ size: 99 }, { size: 221 }, { calm: 1 }, { provider: 'x' }, { provider: '', model: 'x' },
    { idleMode: '__proto__' }, { idleMode: 'other' }, { idleMinutes: 0 }, { idleMinutes: '3' }, { idleMinutes: 1.1 }])
    await set('cat', bad, 400)
  assert.equal((await fetch(base + '?preview=1&petId=../cat')).status, 400)
  for (const id of ids) {
    await writeFile(join(dist, 'desktop-pet-' + id + '.png'), id)
    const preview = await fetch(base + '?preview=1&petId=' + id)
    assert.equal(preview.headers.get('content-type'), 'image/png')
    assert.equal(await preview.text(), id)
  }
  // Default portrait remains available. A specific pose must explicitly target XiaoLan.
  const preview = base + '?preview=1'
  assert.equal(await (await fetch(preview)).text(), 'deepseek')
  for (const id of [undefined, '', 'cat', 'penguin', 'other']) {
    const params = new URLSearchParams({ pose: 'idle' })
    if (id !== undefined) params.set('petId', id)
    assert.equal((await fetch(preview + '&' + params)).status, 400, params.toString())
  }
  const poseUrl = preview + '&petId=deepseek&pose='
  for (const pose of ['', 'Idle', 'idle.png', 'not-a-pose', '..', '../idle', '..\\idle', '%2fidle',
    '__proto__', 'constructor', 'toString', 'idle\0', 'idle ']) {
    assert.equal((await fetch(poseUrl + encodeURIComponent(pose))).status, 400, 'Invalid pose: ' + pose)
  }
  assert.equal((await fetch(poseUrl + 'idle', { headers: { origin: 'https://example.org' } })).status, 403)
  assert.equal((await fetch(poseUrl + 'idle')).status, 404)
  const dir = join(anchor, 'assets', 'xiaolan', 'sprites')
  await mkdir(dir, { recursive: true })
  const { frames } = JSON.parse(await readFile('assets/xiaolan/manifest.json', 'utf8'))
  const poses = Object.keys(frames)
  assert.equal(poses.length, 24)
  for (const pose of poses) {
    assert.match(pose, /^[a-z-]+$/)
    await writeFile(join(dir, pose + '.png'), 'fixture-' + pose)
    const image = await fetch(poseUrl + pose)
    assert.equal(image.status, 200, pose)
    assert.equal(image.headers.get('content-type'), 'image/png')
    assert.equal(await image.text(), 'fixture-' + pose)
  }
  assert.deepEqual(await request(), initial)
  assert.deepEqual(windows, {})
  assert.equal(calls.length, 0)
  assert.equal((await request({ action: 'select', petId: 'cat' })).selected, 'cat')
  assert.deepEqual(windows, {})
  for (const id of ids) {
    const state = await open(id)
    assert.ok(state.pets[id].running && state.selected === id)
    assert.equal(windows[id].state.mood, 'working')
  }
  const { cat, penguin, deepseek } = windows
  const old = Object.values(windows)
  const speech = { action: 'activity', mood: 'speaking' }
  await request(speech)
  assert.ok(old.every(w => w.state.mood === 'speaking'))
  now += 11000
  host.sync()
  assert.ok(old.every(w => w.state.mood === 'working'))
  jobs.all[0].status = 'waiting'
  host.sync()
  host.sync()
  assert.equal(bubbles().length, 1)
  assert.equal(deepseek.last('bubble').mood, 'attention')
  assert.equal(host.nudge('待确认时不应打断'), false)
  assert.ok(old.every(w => w.state.mood === 'attention'))
  assert.doesNotMatch(JSON.stringify(old), /private-/)

  cat.emit({ type: 'focus', enabled: true })
  now += 60000
  const timers = (await request({ action: 'focus', petId: 'penguin', enabled: true })).pets
  assert.deepEqual(ids.map(id => timers[id].focusSeconds), [1440, 1500, 0])
  deepseek.emit({ type: 'sleep', enabled: true })
  jobs.all[0].status = 'done'
  assert.equal(host.isQuiet(), true)
  assert.equal(host.nudge('专注时不应打断'), false)
  const before = bubbles().length
  host.sync()
  assert.equal(bubbles().length, before)
  now += 1440000
  host.sync()
  assert.equal(bubbles().length, before + 1)
  assert.equal(cat.state.focusSeconds, 0)
  assert.equal(penguin.state.focusSeconds, 60)
  now += 60000
  host.sync()
  assert.equal(bubbles().filter(b => b.text.includes('任务有更新')).length, 1)
  assert.equal(deepseek.state.mood, 'sleep')
  deepseek.emit({ type: 'sleep', enabled: false })
  assert.equal(host.isQuiet(), false)
  const count = bubbles().length
  assert.equal(host.nudge('测试陪伴'), true)
  assert.equal(deepseek.last('bubble').text, '测试陪伴')
  assert.equal(bubbles().length, count + 1)
  await request(speech)
  assert.equal(host.nudge('说话时不应打断'), false)
  await request({ action: 'activity', mood: 'idle' })
  for (const w of old) w.ask('你是谁？')
  assert.equal(new Set(old.map(w => w.reply)).size, 3)
  cat.ask('团队进度')
  assert.match(cat.reply, /小文 · 已返回结果/)
  assert.equal(calls.length, 0)

  for (const id of ids) windows[id].ask('private-' + id)
  await tick()
  const names = ['耄耋', '咕咕嘎嘎', '小澜']
  for (const [i, id] of ids.entries()) {
    assert.equal(windows[id].reply, '回答-private-' + id)
    assert.equal(calls[i].model, 'model-' + id)
    assert.ok(calls[i].system.includes(names[i]))
    assert.equal(calls[i].最近聊天.length, 0)
  }
  for (let i = 1; i <= 7; i++) { cat.ask('第' + i + '轮'); await tick() }
  assert.equal(calls.at(-1).最近聊天.length, 6)
  assert.equal(calls.at(-1).最近聊天[0].question, '第1轮')
  penguin.ask('稍等')
  const first = calls.at(-1)
  assert.equal(first.最近聊天[0].question, 'private-penguin')
  assert.equal(penguin.state.mood, 'thinking')
  penguin.emit({ type: 'cancel', chatKey: penguin.state.chatKey })
  assert.ok(first.signal.aborted)
  first.wait.resolve('late')
  await tick()
  assert.match(penguin.reply, /停下来/)
  cat.ask('稍等')
  const second = calls.at(-1)
  await set('cat', { provider: 'private-provider', model: 'new-model' })
  assert.ok(second.signal.aborted)
  second.wait.resolve('late')
  await tick()
  cat.ask('重新开始')
  assert.equal(calls.at(-1).最近聊天.length, 0)
  assert.equal(calls.at(-1).model, 'new-model')
  deepseek.ask('稍等')
  const third = calls.at(-1)
  workspace.activeId = 'other'
  host.sync()
  assert.ok(third.signal.aborted)
  third.wait.resolve('late')
  await tick()
  assert.ok(old.every(w => w.last('clear') && !w.state.busy && w.reply !== 'late'))
  penguin.ask('新代理')
  assert.match(calls.at(-1).system, /persona-other/)
  assert.equal(calls.at(-1).最近聊天.length, 0)
  await tick()

  // Failure or a late event from a dead pipe must never affect another pet.
  penguin.exit()
  failNext = true
  const failed = (await open('penguin')).pets
  assert.ok(failed.penguin.error && !failed.penguin.running && failed.cat.running && failed.deepseek.running)
  await open('penguin')
  penguin.emit({ type: 'hide' })
  assert.ok((await request()).pets.penguin.running)
  windows.penguin.emit({ type: 'hide' })
  cat.emit({ type: 'position', x: -122.8, y: 30 })
  deepseek.emit({ type: 'position', x: 314, y: 55 })
  await set('cat', { size: 202, topmost: false, reminders: false, idleMode: 'play', idleMinutes: 10 })
  assert.equal(cat.state.idleMode, 'play')
  assert.equal(cat.state.idleMinutes, 10)
  assert.equal(host.nudge('只发给开启提醒的挂件'), true)
  assert.equal(deepseek.last('bubble').text, '只发给开启提醒的挂件')
  deepseek.emit({ type: 'sleep', enabled: true })
  assert.equal(host.nudge('无可用挂件'), false)
  cat.emit({ type: 'sleep', enabled: true })
  assert.equal(host.isQuiet(), true)
  cat.emit({ type: 'sleep', enabled: false })
  deepseek.emit({ type: 'sleep', enabled: false })
  await set('cat', { size: 202 })
  const saved = await readFile(file, 'utf8')
  assert.doesNotMatch(saved, /private-cat|private-penguin|private-deepseek|回答|persona-|recent|history/)
  host.dispose()
  assert.ok(Object.values(windows).every(w => w.closed))
  host = start()
  const restored = await request()
  assert.equal(restored.selected, 'cat')
  assert.ok(restored.pets.cat.running && restored.pets.deepseek.running && !restored.pets.penguin.enabled)
  assert.equal(windows.cat.state.x, -123)
  assert.equal(windows.deepseek.state.x, 314)
  assert.equal(restored.pets.cat.size, 202)
  assert.equal(restored.pets.cat.topmost, false)
  assert.equal(restored.pets.cat.reminders, false)
  assert.equal(restored.pets.cat.idleMode, 'play')
  assert.equal(restored.pets.cat.idleMinutes, 10)
  assert.equal(restored.pets.deepseek.idleMode, 'keep')
  assert.equal(restored.pets.deepseek.size, 148)
  await request({ action: 'home', petId: 'cat' })
  assert.ok(windows.cat.last('home') && !windows.deepseek.last('home'))
  host.dispose()

  await writeFile(file, JSON.stringify({ enabled: true, size: 164, calm: true, x: 93, y: 61 }))
  host = start()
  const legacy = await request()
  assert.ok(legacy.pets.deepseek.running && legacy.pets.deepseek.calm && !legacy.pets.cat.enabled)
  assert.equal(windows.deepseek.state.x, 93)
  assert.equal(windows.deepseek.state.idleMode, 'keep')
  await set('deepseek', { sharedChat: false })
  windows.deepseek.ask('普通聊天')
  assert.match(windows.deepseek.reply, /还没有选好模型/)
  host.dispose()
  await writeFile(file, JSON.stringify({ pets: { cat: { size: -3, enabled: true }, penguin: { enabled: true } } }))
  host = start()
  const partial = await request()
  assert.ok(partial.pets.cat.error && !partial.pets.cat.enabled && partial.pets.penguin.running)
  console.log('Desktop pets passed: three isolated windows, state, focus, reminders, chats, failures and restore.')
} finally {
  host.dispose()
  server.closeAllConnections()
  server.close()
  await rm(anchor, { recursive: true, force: true, maxRetries: 3 })
}
