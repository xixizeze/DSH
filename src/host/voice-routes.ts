import { NativeWork, workError, type Agents, type Runtime } from './native-work'
import { createRevealRoute } from './reveal-route'
import { AgentWorkspace, ContextBudgetError, type LlmComplete } from './agent-workspace'
import { Team } from './team'
import { TEAM_PATH } from '../shared/team'
import { DesktopPet, type PetLauncher } from './desktop-pet'
import { Companion, type Observer } from './companion'
import { COMPANION_PATH } from '../shared/companion'
import { createTidyRoute } from './desktop-tidy'
import { TIDY_PATH } from '../shared/desktop-tidy'
import { PET_PATH } from '../shared/desktop-pet'
import { createWorkspaceRoutes } from './workspace-routes'
import { StreamingSpeech, writeEvent } from './streaming-output'
import { createStreamingAsrRoutes } from './streaming-asr-routes'
import {
  WORK_PATH, REVEAL_PATH, ACCELERATION_PATH, AGENT_PATH, CANCEL_TURN_PATH, CREDENTIAL_PATH, MAX_PCM_BYTES, MAX_PERSONA_CHARS, MAX_TRANSCRIPT_CHARS,
  MODELS_PATH, REASONING_PATH, SAMPLE_RATE, TRANSCRIBE_PATH, TURN_PATH,
  defaultSpeech, isCloudVoice, isEndpointMode, isLocalVoice, isSpeechEngine,
  type ModelCatalog, type ModelOption, type ReasoningOptions, type SpeechPreferences, type VoiceReply,
} from '../shared/contract'
import { SpeechProcess } from './speech-process'
import { SpeechCuda } from './speech-cuda'
import { acceptLocal, query, readBody, readJson, sendJson, type RouteHandler } from './http'
import { createListenRoutes } from './listen-routes'
import { createAgent, type LlmService } from './agent'
import {
  PLUGIN_KEY, DeepSeekSpeechError, credentialStatus, resolveSpeechKey,
  synthesizeDeepSeek, transcribeDeepSeek, type CredentialStore,
} from './deepseek-speech'

const failure = {
  asr: '本机语音识别失败。请检查语音模型是否就绪，再试一次。',
  llm: 'DSH 模型暂未返回可用文本。请检查所选模型和 DSH 登录状态，再试一次。',
  tts: '回复已生成，本机语音合成失败。可以查看文字回复。',
}

