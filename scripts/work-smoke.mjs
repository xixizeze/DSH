import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../dist/host.js'

const root = await mkdtemp(join(tmpdir(), 'pet-native-work-'))
process.env.DSH_VOICE_PET_AGENT_PATH = join(root, 'agent.json')
const cwd = join(root, 'project')
const logs = new Map(), live = new Map(), routes = new Map()
let dispose, resumed = 0, calls = 0
async function attach(id, setup) {
  const { cwd, events } = logs.get(id)
  let tool, prompt, task
  await setup({
    tools: { register: value => { tool = value } },
    systemPrompt: { section: value => { prompt = value } },
  })
  const agent = {
    status: 'idle', session: { header: { cwd, id }, snapshotEvents: () => [...events] },
    model: { select: selection => assert.equal(selection.model, 'flash') },
    followup(message) {
      calls++
      task = (async () => {
        assert.match(prompt.text(), /DSH/)
        assert.equal(tool.name, 'pet_read_document')
        assert.equal(message.role, 'user')
        events.push({ type: 'user/message', data: message })
        listeners.get('session/event')(agent.session, { type: 'tool/call', data: { name: 'read' } })
        if (message.content[0].text === 'approve') {
          const decision = await listeners.get('approval/request')({ agent: { id }, toolName: 'write' })
          assert.equal(decision, 'allowed-once')
        }
        events.push({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'quartz' }] } } })
        events.push({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
      })()
    },
    whenIdle: () => task,
  }
  live.set(id, agent)
  return { agent, dispose: async () => { live.delete(id) } }
}
const agents = {
  get: id => live.get(id),
  create({ sessionId, meta, setup }) {
    logs.set(sessionId, { cwd: meta.cwd, events: [] })
    return attach(sessionId, setup)
  },
  resume({ resumeSessionId, setup }) {
    resumed++
    return attach(resumeSessionId, setup)
  },
}
const listeners = new Map()
const agentPresets = { resolve: async () => ({ id: 'default' }), mount: async (_, id) => assert.equal(id, 'default') }
const ctx = {
  on(name, listener) { listeners.set(name, listener) },
  effect(fn) { dispose = fn() },
  webServer: { register({ path, handler }) { routes.set(path, handler); return () => routes.delete(path) } },
  get: name => ({ agents, agentPresets, sessionPersistence: {} })[name],
  llm: { listProviders: () => [{ id: 'test' }], listModels: async () => [{ id: 'flash' }],
    async *stream() { throw Error('native should not delegate to chat') },
  },
}
const server = createServer((req, res) => routes.get(req.url.split('?')[0])(req, res))
try {
  await mkdir(cwd)
  apply(ctx)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/voice-pet/v1/'
  const catalog = () => fetch(url + 'models').then(r => r.json())
  const { agentId } = await catalog()
  const post = (path, body) => fetch(url + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Voice-Pet-Request': path.split('?')[0] },
    body: JSON.stringify(body),
  })
  assert.equal((await catalog()).native, true)
  const defaultTurn = () => 'turn?' + new URLSearchParams({ stream: 1, provider: 'test', model: 'flash', agentId,
    turnId: randomUUID(), tts: 'off', asr: 'off' })
  const approval = await post(defaultTurn(), { transcript: 'approve' })
  const reader = approval.body.getReader()
  let buffer = ''
  while (!buffer.includes('"nonce"')) {
    const { value, done } = await reader.read()
    assert.ok(!done, buffer)
    buffer += new TextDecoder().decode(value)
  }
  const { nonce } = JSON.parse(buffer.split('\n').find(line => line.includes('"nonce"'))).request
  const answer = { action: 'answer', agentId, nonce, decision: 'once' }
  assert.equal((await post('work', answer)).status, 200)
  assert.equal((await post('work', answer)).status, 409)
  while (!(await reader.read()).done) {}
  assert.equal(logs.size, 1)
  assert.equal((await post('agent', { action: 'reset' })).status, 200)
  assert.match(await (await post(defaultTurn(), { transcript: 'new' })).text(), /quartz/)
  assert.equal(logs.size, 2)
  await post('agent', { action: 'reset' })
  calls = 0
  const item = await (await post('work', { agentId, action: 'create', cwd })).json()
  assert.ok(item.selected, JSON.stringify(item))
  const path = 'turn?' + new URLSearchParams({ stream: 1, provider: 'test', model: 'flash', agentId,
    workId: item.selected, turnId: randomUUID(), tts: 'off', asr: 'off' })
  const body = { transcript: 'Read README.md' }
  assert.equal((await post(path + '&draft=1', body)).status, 400)
  assert.equal(calls, 0)
  const response = await (await post(path, body)).text()
  assert.match(response, /"type":"work"/)
  assert.match(response, /"reply":"quartz"/)
  assert.doesNotMatch(response, /excluded/)
  await (await post(path, body)).text()
  assert.equal(calls, 1)
  assert.equal((await catalog()).agent.turns.length, 0)
  const normal = () => 'turn?' + new URLSearchParams({ stream: 1, provider: 'test', model: 'flash', agentId,
    projectId: item.selected, turnId: randomUUID(), tts: 'off', asr: 'off' })
  assert.equal((await catalog()).project.id, item.selected)
  await (await post(normal(), { transcript: 'hi' })).text()
  await (await post(normal() + '&draft=1', body)).text()
  assert.equal(calls, 2, 'Only confirmed speech can start a native task')
  const applied = await (await post(normal(), body)).text()
  assert.match(applied, /"type":"work"/)
  assert.equal(calls, 3)
  const followup = await (await post(normal(), { transcript: 'follow-up' })).text()
  assert.match(followup, /"reply":"quartz"/)
  assert.equal(calls, 4)
  assert.deepEqual((await catalog()).agent.turns.map(x => x.reply), ['quartz', 'quartz', 'quartz'])
  const workspace = async data => {
    for (let attempt = 0; attempt < 20; attempt++) {
      const res = await post('workspace', data)
      const value = await res.json()
      if (res.status !== 409) {
        assert.equal(res.status, 200, value.error)
        return value
      }
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    throw new Error('Workspace remained busy')
  }
  await workspace({ action: 'save-memory', text: '会话隔离测试', pinned: true })
  const other = await workspace({ action: 'create-agent', name: '第二个智能体' })
  assert.notEqual(other.activeId, agentId)
  assert.equal((await catalog()).project, undefined)
  assert.deepEqual((await (await post('work', { action: 'list', agentId: other.activeId })).json()).items, [])
  assert.equal((await post(path, body)).status, 412)
  const home = await workspace({ action: 'switch-agent', id: agentId })
  assert.ok(home.agent.memories.some(m => m.text === '会话隔离测试'))
  dispose()
  apply(ctx)
  assert.equal((await catalog()).project.id, item.selected)
  const restored = await (await post('work', { action: 'list', agentId, id: item.selected })).json()
  assert.equal(restored.history[0].reply, 'quartz')
  assert.equal(resumed, 1)
  await post('work', { action: 'unbind', agentId })
  assert.equal((await catalog()).project, undefined)
  assert.equal((await post(normal(), body)).status, 412)
  assert.equal((await post(path, body)).status, 412)
  assert.equal(calls, 4)
  await post('work', { action: 'bind', agentId, id: item.selected })
  assert.equal((await catalog()).project.id, item.selected)
  assert.equal((await post('work', { action: 'list', agentId: randomUUID() })).status, 400)
  console.log('Native work contract passed: default workspace, approval, reset, preset, drafts, duplicate requests, chat isolation and resume.')
} finally {
  dispose?.()
  server.close()
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
}
