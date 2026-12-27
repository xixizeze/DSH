import React, { useCallback, useEffect, useRef, useState } from 'react'
import { COMPANION_PATH, intervals, type ActivityDay, type CompanionOptions, type CompanionView } from '../shared/companion'
import { describeError, getJson } from './panel-api'
import { DesktopTidy } from './DesktopTidy'

const headers = { 'X-Voice-Pet-Request': 'companion', 'Content-Type': 'application/json' }
const previewMs = 120_000
const labels = { off: '已关闭', paused: '已暂停', waiting: '等待采样', active: '陪伴中', idle: '暂时离开', blocked: '已跳过当前窗口', error: '未能读取应用' }
const clock = (at: number) => new Date(at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
const duration = (seconds: number) => {
  const m = Math.round(seconds / 60)
  return seconds < 60 ? '不足 1 分钟' : (m >= 60 ? Math.floor(m / 60) + ' 小时 ' : '') + (m % 60 ? m % 60 + ' 分钟' : '')
}

export function useCompanion(agentId: string | undefined, provider: string, model: string) {
  const [state, setState] = useState<CompanionView>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [disconnected, setDisconnected] = useState(false)
  const version = useRef(0)
  const pending = useRef<AbortController | undefined>(undefined)
  const owner = useRef(agentId)
  owner.current = agentId
  const view = state?.owner === agentId ? state : undefined

  const refresh = useCallback(async () => {
    if (!agentId || pending.current || owner.current !== agentId) return
    const id = ++version.current
    try {
      const data = await getJson<CompanionView>(COMPANION_PATH + '?' + new URLSearchParams({ agentId }),
        { headers, signal: AbortSignal.timeout(4500) })
      if (id === version.current && data.owner === agentId) {
        setState(data)
        setDisconnected(false)
      }
    } catch {
      if (id === version.current) setDisconnected(true)
    }
  }, [agentId])
  useEffect(() => {
    setBusy('')
    setError('')
    setState(undefined)
    void refresh()
    return () => { version.current++; pending.current?.abort(); pending.current = undefined }
  }, [refresh])
  const polling = view?.status === 'waiting' ? 1000 : !view || disconnected || view.options.enabled && view.status !== 'paused' ? 5000 : 0
  useEffect(() => {
    if (!polling) return
    const timer = setInterval(() => void refresh(), polling)
    return () => clearInterval(timer)
  }, [refresh, polling])
  useEffect(() => {
    if (!view?.screen) return
    const key = view.screen.id
    const timer = setTimeout(() => setState(v => v?.screen?.id === key ? { ...v, screen: undefined, answer: undefined } : v),
      Math.max(0, view.screen.at + previewMs - Date.now()))
    return () => clearTimeout(timer)
  }, [view?.screen?.id])
  useEffect(() => {
    const until = view?.scene?.until
    if (!until) return
    const timer = setTimeout(() => setState(v => v?.scene?.until === until
      ? { ...v, scene: { recent: v.scene.recent } } : v), Math.max(0, until - Date.now()))
    return () => clearTimeout(timer)
  }, [view?.scene?.until])

  const send = useCallback(async (action: string, args?: Record<string, unknown>) => {
    if (!agentId || owner.current !== agentId || pending.current) return
    const id = ++version.current
    const controller = pending.current = new AbortController()
    setBusy(action)
    setError('')
    try {
      const data = await getJson<CompanionView>(COMPANION_PATH, { method: 'POST', headers,
        body: JSON.stringify({ ...args, action, agentId }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(35_000)]) })
      if (version.current === id && data.owner === agentId) {
        setState(data)
        setDisconnected(false)
      }
    } catch (cause) {
      if (version.current === id) {
        setError(describeError(cause))
        pending.current = undefined
        void refresh()
      }
    } finally {
      if (!pending.current || pending.current === controller) {
        pending.current = undefined
        setBusy('')
      }
    }
  }, [agentId])
  const change = (patch: Partial<CompanionOptions>) =>
    void send('settings', { options: { ...view?.options, ...patch } })
  return { view, refresh, send, change, provider, model, busy, disconnected, error: error || view?.error }
}

type Controller = ReturnType<typeof useCompanion>

