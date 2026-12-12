import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { LISTEN_PATH, VAD_FRAME_BYTES, WORKLET_PATH } from '../shared/contract'
import { acceptLocal, query, readBody, sendJson, type RouteHandler } from './http'
import { SpeechProcess } from './speech-process'

const model = new URL('../assets/silero_vad.onnx', import.meta.url)
const worklet = new URL('./microphone.js', import.meta.url)
const leaseMs = 6000

export function createListenRoutes(warmup: () => void) {
  const detector = new SpeechProcess()
  const lifecycle = new AbortController()
  let lease: { id: string; seen: number; inFlight: boolean } | undefined

  const ready = () => existsSync(model)

  const script: RouteHandler = async (request, response) => {
    if (!acceptLocal(request, response, 'GET')) return
    try {
      const source = await readFile(worklet)
      response.writeHead(200, {
        'Content-Type': 'text/javascript; charset=utf-8',
        'Cache-Control': 'no-store',
      })
      response.end(source)
    } catch {
      sendJson(response, 503, { error: '无法加载实时录音模块。' })
    }
  }

  const listen: RouteHandler = async (request, response) => {
    const close = request.method === 'DELETE'
    if (!acceptLocal(request, response, close ? 'DELETE' : 'POST')) return
    const id = query(request).get('session') ?? ''
    if (request.headers['x-voice-pet-request'] !== 'listen' || !/^[0-9a-f-]{36}$/i.test(id)) {
      sendJson(response, 400, { error: '连续对话会话无效。' })
      return
    }
    if (close) {
      if (lease?.id === id) {
        lease = undefined
        detector.stop()
      }
      sendJson(response, 200, {})
      return
    }
    if (!ready() || request.headers['content-type'] !== 'application/octet-stream') {
      sendJson(response, 503, { error: '本机人声检测尚未就绪。' })
      return
    }
    const now = Date.now()
    if (lease && (lease.inFlight || (lease.id !== id && now - lease.seen < leaseMs))) {
      sendJson(response, 409, { error: '已有一个窗口正在处理连续对话。' })
      return
    }
    if (lease?.id !== id || now - lease.seen >= leaseMs) {
      detector.stop()
      if (query(request).get('asr') === 'local') warmup()
      lease = { id, seen: now, inFlight: false }
    }
    const current = lease
    current.inFlight = true
    const controller = new AbortController()
    const abort = () => { if (!response.writableEnded) controller.abort() }
    response.once('close', abort)
    try {
      const frame = await readBody(request, VAD_FRAME_BYTES)
      if (!frame || frame.length !== VAD_FRAME_BYTES) {
        sendJson(response, 400, { error: '人声检测音频帧格式无效。' })
        return
      }
      if (lease !== current) return
      const signal = AbortSignal.any([controller.signal, lifecycle.signal, AbortSignal.timeout(8000)])
      const activity = await detector.run({ operation: 'vad', audio: frame.toString('base64') }, signal)
      current.seen = Date.now()
      sendJson(response, 200, { speech: activity === 'speech' })
    } catch {
      if (lease === current) {
        lease = undefined
        detector.stop()
      }
      sendJson(response, 503, { error: '本机人声检测中断，请重新开启连续对话。' })
    } finally {
      current.inFlight = false
      response.off('close', abort)
    }
  }

  // 回收崩溃、挂起或关闭后未能正常归还的浏览器会话。
  const reap = setInterval(() => {
    if (lease && !lease.inFlight && Date.now() - lease.seen >= leaseMs) {
      lease = undefined
      detector.stop()
    }
  }, 2000)
  reap.unref?.()

  return {
    ready,
    routes: [{ path: WORKLET_PATH, handler: script }, { path: LISTEN_PATH, handler: listen }],
    dispose() {
      lifecycle.abort()
      clearInterval(reap)
      lease = undefined
      detector.stop()
    },
  }
}
