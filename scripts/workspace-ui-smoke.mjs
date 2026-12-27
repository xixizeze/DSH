import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { mkdtemp, rm, mkdir, access, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright-core'

const temp = await mkdtemp(join(tmpdir(), 'dsh-workspace-ui-'))
const screenshots = resolve('dist', 'ui-preview')
const prior = process.env.DSH_VOICE_PET_AGENT_PATH
process.env.DSH_VOICE_PET_AGENT_PATH = join(temp, 'agent.json')
process.env.DSH_VOICE_PET_DATA_ROOT = join(temp, 'workspace')
const bundle = await build({ stdin: { contents: `
import React from 'react'; import { createRoot } from 'react-dom/client';
import { VoicePetPanel } from './src/client/VoicePetPanel'
createRoot(document.getElementById('app')).render(<VoicePetPanel />)
`, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, platform: 'browser', format: 'iife' })
const probe = resolve('dist', 'ui-probe-' + randomUUID() + '.mjs')
await build({ entryPoints: ['src/host/voice-routes.ts'], platform: 'node', format: 'esm', bundle: true, outfile: probe })
const { createVoiceRoutes } = await import(pathToFileURL(probe).href)
const invite = '我想跟那位擅长写程序的同事聊两句'
const returnToLead = '今天先到这里，还是请最开始陪我聊天的那位回来吧'
const intents = []
function classify(input) {
  assert.doesNotMatch(input, /按样品编号分组|我是嵌入式初学者|下周最紧急|自然简洁，语气温和/)
  const answer = input.includes(returnToLead) ? { intent: 'main', confidence: 0.99 }
    : input.includes(invite) ? { intent: 'summon', member: '小码', confidence: 0.97 }
    : { intent: 'chat', confidence: 0.98 }
  intents.push(answer.intent)
  return JSON.stringify(answer)
}
// Exercise the real desktop-pet route and UI without launching a Windows widget.
let petStarts = 0, petStops = 0
const petStates = {}, petEvents = {}, petExits = {}, petHistories = {}, homes = []
const widgetQuestion = '从小澜挂件发来的问题'
const widgetAnswer = '这条回复也会出现在主界面。'
const releaseWidget = Promise.withResolvers()
function launchPet(onEvent, onExit) {
  petStarts++
  let id, closed = false
  return {
    write(data) {
      if (closed) return
      if (data.type === 'home') homes.push(id)
      if (data.type === 'history') petHistories[id] = structuredClone(data)
      if (data.type !== 'state') return
      if (!id) {
        id = data.petId
        petEvents[id] = onEvent
        petExits[id] = onExit
        queueMicrotask(() => { if (!closed) onEvent({ type: 'ready' }) })
      }
      assert.equal(data.petId, id)
      petStates[id] = data
    },
    close() {
      if (closed) return
      closed = true
      petStops++
      delete petStates[id]
      delete petEvents[id]
      delete petExits[id]
      delete petHistories[id]
      queueMicrotask(() => onExit())
    },
  }
}
let hasProvider = true
// Never query the real foreground window, input timer, background apps or screen.
const observations = []
const screenMarker = 'SYNTHETIC_123'
const explanation = '模拟解读，当前正在编辑代码。'
let screenPrompts = 0
async function observe(mode, signal) {
  signal.throwIfAborted()
  observations.push(mode)
  return { app: 'Code', background: [], idleSeconds: 0, ...(mode === 'read' ? { text: screenMarker } : {}) }
}
const host = createVoiceRoutes({
    listProviders: () => hasProvider ? [{ id: 'local-test' }] : [], listModels: async () => [{ id: 'test' }, { id: 'second' }],
    async *stream({system, messages}) {
      const screen = JSON.stringify(messages).includes(screenMarker)
      if (screen) screenPrompts++
      const fromWidget = messages.at(-1)?.content[0].text === widgetQuestion
      if (fromWidget) await releaseWidget.promise
      const text = fromWidget ? widgetAnswer : screen ? explanation : system.includes('团队意图判定') ? classify(messages.at(-1).content[0].text)
        : system.includes('任务规划员') ? JSON.stringify({ steps: [
        { member: '小研', input: '梳理实验记录，按样品整理缺陷深度和检测误差。', after: [] },
        { member: '小文', input: '根据实验要点撰写组会汇报，列出结论和下一步建议。', after: [1] },
      ] }) : system.startsWith('你是子代理小研') ? '实验记录概要' : system.startsWith('你是子代理小文') ? '组会报告摘要' : '我们接着聊。'
      if (text === '组会报告摘要') assert.match(system, /实验记录概要/)
      yield { type: 'text-delta', text }
      yield { type: 'finish', reason: { kind: 'completed' } }
    },
}, () => undefined, undefined, {}, launchPet, observe)
const routes = new Map(host.routes.map(r => [r.path, r.handler]))
let beforeNextTurn
const server = createServer((req, res) => {
  if (req.url === '/') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end('<!doctype html><html><meta charset="utf-8"><title>Agent workspace test</title><body style="margin:0;background:#f3f5f7"><div id="app" style="height:100vh"></div><script src="/test.js"></script></body></html>'); return }
  if (req.url === '/test.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(bundle.outputFiles[0].contents); return }
  const path = req.url.split('?')[0]
  if (path === '/voice-pet/v1/turn' && beforeNextTurn) {
    const trigger = beforeNextTurn
    beforeNextTurn = undefined
    trigger()
  }
  const handler = routes.get(path)
  if (handler) void handler(req, res); else res.writeHead(404).end()
})
server.listen(0, '127.0.0.1'); await once(server, 'listening')
let browser
try {
  let executablePath = process.env.DSH_TEST_BROWSER
  if (!executablePath) {
    for (const candidate of ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe']) {
      if (await access(candidate).then(() => true, () => false)) { executablePath = candidate; break }
    }
  }
  if (!executablePath) throw new Error('Set DSH_TEST_BROWSER to a Chromium executable.')
  browser = await chromium.launch({ executablePath, headless: true })
  const page = await browser.newPage({ viewport: { width: 1180, height: 900 } })
  const errors = []
  const modelChanges = []
  let historyReads = 0
  page.on('pageerror', (error) => errors.push(String(error)))
  page.on('request', req => {
    if (/weixin-bot|wechat|weixin\.qq\.com/i.test(req.url())) errors.push('Unexpected messaging request')
    const url = new URL(req.url())
    if (url.pathname.endsWith('/agent') && req.method() === 'GET') {
      historyReads++
      if (!url.searchParams.get('agentId') || req.headers()['x-voice-pet-request'] !== 'agent') errors.push('Unscoped history read')
    }
    if (url.pathname.endsWith('/desktop-pet') && req.method() === 'POST') {
      const data = req.postDataJSON()
      if (data.action === 'chat-model') modelChanges.push(data.model)
    }
  })
  const noMessaging = async () => {
    assert.doesNotMatch(await page.locator('body').innerText(), /微信|机器人设置|托盘提醒|允许远程派工/)
    assert.equal(await page.locator('option[value=wechat], .dvp-bot, .dvp-wechat').count(), 0)
  }
  const base = 'http://127.0.0.1:' + server.address().port
  await page.addInitScript(() => localStorage.setItem('dsh-voice-pet:speech-preferences', JSON.stringify({ tts: 'off', asr: 'off' })))
  await page.goto(base)
  page.setDefaultTimeout(9000)
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await noMessaging()
  await page.getByRole('button', { name: '智能体与人格', exact: true }).click()
  await page.getByLabel('新智能体名称').fill('科研助手')
  await page.getByRole('button', { name: '创建智能体', exact: true }).click()
  await page.getByLabel('系统人格提示词').fill('你是科研伙伴，解释简洁，先给出依据。')
  await page.getByRole('button', { name: '保存智能体配置（保留会话）' }).click()
  await page.getByRole('button', { name: '知识库', exact: true }).click()
  await page.getByLabel('知识库名称').fill('研究计划')
  await page.getByRole('button', { name: '创建 / 关联目录' }).click()
  await page.getByLabel('选择知识库').selectOption({ label: '研究计划' })
  await page.locator('input[type=file]').setInputFiles({ name: '工作计划.md', mimeType: 'text/markdown', buffer: Buffer.from('下周最紧急：周一提交博士论文修改稿。') })
  await page.getByRole('link', { name: '工作计划.md', exact: true }).waitFor({ timeout: 15_000 })
  await page.getByText('已索引', { exact: true }).waitFor()
  await page.getByRole('button', { name: '会话记忆与画像', exact: true }).click()
  await page.getByLabel('手动添加一条固定记忆').fill('我是嵌入式初学者，请从基础概念解释。')
  await page.getByRole('button', { name: '添加固定记忆', exact: true }).click()
  await page.getByLabel('记忆内容').waitFor()
  assert.equal(await page.getByLabel('记忆内容').inputValue(), '我是嵌入式初学者，请从基础概念解释。')
  await page.getByLabel('切换智能体').selectOption({ label: '默认桌宠' })
  await page.getByText('暂无会话记忆。', { exact: true }).waitFor()
  await page.getByLabel('切换智能体').selectOption({ label: '科研助手' })
  await page.getByLabel('记忆内容').waitFor()
  await mkdir(screenshots, { recursive: true })
  const capture = file => page.screenshot({ path: join(screenshots, file + '.png'), fullPage: true })
  await capture('agent-workspace-desktop')
  await page.setViewportSize({ width: 560, height: 900 })
  await capture('agent-workspace-mobile')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2), false, 'Workspace must not overflow narrow layouts')
  await page.setViewportSize({ width: 1120, height: 860 })
  const button = name => page.getByRole('button', { name, exact: true })
  await button('关闭').click()
  await button('管理团队').click()
  const semantic = page.getByLabel('语义切换', { exact: true })
  await semantic.waitFor()
  await noMessaging()
  assert.equal(await semantic.isChecked(), true)
  const saveRouting = async enabled => {
    await semantic.setChecked(enabled)
    await button('保存主代理设置').click()
    await page.getByText('主代理设置已保存。', { exact: true }).waitFor()
    await button('关闭').click()
    await button('管理团队').click()
    assert.equal(await semantic.isChecked(), enabled, 'Reopening the team editor must load the saved preference')
  }
  await saveRouting(false)
  await saveRouting(true)
  await page.getByLabel('子代理名字').fill('小搜')
  await page.getByLabel('子代理人格').fill('自然简洁，语气温和。')
  await button('添加子代理').click()
  await button('小搜 · 网页检索').waitFor()
  await page.getByLabel('子代理名字').fill('小码')
  await page.getByLabel('工作类型').selectOption('code')
  await button('添加子代理').click()
  await button('小码 · 编程与验证').waitFor()
  for (const [name, kind] of [['小文', 'writing'], ['小研', 'custom']]) {
    await page.getByLabel('子代理名字').fill(name)
    await page.getByLabel('工作类型').selectOption(kind)
    await page.getByLabel('工作职责').fill(name === '小研' ? '分析实验数据，标明不确定性。' : '撰写组会报告和总结。')
    await page.getByLabel('专属记忆').fill('按样品编号分组。')
    await button('添加子代理').click()
    await button(name + (kind === 'custom' ? ' · 自定义工作' : ' · 文稿')).waitFor()
  }
  await button('小研 · 自定义工作').click()
  assert.equal(await page.getByLabel('专属记忆').inputValue(), '按样品编号分组。')
  await capture('team-settings')
  await page.setViewportSize({ width: 320, height: 720 })
  assert.ok(await page.locator('.dvp-vtab-content').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  await capture('team-settings-narrow')
  await page.setViewportSize({ width: 1120, height: 860 })
  await button('关闭').click()
  await page.getByText('今天想一起做点什么？').waitFor()
  await capture('home')
  assert.equal(petStarts, 0, 'Desktop pet must be opt-in')
  await button('管理桌宠').click()
  const pet = page.locator('.dvp-desktop')
  const petButton = name => pet.getByRole('button', { name, exact: true })
  const choose = async name => {
    await petButton('调整' + name).click()
    await pet.getByRole('group', { name: name + '的设置' }).waitFor()
  }
  const toggle = async (name, checked) => {
    await pet.getByRole('switch', { name: '显示' + name, checked: !checked }).click()
    await pet.getByRole('switch', { name: '显示' + name, checked }).waitFor()
  }
  const countPets = count => pet.getByText('已显示 ' + count + ' / 3', { exact: true }).waitFor()
  await countPets(0)
  await pet.getByRole('group', { name: '小澜的设置' }).waitFor()
  const previews = pet.locator('.dvp-portrait img')
  assert.equal(await previews.count(), 3)
  const images = await previews.evaluateAll(async nodes => Promise.all(nodes.map(async image => {
    await image.decode()
    return new URL(image.src).searchParams.get('petId')
  })))
  assert.deepEqual(images, ['cat', 'penguin', 'deepseek'])
  const shortcut = page.locator('.dvp-pet-shortcut img')
  assert.equal(await shortcut.getAttribute('src'), await pet.locator('[data-pet=deepseek] .dvp-portrait img').getAttribute('src'))
  const galleryToggle = petButton('表情图鉴 · 24')
  const gallery = pet.getByRole('group', { name: '小澜表情预览' })
  assert.equal(await galleryToggle.getAttribute('aria-expanded'), 'false')
  assert.equal(await gallery.count(), 0)
  await capture('desktop-pet-hidden')
  const previewPosts = []
  const recordPost = req => {
    if (req.method() === 'POST' && new URL(req.url()).pathname.endsWith('/desktop-pet')) previewPosts.push(req.url())
  }
  page.on('request', recordPost)
  await galleryToggle.click()
  const frames = Object.keys(JSON.parse(await readFile('assets/xiaolan/manifest.json', 'utf8')).frames)
  const poses = await gallery.locator('.dvp-pose-grid img').evaluateAll(nodes => Promise.all(nodes.map(async image => {
    await image.decode()
    return [new URL(image.src).searchParams.get('pose'), image.naturalWidth, image.naturalHeight]
  })))
  assert.deepEqual(poses, frames.map(id => [id, 512, 512]))
  const checkPose = async id => {
    await gallery.locator('.dvp-pose-preview img[src$="&pose=' + id + '"]').evaluate(image => image.decode())
    assert.equal(await gallery.locator('button[aria-pressed=true]').count(), 1)
  }
  await checkPose('idle')
  await gallery.getByRole('button', { name: '抱鲸', exact: true }).click()
  await checkPose('happy')
  await capture('desktop-pet-gallery')
  await page.keyboard.press('ArrowRight')
  await checkPose('done')
  await page.keyboard.press('End')
  await checkPose(frames.at(-1))
  await page.keyboard.press('ArrowRight')
  await checkPose('idle')
  await galleryToggle.click()
  assert.equal(await gallery.count(), 0)
  page.off('request', recordPost)
  assert.deepEqual(previewPosts, [], 'Browsing poses must not change desktop state')
  await choose('耄耋')
  assert.equal(await galleryToggle.count(), 0)
  assert.equal(petStarts, 0, 'Choosing a pet for configuration must not start it')
  await toggle('小澜', true)
  await countPets(1)
  assert.equal(petStarts, 1)
  assert.equal(petStates.deepseek.size, 148)
  assert.equal(petStates.deepseek.model, 'test')
  const sharedChat = checked => pet.getByRole('checkbox', { name: '共享主代理对话', checked })
  await sharedChat(true).click()
  await sharedChat(false).waitFor()
  await pet.getByText(/独立临时聊天/).waitFor()
  assert.equal(petStates.deepseek.sharedChat, false)
  await sharedChat(false).click()
  await sharedChat(true).waitFor()
  assert.equal(petStates.deepseek.sharedChat, true)
  await pet.getByText(/保存在当前主代理的会话中/).waitFor()
  await capture('desktop-pet')
  const idleMode = pet.getByRole('combobox', { name: '空闲行为' })
  const idleMinutes = pet.getByRole('combobox', { name: '空闲时长' })
  assert.equal(await idleMode.inputValue(), 'keep')
  assert.equal(await idleMinutes.count(), 0)
  for (const mode of ['nap', 'play', 'auto']) {
    await idleMode.selectOption(mode)
    await pet.locator('select[aria-label="空闲行为"]:enabled option[value="' + mode + '"]:checked').waitFor({ state: 'attached' })
    assert.equal(petStates.deepseek.idleMode, mode)
  }
  assert.equal(await idleMinutes.inputValue(), '3')
  await idleMinutes.selectOption('10')
  await pet.locator('select[aria-label="空闲时长"]:enabled option[value="10"]:checked').waitFor({ state: 'attached' })
  assert.equal(petStates.deepseek.idleMinutes, 10)
  await capture('desktop-pet-idle')
  await petButton('专注 25 分钟').click()
  const endFocus = pet.getByRole('button', { name: /^结束专注/ })
  await endFocus.waitFor()
  assert.ok(petStates.deepseek.focusSeconds > 0 && petStates.deepseek.focusSeconds <= 1500)
  await capture('desktop-pet-focus')
  await toggle('耄耋', true)
  await toggle('咕咕嘎嘎', true)
  await countPets(3)
  assert.equal(petStarts, 3)
  assert.equal(petStates.cat.focusSeconds, 0)
  assert.equal(petStates.penguin.focusSeconds, 0)
  assert.equal(petStates.cat.idleMode, 'keep')
  assert.equal(petStates.penguin.idleMode, 'keep')
  await petButton('回到右下角').click()
  await pet.getByRole('checkbox', { name: '减少动效' }).click()
  await pet.getByRole('checkbox', { name: '减少动效', checked: true }).waitFor()
  assert.deepEqual(homes, ['penguin'])
  assert.ok(petStates.penguin.calm && !petStates.cat.calm && !petStates.deepseek.calm)
  await capture('desktop-pet-all')
  await page.emulateMedia({ colorScheme: 'dark' })
  await choose('耄耋')
  await capture('desktop-pet-dark')
  await page.emulateMedia({ colorScheme: 'light' })
  await choose('小澜')
  assert.equal(await idleMode.inputValue(), 'auto')
  assert.equal(await idleMinutes.inputValue(), '10')
  await endFocus.click()
  await petButton('专注 25 分钟').waitFor()
  assert.equal(petStates.deepseek.focusSeconds, 0)
  await pet.getByRole('slider', { name: /挂件大小/ }).press('End')
  await pet.getByText('220 px', { exact: true }).waitFor()
  await pet.locator('input[type=range]:enabled').waitFor()
  assert.equal(petStates.deepseek.size, 220)
  assert.equal(petStates.cat.size, 148)
  await petButton('休息一下').click()
  await petButton('叫醒小澜').waitFor()
  assert.ok(petStates.deepseek.sleeping && !petStates.cat.sleeping && !petStates.penguin.sleeping)
  await petButton('叫醒小澜').click()
  await petButton('休息一下').waitFor()
  assert.equal(petStates.deepseek.sleeping, false)
  await galleryToggle.click()
  await gallery.getByRole('button', { name: '转圈眼' }).click()
  await checkPose('error')
  assert.equal(petStates.deepseek.mood, 'idle', 'Previewing must not change the active companion')
  for (const width of [560, 375, 320]) {
    await page.setViewportSize({ width, height: 820 })
    const overflow = await page.locator('.dvp-vtab-content, .dvp-desktop, .dvp-pet-card, .dvp-pet-tools, .dvp-pet-options, .dvp-pet-idle, .dvp-pet-gallery, .dvp-pose-grid, .dvp-pet-chat').evaluateAll(nodes =>
      nodes.filter(n => n.scrollWidth > n.clientWidth + 2).map(n => n.className))
    assert.deepEqual(overflow, [], 'Desktop pet overflow at ' + width + 'px')
    assert.equal(await page.locator('.dvp-pet-shortcut').getAttribute('aria-label'), '管理桌宠')
  }
  await capture('desktop-pet-gallery-narrow')
  await galleryToggle.click()
  await capture('desktop-pet-narrow')
  await page.setViewportSize({ width: 1120, height: 860 })
  await toggle('小澜', false)
  await countPets(2)
  assert.equal(petStops, 1)
  await toggle('小澜', true)
  await countPets(3)
  assert.equal(petStarts, 4)
  assert.equal(petStates.deepseek.size, 220)
  petEvents.cat({ type: 'hide' }) // Same message as the native right-click menu.
  await countPets(2)
  assert.equal(petStops, 2)
  assert.deepEqual(Object.keys(petStates).sort(), ['deepseek', 'penguin'])
  petExits.penguin()
  await choose('咕咕嘎嘎')
  await countPets(1)
  await pet.getByRole('alert').waitFor()
  await petButton('重新启动').click()
  await countPets(2)
  assert.equal(await pet.getByRole('alert').count(), 0)
  assert.equal(petStates.penguin.calm, true)
  assert.equal(petStarts, 5)
  await toggle('小澜', false)
  await toggle('咕咕嘎嘎', false)
  await countPets(0)
  assert.equal(petStops, 5)
  await button('关闭').click()
  await button('设置').click()
  await button('桌面挂件').click()
  await countPets(0)
  await button('陪伴模式').click()
  const companion = page.locator('.dvp-companion')
  const companionButton = name => companion.getByRole('button', { name, exact: true })
  const preference = (name, checked) => companion.getByRole('checkbox', { name, checked })
  const setPreference = async (name, checked) => {
    await preference(name, !checked).click()
    await preference(name, checked).waitFor()
  }
  await preference('开启陪伴', false).waitFor()
  assert.deepEqual(observations, [], 'Opening settings must not start observing')
  await setPreference('开启陪伴', true)
  await setPreference('记录活动小结', true)
  await companionButton('暂停').click()
  await companionButton('继续').click()
  await companionButton('暂停').waitFor()
  const goal = companion.getByLabel('临时工作目标', { exact: true })
  const goalText = '核对实验误差，准备组会汇报'
  await goal.fill(goalText)
  await companionButton('设置目标').click()
  await companionButton('更新目标').waitFor()
  await companion.locator('.dvp-co-timeline').filter({ hasText: '编程' }).waitFor()
  assert.equal(await goal.inputValue(), goalText)
  await capture('work-scene')
  const reads = () => observations.filter(mode => mode === 'read').length
  await companionButton('单次读屏').click()
  await companionButton('取消读屏').click()
  await companionButton('单次读屏').waitFor()
  assert.equal(reads(), 0, 'Cancelled countdown must not read a screen')
  await companionButton('单次读屏').click()
  await companionButton('取消读屏').waitFor()
  assert.equal(reads(), 0, 'Screen observation must wait for countdown')
  const preview = companion.getByText(screenMarker)
  await preview.waitFor()
  assert.equal(reads(), 1)
  assert.equal(screenPrompts, 0, 'Local preview must never enter the model automatically')
  await companionButton('交给主代理解读').click()
  await companion.getByText(explanation).waitFor()
  assert.equal(screenPrompts, 1)
  assert.equal(reads(), 1, 'Explanation must reuse the selected preview')
  await capture('companion')
  for (const width of [560, 375, 320]) {
    await page.setViewportSize({ width, height: 820 })
    const overflow = await page.locator('.dvp-vtab-content, .dvp-companion').evaluateAll(nodes =>
      nodes.filter(n => n.scrollWidth > n.clientWidth + 2).map(n => n.className))
    assert.deepEqual(overflow, [], 'Companion overflow at ' + width + 'px')
  }
  await capture('companion-narrow')
  await page.setViewportSize({ width: 1120, height: 860 })
  await companionButton('清除预览').click()
  await preview.waitFor({ state: 'hidden' })
  await companion.getByText(explanation).waitFor({ state: 'hidden' })
  await setPreference('允许对话中单次读屏', true)
  await button('关闭').click()
  await page.locator('.dvp-co-current').filter({ hasText: goalText }).waitFor()
  const submitRead = async () => {
    await page.getByLabel('输入消息').fill('帮我看看电脑屏幕，这个报错怎么处理？')
    await button('发送').click()
    await page.locator('.dvp-co-switch').waitFor()
  }
  await submitRead()
  await button('取消任务').click()
  await page.locator('.dvp-co-switch').waitFor({ state: 'hidden' })
  await submitRead()
  await capture('work-scene-countdown')
  await page.locator('.dvp-co-context').filter({ hasText: '查看读屏预览' }).click()
  await preview.waitFor()
  assert.equal(await companion.getByLabel('想问主代理什么').inputValue(), '这个报错怎么处理？')
  assert.equal(reads(), 2, 'Only the second request may capture a new preview')
  assert.equal(screenPrompts, 1, 'No implicit interpretation of a local preview')
  await companionButton('清除预览').click()
  await companionButton('清除目标').click()
  await companionButton('设置目标').waitFor()
  assert.equal(await goal.inputValue(), '')
  await setPreference('记录活动小结', false)
  await setPreference('开启陪伴', false)
  assert.equal(petStarts, 5, 'Companion settings must not launch another pet')
  await button('关闭').click()
  await button('团队任务').click()
  await button('收起团队').waitFor()
  await noMessaging()
  await button('收起团队').click()
  const ask = async (q, answer) => {
    const replies = page.locator('.dvp-transcript .dvp-bubble[data-side=pet]')
    const before = await replies.count()
    await page.getByLabel('输入消息').fill(q)
    await button('发送').click()
    await replies.nth(before).filter({ hasText: answer }).waitFor()
  }
  const speaker = page.locator('.dvp-team .dvp-team-who')
  await ask(invite, '小码')
  await speaker.filter({ hasText: '小码' }).waitFor()
  await button('回到主代理').waitFor()
  await button('团队任务').click()
  await noMessaging()
  await capture('team-chat')
  await page.setViewportSize({ width: 440, height: 820 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2), false, 'Team overflow')
  await capture('team-narrow')
  await page.setViewportSize({ width: 1120, height: 860 })
  await button('收起团队').click()
  await ask(returnToLead, '科研助手')
  await speaker.filter({ hasText: '科研助手' }).waitFor()
  assert.deepEqual(intents, ['summon', 'main'])
  assert.equal(await button('回到主代理').count(), 0)
  await page.setViewportSize({ width: 1180, height: 900 })
  await button('团队协作').click()
  await page.getByLabel('输入消息').fill('整理红外热成像实验记录，准备组会汇报')
  await button('生成分工').click()
  await button('确认执行 2 步').waitFor()
  await page.getByLabel('第 2 步任务').fill('按样品分组撰写组会报告，列出结论和下一步建议。')
  await button('＋ 添加步骤').click()
  await button('移除第 3 步').click()
  await capture('plan')
  await button('收起团队').click()
  await button('1 项待确认').click()
  assert.match(await page.getByLabel('第 2 步任务').inputValue(), /按样品分组/)
  await button('确认执行 2 步').click()
  await page.getByText('完成 2 / 2 步').waitFor()
  await button('查看结果').last().click()
  await page.getByText('组会报告摘要').waitFor()
  await ask('团队进度', '已完成 2 步')
  await page.emulateMedia({ colorScheme: 'dark' })
  await capture('done-dark')
  for (const width of [900, 700, 440, 360, 320]) {
    await page.setViewportSize({ width, height: 700 })
    const overflow = await page.locator('.dvp-shell, .dvp-chat, .dvp-team, .dvp-team-body, .dvp-composer-area').evaluateAll(nodes =>
      nodes.filter(n => n.scrollWidth > n.clientWidth + 2).map(n => n.className))
    assert.deepEqual(overflow, [], 'Overflow at ' + width + 'px: ' + overflow.join(','))
  }
  assert.equal(await page.getByRole('alert').count(), 0)
  // Keep the actual host and framework connected. Only the Windows pipe is simulated.
  await page.setViewportSize({ width: 1120, height: 860 })
  await button('管理桌宠').click()
  const modelSynced = model => page.waitForResponse(response => {
    const request = response.request()
    if (!response.ok() || request.method() !== 'POST' || !new URL(request.url()).pathname.endsWith('/desktop-pet')) return false
    const data = request.postDataJSON()
    return data.action === 'chat-model' && data.provider === (model ? 'local-test' : '') && data.model === model
  })
  const atOpen = modelSynced('test')
  await toggle('小澜', true)
  await atOpen
  await button('模型与思考等级').click()
  const updated = modelSynced('second')
  await page.getByRole('combobox', { name: '对话模型', exact: true }).selectOption('second')
  await updated
  assert.equal(petStates.deepseek.model, 'second')
  const writes = modelChanges.length
  await button('关闭').click()
  const composer = page.getByLabel('输入消息')
  const draft = '这是还没有发送的草稿'
  const planDraft = '  先帮我规划一份报告  '
  await button('团队协作').click()
  await composer.fill(planDraft)
  const transcript = page.locator('.dvp-transcript')
  const asides = await transcript.locator('.dvp-team-plain').allTextContents()
  assert.ok(asides.length > 0)
  const emit = event => petEvents.deepseek({ ...event, chatKey: petStates.deepseek.chatKey })
  emit({ type: 'chat', open: true })
  // Reproduce the race deterministically. The pet acquires the turn after the
  // click but before the host handles the POST, without relying on poll timing.
  beforeNextTurn = () => emit({ type: 'ask', text: widgetQuestion })
  const conflict = page.waitForResponse(res => res.status() === 409 && new URL(res.url()).pathname.endsWith('/turn'))
  await button('生成分工').click()
  await conflict
  await transcript.getByRole('alert').filter({ hasText: '挂件正在与主代理对话' }).waitFor()
  assert.equal(await composer.inputValue(), planDraft)
  assert.equal(await button('团队协作').getAttribute('aria-pressed'), 'true')
  assert.equal(await transcript.getByText(planDraft.trim(), { exact: false }).count(), 0, 'Rejected turn must not leave a bubble')
  await page.getByText('正在回复桌宠消息…', { exact: true }).waitFor()
  assert.equal(await button('生成分工').isDisabled(), true)
  await button('团队协作').click()
  await composer.fill(draft)
  assert.equal(await button('发送').isDisabled(), true)
  const previousReads = historyReads
  releaseWidget.resolve()
  await transcript.getByText(widgetQuestion, { exact: true }).waitFor()
  await transcript.getByText(widgetAnswer, { exact: true }).waitFor()
  await transcript.getByText('来自小澜挂件', { exact: true }).waitFor()
  assert.equal(await composer.inputValue(), draft)
  assert.deepEqual(await transcript.locator('.dvp-team-plain').allTextContents(), asides)
  await page.waitForResponse(res => res.request().method() === 'GET' && new URL(res.url()).pathname.endsWith('/desktop-pet'))
  assert.equal(historyReads, previousReads + 1, 'An unchanged status poll must not reload history')
  assert.equal(modelChanges.length, writes, 'Pet status changes must not trigger model writes')
  await capture('desktop-pet-shared-chat')
  const followUp = '换到主界面继续刚才的话题'
  await ask(followUp, '我们接着聊。')
  for (let i = 0; i < 100 && petHistories.deepseek?.turns.at(-1)?.transcript !== followUp; i++) await delay(25)
  assert.equal(petHistories.deepseek?.chatKey, petStates.deepseek.chatKey)
  assert.deepEqual(petHistories.deepseek.turns.slice(-2).map(t => [t.transcript, t.reply]),
    [[widgetQuestion, widgetAnswer], [followUp, '我们接着聊。']])
  emit({ type: 'chat', open: false })
  await button('管理桌宠').click()
  await toggle('小澜', false)
  await countPets(0)
  await button('关闭').click()
  assert.equal(await page.getByRole('alert').count(), 0)
  // Local pet actions should stay available before DSH has any model configured.
  assert.ok(modelChanges.length && modelChanges.every(Boolean), 'Loading a model catalog must not clear the choice')
  hasProvider = false
  await page.reload()
  await button('管理桌宠').click()
  await countPets(0)
  const cleared = modelSynced('')
  await toggle('耄耋', true)
  await cleared
  await countPets(1)
  await pet.getByText('本地指令', { exact: true }).waitFor()
  assert.equal(petStates.cat.model, '')
  assert.equal(screenPrompts, 1, 'Preview leaked into a later request')
  assert.equal(reads(), 2, 'Unexpected screen observation')
  await petButton('专注 25 分钟').click()
  await endFocus.waitFor()
  await toggle('耄耋', false)
  await countPets(0)
  assert.deepEqual(errors, [])
  console.log('Browser UI passed: profiles, knowledge, desktop pets, shared chat, model changes, idle preferences, companion controls, local preview and explicit interpretation, isolated notes, semantic switching, plan editing, handoff, review, result, dark and narrow layouts. Screenshots in dist/ui-preview/.')
} finally {
  releaseWidget.resolve()
  await browser?.close(); host.dispose(); server.closeAllConnections(); await new Promise((resolve) => server.close(resolve))
  await rm(probe, { force: true })
  if (prior === undefined) delete process.env.DSH_VOICE_PET_AGENT_PATH; else process.env.DSH_VOICE_PET_AGENT_PATH = prior
  assert.equal(dirname(temp), resolve(tmpdir()))
  await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}
