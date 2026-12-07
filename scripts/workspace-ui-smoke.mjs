import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtemp, rm, mkdir, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const temp = await mkdtemp(join(tmpdir(), 'dsh-workspace-ui-'))
const prior = process.env.DSH_VOICE_PET_AGENT_PATH
process.env.DSH_VOICE_PET_AGENT_PATH = join(temp, 'agent.json')
const bundle = await build({ stdin: { contents: `
import React from 'react'; import { createRoot } from 'react-dom/client';
import { WorkspacePanel } from './src/client/WorkspacePanel'; import { styles } from './src/client/styles';
createRoot(document.getElementById('app')).render(<div className="dvp"><style>{styles}</style><div className="dvp-shell"><WorkspacePanel disabled={false} onChanged={() => {}} /></div></div>);
`, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, platform: 'browser', format: 'iife' })
const routes = new Map()
let dispose
const host = await import('../dist/host.js')
host.apply({
  effect(start) { dispose = start() },
  webServer: { register({ path, handler }) { routes.set(path, handler); return () => routes.delete(path) } },
  llm: { listProviders: () => [], listModels: async () => [], async *stream() {} },
})
const server = createServer((req, res) => {
  if (req.url === '/') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end('<!doctype html><html><meta charset="utf-8"><title>Agent workspace test</title><body style="margin:0;background:#f3f5f7"><div id="app"></div><script src="/test.js"></script></body></html>'); return }
  if (req.url === '/test.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(bundle.outputFiles[0].contents); return }
  const handler = routes.get(req.url.split('?')[0])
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
  page.on('pageerror', (error) => errors.push(String(error)))
  const base = 'http://127.0.0.1:' + server.address().port
  await page.goto(base)
  await page.getByLabel('切换智能体').selectOption({ label: '默认桌宠' })
  await page.getByText('管理智能体、知识库和记忆', { exact: true }).click()
  await page.getByLabel('新智能体名称').fill('科研助手')
  await page.getByRole('button', { name: '创建智能体', exact: true }).click()
  await page.getByLabel('系统人格提示词').fill('你是科研伙伴，解释简洁，先给出依据。')
  await page.getByRole('button', { name: '保存智能体配置（保留会话）' }).click()
  await page.getByRole('button', { name: '知识库与文件', exact: true }).click()
  await page.getByLabel('知识库名称').fill('研究计划')
  await page.getByRole('button', { name: '创建 / 关联目录' }).click()
  await page.getByLabel('选择知识库').selectOption({ label: '研究计划' })
  await page.locator('input[type=file]').setInputFiles({ name: '工作计划.md', mimeType: 'text/markdown', buffer: Buffer.from('下周最紧急：周一提交博士论文修改稿。') })
  await page.getByRole('link', { name: '工作计划.md', exact: true }).waitFor({ timeout: 15_000 })
  await page.getByText('已索引', { exact: true }).waitFor()
  await page.getByRole('button', { name: '长期记忆', exact: true }).click()
  await page.getByLabel('主动记住').fill('我是嵌入式初学者，请从基础概念解释。')
  await page.getByRole('button', { name: '添加固定记忆', exact: true }).click()
  await page.getByLabel('记忆内容').waitFor()
  assert.equal(await page.getByLabel('记忆内容').inputValue(), '我是嵌入式初学者，请从基础概念解释。')
  await page.getByLabel('切换智能体').selectOption({ label: '默认桌宠' })
  await page.getByText('暂无长期记忆。', { exact: true }).waitFor()
  await page.getByLabel('切换智能体').selectOption({ label: '科研助手' })
  await page.getByLabel('记忆内容').waitFor()
  await mkdir('outputs', { recursive: true })
  await page.screenshot({ path: 'outputs/agent-workspace-desktop.png', fullPage: true })
  await page.setViewportSize({ width: 560, height: 900 })
  await page.screenshot({ path: 'outputs/agent-workspace-mobile.png', fullPage: true })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2), false, 'Workspace must not overflow narrow layouts')
  assert.deepEqual(errors, [])
  assert.equal(await page.getByRole('alert').count(), 0)
  console.log('Browser UI passed: create/switch agents, edit persona, create/upload/index knowledge, add memory, isolation and narrow layout. Screenshots in outputs/.')
} finally {
  await browser?.close(); dispose?.(); server.closeAllConnections(); await new Promise((resolve) => server.close(resolve))
  if (prior === undefined) delete process.env.DSH_VOICE_PET_AGENT_PATH; else process.env.DSH_VOICE_PET_AGENT_PATH = prior
  assert.equal(dirname(temp), resolve(tmpdir()))
  await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}