export function CompanionShortcut({ control, open }: { control: Controller; open(): void }) {
  const state = control.view
  const paused = state?.status === 'paused'
  return <button type="button" className="dvp-co-shortcut" onClick={open} data-on={state?.options.enabled && !paused}
    title={control.disconnected ? '连接中断，点击检查' : state ? '陪伴模式 · ' + labels[state.status] : '陪伴模式'}>
    <svg className="dvp-icon" aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
      <path d="M20.8 13.4A9 9 0 1 1 10.6 3.2 7.7 7.7 0 0 0 20.8 13.4Z" />
      <path d="m17 2 1.25 3.75L22 7l-3.75 1.25L17 12l-1.25-3.75L12 7l3.75-1.25Z" />
    </svg>{control.disconnected ? '陪伴离线' : paused ? '陪伴已暂停' : state?.options.enabled ? '陪伴中' : '陪伴'}
  </button>
}

// Only the indicator re-renders each second. Use elapsed wall time in case the
// webview is suspended while the user switches to the target application.
function useRemaining(until: number) {
  const remaining = () => Math.max(0, Math.ceil((until - Date.now()) / 1000))
  const [seconds, setSeconds] = useState(remaining)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const tick = () => {
      const next = remaining()
      setSeconds(next)
      if (next) timer = setTimeout(tick, Math.min(1000, until - Date.now()))
    }
    tick()
    return () => clearTimeout(timer)
  }, [until])
  return seconds
}

