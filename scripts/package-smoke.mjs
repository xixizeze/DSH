// Test the shipped host in an isolated directory with a stub model and no native processes.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

const manifest = JSON.parse(await readFile('package.json', 'utf8'))
const file = resolve(manifest.name + '-' + manifest.version + '.tgz')
const tar = (...args) => execFileSync('tar.exe', args, { windowsHide: true, maxBuffer: 4 * 1024 * 1024 })
const paths = tar('-tf', file).toString().trim().split(/\r?\n/)
assert.deepEqual(paths.filter(p => /wechat|weixin|ilink|notification-bridge|qrcode|windows\/(?:Bridge|Conversation|Notifications|Screen)\.cs/i.test(p)), [])
assert.deepEqual(paths.filter(p => p.endsWith('.exe')).sort(), ['package/dist/desktop-pet.exe', 'package/dist/glance.exe'])
for (const dependencies of [manifest.dependencies, manifest.devDependencies])
  assert.equal(dependencies?.['qrcode-generator'], undefined)
const pets = ['cat', 'penguin', 'deepseek']
for (const id of pets) assert.ok(paths.includes('package/dist/desktop-pet-' + id + '.png'))
const { frames } = JSON.parse(await readFile('assets/xiaolan/manifest.json', 'utf8'))
const poses = Object.keys(frames)
assert.equal(poses.length, 24)
const spriteDir = 'assets/xiaolan/sprites'
for (const pose of poses) {
  assert.match(pose, /^[a-z-]+$/)
  assert.equal(frames[pose].file, 'sprites/' + pose + '.png')
}
// Only the runtime frames should ship, not their source atlases, gallery or prompts.
assert.deepEqual(paths.filter(p => p.startsWith('package/assets/xiaolan/') && !p.endsWith('/')).sort(),
  poses.map(pose => 'package/' + spriteDir + '/' + pose + '.png').sort())
