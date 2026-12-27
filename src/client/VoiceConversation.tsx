import React, { useEffect, useRef, useState } from 'react'
import {
  AGENT_PATH, MODELS_PATH, PANEL_ID, REASONING_PATH, defaultSpeech, isCloudVoice, isEndpointMode,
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
import { TeamBar, postTeam, useTeam } from './TeamBar'
import { SettingsDrawer } from './SettingsDrawer'
import { Markdown } from './Markdown'
import { Icon, PetArt } from './PetArt'
import { CompanionShortcut, CompanionTip, ScreenCountdown, useCompanion } from './Companion'
import { PetShortcut, useDesktopPet } from './DesktopPet'
import { PET_NAMES } from '../shared/desktop-pet'

type Phase = 'idle' | 'opening' | ContinuousPhase

type Session = { controller: AbortController } & (
  | { kind: 'manual'; audio?: VoiceAudio; finishing: boolean; screenPending?: boolean }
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
  const [planning, setPlanning] = useState(false)
  const composer = useRef<HTMLInputElement>(null)
  const [notice, setNotice] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<'team' | 'pet' | 'companion'>()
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
  const team = useTeam(catalog?.agentId)
  const [asides, setAsides] = useState<Array<VoiceReply & { after?: string }>>([])
  const [sleeping, setSleeping] = useState(false)
  const lastTurn = useRef<string | undefined>(undefined)
  lastTurn.current = catalog?.agent.turns.at(-1)?.id
  useEffect(() => { setAsides([]); setPlanning(false) }, [catalog?.agentId])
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
  const companion = useCompanion(catalog?.agentId, provider, model)
  const [screenDeadline, setScreenDeadline] = useState(0)
  const screenId = companion.view?.screen?.id
  const previousScreen = useRef<string | undefined>(undefined)
  useEffect(() => {
    const old = previousScreen.current
    previousScreen.current = screenId
    // A new answer can arrive before its preview refresh. Only retire the
    // previously displayed preview, leaving the new answer and team asides alone.
    if (old && old !== screenId) setAsides(turns => turns.filter(turn => turn.aside?.screenId !== old))
  }, [screenId])
  const pet = useDesktopPet(catalog?.agentId, provider, model,
    phase === 'speaking' ? 'speaking' : phase === 'processing' ? 'thinking'
    : phase === 'recording' || phase === 'listening' ? 'listening' : 'idle',
    !!catalog && !loading && !catalogError)
  const agentId = catalog?.agentId
  const agent = catalog?.agent
  const chatVersion = pet.view?.chatVersion
  const chatBusy = !!pet.view?.chatBusy
  const canRefresh = !loading && !agentBusy && (phase === 'idle' || phase === 'listening')
  const historyRequest = useRef<AbortController | null>(null)
  const synced = useRef<{ agentId: string; version: string } | null>(null)
  const [historyError, setHistoryError] = useState('')
  useEffect(() => {
    if (!agentId || !agent || chatVersion === undefined) {
      synced.current = null
      setHistoryError('')
      return
    }
    if (!canRefresh || (synced.current?.agentId === agentId && synced.current.version === chatVersion)) return
    const controller = new AbortController()
    historyRequest.current = controller
    let retry: ReturnType<typeof setTimeout> | undefined
    const refresh = async () => {
      try {
        const next = await getJson<AgentState>(AGENT_PATH + '?agentId=' + encodeURIComponent(agentId), {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
          headers: { 'X-Voice-Pet-Request': 'agent' },
        })
        if (controller.signal.aborted) return
        synced.current = { agentId, version: chatVersion }
        setHistoryError('')
        if (JSON.stringify(agent.turns) === JSON.stringify(next.turns)) return
        // Only merge persisted turns into the exact snapshot we read. A new main
        // reply, owner or reset wins. Drafts and team asides stay in their own state.
        setCatalog(previous => previous?.agentId === agentId && previous.agent === agent && !controller.signal.aborted
          ? { ...previous, agent: { ...agent, turns: next.turns } } : previous)
      } catch (cause) {
        if (controller.signal.aborted) return
        if (!retry) retry = setTimeout(refresh, 2000)
        else setHistoryError('对话同步失败。' + describeError(cause))
      }
    }
    void refresh()
    return () => {
      clearTimeout(retry)
      controller.abort()
      historyRequest.current = null
    }
  }, [agentId, agent, chatVersion, canRefresh])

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
    if (!panel || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => { panel.scrollTop = panel.scrollHeight })
    observer.observe(panel)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const panel = transcriptPane.current
    if (panel) panel.scrollTop = panel.scrollHeight
  }, [turns, result, progress, asides])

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
    setScreenDeadline(0)
    if (round.kind === 'manual' && round.screenPending) setResult(undefined)
    setContinuous(false)
    setLevel(0)
    onActiveChange(false)
    setPrompts([])
    setPhase('idle')
  }

  function open(round: Session) {
    historyRequest.current?.abort()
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
    if (answer.aside) {
      setSleeping(!!answer.aside.sleeping)
      setResult(undefined)
      if (answer.reply) {
        const entry = { ...answer, after: lastTurn.current }
        setAsides(previous => previous.some(item => item.id === answer.id) ? previous : [...previous.slice(-29), entry])
      }
      void team.refresh()
      void companion.refresh()
      return
    }
    setResult(answer)
    if (answer.turns) {
      historyRequest.current?.abort()
      const next = answer.turns
      setCatalog((previous) => previous && ({ ...previous, agent: { ...previous.agent, turns: next } }))
    }
  }

  async function startListening() {
    if (disabled || agentBusy || active.current || !ready || !continuousReady) return
    const session: Session = { kind: 'continuous', controller: new AbortController() }
    open(session)
    setSleeping(!!team.view?.wakeWord)
    try {
      await startContinuousVoice({
        agentId: catalog.agentId, provider: catalog.provider, model, speech: muted ? { ...speech, tts: 'off' } : speech, interrupt,
        projectId: catalog.project?.id,
        native: catalog.native, interaction,
        teamEnabled: catalog.teamEnabled,
        async nextNotice(id, signal) {
          if (!catalog.agentId || !team.notice.current || muted) return
          const response = await postTeam<{ audio?: string }>(catalog.agentId,
            { action: 'announce', id: team.notice.current, session: id, ...speech }, signal)
          return response.audio
        },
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

  async function sendText(command?: string) {
    const text = (command ?? (planning ? '团队协作：' + draft.trim() : draft)).trim()
    if (!text || disabled || agentBusy || chatBusy || active.current || !ready || !catalog) return
    const controller = new AbortController()
    const session: Session = { kind: 'manual', controller, finishing: false }
    open(session)
    setPhase('processing')
    setProgress([])
    // A pet may acquire the shared turn between the last poll and this request.
    // Keep the exact draft and planning mode until the host accepts the turn.
    let accepted = false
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
        if (!accepted) {
          accepted = true
          if (command === undefined) {
            setDraft(current => current === draft ? '' : current)
            setPlanning(false)
          }
        }
        if (event.type === 'screen-countdown') {
          session.screenPending = true
          setScreenDeadline(Date.now() + event.seconds * 1000)
          return
        }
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
        if (event.type === 'done') {
          session.screenPending = false
          setScreenDeadline(0)
          acceptAnswer(event.result)
        }
      })
      if (active.current !== session) return
      acceptAnswer(answer)
      await playback?.finish()
    } catch (cause) {
      if (active.current === session && !controller.signal.aborted) {
        if (!accepted) setResult(undefined)
        setError(describeError(cause))
      }
    } finally {
      void context?.close().catch(() => {})
      complete(session)
    }
  }

  async function updateAgent(action: 'save' | 'reset', persona?: string): Promise<boolean> {
    if (agentBusy || phase !== 'idle' || loading) return false
    historyRequest.current?.abort()
    setAgentBusy(true)
    setAgentNotice('')
    setError('')
    try {
      const agent = await getJson<AgentState>(AGENT_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Voice-Pet-Request': 'agent' },
        body: JSON.stringify({ action, persona, agentId }),
        signal: AbortSignal.timeout(8000),
      })
      setCatalog((previous) => previous && ({ ...previous, agent }))
      setAsides([])
      void team.refresh()
      void companion.refresh()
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
    : phase === 'listening' && sleeping ? '待机 · 请说“' + team.view?.wakeWord + '”'
    : phase !== 'idle' ? labels[phase] : loading ? '正在读取模型…'
    : chatBusy ? '正在回复桌宠消息…'
    : readingEffort ? '正在读取思考等级…' : ready ? labels.idle : '请检查设置'
  const controlsDisabled = loading || agentBusy || phase !== 'idle'
  const effortOptions = selection?.options?.efforts ?? []
  const dshEffort = effortOptions.find(({ id }) => id === selection?.options?.defaultEffort)
  const dshDefault = dshEffort ? '跟随 DSH（' + effortLabel(dshEffort) + '）' : '跟随 DSH'
  const recordingManual = phase === 'recording' && active.current?.kind === 'manual'
  function openSettings(tab?: 'team' | 'pet' | 'companion') {
    setSettingsTab(tab)
    setSettingsOpen(true)
  }
  function configureTeam() { openSettings('team') }
  function planMode() {
    if (!team.view?.members.length) { configureTeam(); return }
    setPlanning(!planning)
    composer.current?.focus()
  }

  function sideTurns(after?: string) {
    return asides.filter(item => item.after === after).map(turn => <React.Fragment key={turn.id}>
      <div className="dvp-bubble dvp-team-plain" data-side="me">{turn.transcript}</div>
      <div className="dvp-bubble dvp-team-plain" data-side="pet">
        <strong className="dvp-team-who">{turn.aside?.speaker}</strong>{'  '}{turn.reply}
      </div>
    </React.Fragment>)
  }

  return (
    <>
      <header className="dvp-chat-head">
        <div className="dvp-brand">
          <PetArt small />
          <div>
            <h1>语音桌宠</h1>
            <p className="dvp-muted" data-ready={ready}>{status}</p>
          </div>
        </div>
        <div className="dvp-head-actions">
          <button type="button" disabled={controlsDisabled || !catalog} onClick={() => void updateAgent('reset')}><Icon name="plus" />新对话</button>
          <button type="button" disabled={controlsDisabled || !catalog?.native} aria-expanded={projectsOpen}
            title={catalog?.project?.cwd ?? catalog?.defaultCwd} onClick={() => setProjectsOpen(!projectsOpen)}>
            <Icon name="folder" />{projectsOpen ? '收起项目' : catalog?.project ? '工作区 · ' + catalog.project.cwd.split(/[\\/]/).at(-1) : catalog?.native ? 'DSH 工作区' : '仅聊天'}
          </button>
          <span className="dvp-tag">{speech.asr === 'local' ? '本机识别' : speech.asr === 'deepseek' ? '云端识别' : '文字输入'}</span>
          <span className="dvp-tag">{speech.tts === 'local' ? '本机播报' : speech.tts === 'deepseek' ? '云端播报' : '文字回复'}</span>
          <CompanionShortcut control={companion} open={() => openSettings('companion')} />
          <PetShortcut pet={pet} onClick={() => openSettings('pet')} />
          <button type="button" onClick={() => openSettings()}><Icon name="settings" />设置</button>
        </div>
      </header>

      <div className="dvp-chat">
        {team.view && <TeamBar key={team.view.owner} view={team.view} disabled={!ready || controlsDisabled || chatBusy}
          configure={configureTeam} refresh={team.refresh}
          say={text => void sendText(text)} />}
        <div className="dvp-chat-main">
        <CompanionTip control={companion} open={() => openSettings('companion')} />
        {historyError && <p role="alert" className="dvp-error">{historyError}</p>}
        {pet.actionError && !settingsOpen && <p role="alert" className="dvp-error">桌面挂件 · {pet.actionError}</p>}
        {team.error && <p role="alert" className="dvp-error">{team.error}</p>}
        {projectsOpen && catalog?.agentId && <WorkBar defaultCwd={catalog.defaultCwd} key={catalog.agentId} agentId={catalog.agentId}
          disabled={controlsDisabled} change={project => {
            setCatalog(previous => previous && ({ ...previous, project }))
            setProjectsOpen(false)
            setProgress([])
            setNotice(project ? '已绑定 ' + project.cwd + '，可以直接问我项目问题。' : '已返回默认工作区，DSH 工具仍然可用。')
          }} />}
        <div className="dvp-transcript" ref={transcriptPane} aria-live="polite">
          {sideTurns()}
          {(turns ?? []).map((turn, index) => <React.Fragment key={turn.id ?? index}>
            <div className="dvp-bubble" data-side="me"><Markdown text={turn.transcript} /></div>
            <div className="dvp-turn-divider" role="presentation" />
            <div className="dvp-bubble" data-side="pet">
              {turn.petId && <small className="dvp-pet-origin">来自{PET_NAMES[turn.petId]}挂件</small>}
              <Markdown text={turn.reply} />
              {turn.interrupted && <small className="dvp-muted">回答已打断，问题已保留</small>}
              {turn.usedClock && <small className="dvp-muted">已查询本机时间</small>}
            </div>
            {turn.id && sideTurns(turn.id)}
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
          {!turns?.length && !asides.length && !result && !error && !notice && !loading &&
            <div className="dvp-welcome">
              <PetArt />
              <h2>今天想一起做点什么？</h2>
              <p>直接和我聊，或把一件事交给团队分工。</p>
              <div>
                {team.view?.members.length ? <>
                  <button type="button" disabled={controlsDisabled || chatBusy || !ready} onClick={() => void sendText('团队都有谁')}><Icon name="team" />认识团队</button>
                  <button type="button" disabled={controlsDisabled || chatBusy || !ready} onClick={() => void sendText('团队进度')}><Icon name="tasks" />查看进度</button>
                </> : <button type="button" onClick={configureTeam}><Icon name="team" />添加第一位子代理</button>}
              </div>
            </div>}
        </div>

        {prompts[0] && catalog?.agentId && <DshPrompt key={prompts[0].nonce} request={prompts[0]}
          agentId={catalog.agentId} close={() => setPrompts(prev => prev.filter(p => p.nonce !== prompts[0].nonce))} />}
        {screenDeadline > 0 && <ScreenCountdown key={screenDeadline} until={screenDeadline} />}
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
            <form className="dvp-composer" data-plan={planning} onSubmit={(event) => { event.preventDefault(); void sendText() }}>
              {planning && <p className="dvp-muted">先生成分工，确认后执行。目标和成员职责将发给当前模型。</p>}
              <div className="dvp-composer-row">
                <input ref={composer} className="dvp-text-input" value={draft} maxLength={planning ? 1995 : 2000} aria-label="输入消息"
                  onChange={(event) => setDraft(event.target.value)}
                  placeholder={planning ? '例如，查找文献、整理要点，再做一份组会 PPT' : '发给' + (team.view?.speaker || team.view?.leader || '主代理') + '…'}
                  disabled={controlsDisabled || !ready} />
                <button className="dvp-primary" type="submit" disabled={controlsDisabled || chatBusy || !ready || !draft.trim()}><Icon name="send" />{planning ? '生成分工' : '发送'}</button>
              </div>
              <div className="dvp-composer-actions">
                <button type="button" aria-pressed={planning} disabled={controlsDisabled || !ready}
                  onClick={planMode}><Icon name="plan" />团队协作</button>
                <button type="button" disabled={controlsDisabled || !ready || !canRecord}
                  onClick={() => void start()}><Icon name="mic" />开始录音</button>
                {active.current && <button type="button" onClick={() => {
                  if (active.current) complete(active.current)
                  setNotice(phase === 'speaking' ? '已停止播报。' : '已取消任务。')
                }}>{phase === 'speaking' ? '停止播报' : '取消任务'}</button>}
                <button type="button" disabled={controlsDisabled || !ready || !continuousReady}
                  onClick={() => { setPlanning(false); void startListening() }}><Icon name="voice" />开始连续会话</button>
                {ready && catalog?.native && <span className="dvp-muted dvp-native-hint">DSH 工具可直接执行部分操作</span>}
                {ready && muted && <span className="dvp-muted">语音合成未就绪，暂时只显示文字。</span>}
                {ready && !canRecord && speech.asr !== 'off' && <span className="dvp-muted">语音识别未就绪，可直接打字。</span>}
                {!ready && !loading && <span className="dvp-muted">模型未就绪，请在设置里检查。</span>}
                {speech.asr === 'off' && <span className="dvp-muted">语音识别已关闭，只能用文字。</span>}
              </div>
            </form>
          )}
        </div>
        </div>
      </div>

      <SettingsDrawer companion={companion} pet={pet} open={settingsOpen} initialTab={settingsTab} onClose={() => setSettingsOpen(false)}
        speech={speech} availability={catalog?.speech} onSpeech={changeSpeech}
        onCredential={(value) => setCatalog((previous) => previous && ({ ...previous, speech: { ...previous.speech, ...value } }))}
        catalog={catalog} provider={provider} model={model}
        onProvider={(value) => { historyRequest.current?.abort(); setLoading(true); setRequested(value) }}
        onModel={setModel}
        efforts={effortOptions.map((option) => ({ id: option.id, label: effortLabel(option) }))}
        effortValue={reasoningEffort ?? ''} effortDefault={dshDefault}
        effortFailed={!!selection && !selection.options} onEffort={changeReasoning}
        agent={catalog?.agent} onAgentSave={(prompt) => updateAgent('save', prompt)}
        workspaceDisabled={disabled || agentBusy || phase !== 'idle'}
        onWorkspaceChanged={() => {
          historyRequest.current?.abort()
          setLoading(true)
          void team.refresh()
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
