import { WorkspacePanel, knowledgeLink } from './WorkspacePanel'
import { streamReply } from './streaming-api'
import React, { useEffect, useRef, useState } from 'react'
import {
  AGENT_PATH, MAX_AGENT_TURNS, MODELS_PATH, PANEL_ID, REASONING_PATH, defaultSpeech, isCloudVoice, isEndpointMode,
  isLocalVoice, isSpeechEngine, type AgentState, type ModelCatalog, type ModelOption, type ReasoningOptions,
  type SpeechPreferences, type VoiceReply,
} from '../shared/contract'
import { describeError, getJson } from './panel-api'
import { AgentSettings } from './AgentSettings'
import { SpeechSettings } from './SpeechSettings'
import { startVoiceAudio, StreamingPlayback, type VoiceAudio } from './voice-audio'
import { startContinuousVoice, type ContinuousPhase } from './continuous-voice'
import { cancelVoiceTurn, transcribeRecording } from './voice-turn-api'

type Phase = 'idle' | 'opening' | ContinuousPhase

type Session = { controller: AbortController } & (
  | { kind: 'manual'; audio?: VoiceAudio; id: string; finishing: boolean; submitted: boolean }
  | { kind: 'continuous' }
  | { kind: 'text' }
)

const labels: Record<Phase, string> = {
  idle: '准备就绪',
  opening: '正在打开麦克风…',
  listening: '正在聆听，可以开口了',
  recording: '正在录音',
  processing: '正在识别并生成回复…',
  speaking: '正在播放回答…',
}

interface ReasoningSelection {
  key: string
  options?: ReasoningOptions
  selected: string
}

const reasoningLabels = new Map([
  ['off', '关闭'], ['none', '关闭'], ['minimal', '最低'], ['low', '低'],
  ['medium', '中'], ['high', '高'], ['xhigh', '很高'], ['max', '最高'],
])

function effortLabel(option: ModelOption): string {
  return reasoningLabels.get(option.id) ?? option.name
}

interface ConversationProps {
  disabled: boolean
  onActiveChange(active: boolean): void
}

const preferencesKey = PANEL_ID + ':speech-preferences'
const interruptKey = PANEL_ID + ':voice-interrupt'

