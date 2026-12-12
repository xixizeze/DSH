import { spawn } from 'node:child_process'
import { stat, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { acceptLocal, readJson, sendJson, type RouteHandler } from './http'
import { expandLocalPath, isAbsoluteLocalPath, isInsideRoot } from '../shared/local-path'
import type { AgentWorkspace } from './agent-workspace'

interface WorkRoots {
  revealRoots(): Promise<string[]>
}

/** 在资源管理器中定位文件或打开目录。只允许用户自己的目录范围。 */
export function createRevealRoute(workspace: AgentWorkspace, work: WorkRoots): RouteHandler {
  return async (request, response) => {
    if (!acceptLocal(request, response, 'POST')) return
    if (request.headers['x-voice-pet-request'] !== 'reveal') {
      sendJson(response, 400, { error: '缺少请求标识。' })
      return
    }
    let body: { path?: unknown }
    try {
      body = (await readJson(request, 8192)) as { path?: unknown }
    } catch {
      sendJson(response, 400, { error: '请求格式无效。' })
      return
    }
    const expanded = expandLocalPath(typeof body?.path === 'string' ? body.path : '')
    if (!expanded || !isAbsoluteLocalPath(expanded)) {
      sendJson(response, 400, { error: '不是有效的绝对路径。' })
      return
    }
    let target: string
    try {
      target = await realpath(expanded)
    } catch {
      sendJson(response, 404, { error: '路径不存在。' })
      return
    }
    let workRoots: string[] = []
    try {
      workRoots = await work.revealRoots()
    } catch {
      workRoots = []
    }
    const roots = [homedir(), workspace.anchor, workspace.dataRoot, workspace.libraryRoot, ...workRoots]
    if (!roots.some((root) => isInsideRoot(root, target))) {
      sendJson(response, 403, { error: '该路径不在允许的目录内。' })
      return
    }
    const info = await stat(target).catch(() => undefined)
    if (!info) {
      sendJson(response, 404, { error: '路径不存在。' })
      return
    }
    try {
      const arg = info.isDirectory() ? target : '/select,' + target
      spawn('explorer.exe', [arg], { detached: true, stdio: 'ignore' }).unref()
    } catch {
      sendJson(response, 500, { error: '无法打开资源管理器。' })
      return
    }
    sendJson(response, 200, { ok: true })
  }
}
