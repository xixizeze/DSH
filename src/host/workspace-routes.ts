import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { WORKSPACE_PATH, KNOWLEDGE_FILE_PATH } from '../shared/workspace'
import { acceptLocal, query, readJson, sendJson, type RouteHandler } from './http'
import type { AgentWorkspace } from './agent-workspace'

export function createWorkspaceRoutes(workspace: AgentWorkspace, busy: () => boolean, lock: (value: boolean) => void) {
  let stopped = false
  const refresh = () => {
    if (!stopped) void workspace.maintenance(busy).catch((error) => { workspace.error = String(error) })
  }
  const timer = setInterval(refresh, 15_000)
  timer.unref()
  const manage: RouteHandler = async (request, response) => {
    const write = request.method === 'POST'
    if (!acceptLocal(request, response, write ? 'POST' : 'GET')) return
    if (write && (request.headers['x-voice-pet-request'] !== 'workspace' || request.headers['content-type'] !== 'application/json')) {
      sendJson(response, 415, { error: '工作区请求格式无效。' }); return
    }
    let locked = false
    try {
      await workspace.ready
      if (write) {
        const data = await readJson(request, 29 * 1024 * 1024)
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('请求数据无效。')
        const body = data as Record<string, unknown>
        // 后台沉淀不占用语音轮次，也不锁住其他界面操作。
        const background = body.action === 'distill-model'
        if (!background && (busy() || workspace.indexing)) { sendJson(response, 409, { error: '正在处理对话或文件，请稍后重试。' }); return }
        if (!background) { lock(true); locked = true }
        if (body.agentId && body.agentId !== workspace.activeId) { sendJson(response, 412, { error: 'Agent 已切换，请刷新。' }); return }
        await workspace.command(body)
      }
      sendJson(response, 200, workspace.view())
    } catch (error) { sendJson(response, 400, { error: error instanceof Error ? error.message : String(error) }) }
    finally { if (locked) { lock(false); refresh() } }
  }
  const download: RouteHandler = async (request, response) => {
    if (!acceptLocal(request, response, 'GET')) return
    try {
      await workspace.ready
      const params = query(request)
      const path = await workspace.filePath(params.get('libraryId') ?? '', params.get('fileId') ?? '')
      const contents = await readFile(path)
      if (contents.length > 20 * 1024 * 1024) throw new Error('文件过大。')
      response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(basename(path)) })
      response.end(contents)
    } catch { sendJson(response, 404, { error: '文件不存在或无法访问。' }) }
  }
  return { routes: [{ path: WORKSPACE_PATH, handler: manage }, { path: KNOWLEDGE_FILE_PATH, handler: download }],
    dispose() { stopped = true; clearInterval(timer) } }
}
