import { STREAM_ASR_PATH, VAD_FRAME_BYTES } from '../shared/contract'
import { acceptLocal, query, readBody, sendJson, type RouteHandler } from './http'
import { SpeechProcess } from './speech-process'
import { StreamingDevice } from './streaming-device'
import type { SpeechCuda } from './speech-cuda'

export function createStreamingAsrRoutes(acceleration: SpeechCuda) {
  const device = new StreamingDevice(acceleration)
  const worker = new SpeechProcess()
  let warming: Promise<void> | undefined
  function warmup() {
    if (session || warming || device.testing || !ready()) return
    const signal = AbortSignal.any([lifecycle.signal, AbortSignal.timeout(15_000)])
    warming = device.device().then(gpu => worker.runOnline(Buffer.alloc(VAD_FRAME_BYTES), true, true, signal, gpu))
      .then(() => {}, () => worker.stop()).finally(() => { warming = undefined })
  }
  const lifecycle = new AbortController()
  let session: { id: string; sequence: number; seen: number; busy: boolean } | undefined
  const ready = () => worker.available('onlineAsr')
  const handler: RouteHandler = async (request, response) => {
    const close = request.method === 'DELETE'
    if (!acceptLocal(request, response, close ? 'DELETE' : 'POST')) return
    const params = query(request)
    const id = params.get('session') ?? ''
    if (request.headers['x-voice-pet-request'] !== 'stream-asr' || !/^[0-9a-f-]{36}$/i.test(id)) {
      sendJson(response, 400, { error: '流式识别会话无效。' }); return
    }
    if (close) {
      if (session?.id === id) { session = undefined; if (!warming) worker.stop() }
      sendJson(response, 200, {}); return
    }
    if (!ready()) {
      sendJson(response, 503, { error: '在线 ASR 模型未安装，请运行 npm run setup:models。' }); return
    }
    if (request.headers['content-type'] !== 'application/octet-stream') {
      sendJson(response, 415, { error: '需要 16 kHz 单声道 PCM16 音频。' }); return
    }
    const sequence = Number(params.get('sequence'))
    const final = params.get('final') === '1'
    if (!params.has('sequence') || !Number.isSafeInteger(sequence) || sequence < 0) {
      sendJson(response, 400, { error: '音频序号无效。' }); return
    }
    if (session && (session.busy || session.id !== id)) {
      sendJson(response, 409, { error: '另一个识别请求尚未释放。' }); return
    }
    if (!session && sequence !== 0 || session && sequence !== session.sequence) {
      sendJson(response, 400, { error: '音频帧丢失或重复，请重新开始本轮识别。' }); return
    }
    session ??= { id, sequence: 0, seen: Date.now(), busy: false }
    const current = session
    current.busy = true
    const controller = new AbortController()
    const onClose = () => { if (!response.writableEnded) controller.abort() }
    response.once('close', onClose)
    const signal = AbortSignal.any([controller.signal, lifecycle.signal, AbortSignal.timeout(20_000)])
    try {
      const pcm = await readBody(request, 8 * VAD_FRAME_BYTES)
      if (!pcm || pcm.length % 2 || (!pcm.length && !final)) throw new Error('音频帧格式无效。')
      signal.throwIfAborted()
      if (session !== current) throw new Error('识别已取消。')
      if (sequence === 0) await warming
      const gpu = sequence === 0 ? await device.device() : undefined
      if (session !== current) throw new Error('识别已取消。')
      const transcript = await worker.runOnline(pcm, sequence === 0, final, signal, gpu)
      current.sequence++
      current.seen = Date.now()
      if (final) session = undefined
      sendJson(response, 200, { transcript, final, sequence })
    } catch {
      if (session === current) { session = undefined; if (!warming) worker.stop() }
      sendJson(response, 502, { error: '流式识别中断，请重新说一次。' })
    } finally {
      current.busy = false
      response.off('close', onClose)
    }
  }
  const reap = setInterval(() => {
    if (session && !session.busy && Date.now() - session.seen > 15_000) {
      session = undefined; worker.stop()
    }
  }, 3000)
  reap.unref()
  return {
    resetFallback: () => worker.resetOnlineFallback(),
    ready, device, warmup, hardware: () => worker.hardware(), active: () => !!session, routes: [{ path: STREAM_ASR_PATH, handler }],
    dispose() { lifecycle.abort(); clearInterval(reap); session = undefined; worker.stop() },
  }
}
