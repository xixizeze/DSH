import React, { useEffect, useRef, useState } from 'react'
import { WORKSPACE_PATH, KNOWLEDGE_FILE_PATH, type WorkspaceView, type MemoryEntry } from '../shared/workspace'
import { getJson, describeError } from './panel-api'

type Action = (body: Record<string, unknown>) => Promise<WorkspaceView | undefined>
export function knowledgeLink(libraryId: string, fileId: string) {
  return KNOWLEDGE_FILE_PATH + '?' + new URLSearchParams({ libraryId, fileId })
}
export function WorkspacePanel({ disabled, onChanged, provider, model }: {
  disabled: boolean; onChanged(): void; provider: string; model: string
}) {
  const [state, setState] = useState<WorkspaceView>()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [tab, setTab] = useState<'agents' | 'knowledge' | 'memory' | 'context' | 'paths'>('agents')
  const [distillNotice, setDistillNotice] = useState('')
  const [name, setName] = useState('')
  const [libraryName, setLibraryName] = useState('')
  const [sourcePath, setSourcePath] = useState('')
  const [selectedLibrary, setSelectedLibrary] = useState('')
  const [memory, setMemory] = useState('')
  const [profileDraft, setProfileDraft] = useState('')
  const [dataRoot, setDataRoot] = useState('')
  const [libraryRoot, setLibraryRoot] = useState('')
  const revision = useRef(0)
  const modifying = useRef(false)
  useEffect(() => {
    const controller = new AbortController()
    let loading = false
    const refresh = async () => {
      if (loading || modifying.current) return
      loading = true
      const current = revision.current
      try {
        const result = await getJson<WorkspaceView>(WORKSPACE_PATH, { signal: controller.signal })
        if (current === revision.current && !controller.signal.aborted) setState(result)
      }
      catch (cause) { if (!controller.signal.aborted) setError(describeError(cause)) }
      finally { loading = false }
    }
    void refresh()
    const timer = setInterval(() => void refresh(), 2000)
    return () => { controller.abort(); clearInterval(timer) }
  }, [])
  useEffect(() => {
    if (state) { setDataRoot(state.dataRoot); setLibraryRoot(state.libraryRoot) }
  }, [state?.dataRoot, state?.libraryRoot])
  const act: Action = async (body) => {
    if (modifying.current || disabled) return undefined
    modifying.current = true; revision.current++
    setPending(true); setError('')
    try {
      const result = await getJson<WorkspaceView>(WORKSPACE_PATH, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Voice-Pet-Request': 'workspace' },
        body: JSON.stringify({ ...body, agentId: state?.activeId }), signal: AbortSignal.timeout(120_000),
      })
      setState(result); onChanged(); return result
    } catch (cause) { setError(describeError(cause)); return undefined }
    finally { modifying.current = false; setPending(false) }
  }
  const blocked = disabled || pending || !!state?.indexing
  const distilling = !!state?.distilling
  const wasDistilling = useRef(false)
  useEffect(() => {
    if (!state) return
    if (wasDistilling.current && !state.distilling) {
      const runIds = state.agent.lastDistillRun?.added ?? []
      const items = state.agent.memories.filter((m) => runIds.includes(m.id))
      setDistillNotice(items.length
        ? `后台沉淀完成，新增 ${items.length} 条：` + items.map((m) => m.summary).join('；')
        : '后台沉淀完成，本次没有新增记忆。')
    }
    wasDistilling.current = state.distilling
  }, [state?.distilling])
  const library = state?.libraries.find((l) => l.id === selectedLibrary)
  const usage = state?.agent.usage
  const working = usage?.workingSet ?? usage?.input ?? 0
  return <section className="dvp-card dvp-workspace" aria-label="智能体工作区">
    <div className="dvp-workspace-top">
      <label className="dvp-field">当前智能体
        <select aria-label="切换智能体" value={state?.activeId ?? ''} disabled={blocked || !state} onChange={(e) => void act({ action: 'switch-agent', id: e.target.value })}>
          {state?.agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
        </select>
      </label>
      <div className="dvp-window" role="status">
        <span>上下文工作集（估算）：{working.toLocaleString()} / {usage?.limit.toLocaleString() ?? '—'} tokens</span>
        <progress aria-label="上下文工作集估算" max={usage?.limit ?? 1} value={Math.min(working, usage?.limit ?? 1)} />
        <small>本轮请求输入约 {usage?.input?.toLocaleString() ?? 0}；压缩后工作集会立即下降，对话仍保留在归档里</small>
      </div>
    </div>
    <details>
      <summary>管理智能体、知识库和记忆</summary>
      <nav className="dvp-workspace-tabs" aria-label="工作区页面">
        {([['agents', '智能体与人格'], ['knowledge', '知识库与文件'], ['memory', '长期记忆'], ['context', '上下文管理'], ['paths', '存储路径']] as const)
          .map(([id, label]) => <button type="button" key={id} aria-pressed={tab === id} onClick={() => { setTab(id); setDistillNotice('') }}>{label}</button>)}
      </nav>
      {disabled && <p className="dvp-muted">当前语音会话运行中；关闭连续对话后可切换智能体或修改配置。</p>}
      {state?.indexing && <p className="dvp-muted" role="status">正在后台更新文件索引，完成后可继续管理。</p>}
      {error || state?.error ? <p className="dvp-error" role="alert">{error || state?.error}</p> : null}
      {state && tab === 'agents' && <>
        <div className="dvp-workspace-row">
          <input aria-label="新智能体名称" placeholder="科研助手 / 生活伙伴" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} disabled={blocked} />
          <button type="button" disabled={blocked || !name.trim()} onClick={() => void act({ action: 'create-agent', name }).then((ok) => { if (ok) setName('') })}>创建智能体</button>
        </div>
        <ProfileEditor key={state.activeId} agent={state.agent} disabled={blocked} act={act} />
        <p className="dvp-muted">人格、记忆和会话按智能体隔离。切换保留原会话；知识库可以复用挂载。</p>
        <button type="button" disabled={blocked || state.agents.length < 2} onClick={() => {
          if (window.confirm('从工作区移除当前智能体？磁盘保留恢复副本。')) void act({ action: 'delete-agent', id: state.activeId })
        }}>移除当前智能体</button>
      </>}
      {state && tab === 'knowledge' && <>
        <form onSubmit={(e) => { e.preventDefault(); void act({ action: 'create-library', name: libraryName, path: sourcePath || undefined }) }}>
          <div className="dvp-field-grid">
            <label>知识库名称<input value={libraryName} onChange={(e) => setLibraryName(e.target.value)} disabled={blocked} maxLength={80} /></label>
            <label>已有目录（留空创建可上传库）<input value={sourcePath} onChange={(e) => setSourcePath(e.target.value)} disabled={blocked} placeholder="E:\资料\论文" /></label>
          </div>
          <button type="submit" disabled={blocked || !libraryName.trim()}>创建 / 关联目录</button>
        </form>
        <p className="dvp-muted">支持 TXT、MD、CSV、JSON、DOCX、文字型 PDF。外部目录只读，每 15 秒在空闲时扫描；扫描 PDF 请先 OCR。</p>
        <label className="dvp-field">选择知识库<select value={selectedLibrary} onChange={(e) => setSelectedLibrary(e.target.value)}>
          <option value="">请选择</option>{state.libraries.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select></label>
        <div className="dvp-library-mounts">{state.libraries.map((l) => <label className="dvp-toggle" key={l.id}>
          <input type="checkbox" disabled={blocked} checked={state.agent.libraryIds.includes(l.id)} onChange={(e) => void act({ action: 'mount-library', id: l.id, mounted: e.target.checked })} />挂载 {l.name}
        </label>)}</div>
        {library && <>
          <p className="dvp-muted">{library.path} · {library.managed ? '可上传文件' : '外部只读目录'}<br />最近扫描：{library.scannedAt ? new Date(library.scannedAt).toLocaleString() : '待扫描'}</p>
          {library.error && <p className="dvp-error">{library.error}</p>}
          <label className="dvp-field">添加或替换同名文件（最大 20 MB）<input type="file" accept=".txt,.md,.csv,.json,.docx,.pdf" disabled={blocked || !library.managed}
            onChange={(e) => {
              const file = e.target.files?.[0]; e.target.value = ''
              if (!file) return
              if (file.size > 20 * 1024 * 1024) { setError('文件超过 20 MB。'); return }
              const reader = new FileReader()
              reader.onerror = () => setError('文件读取失败。')
              reader.onload = () => void act({ action: 'upload', libraryId: library.id, name: file.name, content: String(reader.result).split(',')[1] })
              reader.readAsDataURL(file)
            }} /></label>
          <div className="dvp-file-list">{library.files.map((file) => <div key={file.id}>
            <a href={knowledgeLink(library.id, file.id)} download>{file.name}</a>
            <span>{file.status === 'ready' ? '已索引' : file.error}</span>
            {library.managed && <button disabled={blocked} type="button" onClick={() => {
              if (window.confirm('删除知识库中的这个文件？')) void act({ action: 'delete-file', libraryId: library.id, id: file.id })
            }}>删除文件</button>}
          </div>)}</div>
          <div className="dvp-small-actions">
            <button disabled={blocked} type="button" onClick={() => void act({ action: 'refresh' })}>刷新索引</button>
            <button disabled={blocked} type="button" onClick={() => {
              if (window.confirm('移除这个知识库的所有挂载？原文件保留。')) void act({ action: 'delete-library', id: library.id })
            }}>移除知识库</button>
          </div>
        </>}
      </>}
      {state && tab === 'memory' && <>
        <h3>用户画像（长期）</h3>
        <p className="dvp-muted">沉淀时会自动合并新特征，重复的不再追加；画像单独维护，和下面的会话记忆区分开。</p>
        <ul className="dvp-profile-list">
          {state.agent.profile.map((trait) => <li key={trait.id}>
            <span>{trait.text}</span>
            <button disabled={blocked} type="button" onClick={() => void act({ action: 'delete-profile', id: trait.id })}>删除</button>
          </li>)}
        </ul>
        {!state.agent.profile.length && <p className="dvp-muted">还没有画像条目。</p>}
        <form onSubmit={(e) => { e.preventDefault(); void act({ action: 'save-profile', text: profileDraft }).then((view) => { if (view) setProfileDraft('') }) }}>
          <label className="dvp-field">添加画像<textarea rows={2} value={profileDraft} maxLength={200} disabled={blocked} onChange={(e) => setProfileDraft(e.target.value)} placeholder="例如：嵌入式初学者，喜欢从基础概念讲起。" /></label>
          <button disabled={blocked || !profileDraft.trim()} type="submit">添加画像</button>
        </form>

        <h3>会话记忆</h3>
        <p className="dvp-muted">每次沉淀会把「还没总结过的对话」写成 50–200 字的会话概括，并顺带更新上面的画像；不会打断正在进行的语音对话。</p>
        <div className="dvp-small-actions">
          <button disabled={blocked || distilling || !provider || !model || state.pendingDistill === 0} type="button" onClick={() => {
            setDistillNotice('')
            void act({ action: 'distill-model', provider, model }).then((view) => {
              if (!view) return
              setDistillNotice(view.distilling
                ? `正在后台整理 ${view.pendingDistill} 轮新对话，完成后这里会显示新增条目。`
                : '没有新的对话需要沉淀。')
            })
          }}>{distilling ? '正在后台沉淀…' : state.pendingDistill === 0 ? '没有新的对话需要沉淀' : `立即沉淀会话记忆 · ${state.pendingDistill} 轮`}</button>
          {state.agent.lastDistill && (() => {
            const ids = state.agent.lastDistill.added
            const titles = state.agent.memories.filter((m) => ids.includes(m.id)).map((m) => (m.text || m.summary).slice(0, 24)).slice(0, 3)
            return <span className="dvp-muted">最近一次新增 {ids.length} 条（{new Date(state.agent.lastDistill.at).toLocaleString()}）{titles.length ? '：' + titles.join('；') : ''}</span>
          })()}
          <button disabled={blocked || distilling} type="button" onClick={() => {
            if (!window.confirm('重新抽取全部对话？已沉淀的记忆会保留，只重置抽取位置。')) return
            void act({ action: 'reset-digest' }).then((view) => {
              if (view) setDistillNotice(`已重置抽取位置，当前有 ${view.pendingDistill} 轮可以重新沉淀。`)
            })
          }}>重新抽取全部对话</button>
        </div>
        {!provider || !model ? <p className="dvp-muted">请先在右侧选择可用的对话模型，沉淀需要调用它。</p> : null}
        {distillNotice && <p className="dvp-muted" role="status">{distillNotice}</p>}
        <form onSubmit={(e) => { e.preventDefault(); void act({ action: 'save-memory', text: memory, pinned: true }).then((view) => { if (view) setMemory('') }) }}>
          <label className="dvp-field">手动添加一条固定记忆<textarea rows={3} value={memory} maxLength={2000} disabled={blocked} onChange={(e) => setMemory(e.target.value)} placeholder="例如：我是嵌入式初学者，解释时请先讲概念。" /></label>
          <button disabled={blocked || !memory.trim()} type="submit">添加固定记忆</button>
        </form>
        {state.agent.memories.map((m) => <MemoryEditor key={m.id} memory={m} isNew={state.agent.lastDistill?.added.includes(m.id) ?? false} disabled={blocked} act={act} libraries={state.libraries.filter((l) => l.managed)} />)}
        {!state.agent.memories.length && <p className="dvp-muted">暂无会话记忆。</p>}
      </>}
      {state && tab === 'context' && <>
        <p>已保留 {state.agent.turnCount} 轮可检索会话。输入估算 {usage?.input}，本轮输出估算 {usage?.output}，输出预留 {usage?.reserve}。</p>
        <p className="dvp-muted">预算按当前模型手动配置；未读取提供商 tokenizer。自动抽取式压缩不调用额外模型，原始会话仍保留。相关旧问题和知识按本轮问题重新检索。</p>
        <button type="button" disabled={blocked} onClick={() => void act({ action: 'compact' })}>立即压缩上下文</button>
        <p className="dvp-muted">最近压缩：{usage?.compressedAt ? new Date(usage.compressedAt).toLocaleString() : '尚未压缩'}</p>
        <pre className="dvp-summary">{state.agent.summary || '尚无摘要。'}</pre>
        <h3>本轮引用</h3>{usage?.sources.map((s, i) => <details key={s.fileId + i}><summary>{s.name}</summary><p>{s.excerpt}</p><a href={knowledgeLink(s.libraryId, s.fileId)} download>查看原文件</a></details>)}
      </>}
      {state && tab === 'paths' && <form onSubmit={(e) => { e.preventDefault(); void act({ action: 'paths', dataRoot, libraryRoot }) }}>
        <label className="dvp-field">Agent 数据目录<input disabled={blocked} value={dataRoot} onChange={(e) => setDataRoot(e.target.value)} /></label>
        <label className="dvp-field">新知识库默认目录<input disabled={blocked} value={libraryRoot} onChange={(e) => setLibraryRoot(e.target.value)} /></label>
        <p className="dvp-muted">迁移数据需选择空目录，成功后切换，旧目录保留备份。修改默认知识库目录只影响新建库；已有挂载继续使用原路径。</p>
        <button type="submit" disabled={blocked}>保存路径 / 迁移数据</button>
      </form>}
    </details>
  </section>
}

