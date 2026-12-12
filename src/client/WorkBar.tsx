import React, { useEffect, useRef, useState } from 'react'
import { WORK_PATH, type WorkState } from '../shared/contract'
import { describeError, getJson } from './panel-api'

export function WorkBar({ agentId, state, disabled, change, lock }: {
  agentId: string; state?: WorkState; disabled: boolean; lock: (locked: boolean) => void; change: (next?: WorkState) => void
}) {
  const [cwd, setCwd] = useState('')
  const [editing, setEditing] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const active = useRef<AbortController | undefined>(undefined)
  const selected = state?.items.find(x => x.id === state.selected)

  async function load(action: 'create' | 'list', id?: string) {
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
      change(data)
      setEditing(!data.items.length)
      setCwd(data.items.find(x => x.id === data.selected)?.cwd ?? '')
    } catch (cause) {
      if (!controller.signal.aborted) setError(describeError(cause))
    } finally { if (!controller.signal.aborted) setLoading(false) }
  }

  useEffect(() => { lock(loading || editing) }, [loading, editing])
  useEffect(() => {
    change()
    void load('list')
    return () => active.current?.abort()
  }, [agentId])

  return <div className="dvp-work">
    <div className="dvp-composer-row">
      <strong>只读工作区</strong>
      {!!selected && <select aria-label="工作会话" value={selected.id} disabled={disabled || loading || editing}
        onChange={e => void load('list', e.target.value)}>
        {state?.items.map((x, i) => <option key={x.id} value={x.id}>{(state.items.length - i) + ' · ' + x.title + ' · ' + x.cwd}</option>)}
      </select>}
      {!editing && selected && <button disabled={disabled || loading} onClick={() => setEditing(true)}>新建会话</button>}
      {loading && <span>正在打开会话…</span>}
    </div>
    {editing ? <form className="dvp-composer-row" onSubmit={e => { e.preventDefault(); if (cwd.trim()) void load('create') }}>
      <input className="dvp-text-input" value={cwd} onChange={e => setCwd(e.target.value)}
        disabled={disabled || loading} aria-label="工作目录" placeholder="粘贴本地项目目录，如 E:\MyDIY\dsh_plg" />
      <button className="dvp-primary" disabled={disabled || loading || !cwd.trim()}>创建</button>
      {selected && <button type="button" disabled={loading} onClick={() => setEditing(false)}>取消</button>}
    </form> : selected && <span className="dvp-work-path">{selected.cwd}</span>}
    <small>可浏览、读取和搜索项目文本。文件片段和相关记忆会发给所选模型，工作记录由 DSH 保存。请选择不含敏感信息的目录。</small>
    {(error || state?.error) && <div className="dvp-error" role="alert">{error || state?.error}
      <button disabled={disabled || loading} onClick={() => void load('list', state?.selected)}>重试</button></div>}
  </div>
}