export function VoiceConversation({ disabled, onActiveChange }: ConversationProps) {
  const active = useRef<Session | null>(null)
  const transcriptPane = useRef<HTMLDivElement>(null)
  const latestEffort = useRef<string | undefined>(undefined)
  const [phase, setPhase] = useState<Phase>('idle')
  const [elapsed, setElapsed] = useState(0)
  const [continuous, setContinuous] = useState(false)
  const [interrupt, setInterrupt] = useState(() => {
    try {
      return localStorage.getItem(interruptKey) !== 'off'
    } catch {
      return true
    }
  })
  const [speech, setSpeech] = useState(loadSpeechPreferences)
  const [catalog, setCatalog] = useState<ModelCatalog>()
  const [requested, setRequested] = useState('')
  const [model, setModel] = useState('')
  const [reasoning, setReasoning] = useState<ReasoningSelection>()
  const [attempt, setAttempt] = useState(0)
  const [loading, setLoading] = useState(true)
  const [catalogError, setCatalogError] = useState('')
  const [result, setResult] = useState<VoiceReply>()
  const [error, setError] = useState('')
  const [agentBusy, setAgentBusy] = useState(false)
  const [agentNotice, setAgentNotice] = useState('')
  const [draft, setDraft] = useState('')

  useEffect(() => () => {
    const round = active.current
    active.current = null
    if (round) closeSession(round)
  }, [])

  useEffect(() => {
    if (phase !== 'recording') return
    const started = Date.now()
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 200)
    return () => clearInterval(timer)
  }, [phase])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setCatalogError('')
    const params = new URLSearchParams(requested ? { provider: requested } : {})
    void getJson<ModelCatalog>(MODELS_PATH + '?' + params, {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
    }).then((data) => {
      if (controller.signal.aborted) return
      setCatalog(data)
      setModel((previous) => data.models.some(({ id }) => id === previous)
        ? previous
        : (data.models.find(({ id, name }) => /flash/i.test(id + name))?.id ?? data.models[0]?.id ?? ''))
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setCatalogError(describeError(cause))
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [requested, attempt])

  const provider = catalog?.provider ?? ''
  const reasoningKey = provider && model ? PANEL_ID + ':reasoning:' + JSON.stringify([provider, model]) : ''
  const selection = reasoning?.key === reasoningKey ? reasoning : undefined
  const reasoningEffort = selection?.selected || undefined
  const readingEffort = !!reasoningKey && !selection
  useEffect(() => {
    latestEffort.current = reasoningEffort
  }, [reasoningEffort])

  useEffect(() => {
    if (!reasoningKey) return
    const controller = new AbortController()
    setReasoning(undefined)
    const params = new URLSearchParams({ provider, model })
    void getJson<ReasoningOptions>(REASONING_PATH + '?' + params, {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
    }).then((options) => {
      if (controller.signal.aborted) return
      let saved: string | null = null
      try {
        saved = localStorage.getItem(reasoningKey)
      } catch {
        // DSH still provides the default when browser storage is unavailable.
      }
      const selected = options.efforts.find(({ id }) => id === saved)?.id ?? ''
      setReasoning({ key: reasoningKey, options, selected })
    }).catch(() => {
      if (!controller.signal.aborted) setReasoning({ key: reasoningKey, selected: '' })
    })
    return () => controller.abort()
  }, [provider, model, reasoningKey, attempt])

  function changeReasoning(value: string) {
    if (!selection?.options) return
    latestEffort.current = value || undefined
    setReasoning({ ...selection, selected: value })
    try {
      if (value) localStorage.setItem(reasoningKey, value)
      else localStorage.removeItem(reasoningKey)
    } catch {
      // 当前面板仍然可以使用本次选择。
    }
  }

  const turns = catalog?.agent.turns
  useEffect(() => {
    const panel = transcriptPane.current
    if (panel) panel.scrollTop = panel.scrollHeight
  }, [turns])

  const localMissing = catalog && ((speech.asr === 'local' && !catalog.speech.localAsr)
    || (speech.tts === 'local' && !catalog.speech.localTts))
  const cloudMissing = catalog && (speech.asr === 'deepseek' || speech.tts === 'deepseek')
    && catalog.speech.credentialSource === 'none'
  const ready = !!catalog?.provider && !!model && !loading && !readingEffort && !catalogError && !localMissing && !cloudMissing
  // 云端识别不提供增量结果，连续模式把整句攒好再提交；识别关闭时只能用文字输入。
  const continuousReady = speech.asr !== 'off' && !!catalog?.speech.vadReady
    && (speech.asr !== 'local' || !!catalog.speech.streamingAsr)

  function changeSpeech(value: SpeechPreferences) {
    setSpeech(value)
    try {
      localStorage.setItem(preferencesKey, JSON.stringify(value))
    } catch {
      // 当前面板仍然可以使用本次选择。
    }
  }

  function complete(round: Session) {
    if (active.current !== round) return
    active.current = null
    closeSession(round)
    setContinuous(false)
    onActiveChange(false)
    setPhase('idle')
  }

  function open(round: Session) {
    active.current = round
    setContinuous(round.kind === 'continuous')
    onActiveChange(true)
    setError('')
    setAgentNotice('')
    setResult(undefined)
    setElapsed(0)
    setPhase('opening')
  }

  function acceptAnswer(answer: VoiceReply) {
    setResult(answer)
    if (answer.turns) {
      const next = answer.turns
      setCatalog((previous) => previous && ({ ...previous, agent: { ...previous.agent, turns: next } }))
    }
  }

  async function startListening() {
    if (disabled || agentBusy || active.current || !ready || !continuousReady) return
    const session: Session = { kind: 'continuous', controller: new AbortController() }
    open(session)
    try {
      await startContinuousVoice({
        agentId: catalog.agentId, provider: catalog.provider, model, speech, interrupt,
        getReasoningEffort: () => latestEffort.current,
        phase(value) {
          if (active.current !== session) return
          if (value === 'recording') {
            setElapsed(0)
            setError('')
            setResult(undefined)
          }
          setPhase(value)
        },
        result: acceptAnswer,
        error: (cause) => setError(describeError(cause)),
        disconnected(cause) {
          if (active.current !== session) return
          setError(describeError(cause))
          complete(session)
        },
      }, session.controller.signal)
    } catch (cause) {
      if (active.current !== session) return
      setError(describeError(cause))
      complete(session)
    }
  }

  async function start() {
    if (disabled || agentBusy || active.current || !ready) return
    const round: Session = {
      kind: 'manual', controller: new AbortController(), id: crypto.randomUUID(), finishing: false, submitted: false,
    }
    open(round)
    try {
      round.audio = await startVoiceAudio(round.controller.signal)
      if (active.current !== round) {
        round.audio.dispose()
        return
      }
      setPhase('recording')
    } catch (cause) {
      if (active.current !== round) return
      setError(describeError(cause))
      complete(round)
    }
  }

  async function finish() {
    const round = active.current
    if (round?.kind !== 'manual' || !round.audio || round.finishing || !catalog) return
    round.finishing = true
    setPhase('processing')
    try {
      const { signal } = round.controller
      const pcm = await round.audio.finish()
      const transcript = await transcribeRecording(pcm, speech.asr, signal)
      signal.throwIfAborted()
      round.submitted = true
      let replyText = ''
      const answer = await streamReply(transcript, {
        agentId: catalog.agentId, provider: catalog.provider, model, speech, reasoningEffort,
      }, round.id, signal, async (event) => {
        if (active.current !== round) return
        if (event.type === 'text') {
          replyText += event.delta
          acceptAnswer({ transcript, reply: replyText })
        } else if (event.type === 'audio') {
          setPhase('speaking')
          await round.audio!.play(event.audio)
        }
      })
      round.submitted = false
      if (active.current !== round) return
      acceptAnswer(answer)
      if (answer.audio) {
        setPhase('speaking')
        await round.audio.play(answer.audio)
      }
    } catch (cause) {
      if (active.current === round) setError(describeError(cause))
    } finally {
      complete(round)
    }
  }

  async function sendText() {
    const text = draft.trim()
    if (!text || disabled || agentBusy || active.current || !ready || !catalog) return
    const controller = new AbortController()
    const session: Session = { kind: 'text', controller }
    open(session)
    setPhase('processing')
    setDraft('')
    const context = new AudioContext()
    let playback: StreamingPlayback | undefined
    try {
      if (speech.tts !== 'off') {
        await context.resume()
        playback = new StreamingPlayback(context, controller.signal, () => {})
      }
      let replyText = ''
      const answer = await streamReply(text, {
        agentId: catalog.agentId, provider: catalog.provider, model, speech, reasoningEffort,
      }, crypto.randomUUID(), controller.signal, async (event) => {
        if (active.current !== session) return
        if (event.type === 'text') {
          replyText += event.delta
          acceptAnswer({ transcript: text, reply: replyText })
        } else if (event.type === 'audio') {
          if (!playback) return
          setPhase('speaking')
          await playback.enqueue(event.audio)
        }
      })
      if (playback) await playback.finish()
      if (active.current !== session) return
      acceptAnswer(answer)
    } catch (cause) {
      if (active.current === session && !controller.signal.aborted) setError(describeError(cause))
    } finally {
      void context.close().catch(() => {})
      complete(session)
    }
  }

  async function updateAgent(action: 'save' | 'reset', persona?: string): Promise<boolean> {
    if (agentBusy || phase !== 'idle' || loading) return false
    setAgentBusy(true)
    setAgentNotice('')
    setError('')
    try {
      const agent = await getJson<AgentState>(AGENT_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Voice-Pet-Request': 'agent' },
        body: JSON.stringify({ action, persona }),
        signal: AbortSignal.timeout(8000),
      })
      setCatalog((previous) => previous && ({ ...previous, agent }))
      setResult(undefined)
      setAgentNotice(action === 'save' ? '人格已保存，已开启新对话。' : '已开启新对话。')
      return true
    } catch (cause) {
      setError(describeError(cause))
      return false
    } finally {
      setAgentBusy(false)
    }
  }

  const status = phase !== 'idle' ? labels[phase] : loading ? '正在读取模型…'
    : readingEffort ? '正在读取思考等级…' : ready ? labels.idle : '请检查语音设置'
  const controlsDisabled = loading || agentBusy || phase !== 'idle'
  const effortOptions = selection?.options?.efforts ?? []
  const dshEffort = effortOptions.find(({ id }) => id === selection?.options?.defaultEffort)
  const dshDefault = dshEffort ? '跟随 DSH（' + effortLabel(dshEffort) + '）' : '跟随 DSH'
  const effortDisabled = disabled || loading || agentBusy || !effortOptions.length || (phase !== 'idle' && phase !== 'listening')

  return (
    <>
      <header className="dvp-hero">
        <div><h1>语音桌宠</h1><p>开启连续对话后，桌宠会在你说完时回答，并继续听。</p></div>
        <div className="dvp-route" aria-label="当前语音链路">
          <span className="dvp-tag">{speech.asr === 'local' ? '本机识别' : 'DeepSeek 云端识别'}</span>
          <span className="dvp-tag">{speech.tts === 'local' ? '本机播报' : 'DeepSeek 云端播报'}</span>
        </div>
      </header>

      <WorkspacePanel disabled={disabled || agentBusy || phase !== 'idle'} provider={catalog?.provider ?? ''} model={model} onChanged={() => { setAttempt((value) => value + 1); setResult(undefined) }} />
      <div className="dvp-layout">
        <section className="dvp-card" aria-label="语音对话">
          <div className="dvp-studio" data-phase={phase}>
            <span className="dvp-mic" aria-hidden="true">
              <svg viewBox="0 0 32 32">
                <rect x="11.5" y="4" width="9" height="16" rx="4.5" />
                <path d="M7 15v1a9 9 0 0 0 18 0v-1M16 25v4m-5 0h10" strokeLinecap="round" />
              </svg>
            </span>
            <span className="dvp-status" role="status">{status}</span>
            {phase === 'recording' && <span className="dvp-muted" aria-live="off">录音 {elapsed} 秒</span>}
            <div className="dvp-actions">
              {phase === 'idle' && <>
                <button className="dvp-primary" type="button"
                  disabled={disabled || agentBusy || !ready || !continuousReady}
                  onClick={() => void startListening()}>开启连续对话</button>
                <button type="button" disabled={disabled || agentBusy || !ready || speech.asr === 'off'}
                  onClick={() => void start()}>开始录音</button>
              </>}
              {phase === 'recording' && !continuous && <button className="dvp-primary" type="button"
                onClick={() => void finish()}>结束并发送</button>}
              {phase !== 'idle' && <button type="button" onClick={() => {
                if (active.current) complete(active.current)
              }}>{continuous ? '关闭连续对话' : phase === 'speaking' ? '停止播报' : '取消'}</button>}
            </div>
            <form className="dvp-text-row" onSubmit={(event) => { event.preventDefault(); void sendText() }}>
              <input className="dvp-text-input" type="text" value={draft} maxLength={2000} aria-label="文字输入"
                onChange={(event) => setDraft(event.target.value)}
                placeholder={speech.asr === 'off' ? '输入文字发送（语音识别已关闭）' : '也可以直接打字发送，不走语音识别'}
                disabled={controlsDisabled || !ready} />
              <button type="submit" disabled={controlsDisabled || !ready || !draft.trim()}>发送文字</button>
            </form>
          </div>
          <div className="dvp-chat-heading">
            <h2>当前对话</h2>
            <button type="button" disabled={controlsDisabled || !catalog}
              onClick={() => void updateAgent('reset')}>开启新对话</button>
          </div>
          <div className="dvp-utterances" ref={transcriptPane} aria-live="polite">
            {(turns ?? []).map((turn, index) => <React.Fragment key={index}>
              <div className="dvp-message"><strong>你说</strong><p>{turn.transcript}</p></div>
              <div className="dvp-message" data-side="pet"><strong>桌宠</strong><p>{turn.reply}</p>
                {turn.interrupted && <small className="dvp-muted">回答已打断，问题已保留</small>}
                {turn.usedClock && <small className="dvp-muted">已查询本机时间</small>}
              </div>
            </React.Fragment>)}
            {(error || result?.error) && <p role="alert" className="dvp-error">{error || result?.error}</p>}
            {result?.transcript && !result.turns && <div className="dvp-message">
              <strong>你说</strong><p>{result.transcript}</p>
            </div>}
            {result?.reply && !result.turns && <div className="dvp-message" data-side="pet"><strong>桌宠</strong><p>{result.reply}</p></div>}
            {!!result?.sources?.length && <details><summary>本轮知识库来源</summary>{result.sources.map((source, i) => <p key={source.fileId + i}>
              <a href={knowledgeLink(source.libraryId, source.fileId)} download>{source.name}</a><br />{source.excerpt}
            </p>)}</details>}
            {agentNotice && <p className="dvp-muted" role="status">{agentNotice}</p>}
            {!turns?.length && !result && !error && !agentNotice
              && <p className="dvp-muted">桌宠会按上下文预算参考最近对话、记忆和已挂载知识库。</p>}
          </div>
        </section>

        <aside className="dvp-card dvp-settings" aria-label="语音设置">
          <div className="dvp-settings-title">
            <h2>语音设置</h2>
            <button type="button" disabled={controlsDisabled} onClick={() => setAttempt(attempt + 1)}>刷新模型</button>
          </div>
          <SpeechSettings value={speech} availability={catalog?.speech} disabled={controlsDisabled}
            onChange={changeSpeech} onCredential={(value) => {
              setCatalog((previous) => previous && ({ ...previous, speech: { ...previous.speech, ...value } }))
            }} />
          <div className="dvp-field-grid">
            <label>模型服务商
              <select value={catalog?.provider ?? ''} disabled={controlsDisabled}
                onChange={(event) => { setLoading(true); setRequested(event.target.value) }}>
                {(catalog?.providers ?? []).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
            <label>对话模型
              <select value={model} disabled={controlsDisabled} onChange={(event) => setModel(event.target.value)}>
                {(catalog?.models ?? []).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
          </div>
          <label className="dvp-field">思考等级
            <select value={reasoningEffort ?? ''} disabled={effortDisabled}
              onChange={(event) => changeReasoning(event.target.value)}>
              <option value="">{readingEffort ? '正在读取…'
                : selection && !selection.options ? '读取失败 · 跟随 DSH' : dshDefault}</option>
              {effortOptions.map((option) => <option key={option.id} value={option.id}>{effortLabel(option)}</option>)}
            </select>
          </label>
          <label className="dvp-toggle">
            <input type="checkbox" checked={interrupt} disabled={controlsDisabled} onChange={(event) => {
              setInterrupt(event.target.checked)
              try {
                localStorage.setItem(interruptKey, event.target.checked ? 'on' : 'off')
              } catch {
                // 仍然可在当前面板使用此设置。
              }
            }} />
            说话打断播报
          </label>
          <AgentSettings agent={catalog?.agent} disabled={controlsDisabled || !catalog}
            onSave={(prompt) => updateAgent('save', prompt)} />
          {catalogError && <p role="alert" className="dvp-error">{catalogError}</p>}
          {!loading && !catalogError && !model && <p className="dvp-muted">请选择或配置一个可用的 DSH 模型。</p>}
          {!loading && catalog && !catalog.speech.vadReady
            && <p className="dvp-muted">本机人声检测未就绪，仍可手动录音。</p>}
          {speech.asr === 'deepseek' && <p className="dvp-muted">云端识别按整句上传，首字等待会比本机流式识别更长；停顿判定仍在本机完成。</p>}
          {speech.asr === 'off' && <p className="dvp-muted">语音识别已关闭；可以用对话区下方的文字输入发送消息。</p>}
          {speech.tts === 'off' && <p className="dvp-muted">语音播报已关闭；模型回复只以文字显示。</p>}
          {speech.asr === 'local' && catalog && !catalog.speech.streamingAsr && <p className="dvp-muted">在线 ASR 模型未就绪，请运行 npm run setup:models 后刷新。</p>}
          {localMissing && <p className="dvp-muted">所选本机语音模型未就绪，请运行 npm run setup:models 后刷新。</p>}
        </aside>
      </div>
    </>
  )
}

function loadSpeechPreferences(): SpeechPreferences {
  try {
    const saved = JSON.parse(localStorage.getItem(preferencesKey) ?? 'null') as Partial<SpeechPreferences> | null
    return {
      asr: isSpeechEngine(saved?.asr) ? saved.asr : defaultSpeech.asr,
      tts: isSpeechEngine(saved?.tts) ? saved.tts : defaultSpeech.tts,
      localVoice: isLocalVoice(saved?.localVoice) ? saved.localVoice : defaultSpeech.localVoice,
      cloudVoice: isCloudVoice(saved?.cloudVoice) ? saved.cloudVoice : defaultSpeech.cloudVoice,
      endpoint: isEndpointMode(saved?.endpoint) ? saved.endpoint : defaultSpeech.endpoint,
    }
  } catch {
    return defaultSpeech
  }
}

function closeSession(session: Session): void {
  session.controller.abort()
  if (session.kind === 'manual') {
    session.audio?.dispose()
    if (session.submitted) cancelVoiceTurn(session.id)
  }
}
