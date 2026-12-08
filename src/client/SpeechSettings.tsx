import React, { useRef, useState } from 'react'
import {
  CREDENTIAL_PATH, isCloudVoice, isEndpointMode, isLocalVoice, isSpeechEngine,
  type SpeechAvailability, type SpeechPreferences,
} from '../shared/contract'
import { AccelerationSettings } from './AccelerationSettings'
import { describeError, getJson } from './panel-api'

interface SpeechSettingsProps {
  value: SpeechPreferences
  availability?: SpeechAvailability
  disabled: boolean
  onChange(value: SpeechPreferences): void
  onCredential(status: Pick<SpeechAvailability, 'credentialSource' | 'credentialWritable'>): void
}

const femaleVoices = Array.from({ length: 55 }, (_, index) => index + 3)
const maleVoices = Array.from({ length: 45 }, (_, index) => index + 58)
const credentialLabels = {
  none: '需要配置 API Key',
  dsh: '已使用 DSH 中的 DeepSeek API Key',
  plugin: '已配置桌宠专用 API Key',
}

export function SpeechSettings({ value, availability, disabled, onChange, onCredential }: SpeechSettingsProps) {
  const keyInput = useRef<HTMLInputElement>(null)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const [failed, setFailed] = useState(false)
  const cloud = value.asr === 'deepseek' || value.tts === 'deepseek'
  const credential = availability?.credentialSource ?? 'none'

  async function updateKey(remove: boolean) {
    if (saving || disabled) return
    const apiKey = keyInput.current?.value.trim() ?? ''
    if (!remove && !apiKey) return
    if (keyInput.current) keyInput.current.value = ''
    setSaving(true)
    setNotice('')
    setFailed(false)

    try {
      const status = await getJson<Pick<SpeechAvailability, 'credentialSource' | 'credentialWritable'>>(
        CREDENTIAL_PATH, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Voice-Pet-Request': 'credential' },
          body: JSON.stringify(remove ? { action: 'remove' } : { apiKey }),
          signal: AbortSignal.timeout(12_000),
        },
      )
      onCredential(status)
      setNotice(remove ? '已移除桌宠专用密钥。' : '密钥已保存，可以开始录音。')
    } catch (error) {
      setFailed(true)
      setNotice(describeError(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <div className="dvp-field-grid">
        <label>语音识别
          <select value={value.asr} disabled={disabled} onChange={(event) => {
            const asr = event.target.value
            if (isSpeechEngine(asr)) onChange({ ...value, asr })
          }}>
            <option value="local">本机 · SenseVoice</option>
            <option value="deepseek">云端 · DeepSeek</option>
            <option value="off">关闭（只用文字输入）</option>
          </select>
        </label>
        <label>语音合成
          <select value={value.tts} disabled={disabled} onChange={(event) => {
            const tts = event.target.value
            if (isSpeechEngine(tts)) onChange({ ...value, tts })
          }}>
            <option value="local">本机 · Kokoro</option>
            <option value="deepseek">云端 · DeepSeek</option>
            <option value="off">关闭（只显示文字）</option>
          </select>
        </label>
      </div>

      <label className="dvp-field">断句等待
        <select value={value.endpoint} disabled={disabled} onChange={(event) => {
          const endpoint = event.target.value
          if (isEndpointMode(endpoint)) onChange({ ...value, endpoint })
        }}>
          <option value="short">灵敏 · 约 0.5 秒</option>
          <option value="normal">标准 · 约 0.8 秒</option>
          <option value="long">稳健 · 约 1.2 秒</option>
        </select>
      </label>
      <p className="dvp-muted">静音超过这个时长才会提交这一轮；在等待时间内接着说，会合并进同一轮对话。</p>

      <label className="dvp-field">回复音色
        {value.tts === 'local'
          ? <select value={value.localVoice} disabled={disabled} onChange={(event) => {
            const localVoice = Number(event.target.value)
            if (isLocalVoice(localVoice)) onChange({ ...value, localVoice })
          }}>
            <optgroup label="中文女声">
              {femaleVoices.map((id) => <option value={id} key={id}>中文女声 {id}{id === 48 ? ' · 默认' : ''}</option>)}
            </optgroup>
            <optgroup label="中文男声">
              {maleVoices.map((id) => <option value={id} key={id}>中文男声 {id}</option>)}
            </optgroup>
          </select>
          : <select value={value.cloudVoice} disabled={disabled} onChange={(event) => {
            const cloudVoice = event.target.value
            if (isCloudVoice(cloudVoice)) onChange({ ...value, cloudVoice })
          }}>
            <option value="stella">Stella · 女声</option>
            <option value="tide">Tide · 男声</option>
          </select>}
      </label>

      {(value.asr === 'local' || value.tts === 'local') && <AccelerationSettings speech={value} disabled={disabled} />}

      {cloud && <div className="dvp-cloud-note">
        {value.asr === 'deepseek' && <span>云端识别会在提交时上传这段录音。</span>}
        {value.tts === 'deepseek' && <span>云端合成会发送待播报的回复文字。</span>}
        <span>云端语音使用 DeepSeek API 额度。</span>
      </div>}

      {(cloud || credential === 'plugin') && <details className="dvp-key" open={credential === 'none' || undefined}>
        <summary>DeepSeek API Key <span>{credentialLabels[credential]}</span></summary>
        {availability?.credentialWritable
          ? <form onSubmit={(event) => { event.preventDefault(); void updateKey(false) }}>
            <label className="dvp-field">桌宠专用密钥
              <input ref={keyInput} type="password" autoComplete="off" placeholder="粘贴 DeepSeek API Key"
                disabled={disabled || saving} maxLength={512} required />
            </label>
            <div className="dvp-small-actions">
              <button type="submit" disabled={disabled || saving}>{saving ? '正在保存…' : '保存密钥'}</button>
              {credential === 'plugin' && <button type="button" disabled={disabled || saving}
                onClick={() => void updateKey(true)}>移除专用密钥</button>}
            </div>
          </form>
          : <p className="dvp-muted">可在 DSH 的模型设置中配置 DeepSeek API Key。</p>}
        {notice && <p role={failed ? 'alert' : 'status'} className={failed ? 'dvp-error' : 'dvp-muted'}>{notice}</p>}
      </details>}
    </>
  )
}