function ProfileEditor({ agent, disabled, act }: { agent: WorkspaceView['agent']; disabled: boolean; act: Action }) {
  const [name, setName] = useState(agent.name), [persona, setPersona] = useState(agent.persona)
  const [windowTokens, setWindow] = useState(agent.windowTokens), [reserveTokens, setReserve] = useState(agent.reserveTokens)
  const [memoryDays, setDays] = useState(agent.memoryDays), [distillMinutes, setMinutes] = useState(agent.distillMinutes)
  useEffect(() => { setName(agent.name); setPersona(agent.persona); setWindow(agent.windowTokens); setReserve(agent.reserveTokens); setDays(agent.memoryDays); setMinutes(agent.distillMinutes) },
    [agent.name, agent.persona, agent.windowTokens, agent.reserveTokens, agent.memoryDays, agent.distillMinutes])
  return <form onSubmit={(e) => { e.preventDefault(); void act({ action: 'configure-agent', name, persona, windowTokens, reserveTokens, memoryDays, distillMinutes }) }}>
    <label className="dvp-field">名称<input value={name} onChange={(e) => setName(e.target.value)} disabled={disabled} maxLength={80} /></label>
    <label className="dvp-field">系统人格提示词<textarea rows={5} value={persona} maxLength={1800} disabled={disabled} onChange={(e) => setPersona(e.target.value)} placeholder="你是谁、角色背景、口头禅、回答风格……" /></label>
    <div className="dvp-field-grid">
      <label>当前模型窗口 tokens<input type="number" min={4096} max={131072} value={windowTokens} disabled={disabled} onChange={(e) => setWindow(Number(e.target.value))} /></label>
      <label>输出预留 tokens<input type="number" min={256} max={Math.floor(windowTokens / 3)} value={reserveTokens} disabled={disabled} onChange={(e) => setReserve(Number(e.target.value))} /></label>
      <label>非固定记忆闲置有效期（天）<input type="number" min={1} max={3650} value={memoryDays} disabled={disabled} onChange={(e) => setDays(Number(e.target.value))} /></label>
    </div>
    <label className="dvp-field">自动沉淀间隔
      <select value={distillMinutes} disabled={disabled} onChange={(e) => setMinutes(Number(e.target.value))}>
        <option value={0}>关闭</option>
        <option value={10}>每 10 分钟</option>
        <option value={30}>每 30 分钟</option>
        <option value={60}>每 1 小时</option>
        <option value={180}>每 3 小时</option>
      </select>
    </label>
    <button type="submit" disabled={disabled}>保存智能体配置（保留会话）</button>
  </form>
}
function MemoryEditor({ memory, isNew, disabled, act, libraries }: { memory: MemoryEntry; isNew: boolean; disabled: boolean; act: Action; libraries: WorkspaceView['libraries'] }) {
  const [text, setText] = useState(memory.text), [pinned, setPinned] = useState(memory.pinned), [target, setTarget] = useState('')
  const label = memory.kind === 'observation' ? '话题观察' : memory.kind === 'digest' ? '会话记忆' : memory.kind === 'fact' ? '模型提炼' : '用户自述'
  return <div className="dvp-memory">
    {memory.kind !== 'digest' && <div className="dvp-memory-summary">
      <strong>{memory.summary || memory.text.slice(0, 36)}</strong>
      {isNew && <span className="dvp-tag">最近新增</span>}
    </div>}
    <small>{label} · {new Date(memory.createdAt).toLocaleDateString()} · {memory.evidence.length} 条会话证据{isNew && memory.kind === 'digest' ? ' · 最近新增' : ''}</small>
    {!!memory.quotes?.length && <details><summary>查看记忆来源</summary>{memory.quotes.map((quote, index) => <p key={index}>{quote}</p>)}</details>}
    <textarea aria-label="记忆内容" rows={3} disabled={disabled} value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} />
    <label className="dvp-toggle"><input type="checkbox" disabled={disabled} checked={pinned} onChange={(e) => setPinned(e.target.checked)} />固定，不自动过期</label>
    <div className="dvp-small-actions">
      <button type="button" disabled={disabled} onClick={() => void act({ action: 'save-memory', id: memory.id, text, pinned })}>保存修改</button>
      <button type="button" disabled={disabled} onClick={() => void act({ action: 'forget-memory', id: memory.id })}>忘却</button>
      <select aria-label="记忆转存知识库" value={target} onChange={(e) => setTarget(e.target.value)} disabled={disabled}><option value="">转存到…</option>{libraries.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
      <button type="button" disabled={disabled || !target} onClick={() => void act({ action: 'archive-memory', id: memory.id, libraryId: target })}>转存并移出记忆</button>
    </div>
  </div>
}