assert.ok(paths.every(p => /^package\/[\w./-]+$/.test(p) && !p.includes('..') &&
  !/test\.exe|\.ps1$|node_modules|agent\.json|\/outputs\/|\/scripts\//.test(p)))
const content = name => tar('-xOf', file, 'package/' + name)
const sprites = new Map()
for (const name of paths.map(p => p.slice('package/'.length))) {
  if (name.endsWith('/')) continue
  const data = content(name)
  assert.ok(data.equals(await readFile(name)), 'Archive differs from the build: ' + name)
  if (name.startsWith(spriteDir + '/')) {
    assert.equal(data.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', name)
    assert.equal(data.toString('ascii', 12, 16), 'IHDR', name)
    assert.equal(data.readUInt32BE(16), 512, name)
    assert.equal(data.readUInt32BE(20), 512, name)
    assert.equal(data[24], 8, name) // Bit depth
    assert.equal(data[25], 6, name) // RGBA
    sprites.set(name, data)
  }
}
const code = content('dist/host.js').toString()
assert.doesNotMatch(code + content('dist/client.js').toString(),
  /weixin\.qq\.com|wechat-bridge|notification-bridge|wechat-signal|weixin-bot|authorize-notifications|manual-done|add-message|wechat\.ps1/i)
const temp = await mkdtemp(resolve('dist', 'pet-package-'))
const routes = new Map()
const server = createServer((req, res) => routes.get(req.url.split('?')[0])(req,res))
let dispose
try {
  const base = join(temp, 'dist')
  await mkdir(base)
  await writeFile(join(temp, 'package.json'), content('package.json'))
  await writeFile(join(base, 'host.js'), code)
  for (const id of pets) {
    const name = 'desktop-pet-' + id + '.png'
    await writeFile(join(base, name), content('dist/' + name))
  }
  await mkdir(join(temp, spriteDir), { recursive: true })
  for (const [name, image] of sprites) await writeFile(join(temp, name), image)
  process.env.DSH_HOME = temp
  process.env.DSH_VOICE_PET_AGENT_PATH = join(temp, 'agent.json')
  process.env.DSH_VOICE_PET_DATA_ROOT = join(temp, 'isolated-workspace')
  process.env.DSH_VOICE_PET_NO_AUTO_DISTILL = '1'
  const host = await import(pathToFileURL(join(base, 'host.js')).href)
  const invite = '我想跟那位擅长写程序的同事聊两句'
  const task = '帮我拟一份会议议程'
  const routed = []
  const delegated = []
  host.apply({
    effect(fn) { dispose = fn() },
    webServer: { register({ path, handler }) { routes.set(path, handler); return () => routes.delete(path) } },
    llm: { listProviders: () => [{ id: 'stub' }], listModels: async () => [{ id: 'mock' }],
      async *stream({ system, messages }) {
        const input = messages.at(-1).content[0].text
        let text
        if (system.includes('团队意图判定')) {
          routed.push(input)
          text = JSON.stringify({ intent: 'summon', member: '小码', confidence: 0.97 })
        } else if (system.startsWith('你是子代理小文')) {
          delegated.push(input)
          text = '会议议程草案'
        } else throw new Error('Unexpected model request')
        yield { type: 'text-delta', text }
        yield { type: 'finish', reason: { kind: 'completed' } }
      } },
  })
  assert.deepEqual([...routes.keys()].filter(route => /wechat|weixin|ilink/i.test(route)), [])
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/voice-pet/v1/'
  const { agentId } = await (await fetch(url + 'models')).json()
  assert.ok(agentId)
  async function request(path, data, expectedStatus = 200) {
    const response = await fetch(url + path, {
      method: data ? 'POST' : 'GET',
      headers: { 'X-Voice-Pet-Request': path.split('?')[0], 'Content-Type': 'application/json' },
      body: data ? JSON.stringify({ ...data, agentId }) : undefined, signal: AbortSignal.timeout(20_000),
    })
    const body = await response.text()
    assert.equal(response.status, expectedStatus, body)
    return JSON.parse(body)
  }
  const view = () => request('team?agentId=' + agentId)
  const companion = await request('companion?agentId=' + agentId)
  assert.equal(companion.status, 'off')
  assert.equal(companion.owner, agentId)
  assert.equal(companion.options.enabled, false)
  assert.ok(!companion.scene && !companion.screen && !companion.last && !companion.options.voiceRead && !companion.options.share)
  await request('companion', { action: 'goal', goal: 'Not enabled' }, 400)
  assert.ok(routes.has('/voice-pet/v1/desktop-tidy'))
  const desktop = await request('desktop-pet?agentId=' + agentId)
  assert.deepEqual(Object.keys(desktop.pets), pets)
  assert.equal(desktop.chatBusy, false)
  assert.ok(desktop.chatVersion.startsWith(agentId + '/'))
  assert.deepEqual((await request('agent?agentId=' + agentId)).turns, [])
  await request('agent?agentId=' + randomUUID(), undefined, 412)
  for (const id of pets) {
    assert.equal(desktop.pets[id].sharedChat, true)
    assert.equal(desktop.pets[id].enabled, false)
    assert.equal(desktop.pets[id].idleMode, 'keep')
    assert.equal(desktop.pets[id].running, false)
    const image = await fetch(url + 'desktop-pet?preview=1&petId=' + id)
    assert.equal(image.headers.get('content-type'), 'image/png')
    assert.ok(Buffer.from(await image.arrayBuffer()).equals(content('dist/desktop-pet-' + id + '.png')))
  }
  const preview = url + 'desktop-pet?preview=1&petId=deepseek&pose='
  for (const pose of poses) {
    const image = await fetch(preview + pose)
    assert.equal(image.status, 200, pose)
    assert.equal(image.headers.get('content-type'), 'image/png')
    assert.equal(image.headers.get('x-content-type-options'), 'nosniff')
    const expected = sprites.get(spriteDir + '/' + pose + '.png')
    assert.ok(Buffer.from(await image.arrayBuffer()).equals(expected), 'Wrong packaged preview: ' + pose)
  }
  assert.equal((await fetch(preview + '..%2Fidle')).status, 400)
  assert.deepEqual(await request('desktop-pet?agentId=' + agentId), desktop)
  const say = async transcript => {
    const path = 'turn?' + new URLSearchParams({ agentId, provider: 'stub', model: 'mock', turnId: randomUUID(), asr: 'off', tts: 'off' })
    return (await request(path, { transcript })).reply
  }
  const member = (name, kind, duty) => ({ action: 'save-member', name, kind, duty,
    persona: '简明', localVoice: 61, cloudVoice: 'tide' })
  await request('workspace', member('小微', 'wechat', '负责回复'), 400)
  await request('team', { action: 'restore', background: true }, 400)
  await request('workspace', member('小码', 'code', '开发程序并运行测试'))
  await request('workspace', member('小文', 'writing', '撰写会议文稿'))
  const initial = await view()
  for (const field of ['wechat', 'notifications', 'tray', 'inbox', 'connection', 'signal', 'access', 'hint'])
    assert.equal(Object.hasOwn(initial, field), false, field)
  assert.equal(initial.semanticRouting, true)
  assert.equal(initial.members.length, 2)
  assert.match(await say(invite), /小码/)
  assert.equal(routed.length, 1)
  assert.ok(routed[0].includes(invite))
  assert.equal((await view()).speaker, '小码')
  await say('回到主代理')
  assert.equal((await view()).speaker, undefined)
  assert.deepEqual((await view()).jobs, [])

  // The conventional handoff and progress commands still work with semantic switching off.
  await request('workspace', { action: 'team-settings', wakeWord: '', semanticRouting: false })
  assert.equal((await view()).semanticRouting, false)
  assert.match(await say('让小文过来'), /小文/)
  await say(task)
  let state = await view()
  for (let i = 0; i < 50 && state.jobs[0]?.status === 'running'; i++) { await delay(50); state = await view() }
  assert.equal(state.speaker, undefined)
  assert.equal(state.jobs.length, 1)
  const [job] = state.jobs
  assert.equal(job.name, '小文')
  assert.equal(job.status, 'done', job.step)
  assert.equal(job.result, undefined)
  assert.deepEqual(delegated, [task])
  assert.equal((await request('team', { action: 'result', jobId: job.id })).result, '会议议程草案')
  assert.match(await say('团队进度'), /小文.*已返回结果/)
  assert.equal(routed.length, 1)
  console.log('Package ' + manifest.version + ' passed: ' + paths.length + ' matching files, ' + poses.length + ' XiaoLan previews, shared chat defaults and access, no messaging bridge, semantic switching, explicit handoff and progress.')
} finally {
  dispose?.()
  server.closeAllConnections()
  if (server.listening) await new Promise(ok => server.close(ok))
  assert.equal(dirname(temp), resolve('dist'))
  await rm(temp, { recursive: true, force: true, maxRetries: 4 })
}
