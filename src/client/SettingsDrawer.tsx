import React, { useState } from 'react'
import { HEALTH_PATH, PANEL_ID, type AgentState, type HostHealth, type ModelCatalog, type SpeechAvailability, type SpeechPreferences } from '../shared/contract'
import { AgentSettings } from './AgentSettings'
import { SpeechSettings } from './SpeechSettings'
import { WorkspacePanel } from './WorkspacePanel'
import { checkMicrophone, playTestTone } from './audio-check'

type TabId = 'voice' | 'model' | 'agent' | 'memory' | 'knowledge' | 'context' | 'paths' | 'device'

const tabs: { id: TabId; label: string }[] = [
  { id: 'voice', label: '语音设置' },
  { id: 'model', label: '模型与思考等级' },
  { id: 'agent', label: '智能体与人格' },
  { id: 'memory', label: '会话记忆与画像' },
  { id: 'knowledge', label: '知识库' },
  { id: 'context', label: '上下文' },
  { id: 'paths', label: '存储路径' },
  { id: 'device', label: '设备检查' },
]

export interface SettingsDrawerProps {
  open: boolean
  onClose(): void
  speech: SpeechPreferences
  availability?: SpeechAvailability
  onSpeech(value: SpeechPreferences): void
  onCredential(value: Pick<SpeechAvailability, 'credentialSource' | 'credentialWritable'>): void
  catalog?: ModelCatalog
  provider: string
  model: string
  onProvider(value: string): void
  onModel(value: string): void
  efforts: { id: string; label: string }[]
  effortValue: string
  effortDefault: string
  effortFailed: boolean
  onEffort(value: string): void
  agent?: AgentState
  onAgentSave(prompt: string): Promise<boolean>
  workspaceDisabled: boolean
  onWorkspaceChanged(): void
}

export function SettingsDrawer(props: SettingsDrawerProps) {
  const [tab, setTab] = useState<TabId>('voice')
  const [device, setDevice] = useState<Record<string, string>>({})
  const [running, setRunning] = useState('')
  if (!props.open) return null

  async function runCheck(id: string, run: (signal: AbortSignal) => Promise<string>) {
    if (running) return
    const controller = new AbortController()
    setRunning(id)
    try {
      const result = await run(controller.signal)
      if (!controller.signal.aborted) setDevice((previous) => ({ ...previous, [id]: result }))
    } catch (error) {
      if (!controller.signal.aborted) {
        setDevice((previous) => ({ ...previous, [id]: '失败：' + (error instanceof Error ? error.message : String(error)) }))
      }
    } finally {
      if (!controller.signal.aborted) setRunning('')
    }
  }

  const checks = [
    { id: 'host', label: '检查 Host', run: checkHost },
    { id: 'microphone', label: '检查麦克风', run: checkMicrophone },
    { id: 'speaker', label: '播放测试音', run: playTestTone },
  ]

  return <div className="dvp-drawer" role="dialog" aria-label="设置">
    <div className="dvp-drawer-mask" onClick={props.onClose} />
    <aside className="dvp-drawer-panel">
      <header className="dvp-drawer-head">
        <h2>设置</h2>
        <button type="button" onClick={props.onClose}>关闭</button>
      </header>
      <div className="dvp-drawer-body">
        <nav className="dvp-vtabs" aria-label="设置分类">
          {tabs.map((item) => <button type="button" key={item.id}
            aria-pressed={tab === item.id} onClick={() => setTab(item.id)}>{item.label}</button>)}
        </nav>
        <div className="dvp-vtab-content">
          {tab === 'voice' && <>
            <h3>语音设置</h3>
            <p className="dvp-muted">识别和合成都可以关闭：关闭识别后只用文字输入，关闭合成后回复只显示文字。</p>
            <SpeechSettings value={props.speech} availability={props.availability} disabled={false}
              onChange={props.onSpeech} onCredential={props.onCredential} />
          </>}

          {tab === 'model' && <>
            <h3>模型与思考等级</h3>
            <div className="dvp-field-grid">
              <label>模型服务商
                <select value={props.provider} onChange={(event) => props.onProvider(event.target.value)}>
                  {(props.catalog?.providers ?? []).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                </select>
              </label>
              <label>对话模型
                <select value={props.model} onChange={(event) => props.onModel(event.target.value)}>
                  {(props.catalog?.models ?? []).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                </select>
              </label>
            </div>
            <label className="dvp-field">思考等级
              <select value={props.effortValue} disabled={!props.efforts.length}
                onChange={(event) => props.onEffort(event.target.value)}>
                <option value="">{props.effortFailed ? '读取失败 · 跟随 DSH' : props.effortDefault}</option>
                {props.efforts.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
              </select>
            </label>
            <p className="dvp-muted">思考等级按服务商和模型分别记忆；连续对话的聆听阶段修改后，下一次提交生效。</p>
          </>}

          {tab === 'agent' && <>
            <h3>智能体与人格</h3>
            <AgentSettings agent={props.agent} disabled={!props.catalog}
              onSave={props.onAgentSave} />
            <WorkspacePanel tab="agents" disabled={props.workspaceDisabled} provider={props.provider}
              model={props.model} onChanged={props.onWorkspaceChanged} />
          </>}

          {tab === 'memory' && <>
            <h3>会话记忆与画像</h3>
            <WorkspacePanel tab="memory" disabled={props.workspaceDisabled} provider={props.provider}
              model={props.model} onChanged={props.onWorkspaceChanged} />
          </>}

          {tab === 'knowledge' && <>
            <h3>知识库</h3>
            <WorkspacePanel tab="knowledge" disabled={props.workspaceDisabled} provider={props.provider}
              model={props.model} onChanged={props.onWorkspaceChanged} />
          </>}

          {tab === 'context' && <>
            <h3>上下文</h3>
            <WorkspacePanel tab="context" disabled={props.workspaceDisabled} provider={props.provider}
              model={props.model} onChanged={props.onWorkspaceChanged} />
          </>}

          {tab === 'paths' && <>
            <h3>存储路径</h3>
            <WorkspacePanel tab="paths" disabled={props.workspaceDisabled} provider={props.provider}
              model={props.model} onChanged={props.onWorkspaceChanged} />
          </>}

          {tab === 'device' && <>
            <h3>设备检查</h3>
            <p className="dvp-muted">用于排查 Host、麦克风和扬声器；检查会短暂占用设备。</p>
            <ul className="dvp-checks">
              {checks.map((item) => <li key={item.id}>
                <button type="button" disabled={!!running} onClick={() => void runCheck(item.id, item.run)}>
                  {item.label}
                </button>
                <span className="dvp-muted">{running === item.id ? '检查中…' : (device[item.id] ?? '待检查')}</span>
              </li>)}
            </ul>
          </>}
        </div>
      </div>
    </aside>
  </div>
}

async function checkHost(signal: AbortSignal): Promise<string> {
  const response = await fetch(HEALTH_PATH, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    cache: 'no-store',
  })
  if (!response.ok) throw new Error('Host 返回 HTTP ' + response.status)
  const body: Partial<HostHealth> | null = await response.json()
  if (body?.plugin !== PANEL_ID || body.status !== 'ready') throw new Error('返回内容与当前插件不匹配。')
  return '插件 Host 已连接。'
}
