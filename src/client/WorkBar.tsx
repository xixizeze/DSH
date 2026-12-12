import React, { useEffect, useRef, useState } from 'react'
import { WORK_PATH, type WorkItem, type WorkState } from '../shared/contract'
import { describeError, getJson } from './panel-api'

export function WorkBar({ agentId, disabled, change, defaultCwd }: {
  defaultCwd?: string; agentId: string; disabled: boolean; change: (project?: WorkItem) => void
}) {
  const [cwd, setCwd] = useState('')
  const [state, setState] = useState<WorkState>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const active = useRef<AbortController | undefined>(undefined)

  async function load(action: 'create' | 'list' | 'bind' | 'unbind', id?: string) {
    active.current?.abort()
    const controller = new AbortController()
    active.current = controller
    setLoading(true)
    setError('')
    try {
      const data = await getJson<WorkState>(WORK_PATH, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Voice-Pet-Request': 'work' },
        body: JSON.stringify({ action, agentId, id, cwd }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(25000)]),
      })
      if (controller.signal.aborted) return
      setState(data)
      if (action !== 'list') change(data.items.find(x => x.id === data.linked))
    } catch (cause) {
      if (!controller.signal.aborted) setError(describeError(cause))
    } finally { if (!controller.signal.aborted) setLoading(false) }
  }

  useEffect(() => {
    void load('list')
    return () => active.current?.abort()
  }, [agentId])

  const blocked = disabled || loading
  return <div className="dvp-work">
    <strong>DSH 工作区 · {state?.items.find(x => x.id === state.linked)?.cwd ?? defaultCwd}</strong>
    <small>可选项目目录，或使用默认目录。文字与连续语音可按 DSH 权限读写文件、执行命令和访问目录外路径。部分操作无需确认，资料可能发送给模型。</small>
    <form className="dvp-composer-row" onSubmit={e => { e.preventDefault(); if (!blocked && cwd.trim()) void load('create') }}>
      <input className="dvp-text-input" value={cwd} onChange={e => setCwd(e.target.value)}
        disabled={blocked} aria-label="工作目录" placeholder="本机项目目录，如 E:\MyDIY\dsh_plg" />
      <button className="dvp-primary" disabled={blocked || !cwd.trim()}>绑定目录</button>
    </form>
    {!!state?.items.length && <div className="dvp-composer-row">
      <select aria-label="已保存的项目" value={state.selected} disabled={blocked} onChange={e => void load('list', e.target.value)}>
        {state.items.map(x => <option key={x.id} value={x.id}>{x.id === state.linked ? '当前 · ' : ''}{x.cwd} · {x.title}</option>)}
      </select>
      {state.selected !== state.linked && <button disabled={blocked} onClick={() => void load('bind', state.selected)}>使用此项目</button>}
      {state.linked && <button disabled={blocked} onClick={() => void load('unbind')}>返回默认目录</button>}
      <button disabled={blocked} onClick={() => void load('list', state.selected)}>查看任务记录</button>
    </div>}
    {loading && <small>正在读取项目…</small>}
    {(error || state?.error) && <div className="dvp-error" role="alert">{error || state?.error}</div>}
    {!!state?.history.length && <details open><summary>项目任务记录</summary>
      {state.history.map((turn, i) => <div key={i}><strong>{turn.transcript}</strong><p>{turn.reply}</p></div>)}
    </details>}
  </div>
}
