import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, readFile, mkdir, unlink, utimes } from 'node:fs/promises'
import { join, dirname, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { build } from 'esbuild'
import JSZip from 'jszip'

await build({ entryPoints: ['src/host/agent-workspace.ts'], outfile: 'dist/test-workspace.mjs', bundle: true, platform: 'node', format: 'esm' })
const { AgentWorkspace } = await import('../dist/test-workspace.mjs')
const temp = await mkdtemp(join(tmpdir(), 'dsh-workspace-test-'))
const prior = process.env.DSH_VOICE_PET_AGENT_PATH
process.env.DSH_VOICE_PET_AGENT_PATH = join(temp, 'agent.json')
await writeFile(join(temp, 'agent.json'), JSON.stringify({ persona: '我是科研伙伴。' }))
let workspace = new AgentWorkspace()
try {
  await workspace.ready
  assert.equal(workspace.active.persona, '我是科研伙伴。')
  const a = workspace.activeId
  workspace.remember({ transcript: '请记住：我是嵌入式初学者，正在学单片机。', reply: '好的。' }, 'beginner')
  assert.ok(workspace.active.memories.some((m) => m.text.includes('初学者')))
  for (let i = 0; i < 3; i++) workspace.remember({ transcript: '最近正在写博士论文，第' + i + '段需要修改。', reply: '收到。' }, 'paper-' + i)
  await workspace.command({ action: 'distill' })
  assert.ok(workspace.active.memories.some((m) => m.kind === 'observation' && m.text.includes('论文')))
  await workspace.command({ action: 'create-library', name: '科研资料' })
  const library = workspace.libraries[0]
  const upload = (name, text) => workspace.command({ action: 'upload', libraryId: library.id, name, content: Buffer.from(text).toString('base64') })
  await upload('下周工作计划.md', '# 下周工作计划\n最紧急：周一 12 点前提交博士论文修改稿。周五整理实验数据。')
  await workspace.maintenance()
  assert.equal(library.files[0].status, 'ready')
  let context = workspace.context('下周最紧急的事情是什么？', 300)
  assert.ok(context.supplement.includes('周一 12 点'))
  assert.equal(context.sources[0].name, '下周工作计划.md')
  assert.ok(context.sources.every((s) => workspace.active.libraryIds.includes(s.libraryId)))

  // Real DOCX parser, not a mocked extraction path.
  const zip = new JSZip()
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
  zip.file('word/document.xml', '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>本科论文草稿：热成像检测材料缺陷。</w:t></w:r></w:p></w:body></w:document>')
  await workspace.command({ action: 'upload', libraryId: library.id, name: '本科论文.docx', content: (await zip.generateAsync({ type: 'nodebuffer' })).toString('base64') })
  await workspace.maintenance()
  const doc = library.files.find((f) => f.name.endsWith('.docx'))
  assert.equal(doc.status, 'ready', doc.error)
  assert.match(doc.chunks.join(''), /热成像/)
  const content = 'BT /F1 12 Tf 20 100 Td (Birthday: June 1. Important meeting Monday.) Tj ET'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ]
  let pdf = '%PDF-1.4\n', offsets = [0]
  objects.forEach((object, i) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${i + 1} 0 obj\n${object}\nendobj\n` })
  const xref = Buffer.byteLength(pdf)
  pdf += 'xref\n0 6\n0000000000 65535 f \n' + offsets.slice(1).map((offset) => String(offset).padStart(10, '0') + ' 00000 n \n').join('')
  pdf += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  await upload('birthday.pdf', pdf)
  await workspace.maintenance()
  const pdfFile = library.files.find((f) => f.name.endsWith('.pdf'))
  assert.equal(pdfFile.status, 'ready', pdfFile.error)
  assert.match(pdfFile.chunks.join(''), /Birthday/)
  await assert.rejects(upload('../escape.md', 'bad'), /文件名/)
  await assert.rejects(upload('bad.exe', 'bad'), /文件名/)

  const originalFileId = library.files.find((f) => f.name.endsWith('.md')).id
  await upload('下周工作计划.md', '# 工作计划\n最紧急：周二 10 点前提交开题报告。')
  const filePath = await workspace.filePath(library.id, originalFileId)
  await utimes(filePath, new Date(), new Date(Date.now() + 2000))
  await workspace.maintenance()
  context = workspace.context('下周最紧急的事情', 300)
  assert.match(context.sources[0].excerpt, /周二/)
  assert.ok(!context.sources.some((s) => s.excerpt.includes('周一 12 点')))

  await workspace.command({ action: 'create-agent', name: '生活伙伴' })
  const b = workspace.activeId
  assert.notEqual(a, b)
  assert.equal(workspace.active.turns.length, 0)
  assert.equal(workspace.active.memories.length, 0)
  context = workspace.context('博士论文和嵌入式初学者', 300)
  assert.equal(context.sources.length, 0)
  assert.equal(context.supplement, '')
  await workspace.command({ action: 'mount-library', id: library.id, mounted: true })
  assert.ok(workspace.context('下周最紧急的事情', 300).sources.length)
  assert.equal(workspace.active.memories.length, 0, 'Shared knowledge must not share memory')
  workspace.remember({ transcript: '我的生日是六月一日。', reply: '好的。' }, 'birthday')
  await workspace.command({ action: 'distill' })
  await workspace.command({ action: 'switch-agent', id: a })
  assert.equal(workspace.active.turns.length, 4)
  assert.ok(!workspace.context('生日', 300).supplement.includes('六月一日'))

  const beginner = workspace.active.memories.find((m) => m.text.includes('初学者'))
  await workspace.command({ action: 'forget-memory', id: beginner.id })
  await workspace.command({ action: 'distill' })
  assert.ok(!workspace.active.memories.some((m) => m.text.includes('初学者')))
  const forgottenContext = workspace.context('我是不是嵌入式初学者', 300)
  assert.ok(!forgottenContext.turns.some((t) => t.id === 'beginner'))
  assert.ok(!forgottenContext.supplement.includes('我是嵌入式初学者'))

  await workspace.command({ action: 'save-memory', text: '固定偏好：回答使用中文。', pinned: true })
  await workspace.command({ action: 'save-memory', text: '已经过期的临时安排。', pinned: false })
  const expired = workspace.active.memories.find((m) => m.text.startsWith('已经过期'))
  expired.lastUsed = '2000-01-01T00:00:00.000Z'
  await workspace.maintenance()
  assert.ok(!workspace.active.memories.includes(expired))
  assert.ok(workspace.active.memories.some((m) => m.pinned))
  const toArchive = workspace.active.memories.find((m) => m.pinned)
  await workspace.command({ action: 'archive-memory', id: toArchive.id, libraryId: library.id })
  await workspace.maintenance()
  assert.ok(!workspace.active.memories.some((m) => m.id === toArchive.id))
  assert.ok(library.files.some((f) => f.name === '记忆-' + toArchive.id + '.md'))

  for (let i = 0; i < 25; i++) workspace.remember({ transcript: '博士论文实验计划' + i + '。'.repeat(180), reply: '讨论实验步骤。'.repeat(50) }, 'long-' + i)
  await workspace.command({ action: 'compact' })
  assert.ok(workspace.active.summary.length)
  assert.equal(workspace.active.turns.length, 29, 'Compression must preserve original history')
  context = workspace.context('论文下一步怎么做？', 500)
  assert.ok(context.turns.length < 29)
  assert.ok(workspace.active.usage.input + workspace.active.usage.reserve <= workspace.active.windowTokens)
  assert.throws(() => workspace.context('超长输入'.repeat(10000), 500), /超过上下文/)
  await workspace.flush()
  workspace.dispose()
  workspace = new AgentWorkspace()
  await workspace.ready
  assert.equal(workspace.activeId, a)
  assert.equal(workspace.active.turns.length, 29)
  assert.equal(workspace.profiles.find((p) => p.id === b).turns[0].transcript, '我的生日是六月一日。')
  assert.ok(workspace.context('最紧急的事情', 300).sources.length, 'Index must persist across restart')

  const restoredLibrary = workspace.libraries[0]
  await unlink(await workspace.filePath(restoredLibrary.id, originalFileId))
  await workspace.maintenance()
  assert.ok(!workspace.context('下周最紧急的事情', 300).sources.some((s) => s.fileId === originalFileId))
  restoredLibrary.files.push({ id: 'escape', name: '../outside.txt', status: 'ready', chunks: [], hash: '', modifiedAt: '' })
  await writeFile(join(dirname(restoredLibrary.path), 'outside.txt'), 'not in library')
  await assert.rejects(workspace.filePath(restoredLibrary.id, 'escape'), /边界/)
  restoredLibrary.files = restoredLibrary.files.filter((f) => f.id !== 'escape')

  const oldRoot = workspace.dataRoot
  const moved = join(temp, 'moved'), newLibraries = join(temp, 'new-libraries')
  await workspace.command({ action: 'paths', dataRoot: moved, libraryRoot: newLibraries })
  assert.equal(workspace.dataRoot, moved)
  assert.ok(await readFile(join(oldRoot, 'workspace.json')), 'Migration must retain original files')
  await workspace.flush(); workspace.dispose()
  workspace = new AgentWorkspace(); await workspace.ready
  assert.equal(workspace.dataRoot, moved)
  assert.equal(workspace.activeId, a)
  assert.equal(workspace.active.turns.length, 29)
  const occupied = join(temp, 'occupied'); await mkdir(occupied); await writeFile(join(occupied, 'keep.txt'), 'keep')
  await assert.rejects(workspace.command({ action: 'paths', dataRoot: occupied, libraryRoot: newLibraries }), /必须为空/)
  console.log('Workspace passed: migration, persistent isolated agents, shared mounts, DOCX extraction, live updates/removals, path boundaries, explicit/observed memories, forgetting, expiry, archiving and bounded context.')
} finally {
  await workspace.flush().catch(() => {}); workspace.dispose()
  if (prior === undefined) delete process.env.DSH_VOICE_PET_AGENT_PATH
  else process.env.DSH_VOICE_PET_AGENT_PATH = prior
  assert.equal(dirname(temp), resolve(tmpdir()))
  await rm(temp, { recursive: true, force: true, maxRetries: 5 })
}
