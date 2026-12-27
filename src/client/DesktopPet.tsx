import React, { useCallback, useEffect, useRef, useState } from 'react'
import { PET_IDS, PET_NAMES, PET_PATH, PET_IDLE_MINUTES, PET_IDLE_MODES, XIAOLAN_POSES,
  type PetId, type PetOverview, type PetView } from '../shared/desktop-pet'
import { getJson, describeError } from './panel-api'

type Mood = 'idle' | 'listening' | 'thinking' | 'speaking'
type Options = Partial<Pick<PetView, 'enabled' | 'size' | 'topmost' | 'calm' | 'reminders' | 'sleeping' | 'idleMode' | 'idleMinutes' | 'sharedChat'>>
type Command = ({ action: 'settings'; petId: PetId; provider?: string; model?: string } & Options)
  | { action: 'select' | 'home'; petId: PetId }
  | { action: 'focus'; petId: PetId; enabled: boolean }
  | { action: 'activity'; mood: Mood }
  | { action: 'chat-model'; provider: string; model: string }

function request(path: string, controller: AbortController, command?: Command) {
  const headers = { 'X-Voice-Pet-Request': 'desktop-pet' }
  return getJson<PetOverview>(path, {
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(command?.action === 'activity' ? 4000 : 10000)]),
    headers: command ? { ...headers, 'Content-Type': 'application/json' } : headers,
    method: command ? 'POST' : 'GET',
    body: command && JSON.stringify(command),
  })
}

