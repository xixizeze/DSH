import React, { useState } from 'react'
import { WORK_PATH, type Interaction } from '../shared/contract'
import { describeError, getJson } from './panel-api'

export function DshPrompt({ request, agentId, close }: {
  request: Interaction; agentId: string; close(): void
}) {
  const [waiting, setWaiting] = useState(false)
  const [error, setError] = useState('')
  async function send(decision: string, form?: FormData) {
    setWaiting(true)
    try {
      const answers = form && request.questions?.map((q, i) => ({
        id: q.id, selected: form.getAll('pick' + i),
        custom: String(form.get('other' + i) ?? '').trim() || undefined,
      }))
      if (answers?.some(a => !a.custom && !a.selected.length)) throw new Error('请回答每个问题。')
      await getJson(WORK_PATH, { method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Voice-Pet-Request': 'work' },
        body: JSON.stringify({ action: 'answer', nonce: request.nonce, agentId, decision, answers }),
        signal: AbortSignal.timeout(8000) })
      close()
    } catch (e) { setError(describeError(e)) }
    finally { setWaiting(false) }
  }
  return <form className="dvp-work dvp-approval" onSubmit={e => {
    e.preventDefault()
    if (request.questions && !waiting) void send('answer', new FormData(e.currentTarget))
  }}>
    <strong>{request.questions ? 'DSH 需要你补充信息' : 'DSH 请求授权 · ' + request.tool}</strong>
    {request.reason && <p>{request.reason}</p>}
    {request.args && <pre>{request.args}</pre>}
    {request.questions?.map((q, i) => <div key={q.id}>
      <p>{q.question}</p>
      {q.detail && <pre>{q.detail}</pre>}
      {q.options?.map(option => <label key={option.label}>
        <input type={q.multiSelect ? 'checkbox' : 'radio'} name={'pick' + i} value={option.label} />
        {option.label} {option.description}
      </label>)}
      {q.intent?.kind !== 'approval' && <input name={'other' + i} placeholder="输入回答" maxLength={2000} />}
    </div>)}
    <div className="dvp-composer-row">
      <button type="button" disabled={waiting} onClick={() => void send(request.questions ? 'cancel' : 'reject')}>
        {request.questions ? '取消' : '拒绝'}
      </button>
      {request.questions ? <button className="dvp-primary" disabled={waiting}>提交回答</button> :
        <button className="dvp-primary" type="button" disabled={waiting} onClick={() => void send('once')}>允许一次</button>}
    </div>
    {error && <span role="alert">{error}</span>}
  </form>
}