function PreviewTime({ at }: { at: number }) {
  const seconds = useRemaining(at + previewMs)
  return <span className="dvp-co-time">剩余 {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</span>
}

export function ScreenCountdown({ until }: { until: number }) {
  const seconds = useRemaining(until)
  if (!seconds) return null
  return <div className="dvp-co-count dvp-co-switch" role="status">
    {seconds} 秒后读取前台窗口，请切到目标应用。点「取消任务」可停止。
  </div>
}

export function CompanionTip({ control, open }: { control: Controller; open(): void }) {
  const { view, busy, send, disconnected } = control
  if (!view?.options.enabled || view.status === 'paused' || disconnected) return null
  const goal = view.scene?.goal
  return <>
    {(goal || view.screen) && <button type="button" className="dvp-co-context" onClick={open} aria-haspopup="dialog">
      {goal && <span className="dvp-co-current">当前目标 · {goal}</span>}
      {view.screen && <span>{view.answer ? '可追问刚才的屏幕' : '查看读屏预览'} · <PreviewTime key={view.screen.id} at={view.screen.at} /></span>}
    </button>}
    {view.tip && <div className="dvp-co-tip">
      <span role="status">{view.tip.text}</span>
      <button type="button" disabled={!!busy} onClick={() => void send('pause')}>暂停陪伴</button>
      <button type="button" disabled={!!busy} onClick={() => void send('dismiss')}>收起</button>
    </div>}
  </>
}

function ScreenPreview({ screen, answer, control, lock }: {
  screen: NonNullable<CompanionView['screen']>; answer?: string; control: Controller; lock: boolean
}) {
  const { busy, send, provider, model } = control
  const [question, setQuestion] = useState(screen.question ?? '')
  return <div className="dvp-co-preview">
    <div className="dvp-co-row"><strong>{screen.app} · {clock(screen.at)}</strong>
      <PreviewTime key={screen.id} at={screen.at} />
      <button type="button" disabled={lock} onClick={() => void send('forget-screen')}>清除预览</button>
    </div>
    <pre>{screen.text}</pre>
    <input type="text" aria-label="想问主代理什么" value={question} maxLength={500} disabled={lock}
      onChange={e => setQuestion(e.target.value)} placeholder="想问什么？例如，这个报错怎么解决？" />
    <p>确认后将上面的文字和问题发送给 {model ? provider + ' / ' + model : '所选模型'}。不会调用工具或写入对话记忆。</p>
    <button type="button" disabled={lock || !model || !provider} className="dvp-primary"
      onClick={() => void send('explain', { id: screen.id, provider, model, question })}>
      {busy === 'explain' ? '正在解读…' : '交给主代理解读'}</button>
    {answer && <>
      <div role="status" className="dvp-co-answer">{answer}</div>
      <p>2 分钟内用同一模型问“刚才屏幕里的报错怎么处理？”，会再次提供预览文字。紧接着问“那下一步呢”只沿用上次解读。普通聊天不会附带读屏内容。</p>
    </>}
  </div>
}

function GoalEditor({ control, locked }: { control: Controller; locked: boolean }) {
  const { view, send } = control
  const scene = view?.scene
  const goal = scene?.goal || ''
  const [draft, setDraft] = useState(goal)
  const changed = !!draft.trim() && draft.trim() !== goal
  return <section className="dvp-co-goal">
    <div className="dvp-co-row">
      <h4>临时工作目标</h4>
      {goal && scene?.until && <span role="status">目标生效至 {clock(scene.until)}</span>}
    </div>
    <textarea rows={2} aria-label="临时工作目标" maxLength={200} value={draft} disabled={locked}
      placeholder="例如，今天先核对论文图表，再整理组会汇报"
      onChange={event => setDraft(event.currentTarget.value)} />
    <p>设置后，即使关闭活动共享，主代理和共享挂件也会把目标交给对话模型。插件仅在内存保留，最长 2 小时。暂停、切换主代理或开启新对话会清除目标。</p>
    <div className="dvp-co-row">
      <span>{draft.length} / 200</span>
      <div className="dvp-co-actions">
        {goal && <button type="button" disabled={locked} onClick={() => void send('goal', { goal: '' })}>清除目标</button>}
        <button type="button" className="dvp-primary" disabled={locked || !changed}
          onClick={() => void send('goal', { goal: draft.trim() })}>{goal ? '更新目标' : '设置目标'}</button>
      </div>
    </div>
  </section>
}

function Day({ day, today }: { day: ActivityDay; today: boolean }) {
  const entries = Object.entries(day.seconds).sort((a,b) => b[1] - a[1])
  const total = entries.reduce((n, [,s]) => n + s, 0)
  return <details className="dvp-co-day" open={today}>
    <summary>{today ? '今天' : day.date.slice(5)} · 约 {duration(total)}</summary>
    {entries.map(([name, seconds]) => <div key={name}>
      <span>{name}</span><meter min={0} max={total} value={seconds} aria-label={name} /><span>{duration(seconds)}</span>
    </div>)}
  </details>
}

export function CompanionPanel({ control, disabled }: { control: Controller; disabled: boolean }) {
  const { view, busy, refresh, send, change, error, disconnected } = control
  const [count, setCount] = useState(0)
  const deadline = useRef(0)
  const [confirm, setConfirm] = useState(false)
  const live = !!view?.options.enabled && view.status !== 'paused' && !disconnected
  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => {
    if (!live || busy) { setCount(0); return }
    if (!count) return
    const handle = setTimeout(() => {
      // A suspended or throttled webview must not read a different window on return.
      if (Date.now() > deadline.current + 1200) { setCount(0); return }
      setCount(count - 1)
      if (count === 1) void send('read')
    }, 1000)
    return () => clearTimeout(handle)
  }, [count, send, live, busy])
  if (!view) return <p className="dvp-muted">{disconnected ? '连接中断，正在重试…' : '正在读取陪伴设置…'}</p>
  const { options, last, days, status, screen, answer } = view
  const recent = view.scene?.recent ?? []
  const lock = !!busy || !!count
  const toggle = (label: string, field: 'enabled' | 'background' | 'journal' | 'share' | 'voiceRead' | 'voiceExplain', hint?: string) =>
    <label className="dvp-co-check">
      <input type="checkbox" aria-label={label} checked={options[field]} disabled={lock || (field !== 'enabled' && !options.enabled)}
        onChange={e => change({ [field]: e.target.checked, ...(field === 'voiceRead' && !e.target.checked ? { voiceExplain: false } : {}) })} />
      <span>{label}{hint && <small>{hint}</small>}</span>
    </label>
  return <div className="dvp-companion">
    <div className="dvp-co-row"><h3>陪伴模式</h3>
      <span data-on={live} className="dvp-co-status">{disconnected ? '连接中断' : labels[status]}</span>
    </div>
    <section className="dvp-co-hero">
      <div className="dvp-co-row">
        {toggle('开启陪伴', 'enabled')}
        {options.enabled && <button type="button" disabled={lock} onClick={() => void send(status === 'paused' ? 'resume' : 'pause')}>
          {status === 'paused' ? '继续' : '暂停'}</button>}
      </div>
      <p>定时只看应用名和空闲时长。开启后，即使关掉面板，DSH 运行期间也会继续。</p>
      {options.enabled && (options.background || options.journal || options.share || options.voiceRead) &&
        <p>暂停会保留选项。关闭陪伴会同时关闭后台查看、活动记录、模型共享和对话读屏，已有小结可手动清空。</p>}
      {last && <div className="dvp-co-last">
        <div className="dvp-co-row"><strong>{last.app} · {last.category}</strong>
          <span>{clock(last.at)} 记录</span></div>
        {!!last.background.length && <p>后台打开了 {last.background.join('、')}</p>}
      </div>}
      {!!recent.length && <div className="dvp-co-recent">
        <p>最近 15 分钟 · {options.share ? '主代理可参考' : '仅在本机显示'}</p>
        <ol className="dvp-co-timeline" aria-label="最近活动类别">
          {recent.map(({ at, category }, i) => <li key={at + '-' + i}>
            <time dateTime={new Date(at).toISOString()}>{clock(at)}</time>{category}
          </li>)}
        </ol>
      </div>}
      {status === 'blocked' && <p>已跳过 DSH、受保护或暂不可用的窗口。</p>}
      {status === 'error' && <p>无法读取前台应用，将在下个周期重试。</p>}
      {options.enabled && <p>{status === 'paused' ? '暂停期间不查看应用或读屏，重启后仍会暂停。' : '问问主代理“我现在在做什么？”或说“暂停陪伴”。'}</p>}
      {options.enabled && toggle('允许主代理参考活动', 'share',
        '对话时可结合近期应用类别、时长和已开启的今日小结。问“我想做什么”时，模型还会参考最近最多 4 条主对话中的提问。不会自动读屏。')}
    </section>
    {disconnected && <p role="alert" className="dvp-error">暂时无法连接，观察可能仍在运行。请重新连接或退出 DSH。</p>}
    {options.enabled && status !== 'paused' &&
      <GoalEditor key={view.scene?.goal ?? ''} control={control} locked={!live || lock} />}
    {options.enabled && <section>
      <div className="dvp-co-grid">
        <label>观察间隔<select value={options.seconds} disabled={lock} onChange={e => change({ seconds: +e.target.value as CompanionOptions['seconds'] })}>
          {intervals.map(s => <option key={s} value={s}>{s < 60 ? s + ' 秒' : s / 60 + ' 分钟'}</option>)}
        </select></label>
        <label>主动搭话<select value={options.prompts} disabled={lock} onChange={e => change({ prompts: e.target.value as CompanionOptions['prompts'] })}>
          <option value="off">保持安静</option><option value="gentle">温和 · 至少间隔 30 分钟</option><option value="lively">活泼 · 至少间隔 10 分钟</option>
        </select></label>
      </div>
      <p>专注久了、频繁切换窗口或离开后回来时，主界面和已开启提醒的挂件会偶尔聊一句。不会自动调用模型。</p>
      {toggle('同时查看后台应用名', 'background', '只列出有可见窗口的应用，最多 12 个，不计入活动时长。')}
    </section>}
    <section>
      <div className="dvp-co-row">
        <h4>一起看一眼</h4>
        {count ? <button type="button" onClick={() => setCount(0)}>取消读屏</button>
          : <button type="button" className="dvp-primary" disabled={!live || lock} onClick={() => { deadline.current = Date.now() + 3000; setCount(3) }}>
            {busy === 'read' ? '识别中…' : '单次读屏'}</button>}
      </div>
      {count ? <p role="status" className="dvp-co-count">{count} 秒后读取前台窗口，现在切到目标应用。请避开私人信息。</p>
        : <p>点击后有 3 秒切到目标窗口。Windows 在本机识别文字，截图不落盘，预览保留 2 分钟。请避开敏感内容。</p>}
      {screen && <ScreenPreview key={screen.id} screen={screen} answer={answer} control={control} lock={lock} />}
      {error && <p role="alert" className="dvp-error">{error}</p>}
      {options.enabled && <>
        {toggle('允许对话中单次读屏', 'voiceRead', '在主窗口或共享挂件输入“看看屏幕，我在干什么”，有 3 秒切到目标窗口。连续语音会立即读取。默认只在这里预览。')}
        {options.voiceRead && toggle('收到读屏口令后直接解读', 'voiceExplain',
          '识别文字直接发给当前模型，云端播报会收到回答。说“帮我看看屏幕，只在本机预览”可跳过这次解读。')}
      </>}
    </section>
    {(options.enabled || !!days.length) && <section>
      <div className="dvp-co-row"><h4>我的一周</h4>
        {!!days.length && (confirm ? <div className="dvp-co-actions">
          <button type="button" onClick={() => setConfirm(false)}>取消</button>
          <button type="button" disabled={lock} onClick={() => { setConfirm(false); void send('clear') }}>确认清空</button>
        </div> : <button type="button" disabled={lock} onClick={() => setConfirm(true)}>清空小结</button>)}
      </div>
      {options.enabled && toggle('记录活动小结', 'journal',
        '本机按天保留近 7 天的类别和估算时长。仅统计连续的相同应用，跳过空闲和中断。关闭记录后仍可清空。')}
      {days.map(day => <Day key={day.date} day={day} today={day.date === view.today} />)}
      {options.journal && live && !days.length && <p>正在积累第一段记录，稍后可以问“今天都做了什么？”</p>}
    </section>}
    <DesktopTidy agentId={view.owner} disabled={disabled || lock || disconnected} />
  </div>
}