export function useDesktopPet(agentId: string | undefined, provider: string, model: string, mood: Mood, catalogReady: boolean) {
  const path = agentId ? PET_PATH + '?agentId=' + encodeURIComponent(agentId) : ''
  const [snapshot, setSnapshot] = useState<{ path: string; view: PetOverview }>()
  const view = snapshot?.path === path ? snapshot.view : undefined
  const [error, setError] = useState('')
  const [actionError, setActionError] = useState('')
  const [modelError, setModelError] = useState('')
  const [busy, setBusy] = useState(false)
  const active = useRef<{ controller: AbortController; writing: boolean } | null>(null)
  const sync = useCallback(async (command?: Command) => {
    if (!path || (active.current && (!command || active.current.writing))) return
    // An explicit change supersedes any in-flight status poll, never another change.
    active.current?.controller.abort()
    const controller = new AbortController()
    active.current = { controller, writing: !!command }
    if (command) { setBusy(true); setActionError('') }
    try {
      const view = await request(path, controller, command)
      if (!controller.signal.aborted) {
        setSnapshot(previous => previous?.path === path && JSON.stringify(previous.view) === JSON.stringify(view)
          ? previous : { path, view })
        setError('')
      }
    } catch (cause) {
      if (!controller.signal.aborted) (command ? setActionError : setError)(describeError(cause))
    } finally {
      if (active.current?.controller === controller) {
        active.current = null
        if (command) setBusy(false)
      }
    }
  }, [path])

  useEffect(() => {
    setBusy(false)
    setError('')
    setActionError('')
    setSnapshot(undefined)
    void sync()
    return () => { active.current?.controller.abort(); active.current = null }
  }, [sync])

  // All three windows share one poll, including for changes from native menus.
  const running = PET_IDS.filter(id => view?.pets[id].running)
  const shared = running.filter(id => view?.pets[id].sharedChat).join(',')
  const interval = shared || running.some(id => view?.pets[id].focusSeconds) ? 1000 : running.length ? 3000 : 10000
  useEffect(() => {
    if (!path) return
    const refresh = () => { if (!document.hidden) void sync() }
    const timer = setInterval(refresh, interval)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [path, interval, sync])

  // Only a change in ownership, shared windows or model selection requires a write.
  // The regular poll owns the snapshot. A late POST response must not roll it back.
  const lastSelection = useRef('')
  const selectedProvider = provider && model ? provider : ''
  const selectedModel = provider && model ? model : ''
  useEffect(() => {
    setModelError('')
    if (!path || !shared) { lastSelection.current = ''; return }
    // Only a successfully loaded, empty catalog may explicitly clear the selection.
    if (!catalogReady) return
    const key = JSON.stringify([path, shared, selectedProvider, selectedModel])
    if (lastSelection.current === key) return
    lastSelection.current = ''
    const controller = new AbortController()
    void request(path, controller, { action: 'chat-model', provider: selectedProvider, model: selectedModel }).then(() => {
      if (!controller.signal.aborted) lastSelection.current = key
    }).catch(cause => {
      if (!controller.signal.aborted) setModelError('挂件聊天模型同步失败。' + describeError(cause))
    })
    return () => controller.abort()
  }, [path, shared, catalogReady, selectedProvider, selectedModel])

  // Activity expires on the host. Never send audio, the transcript or conversation data.
  const lastActive = useRef('')
  const recipients = running.join(',')
  useEffect(() => {
    if (!recipients || !path) { lastActive.current = ''; return }
    if (mood === 'idle' && lastActive.current !== path) return
    lastActive.current = mood === 'idle' ? '' : path
    const controller = new AbortController()
    const signal = () => { void request(path, controller, { action: 'activity', mood }).catch(() => {}) }
    signal()
    const timer = mood === 'idle' ? undefined : setInterval(signal, 5000)
    return () => { clearInterval(timer); controller.abort() }
  }, [path, recipients, mood])

  const settings = (petId: PetId, options: Options) => sync({ action: 'settings', petId, ...options,
    ...(options.enabled && catalogReady ? { provider: selectedProvider, model: selectedModel } : {}) })
  const failed = PET_IDS.find(id => view?.pets[id].enabled && !view.pets[id].running && view.pets[id].error)
  return { view, running, busy, model, settings, sync,
    actionError: actionError || modelError || (failed && view?.pets[failed].error),
    error: actionError || modelError || error || (view && view.pets[view.selected].error) }
}

type Controls = ReturnType<typeof useDesktopPet>
const profiles = {
  cat: { species: '圆头橘猫', line: '只给摸一下。再摸就……哈！', trick: '哈一口气', fallback: '🐱' },
  penguin: { species: '摇摆企鹅', line: '咕。刚才发了会儿呆，轮到你了。', trick: '摇摆两步', fallback: '🐧' },
  deepseek: { species: 'DeepSeek 鲸鱼娘', line: '有思路了！等我再验算一遍。', trick: '举手抢答', fallback: '🐳' },
}

function Portrait({ id, pose }: { id: PetId; pose?: string }) {
  const [failed, setFailed] = useState(false)
  const src = PET_PATH + '?preview=1&petId=' + id
    + (pose ? '&pose=' + encodeURIComponent(pose) : id === 'deepseek' ? '&v=19.1' : '')
  return failed ? <span aria-hidden="true" className="dvp-pet-placeholder">{profiles[id].fallback}</span>
    : <img src={src} draggable={false} alt="" onError={() => setFailed(true)} />
}

export function PetShortcut({ pet, onClick }: { pet: Controls; onClick(): void }) {
  const { running, view } = pet
  const label = running.length ? '正在显示' + running.map(id => PET_NAMES[id]).join('、') : '选择桌宠'
  return <button type="button" className="dvp-pet-shortcut" title={label} aria-label="管理桌宠"
    aria-haspopup="dialog" data-running={!!running.length} onClick={onClick}>
    <span className="dvp-portrait-stack" aria-hidden="true">{(running.length ? running : [view?.selected ?? 'deepseek']).map(id =>
      <Portrait id={id} key={id} />)}</span>
    <span>桌宠</span>
  </button>
}

const clock = (seconds: number) => [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':')
const flags = [
  ['topmost', '窗口置顶'], ['calm', '减少动效'], ['reminders', '任务与陪伴提醒'],
] as const

const poses = Object.entries(XIAOLAN_POSES)

// Local preview only. Never send pose changes to a running desktop companion.
function XiaolanGallery() {
  const [index, setIndex] = useState(0)
  const [pose, label] = poses[index]
  function navigate(event: React.KeyboardEvent<HTMLDivElement>) {
    const offset = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
    if (!offset && event.key !== 'Home' && event.key !== 'End') return
    event.preventDefault()
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? poses.length - 1
      : (index + offset + poses.length) % poses.length
    setIndex(next)
    event.currentTarget.querySelectorAll('button')[next]?.focus()
  }
  return <div className="dvp-pet-gallery" role="group" aria-label="小澜表情预览">
    <div className="dvp-pose-preview">
      <Portrait id="deepseek" pose={pose} key={pose} />
      <div aria-live="polite">{label} <span>{index + 1} / {poses.length}</span></div>
    </div>
    <div className="dvp-pose-grid" role="toolbar" aria-label="用左右方向键切换表情" onKeyDown={navigate}>
      {poses.map(([name, title], i) => <button type="button" key={name} title={title} aria-label={title}
        tabIndex={i === index ? 0 : -1} aria-pressed={i === index} onClick={() => setIndex(i)}>
        <Portrait id="deepseek" pose={name} />
      </button>)}
    </div>
  </div>
}

function PetOptions({ pet, petId, view }: { pet: Controls; petId: PetId; view: PetView }) {
  const { busy, settings, sync } = pet
  const name = PET_NAMES[petId]
  const chatModel = view.sharedChat ? pet.model || view.model : view.enabled ? view.model : pet.model
  const [size, setSize] = useState<number>()
  const [showGallery, setShowGallery] = useState(false)
  const focused = !!view.focusSeconds
  function saveSize(input: HTMLInputElement) {
    const next = input.valueAsNumber
    setSize(undefined)
    if (view.size !== next) void settings(petId, { size: next })
  }
  return <div className="dvp-pet-detail" data-pet={petId} role="group" aria-label={name + '的设置'}>
    <div className="dvp-pet-caption">
      <strong>{name}</strong>
      <span>{view.sleeping ? '嘘，我先眯一会儿。' : focused ? '计时交给我，你安心忙。' : profiles[petId].line}</span>
      {petId === 'deepseek' && <button type="button" aria-expanded={showGallery}
        onClick={() => setShowGallery(open => !open)}>表情图鉴 · {poses.length}</button>}
    </div>
    {petId === 'deepseek' && showGallery && <XiaolanGallery />}
    <div className="dvp-pet-options">
      <label>挂件大小
        <input type="range" min="100" max="220" value={size ?? view.size} disabled={busy}
          onChange={e => setSize(e.currentTarget.valueAsNumber)} onPointerUp={e => saveSize(e.currentTarget)}
          onKeyUp={e => saveSize(e.currentTarget)} onBlur={e => saveSize(e.currentTarget)}
          onPointerCancel={() => setSize(undefined)} />
        <span>{size ?? view.size} px</span>
      </label>
      <div>{flags.map(([key, label]) => <label key={key}>
        <input type="checkbox" checked={view[key]} disabled={busy}
          onChange={e => void settings(petId, { [key]: e.currentTarget.checked })} />{label}
      </label>)}</div>
      <div className="dvp-pet-idle">
        <label>空闲时
          <select aria-label="空闲行为" value={view.idleMode} disabled={busy}
            onChange={e => void settings(petId, { idleMode: e.currentTarget.value as PetView['idleMode'] })}>
            {Object.entries(PET_IDLE_MODES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        {view.idleMode !== 'keep' && <label>等待
          <select aria-label="空闲时长" value={view.idleMinutes} disabled={busy}
            onChange={e => void settings(petId, { idleMinutes: Number(e.currentTarget.value) })}>
            {PET_IDLE_MINUTES.map(n => <option key={n} value={n}>{n} 分钟</option>)}
          </select>
        </label>}
      </div>
      <p className="dvp-muted">{view.idleMode === 'keep'
        ? '保持原样时，桌宠不检查电脑是否空闲。'
        : '仅在本机读取距上次键鼠操作的时长，恢复操作后自动结束。'}
        {view.calm ? '减少动效时暂停游戏。' : '空闲时也可以右键让' + name + '玩一局接星星。'}</p>
    </div>
    <div className="dvp-pet-tools">
      {view.enabled && !view.running && <button type="button" disabled={busy}
        onClick={() => void settings(petId, { enabled: true })}>重新启动</button>}
      <button type="button" disabled={busy || !view.running} aria-pressed={focused}
        onClick={() => void sync({ action: 'focus', petId, enabled: !focused })}>
        {focused ? '结束专注 · ' + clock(view.focusSeconds) : '专注 25 分钟'}
      </button>
      <button type="button" disabled={busy || !view.running}
        onClick={() => void settings(petId, { sleeping: !view.sleeping })}>{view.sleeping ? '叫醒' + name : '休息一下'}</button>
      <button type="button" disabled={busy || !view.running} onClick={() => void sync({ action: 'home', petId })}>回到右下角</button>
    </div>
    <p className="dvp-muted">拖动换位置，单击摸摸，双击聊天，右键可以让{name}{profiles[petId].trick}。团队提醒只弹一次，专注时会延后。</p>
    <div className="dvp-pet-chat">
      <strong>挂件聊天</strong><span>{chatModel || '本地指令'}</span>
      <label className="dvp-pet-share">
        <input type="checkbox" checked={view.sharedChat} disabled={busy || pet.view?.chatBusy}
          onChange={e => void settings(petId, { sharedChat: e.currentTarget.checked })} />
        共享主代理对话
      </label>
      <p className="dvp-muted">{view.sharedChat
        ? '和主界面接着聊，消息保存在当前主代理的会话中。模型跟随主界面，首次连接或主界面未打开时使用挂件保存的模型。'
        : '独立临时聊天。' + name + '只在内存中保留最近 6 轮模型对话，隐藏挂件或切换主代理后清空。'}</p>
      {!chatModel && <p className="dvp-muted">未选模型也能打开桌宠。双击后输入“你是谁”“开始专注”或“团队进度”试试。</p>}
      {!view.sharedChat && view.enabled && pet.model && view.model !== pet.model &&
        <p className="dvp-muted">隐藏后重新显示{name}，即可切换到当前选择的模型。</p>}
      <p className="dvp-muted">挂件只接收文字，不调用工具，也不会打开麦克风。</p>
    </div>
  </div>
}

export function DesktopPetSettings({ pet }: { pet: Controls }) {
  const { view, running, busy, settings, sync, error } = pet
  return <section className="dvp-desktop" aria-label="桌面挂件">
    <header><h3>桌面挂件</h3>
      <span role="status" data-running={!!running.length}>{view ? '已显示 ' + running.length + ' / 3' : error ? '连接失败' : '检查中'}</span>
    </header>
    <p className="dvp-muted">可同时开启多只。点头像调整各自的设置，重启 DSH 后保留开关状态。</p>
    <div className="dvp-pet-lineup">
      {PET_IDS.map(id => {
        const state = view?.pets[id]
        const name = PET_NAMES[id]
        const selected = id === view?.selected
        const status = !state?.enabled ? '未显示' : !state.running ? '未运行' : state.sleeping ? '休息中'
          : state.focusSeconds ? '专注中' : '已显示'
        return <div key={id} data-pet={id} data-selected={selected} data-calm={state?.calm || state?.sleeping}
          className="dvp-pet-card">
          <button type="button" className="dvp-portrait" disabled={!view || busy} aria-pressed={selected}
            aria-label={'调整' + name} onClick={() => { if (!selected) void sync({ action: 'select', petId: id }) }}>
            <Portrait id={id} />
            <strong>{name}</strong>
            <small>{profiles[id].species}</small>
          </button>
          <button type="button" role="switch" className="dvp-pet-visibility" aria-label={'显示' + name}
            aria-checked={!!state?.enabled} title={name + ' · ' + status} disabled={!state || busy}
            data-failed={!!state?.enabled && !state.running}
            onClick={() => void settings(id, { enabled: !state?.enabled })}>
            <span>{status}</span><i aria-hidden="true" />
          </button>
        </div>
      })}
    </div>
    {error && <p className="dvp-error" role="alert">{error}</p>}
    {view && <PetOptions key={view.selected} pet={pet} petId={view.selected} view={view.pets[view.selected]} />}
  </section>
}
