import React, { useEffect, useRef, useState } from 'react'
import {
  AGENT_PATH, MAX_AGENT_TURNS, MODELS_PATH, PANEL_ID, REASONING_PATH, defaultSpeech, isCloudVoice, isEndpointMode,
  isLocalVoice, isSpeechEngine, type AgentState, type ModelCatalog, type ModelOption, type ReasoningOptions,
  type SpeechPreferences, type VoiceReply,
} from '../shared/contract'
import { describeError, getJson } from './panel-api'
import { StreamingPlayback, startVoiceAudio, type VoiceAudio } from './voice-audio'
import { startContinuousVoice, type ContinuousPhase } from './continuous-voice'
import { transcribeRecording } from './voice-turn-api'
import { streamReply } from './streaming-api'
import type { Interaction } from '../shared/contract'
import { DshPrompt } from './DshPrompt'
import { WorkBar } from './WorkBar'
import { SettingsDrawer } from './SettingsDrawer'
import { Markdown } from './Markdown'

type Phase = 'idle' | 'opening' | ContinuousPhase

type Session = { controller: AbortController } & (
  | { kind: 'manual'; audio?: VoiceAudio; finishing: boolean }
  | { kind: 'continuous' }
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
  const [level, setLevel] = useState(0)
  const [projectsOpen, setProjectsOpen] = useState(false)
  const [prompts, setPrompts] = useState<Interaction[]>([])
  const interaction = (request: Interaction) => setPrompts(previous => [...previous, request])
  const [progress, setProgress] = useState<string[]>([])
  const [draft, setDraft] = useState('')
  const [notice, setNotice] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)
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
  }, [turns, result, progress])

  const muted = (speech.tts === 'local' && !catalog?.speech.localTts)
    || (speech.tts === 'deepseek' && catalog?.speech.credentialSource === 'none')
  const ready = !!catalog?.provider && !!model && !loading && !readingEffort && !catalogError
  const canRecord = speech.asr !== 'off' && (speech.asr === 'local' ? catalog?.speech.localAsr : catalog?.speech.credentialSource !== 'none')
  // 云端识别不提供增量结果，连续模式把整句攒好再提交；识别关闭时只能用文字输入。
  const continuousReady = canRecord && !!catalog?.speech.vadReady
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
    setLevel(0)
    onActiveChange(false)
    setPrompts([])
    setPhase('idle')
  }

  function open(round: Session) {
    active.current = round
    setContinuous(round.kind === 'continuous')
    onActiveChange(true)
    setError('')
    setAgentNotice('')
    setNotice('')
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
        agentId: catalog.agentId, provider: catalog.provider, model, speech: muted ? { ...speech, tts: 'off' } : speech, interrupt,
        projectId: catalog.project?.id,
        native: catalog.native, interaction,
        progress: detail => setProgress(previous => [...previous, detail]),
        getReasoningEffort: () => latestEffort.current,
        phase(value) {
          if (active.current !== session) return
          if (value === 'recording') {
            setProgress([])
            setElapsed(0)
            setError('')
            setResult(undefined)
          }
          if (value !== 'processing') setPrompts([])
          setPhase(value)
        },
        level(value) {
          if (active.current === session) setLevel(value)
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
    if (disabled || agentBusy || active.current || !ready || speech.asr === 'off') return
    const round: Session = { kind: 'manual', controller: new AbortController(), finishing: false }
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

  /** 手动录音只做“语音转文字”：识别结果填进输入框，等用户确认后按文字发送。 */
  async function stopRecording() {
    const round = active.current
    if (round?.kind !== 'manual' || !round.audio || round.finishing) return
    round.finishing = true
    setPhase('processing')
    try {
      const pcm = await round.audio.finish()
      const transcript = await transcribeRecording(pcm, speech.asr, round.controller.signal)
      if (active.current !== round) return
      if (!transcript.trim()) throw new Error('没有识别到文字，请靠近麦克风再说一次。')
      setDraft((previous) => (previous ? previous + ' ' : '') + transcript.trim())
      setNotice('已转成文字，确认后点“发送”。')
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
    const session: Session = { kind: 'manual', controller, finishing: false }
    open(session)
    setPhase('processing')
    setProgress([])
    setDraft('')
    setNotice('')
    let context: AudioContext | undefined
    try {
      let replyText = ''
      setResult({ transcript: text, reply: '' })
      let playback: StreamingPlayback | undefined
      if (!muted && speech.tts !== 'off') {
        try {
          context = new AudioContext()
          await context.resume()
          playback = new StreamingPlayback(context, controller.signal, () => {})
        } catch { setNotice('音频不可用，本轮只显示文字。') }
      }
      const answer = await streamReply(text, {
        projectId: catalog.project?.id, agentId: catalog.agentId, provider: catalog.provider, model,
        speech: playback ? speech : { ...speech, tts: 'off' }, reasoningEffort,
      }, crypto.randomUUID(), controller.signal, async event => {
        if (active.current !== session) return
        if (event.type === 'interaction') interaction(event.request)
        if (event.type === 'preview') setResult({ transcript: text, reply: event.text })
        if (event.type === 'work') setProgress(previous => [...previous, event.detail])
        if (event.type === 'text') {
          replyText += event.delta
          acceptAnswer({ transcript: text, reply: replyText })
        }
        if (event.type === 'audio' && playback) {
          setPhase('speaking')
          await playback.enqueue(event.audio)
        }
        if (event.type === 'done') acceptAnswer(event.result)
      })
      if (active.current !== session) return
      acceptAnswer(answer)
      await playback?.finish()
    } catch (cause) {
      if (active.current === session && !controller.signal.aborted) setError(describeError(cause))
    } finally {
      void context?.close().catch(() => {})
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
      setProgress([])
      setNotice('')
      setAgentNotice(action === 'save' ? '人格已保存，已开启新对话。' : '已开启新对话。')
      return true
    } catch (cause) {
      setError(describeError(cause))
      return false
    } finally {
      setAgentBusy(false)
    }
  }

  const status = progress.length && phase === 'processing' ? '原生 Agent 正在工作…'
    : phase !== 'idle' ? labels[phase] : loading ? '正在读取模型…'
    : readingEffort ? '正在读取思考等级…' : ready ? labels.idle : '请检查设置'
  const controlsDisabled = loading || agentBusy || phase !== 'idle'
  const effortOptions = selection?.options?.efforts ?? []
  const dshEffort = effortOptions.find(({ id }) => id === selection?.options?.defaultEffort)
  const dshDefault = dshEffort ? '跟随 DSH（' + effortLabel(dshEffort) + '）' : '跟随 DSH'
  const recordingManual = phase === 'recording' && active.current?.kind === 'manual'

  return (
    <>
      <header className="dvp-chat-head">
        <div>
          <h1>语音桌宠</h1>
          <p className="dvp-muted">{status}</p>
        </div>
        <div className="dvp-head-actions">
          <button type="button" disabled={controlsDisabled || !catalog} onClick={() => void updateAgent('reset')}>新对话</button>
          <button type="button" disabled={controlsDisabled || !catalog?.native} aria-expanded={projectsOpen}
            title={catalog?.project?.cwd ?? catalog?.defaultCwd} onClick={() => setProjectsOpen(!projectsOpen)}>
            {projectsOpen ? '收起项目' : catalog?.project ? '工作区 · ' + catalog.project.cwd.split(/[\\/]/).at(-1) : catalog?.native ? 'DSH 工作区' : '仅聊天'}
          </button>
          <span className="dvp-tag">{speech.asr === 'local' ? '本机识别' : speech.asr === 'deepseek' ? '云端识别' : '文字输入'}</span>
          <span className="dvp-tag">{speech.tts === 'local' ? '本机播报' : speech.tts === 'deepseek' ? '云端播报' : '文字回复'}</span>
          <button type="button" onClick={() => setSettingsOpen(true)}>设置</button>
        </div>
      </header>

      <div className="dvp-chat">
        {projectsOpen && catalog?.agentId && <WorkBar defaultCwd={catalog.defaultCwd} key={catalog.agentId} agentId={catalog.agentId}
          disabled={controlsDisabled} change={project => {
            setCatalog(previous => previous && ({ ...previous, project }))
            setProjectsOpen(false)
            setProgress([])
            setNotice(project ? '已绑定 ' + project.cwd + '，可以直接问我项目问题。' : '已返回默认工作区，DSH 工具仍然可用。')
          }} />}
        <div className="dvp-transcript" ref={transcriptPane} aria-live="polite">
          {(turns ?? []).map((turn, index) => <React.Fragment key={index}>
            <div className="dvp-bubble" data-side="me"><Markdown text={turn.transcript} /></div>
            <div className="dvp-turn-divider" role="presentation" />
            <div className="dvp-bubble" data-side="pet"><Markdown text={turn.reply} />
              {turn.interrupted && <small className="dvp-muted">回答已打断，问题已保留</small>}
              {turn.usedClock && <small className="dvp-muted">已查询本机时间</small>}
            </div>
          </React.Fragment>)}
          {(error || result?.error) && <p role="alert" className="dvp-error">{error || result?.error}</p>}
          {result?.transcript && !result.turns && <div className="dvp-bubble" data-side="me"><Markdown text={result.transcript} /></div>}
          {result?.transcript && !result.turns && <div className="dvp-turn-divider" role="presentation" />}
          {progress.length > 0 && <details open className="dvp-sources">
            <summary>本轮工具记录</summary>
            {progress.map((line, i) => <div key={i}>{line}</div>)}
          </details>}
          {result?.reply && !result.turns && <div className="dvp-bubble" data-side="pet"><Markdown text={result.reply} /></div>}
          {!!result?.sources?.length && <details className="dvp-sources"><summary>本轮知识库来源</summary>
            {result.sources.map((source, i) => <p key={source.fileId + i}>{source.name}<br />{source.excerpt}</p>)}
          </details>}
          {agentNotice && <p className="dvp-muted" role="status">{agentNotice}</p>}
          {notice && <p className="dvp-muted" role="status">{notice}</p>}
          {!turns?.length && !result && !error && !notice
            && <p className="dvp-muted dvp-chat-empty">{catalog?.native ? '可以直接问我文件内容，或让我整理资料。连续语音也会调用 DSH 工具，部分操作可直接执行。' : '可以打字、录音，或开启连续会话。'}</p>}
        </div>

        {prompts[0] && catalog?.agentId && <DshPrompt key={prompts[0].nonce} request={prompts[0]}
          agentId={catalog.agentId} close={() => setPrompts(prev => prev.filter(p => p.nonce !== prompts[0].nonce))} />}
        <div className="dvp-composer-area">
          {continuous && phase !== 'idle' ? (
            <div className="dvp-voice-bar">
              <span className="dvp-mic-dot" aria-hidden="true" data-live={level > 0.02} />
              <div className="dvp-meter" role="status" aria-label="输入音量">
                <span style={{ width: Math.round(Math.min(1, level) * 100) + '%' }} />
              </div>
              <span className="dvp-muted">{status}</span>
              <button type="button" onClick={() => { if (active.current) complete(active.current) }}>停止连续会话</button>
            </div>
          ) : recordingManual ? (
            <div className="dvp-voice-bar">
              <span className="dvp-mic-dot" aria-hidden="true" data-live="true" />
              <span className="dvp-muted">录音中 {elapsed} 秒</span>
              <button className="dvp-primary" type="button" onClick={() => void stopRecording()}>结束并识别</button>
              <button type="button" onClick={() => { if (active.current) complete(active.current) }}>取消</button>
            </div>
          ) : (
            <form className="dvp-composer" onSubmit={(event) => { event.preventDefault(); void sendText() }}>
              <div className="dvp-composer-row">
                <input className="dvp-text-input" value={draft} maxLength={2000} aria-label="输入消息"
                  onChange={(event) => setDraft(event.target.value)}
                  placeholder={speech.asr === 'off' ? '输入文字发送' : '输入文字，或先录音转成文字'}
                  disabled={controlsDisabled || !ready} />
                <button className="dvp-primary" type="submit" disabled={controlsDisabled || !ready || !draft.trim()}>发送</button>
              </div>
              <div className="dvp-composer-actions">
                <button type="button" disabled={controlsDisabled || !ready || !canRecord}
                  onClick={() => void start()}>开始录音</button>
                {active.current && <button type="button" onClick={() => {
                  if (active.current) complete(active.current)
                  setNotice(phase === 'speaking' ? '已停止播报。' : '已取消任务。')
                }}>{phase === 'speaking' ? '停止播报' : '取消任务'}</button>}
                <button type="button" disabled={controlsDisabled || !ready || !continuousReady}
                  onClick={() => void startListening()}>开始连续会话</button>
                {ready && muted && <span className="dvp-muted">语音合成未就绪，暂时只显示文字。</span>}
                {ready && !canRecord && speech.asr !== 'off' && <span className="dvp-muted">语音识别未就绪，可直接打字。</span>}
                {!ready && !loading && <span className="dvp-muted">模型未就绪，请在设置里检查。</span>}
                {speech.asr === 'off' && <span className="dvp-muted">语音识别已关闭，只能用文字。</span>}
              </div>
            </form>
          )}
        </div>
      </div>

      <SettingsDrawer open={settingsOpen} onClose={() => setSettingsOpen(false)}
        speech={speech} availability={catalog?.speech} onSpeech={changeSpeech}
        onCredential={(value) => setCatalog((previous) => previous && ({ ...previous, speech: { ...previous.speech, ...value } }))}
        catalog={catalog} provider={provider} model={model}
        onProvider={(value) => { setLoading(true); setRequested(value) }}
        onModel={setModel}
        efforts={effortOptions.map((option) => ({ id: option.id, label: effortLabel(option) }))}
        effortValue={reasoningEffort ?? ''} effortDefault={dshDefault}
        effortFailed={!!selection && !selection.options} onEffort={changeReasoning}
        agent={catalog?.agent} onAgentSave={(prompt) => updateAgent('save', prompt)}
        workspaceDisabled={disabled || agentBusy || phase !== 'idle'}
        onWorkspaceChanged={() => {
          setProjectsOpen(false)
          setProgress([])
          setDraft('')
          setAttempt(value => value + 1)
          setResult(undefined)
        }} />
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
  if (session.kind === 'manual') session.audio?.dispose()
}
