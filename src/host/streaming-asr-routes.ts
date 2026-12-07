import { STREAM_ASR_PATH, VAD_FRAME_BYTES } from '../shared/contract'
import { acceptLocal, query, readBody, sendJson, type RouteHandler } from './http'
import { SpeechProcess } from './speech-process'

export function createStreamingAsrRoutes() {
  // Online state must stay in one CPU worker; never retry one frame on a fresh CUDA stream.
  const worker = new SpeechProcess()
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
      if (session?.id === id) { session = undefined; worker.stop() }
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
      const transcript = await worker.run({ operation: 'online-asr', audio: pcm.toString('base64'), reset: sequence === 0, final }, signal)
      current.sequence++
      current.seen = Date.now()
      if (final) session = undefined
      sendJson(response, 200, { transcript, final, sequence })
    } catch {
      if (session === current) { session = undefined; worker.stop() }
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
    ready, active: () => !!session, routes: [{ path: STREAM_ASR_PATH, handler }],
    dispose() { lifecycle.abort(); clearInterval(reap); session = undefined; worker.stop() },
  }
}
