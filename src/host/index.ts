import type { IncomingMessage, ServerResponse } from 'node:http'
import { HEALTH_PATH, PANEL_ID, type HostHealth } from '../shared/contract'
import { createVoiceRoutes } from './voice-routes'
import type { RouteHandler } from './http'
import type { LlmService } from './agent'
import type { DshEvents } from './dsh-interactions'
import type { Agents, Compaction, Presets } from './native-work'
import type { CredentialStore } from './deepseek-speech'

type Dispose = () => void

interface HostContext {
  on?: DshEvents['on']
  get?(name: 'compaction'): Compaction | undefined
  get?(name: 'agentPresets'): Presets | undefined
  effect(start: () => Dispose, label?: string): unknown
  webServer: {
    register(route: { kind: 'exact'; path: string; handler: RouteHandler }): Dispose
  }
  llm: LlmService
  get?(name: 'agents'): Agents | undefined
  get?(name: 'sessionPersistence'): unknown
  get?(name: 'credentials'): CredentialStore | undefined
}

export const name = PANEL_ID
export const inject = ['webServer', 'llm']

export function apply(ctx: HostContext): void {
  ctx.effect(() => {
    const voice = createVoiceRoutes(ctx.llm, () => ctx.get?.('credentials'), () => ctx.get?.('sessionPersistence') ? ctx.get?.('agents') : undefined,
      { events: ctx.on ? ctx as DshEvents : undefined, presets: () => ctx.get?.('agentPresets'),
        compaction: () => ctx.get?.('compaction') })
    const unregister = [{ path: HEALTH_PATH, handler: serveHealth }, ...voice.routes].map(
      (route) => ctx.webServer.register({ kind: 'exact', ...route }),
    )
    return () => {
      voice.dispose()
      unregister.forEach((dispose) => dispose())
    }
  }, PANEL_ID + ': routes and speech')
}

function serveHealth(request: IncomingMessage, response: ServerResponse): void {
  if (request.method !== 'GET') {
    response.writeHead(405, { Allow: 'GET' }).end()
    return
  }
  const body: HostHealth = { plugin: PANEL_ID, status: 'ready' }
  response.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  response.end(JSON.stringify(body))
}