export function createVoiceRoutes(llm: LlmService, credentials: () => CredentialStore | undefined, services: () => Agents | undefined = () => undefined, runtime: Runtime = {}, launchPet?: PetLauncher, observer?: Observer) {
  const acceleration = new SpeechCuda()
  const speech = new SpeechProcess(acceleration)
  const recognizer = new SpeechProcess(acceleration)
  const online = createStreamingAsrRoutes(acceleration)
  const listener = createListenRoutes(online.warmup)
  let recognizing = false
  let currentTurn: { id: string; controller: AbortController } | undefined
  const workspace = new AgentWorkspace()
  const work = new NativeWork(workspace, services, runtime)
  const fastEfforts = new Map<string, string>()
  const complete: LlmComplete = async ({ provider, model, system, user, maxTokens, signal, fast }) => {
    const effort = fast && fastEfforts.get(JSON.stringify([provider, model]))
    let text = ''
    let blocks = ''
    for await (const chunk of llm.stream({
      provider, model, system, maxTokens, signal, ...(effort ? { reasoningEffort: effort } : {}),
      messages: [{ role: 'user', content: [{ type: 'text', text: user }] }],
    })) {
      signal.throwIfAborted()
      if (chunk.type === 'text-delta' && chunk.text) text += chunk.text
      if (chunk.type === 'block-end' && chunk.block?.type === 'text') blocks += chunk.block.text
      if (chunk.type === 'finish' && ['error', 'aborted', 'max-tokens'].includes(chunk.reason?.kind ?? '')) throw new Error('模型未能完成回复。')
    }
    return text || blocks
  }
  workspace.connectLlm(complete)
  const team = new Team(workspace, work, complete)
  const pet = new DesktopPet(workspace, team.jobs, complete, launchPet)
  let announcing: AbortController | undefined
  const agent = createAgent(llm, workspace)
  const lifecycle = new AbortController()
  let cachedDraft: { key: string; at: number; answer: { reply: string; usedClock: boolean } } | undefined
  let busy = false
  let settingAgent = false
  const companion = new Companion(workspace, complete,
    () => busy || settingAgent || recognizing || !!announcing || work.busy() || pet.sharedBusy() || pet.isQuiet(),
    text => pet.nudge(text), validModel, observer)
  companion.onForget = () => pet.forgetScreen()
  pet.shared = {
    busy: () => busy || settingAgent || work.busy(),
    validModel,
    async companion(provider, model, input, signal, countdown) {
      const text = await companion.handle(input, { provider, model }, signal, countdown)
      if (text !== undefined) {
        cachedDraft = undefined
        return { text, expiresInMs: companion.remaining }
      }
    },
    async reply(provider, model, text, signal) {
      if (!validModel(provider, model)) throw new Error('当前未选定有效模型。')
      cachedDraft = undefined
      workspace.noteModel(provider, model)
      const result = await agent.reply(provider, model, text, signal, undefined, undefined,
        team.jobs.briefing() + companion.briefing(), true)
      return result.reply
    },
  }
  team.onLeader = (text, route, signal, countdown) => companion.handle(text, route, signal, countdown)
  const management = createWorkspaceRoutes(workspace, () => work.busy() || pet.sharedBusy() || busy || settingAgent || recognizing || online.active(),
    (value) => { settingAgent = value; cachedDraft = undefined; if (!value) { team.sync(); pet.sync(); void companion.sync() } })

  const teamRoute = team.routeHandler(async (text, data) => {
    if (busy || settingAgent || announcing || !isLocalVoice(data.localVoice) || !isCloudVoice(data.cloudVoice))
      throw new Error('当前正在对话，请稍后播报。')
    const controller = announcing = new AbortController()
    const signal = AbortSignal.any([controller.signal, lifecycle.signal, AbortSignal.timeout(25_000)])
    try {
      if (data.tts === 'local') return await speech.run({ operation: 'tts', text, voice: data.localVoice }, signal)
      if (data.tts === 'deepseek') {
        const key = await resolveSpeechKey(credentials())
        signal.throwIfAborted()
        if (key) return await synthesizeDeepSeek(text, data.cloudVoice, key, signal)
      }
      throw new Error('语音合成未就绪。')
    } finally { announcing = undefined }
  })

  const accelerationStatus: RouteHandler = async (request, response) => {
    const installing = request.method === 'POST'
    if (!acceptLocal(request, response, installing ? 'POST' : 'GET')) return
    if (installing && request.headers['x-voice-pet-request'] !== 'accelerator') {
      sendJson(response, 415, { error: 'GPU 组件请求格式无效。' })
      return
    }
    const test = installing && query(request).get('test') === 'zipformer'
    if (test) {
      if (busy || recognizing || online.active() || online.device.testing) {
        sendJson(response, 409, { error: '请在对话空闲时测速。' })
        return
      }
      try {
        await online.device.benchmark(AbortSignal.any([lifecycle.signal, AbortSignal.timeout(60_000)]))
        if (!online.active()) online.resetFallback()
      } catch (error) {
        sendJson(response, 503, { error: error instanceof Error && !('code' in error) ? error.message : '测速失败，请检查模型与样本文件。' })
        return
      }
    }
    const status = installing && !test ? await acceleration.startInstall() : await acceleration.status()
    const stream = online.hardware()
    const asr = recognizer.hardware()
    const tts = speech.hardware()
    sendJson(response, status.state === 'installing' && installing ? 202 : 200, {
      online: stream.device, onlineFallback: stream.fallback, timing: await online.device.timing(),
      ...status, asr: asr.device, tts: tts.device, asrFallback: asr.fallback, ttsFallback: tts.fallback,
    })
  }

  const catalog: RouteHandler = async (request, response) => {
    if (!acceptLocal(request, response, 'GET')) return
    try {
      await workspace.ready
      const providers = getProviders(llm)
      const requested = query(request).get('provider') || ''
      let provider = providers.find((entry) => entry.id === requested)
        ?? providers.find((entry) => entry.id === 'deepseek-account')
        ?? providers.find((entry) => entry.id === 'deepseek')
        ?? providers[0]
      let models = provider ? await llm.listModels(provider.id) : []
      if (!requested && !models.length) {
        const official = providers.find((entry) => entry.id === 'deepseek-official')
        if (official && official !== provider) {
          const available = await llm.listModels(official.id)
          if (available.length) {
            provider = official
            models = available
          }
        }
      }
      const localAsr = speech.available('asr')
      const localTts = speech.available('tts')
      const body: ModelCatalog = {
        provider: provider?.id ?? '',
        providers,
        models: models.flatMap((model) => {
          const id = model.id || model.name
          return id ? [{ id, name: model.name || id }] : []
        }),
        speechReady: localAsr && localTts,
        speech: { localAsr, localTts, streamingAsr: online.ready(), vadReady: listener.ready(), ...await credentialStatus(credentials()) },
        agent: await agent.state(),
        agentId: workspace.activeId,
        teamEnabled: !!workspace.active.team,
        native: work.available(), defaultCwd: work.defaultCwd,
        project: await work.project().catch(() => undefined),
      }
      sendJson(response, 200, body)
    } catch {
      sendJson(response, 502, { error: '无法读取 DSH 模型列表。请检查模型配置或稍后重试。' })
    }
  }

  async function reasoningOptions(provider: string, model: string, signal: AbortSignal): Promise<ReasoningOptions> {
    const info = await llm.resolveModelInfo?.(provider, model, signal)
    const options = info?.reasoning ?? { efforts: [] }
    // Reuse advertised capabilities. Don't add another model lookup to every turn.
    const fast = ['off', 'none', 'minimal', 'low'].find(id => options.efforts.some(e => e.id === id))
    const key = JSON.stringify([provider, model])
    if (fast) fastEfforts.set(key, fast)
    else fastEfforts.delete(key)
    return options
  }

  const reasoning: RouteHandler = async (request, response) => {
    if (!acceptLocal(request, response, 'GET')) return
    const params = query(request)
    const provider = params.get('provider') ?? ''
    const model = params.get('model') ?? ''
    if (!validModel(provider, model)) {
      sendJson(response, 400, { error: '请选择 DSH 已配置的模型。' })
      return
    }
    try {
      const signal = AbortSignal.any([lifecycle.signal, AbortSignal.timeout(8000)])
      const options = await reasoningOptions(provider, model, signal)
      sendJson(response, 200, options)
    } catch {
      sendJson(response, 502, { error: '暂时无法读取这个模型的思考等级。' })
    }
  }

  function validModel(provider: string, model: string): boolean {
    return !!model && model.length <= 256 && getProviders(llm).some((entry) => entry.id === provider)
  }

  const turn: RouteHandler = async (request, response) => {
    if (!acceptLocal(request, response, 'POST')) return
    try { await workspace.ready } catch (error) { sendJson(response, 503, { error: String(error) }); return }
    const requestedAgent = query(request).get('agentId')
    if (requestedAgent && requestedAgent !== workspace.activeId) { sendJson(response, 412, { error: 'Agent 已切换，请重新开始本轮对话。' }); return }
    const streaming = query(request).get('stream') === '1'
    const draft = streaming && query(request).get('draft') === '1'
    let output: StreamingSpeech | undefined
    const fromText = request.headers['content-type'] === 'application/json'
    const native = work.available()
    const projectId = query(request).get('projectId')
    const workId = query(request).get('workId')
    if (workId !== null && (!workId || draft || !streaming || !fromText || !requestedAgent)) {
      sendJson(response, 400, { error: '工作模式仅接受确认后的文字。' })
      return
    }
    if (request.headers['x-voice-pet-request'] !== 'turn'
      || (!fromText && request.headers['content-type'] !== 'application/octet-stream')) {
      sendJson(response, 415, { error: '请求的语音格式无效。' })
      return
    }

    if (busy || settingAgent || work.busy() || pet.sharedBusy()) {
      sendJson(response, 409, { error: pet.sharedBusy() ? '挂件正在与主代理对话，请稍后再发。' : '已有一轮语音对话正在处理。' })
      return
    }

    const params = query(request)
    const provider = params.get('provider') || ''
    const model = params.get('model') || ''
    if (!validModel(provider, model)) {
      sendJson(response, 400, { error: '请选择 DSH 已配置的模型。' })
      return
    }
    const reasoningEffort = params.get('reasoningEffort') ?? undefined
    if (reasoningEffort !== undefined && (!reasoningEffort || reasoningEffort.length > 128)) {
      sendJson(response, 400, { error: '思考等级无效。' })
      return
    }
    workspace.noteModel(provider, model)
    const settings = parseSpeech(params)
    if (!settings) {
      sendJson(response, 400, { error: '语音引擎或音色配置无效。' })
      return
    }
    if (!fromText && settings.asr === 'off') {
      sendJson(response, 400, { error: '语音识别已关闭，请改用文字发送。' })
      return
    }
    if ((!fromText && settings.asr === 'local' && !recognizer.available('asr'))
      || (!draft && settings.tts === 'local' && !speech.available('tts'))) {
      sendJson(response, 503, { error: '所选本机语音模型尚未安装。请执行 npm run setup:models。' })
      return
    }

    announcing?.abort()
    busy = true
    let stage: keyof typeof failure = 'asr'
    const client = new AbortController()
    currentTurn = { id: params.get('turnId') ?? '', controller: client }
    const timeout = AbortSignal.timeout(native ? 600_000 : 90_000)
    const signal = AbortSignal.any([client.signal, timeout, lifecycle.signal])
    const result: VoiceReply = { transcript: '', reply: '' }
    const turnId = params.get('turnId') ?? ''
    let accepted = false
    let remembered = false
    let partialReply = ''
    const onClose = () => { if (!response.writableEnded) client.abort() }
    response.once('close', onClose)
    const respond = async () => {
      if (response.destroyed || client.signal.aborted || lifecycle.signal.aborted) return
      if (result.reply && !result.aside) {
        const { transcript, reply, usedClock } = result
        cachedDraft = undefined
        result.turns = agent.remember({ transcript, reply, usedClock }, turnId)
        remembered = true
      }
      await workspace.flush().catch((error) => { result.error = '本地会话存储失败：' + String(error) })
      sendJson(response, 200, result)
    }

    try {
      if (reasoningEffort !== undefined) {
        stage = 'llm'
        const options = await reasoningOptions(provider, model, AbortSignal.any([signal, AbortSignal.timeout(8000)]))
        signal.throwIfAborted()
        if (!options.efforts.some(({ id }) => id === reasoningEffort)) {
          sendJson(response, 400, { error: '当前模型不支持这个思考等级，请刷新模型后重新选择。' })
          return
        }
        stage = 'asr'
      }
      const useCloud = (!fromText && settings.asr === 'deepseek') || (!draft && settings.tts === 'deepseek')
      const key = useCloud ? await resolveSpeechKey(credentials()) : undefined
      signal.throwIfAborted()
      if (useCloud && !key) {
        sendJson(response, 422, { error: '请在语音设置中配置 DeepSeek API Key。' })
        return
      }

      if (fromText) {
        const body = await readJson(request, MAX_TRANSCRIPT_CHARS * 6 + 128)
        if (!body || typeof body !== 'object' || !('transcript' in body)
          || typeof body.transcript !== 'string' || body.transcript.length > MAX_TRANSCRIPT_CHARS) {
          sendJson(response, 400, { error: '转写为空或超过单轮文本容量。' })
          return
        }
        result.transcript = body.transcript.trim()
      } else {
        const pcm = await readBody(request, MAX_PCM_BYTES)
        signal.throwIfAborted()
        if (!pcm || !validPcm(pcm)) {
          sendJson(response, 400, { error: '音频片段太短、过长或格式无效。' })
          return
        }
        if (recognizing) {
          sendJson(response, 409, { error: '正在识别上一段音频，请重试。' })
          return
        }
        result.transcript = await recognize(pcm, settings.asr, key, signal)
      }
      signal.throwIfAborted()
      if (!result.transcript) {
        sendJson(response, 422, { error: '没听清楚，请靠近麦克风再说一次。' })
        return
      }

      const bound = native ? await work.project() : undefined
      if ((native || projectId || workId) && (!native || !requestedAgent || bound?.id !== (projectId || workId || undefined) || (projectId && workId))) {
        sendJson(response, 412, { error: '工作区已切换，请刷新桌宠再发送。' })
        return
      }
      if (native && !draft && workspace.active.turns.some(t => t.id === turnId)) {
        sendJson(response, 412, { error: '该消息已提交，请勿重复发送。' })
        return
      }
      const briefing = () => team.jobs.briefing() + (!draft && !workId ? companion.briefing() : '')
      const nativeReply = async () => work.reply(bound?.id, workspace.activeId, turnId, result.transcript,
        { provider, model, ...(reasoningEffort ? { reasoningEffort } : {}) }, signal, event => {
          if (!streaming && event.type === 'interaction') throw new Error('当前请求不支持交互。')
          if (streaming && !response.destroyed && !signal.aborted) response.write(JSON.stringify(event) + '\n')
        }, briefing(), !workId)
      // Only final user utterances can route work. Do not speculate with a private assignment.
      const beginStream = () => {
        if (response.headersSent) return
        response.writeHead(200, {
          'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store',
          'X-Accel-Buffering': 'no',
        })
        response.flushHeaders()
      }
      const continuous = params.get('continuous') || undefined
      const countdown = fromText && !continuous ? async () => {
        if (!streaming) return
        beginStream()
        await writeEvent(response, { type: 'screen-countdown', seconds: 3 }, signal)
      } : undefined
      const aside = !workId && !draft ? await team.handle(result.transcript, turnId,
        { provider, model, reasoningEffort }, continuous, signal, projectId, countdown) : undefined
      signal.throwIfAborted()
      if (aside) {
        result.id = turnId
        result.aside = { speaker: aside.speaker, sleeping: aside.sleeping,
          ...(companion.answerMatches(aside.reply) ? { screenId: companion.screenId } : {}) }
        if (aside.sleeping && !aside.reply) result.transcript = ''
        if (aside.member) {
          settings.localVoice = aside.member.localVoice
          settings.cloudVoice = aside.member.cloudVoice
        }
        cachedDraft = undefined
      }
      accepted = !draft && !workId && !aside
      const commandText = result.transcript.replace(/\s+/g, '')
      const negative = /不要|不用|别|无需|先不/.test(commandText)
      const compactCommand = !negative && commandText.length <= 30
        && /压缩|精简|缩短/.test(commandText) && /上下文|对话|历史/.test(commandText)
      const memoryCommand = !negative && commandText.length <= 30
        && /沉淀|整理|保存/.test(commandText) && /记忆/.test(commandText)
      let localAnswer: { reply: string; usedClock: boolean } | undefined
      if (aside || (draft && workspace.active.team)) {
        localAnswer = { reply: aside?.reply ?? '', usedClock: false }
      } else if (!workId && (compactCommand || memoryCommand)) {
        const before = workspace.active.usage.input
        let reply: string
        if (compactCommand) {
          if (!draft) await workspace.command({ action: 'compact' })
          const after = draft ? before : workspace.active.usage.input
          reply = native && !draft ? '桌宠已整理本地历史。' + await work.compact(bound?.id, { provider, model }, signal)
            : `上下文已压缩：估算输入占用 ${before} → ${after} tokens，原始对话仍保留在归档里。`
        } else if (draft) {
          reply = '正在整理记忆。'
        } else {
          try {
            const result = await workspace.startDistillModel(provider, model)
            reply = result.started
              ? `正在后台整理 ${result.pending} 轮对话的记忆，完成后可以在记忆面板查看新增条目。`
              : '没有新的对话需要沉淀。'
          } catch {
            await workspace.command({ action: 'distill' })
            reply = '模型沉淀暂不可用，已用规则整理最近的自述记忆。'
          }
        }
        localAnswer = { reply, usedClock: false }
      }
      if (streaming) {
        beginStream()
        output = new StreamingSpeech(settings.tts === 'off' ? async () => {} : async (text) => {
          signal.throwIfAborted()
          const audio = settings.tts === 'deepseek' && key
            ? await synthesizeDeepSeek(text, settings.cloudVoice, key, signal)
            : await speech.run({ operation: 'tts', text, voice: settings.localVoice }, signal)
          await writeEvent(response, { type: 'audio', audio }, signal)
        })
        stage = 'llm'
        // 云端识别只有整句结果：先把转写回传，界面才能显示“你说”的内容。
        if (!fromText) await writeEvent(response, { type: 'transcript', text: result.transcript }, signal)
        if (workId) {
          stage = 'llm'
          result.reply = await nativeReply()
          await writeEvent(response, { type: 'text', delta: result.reply }, signal)
          stage = 'tts'
          if (settings.tts !== 'off') await output.push(result.reply.slice(0, 500))
          await output.finish()
          await writeEvent(response, { type: 'done', result }, signal)
          response.end()
          return
        }
        const draftKey = JSON.stringify([workspace.activeId, workspace.revision, projectId, provider, model, reasoningEffort, result.transcript])
        const emit = async (delta: string) => {
          if (!draft) partialReply += delta
          await writeEvent(response, { type: 'text', delta }, signal)
          if (!draft) await output!.push(delta)
        }
        const reuse = !draft && !companion.briefing() && cachedDraft?.key === draftKey && Date.now() - cachedDraft.at < 15_000 ? cachedDraft.answer : undefined
        if (native && !localAnswer) {
          localAnswer = { reply: draft ? '' : await nativeReply(), usedClock: false }
        }
        const answer = localAnswer ?? reuse ?? await agent.reply(provider, model, result.transcript, signal, reasoningEffort, emit, briefing())
        if (localAnswer || reuse) await emit((localAnswer ?? reuse)!.reply)
        if (draft && !native && !workspace.active.team && !answer.usedClock) cachedDraft = { key: draftKey, at: Date.now(), answer }
        result.reply = answer.reply
        result.usedClock = answer.usedClock
        if (!aside && (!native || (!compactCommand && !memoryCommand && !draft))) result.sources = workspace.active.usage.sources
        stage = 'tts'
        if (!draft) await output.finish()
        signal.throwIfAborted()
        if (!draft && !aside) {
          cachedDraft = undefined
          result.turns = agent.remember({ transcript: result.transcript, ...answer }, turnId)
          remembered = true
        }
        await workspace.flush().catch((error) => { result.error = '本地会话存储失败：' + String(error) })
        await writeEvent(response, { type: 'done', result }, signal)
        response.end()
        return
      }

      stage = 'llm'
      if (native && !localAnswer) localAnswer = { reply: await nativeReply(), usedClock: false }
      const answer = localAnswer ?? await agent.reply(provider, model, result.transcript, signal, reasoningEffort,
        async (delta) => { partialReply += delta }, briefing())
      result.reply = answer.reply
      result.usedClock = answer.usedClock
      stage = 'tts'
      if (settings.tts !== 'off' && result.reply) {
        const spoken = result.reply.replace(/[*_`#]/g, '').slice(0, 320)
        result.audio = settings.tts === 'deepseek' && key
          ? await synthesizeDeepSeek(result.reply.slice(0, 320), settings.cloudVoice, key, signal)
          : await speech.run({ operation: 'tts', text: spoken, voice: settings.localVoice }, signal)
      }
      signal.throwIfAborted()
      await respond()
    } catch (error) {
      if (response.headersSent && streaming) {
        if (!response.destroyed) {
          response.end(JSON.stringify({ type: 'error', error: client.signal.aborted ? '本轮对话已取消。' : timeout.aborted ? '处理超时。' : native && stage === 'llm' ? workError(error) : failure[stage] }) + '\n')
        }
        client.abort()
        return
      }
      if (client.signal.aborted || lifecycle.signal.aborted) {
        sendJson(response, 410, { error: '本轮对话已取消。' })
        return
      }
      if (workId) {
        sendJson(response, 502, { error: timeout.aborted ? '工作请求超时。' : workError(error) })
        return
      }
      result.error = timeout.aborted ? '处理超时。请再试一次。'
        : error instanceof DeepSeekSpeechError ? error.message
          : error instanceof ContextBudgetError ? error.message : failure[stage]
      await respond()
    } finally {
      // Confirmed user input survives cancellation; speculative ASR drafts do not.
      // This synchronous memory update never delays stopping audio or inference.
      if (accepted && !remembered) {
        cachedDraft = undefined
        agent.remember({ transcript: result.transcript, reply: result.reply || partialReply,
          usedClock: result.usedClock, interrupted: true }, turnId)
      }
      if (output) { client.abort(); await output.settled() }
      response.off('close', onClose)
      currentTurn = undefined
      busy = false
      if (!draft && !workId) pet.sync()
    }
  }

  async function recognize(pcm: Buffer, engine: SpeechPreferences['asr'], key: string | undefined, signal: AbortSignal) {
    recognizing = true
    try {
      return engine === 'deepseek' && key
        ? await transcribeDeepSeek(pcm, key, signal)
        : await recognizer.run({ operation: 'asr', audio: pcm.toString('base64') }, signal)
    } finally {
      recognizing = false
    }
  }

  const transcribe: RouteHandler = async (request, response) => {
    if (!acceptLocal(request, response, 'POST')) return
    if (request.headers['x-voice-pet-request'] !== 'transcribe'
      || request.headers['content-type'] !== 'application/octet-stream') {
      sendJson(response, 415, { error: '识别片段格式无效。' })
      return
    }
    const engine = query(request).get('asr') ?? defaultSpeech.asr
    if (!isSpeechEngine(engine) || engine === 'off') {
      sendJson(response, 400, { error: '语音识别引擎无效或已关闭。' })
      return
    }
    if (engine === 'local' && !recognizer.available('asr')) {
      sendJson(response, 503, { error: '本机语音模型尚未安装。请执行 npm run setup:models。' })
      return
    }
    const controller = new AbortController()
    const onClose = () => { if (!response.writableEnded) controller.abort() }
    response.once('close', onClose)
    const signal = AbortSignal.any([controller.signal, lifecycle.signal, AbortSignal.timeout(48_000)])
    try {
      const pcm = await readBody(request, MAX_PCM_BYTES)
      if (!pcm || !validPcm(pcm)) {
        sendJson(response, 400, { error: '音频片段太短、过长或格式无效。' })
        return
      }
      const key = engine === 'deepseek' ? await resolveSpeechKey(credentials()) : undefined
      signal.throwIfAborted()
      if (engine === 'deepseek' && !key) {
        sendJson(response, 422, { error: '请配置 DeepSeek API Key。' })
        return
      }
      if (recognizing) {
        sendJson(response, 409, { error: '正在识别上一段音频，请重试。' })
        return
      }
      sendJson(response, 200, { transcript: await recognize(pcm, engine, key, signal) })
    } catch (error) {
      if (!controller.signal.aborted && !lifecycle.signal.aborted) {
        sendJson(response, 502, { error: error instanceof DeepSeekSpeechError ? error.message : failure.asr })
      }
    } finally {
      response.off('close', onClose)
    }
  }

  const cancelTurn: RouteHandler = (request, response) => {
    if (!acceptLocal(request, response, 'POST')) return
    if (request.headers['x-voice-pet-request'] !== 'cancel-turn') {
      sendJson(response, 415, { error: '取消请求格式无效。' })
      return
    }
    const id = query(request).get('turnId')
    const turn = currentTurn
    const active = !!id && turn?.id === id
    if (active) turn.controller.abort()
    // Generation can finish while buffered audio is still playing in the client.
    const interrupted = !!id && agent.interrupt(id)
    if (active || interrupted) cachedDraft = undefined
    if (interrupted) pet.sync()
    sendJson(response, 200, { cancelled: active || interrupted })
  }

  const updateAgent: RouteHandler = async (request, response) => {
    if (request.method === 'GET') {
      if (!acceptLocal(request, response, 'GET')) return
      if (request.headers['x-voice-pet-request'] !== 'agent') return sendJson(response, 415, { error: '无效的对话请求。' })
      try {
        await workspace.ready
        const owner = query(request).get('agentId')
        if (!owner || owner !== workspace.activeId) return sendJson(response, 412, { error: '主代理已切换，请刷新。' })
        const state = await agent.state()
        if (owner !== workspace.activeId) return sendJson(response, 412, { error: '主代理已切换，请刷新。' })
        return sendJson(response, 200, state)
      } catch { return sendJson(response, 503, { error: '无法读取对话。' }) }
    }
    if (!acceptLocal(request, response, 'POST')) return
    if (request.headers['x-voice-pet-request'] !== 'agent'
      || request.headers['content-type'] !== 'application/json') {
      sendJson(response, 415, { error: 'Agent 设置请求格式无效。' })
      return
    }
    if (busy || settingAgent || work.busy() || pet.sharedBusy()) {
      sendJson(response, 409, { error: '请在本轮处理结束后再修改人格或开启新对话。' })
      return
    }

    settingAgent = true
    cachedDraft = undefined
    try {
      await workspace.ready
      const body = await readJson(request, MAX_PERSONA_CHARS * 6 + 200)
      if (!body || typeof body !== 'object' || !('action' in body)) {
        sendJson(response, 400, { error: 'Agent 设置格式无效。' })
        return
      }
      if ('agentId' in body && body.agentId !== workspace.activeId)
        return sendJson(response, 412, { error: '主代理已切换，请刷新。' })
      if (body.action === 'reset') { await agent.reset(); team.reset(); pet.clear(); companion.forgetScene() }
      else if (body.action === 'save' && 'persona' in body && typeof body.persona === 'string'
        && body.persona.length <= MAX_PERSONA_CHARS) {
        await agent.save(body.persona.trim())
        pet.clear(); companion.forgetScene()
      } else {
        sendJson(response, 400, { error: '人格提示词过长或操作无效。' })
        return
      }
      await workspace.flush()
      sendJson(response, 200, await agent.state())
    } catch {
      sendJson(response, 503, { error: '无法保存 Agent 设置，请重试。' })
    } finally {
      settingAgent = false
    }
  }

  const credential: RouteHandler = async (request, response) => {
    if (!acceptLocal(request, response, 'POST')) return
    if (request.headers['x-voice-pet-request'] !== 'credential'
      || request.headers['content-type'] !== 'application/json') {
      sendJson(response, 415, { error: '密钥配置请求格式无效。' })
      return
    }
    const store = credentials()
    if (!store) {
      sendJson(response, 503, { error: '当前 DSH 配置未提供凭据存储。' })
      return
    }

    try {
      const payload = await readJson(request, 4096)
      if (!payload || typeof payload !== 'object') {
        sendJson(response, 400, { error: '密钥配置格式无效。' })
        return
      }
      if ('action' in payload && payload.action === 'remove') {
        await store.unset(PLUGIN_KEY)
      } else {
        const apiKey = 'apiKey' in payload && typeof payload.apiKey === 'string' ? payload.apiKey.trim() : ''
        if (!/^[!-~]{8,512}$/.test(apiKey)) {
          sendJson(response, 400, { error: '请输入有效的 DeepSeek API Key。' })
          return
        }
        await store.set(PLUGIN_KEY, apiKey)
      }
      sendJson(response, 200, await credentialStatus(store))
    } catch {
      sendJson(response, 503, { error: '无法更新 DSH 凭据。请稍后重试。' })
    }
  }

  return {
    routes: [
      { path: TEAM_PATH, handler: teamRoute },
      { path: COMPANION_PATH, handler: companion.route },
      { path: TIDY_PATH, handler: createTidyRoute(workspace) },
      { path: PET_PATH, handler: pet.route },
      { path: WORK_PATH, handler: work.route(() => busy || settingAgent) },
      { path: REVEAL_PATH, handler: createRevealRoute(workspace, work) },
      { path: ACCELERATION_PATH, handler: accelerationStatus },
      { path: MODELS_PATH, handler: catalog },
      { path: REASONING_PATH, handler: reasoning },
      { path: TURN_PATH, handler: turn },
      { path: TRANSCRIBE_PATH, handler: transcribe },
      { path: CANCEL_TURN_PATH, handler: cancelTurn },
      ...listener.routes,
      ...online.routes,
      ...management.routes,
      { path: CREDENTIAL_PATH, handler: credential },
      { path: AGENT_PATH, handler: updateAgent },
    ],
    dispose() {
      lifecycle.abort()
      companion.dispose()
      pet.dispose()
      team.dispose()
      speech.stop()
      recognizer.stop()
      listener.dispose()
      online.dispose()
      management.dispose()
      void work.dispose().catch(() => {})
      workspace.dispose()
      acceleration.dispose()
    },
  }
}

function getProviders(llm: LlmService): ModelOption[] {
  return llm.listProviders().flatMap((provider) => {
    const id = provider.id || provider.provider
    return id ? [{ id, name: provider.name || provider.label || id }] : []
  })
}

function parseSpeech(params: URLSearchParams): SpeechPreferences | undefined {
  const asr = params.get('asr') ?? defaultSpeech.asr
  const tts = params.get('tts') ?? defaultSpeech.tts
  const localVoice = Number(params.get('localVoice') ?? defaultSpeech.localVoice)
  const cloudVoice = params.get('cloudVoice') ?? defaultSpeech.cloudVoice
  const endpoint = params.get('endpoint') ?? defaultSpeech.endpoint
  if (!isSpeechEngine(asr) || !isSpeechEngine(tts) || !isLocalVoice(localVoice) || !isCloudVoice(cloudVoice)
    || !isEndpointMode(endpoint)) {
    return undefined
  }
  return { asr, tts, localVoice, cloudVoice, endpoint }
}

function validPcm(body: Buffer): boolean {
  return body.length >= SAMPLE_RATE / 4 && body.length % 2 === 0
}
