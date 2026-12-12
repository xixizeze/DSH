import React, { useEffect, useState } from 'react'
import { ACCELERATION_PATH, type AccelerationStatus, type SpeechPreferences } from '../shared/contract'
import { describeError, getJson } from './panel-api'

const stateText: Record<AccelerationStatus['state'], string> = {
  'cpu-only': '使用 CPU。未检测到受支持的 NVIDIA CUDA 显卡。',
  'forced-cpu': '已配置为使用 CPU。',
  'missing-libraries': '缺少 CUDA 12 或 cuDNN 9 运行库，当前使用 CPU。',
  available: '可安装 CUDA 推理组件和 GPU 模型。',
  installing: '正在下载并校验加速组件，期间可以继续使用 CPU。',
  ready: 'CUDA 组件已就绪。手动识别与合成自动尝试使用显卡，人声检测使用 CPU。',
  'install-failed': '加速组件安装失败，可以重试。',
}

export function AccelerationSettings({ speech, disabled }: { speech: SpeechPreferences; disabled: boolean }) {
  const [status, setStatus] = useState<AccelerationStatus>()
  const [error, setError] = useState('')
  const [waiting, setWaiting] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    let pending = false
    async function read() {
      if (pending) return
      pending = true
      try {
        const value = await getJson<AccelerationStatus>(ACCELERATION_PATH, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(7000)]),
        })
        if (!controller.signal.aborted) setStatus(value)
      } catch {
        // The next poll can recover after a temporary local Host interruption.
      } finally {
        pending = false
      }
    }
    void read()
    const timer = setInterval(() => void read(), 2500)
    return () => {
      controller.abort()
      clearInterval(timer)
    }
  }, [])

  const [testing, setTesting] = useState(false)
  async function updateAcceleration(test = false) {
    if (waiting || disabled) return
    setWaiting(true)
    setTesting(test)
    setError('')
    try {
      setStatus(await getJson<AccelerationStatus>(ACCELERATION_PATH + (test ? '?test=zipformer' : ''), {
        method: 'POST', headers: { 'X-Voice-Pet-Request': 'accelerator' },
        signal: AbortSignal.timeout(test ? 65000 : 8000),
      }))
    } catch (cause) {
      setError(describeError(cause))
    } finally {
      setWaiting(false)
      setTesting(false)
    }
  }

  return <div className="dvp-cloud-note">
    <strong>本机推理加速{status?.gpu ? ' · ' + status.gpu : ''}</strong>
    <span>{status ? stateText[status.state] : '正在检测设备…'}</span>
    {status && speech.asr === 'local' && status.asr && <span>上次手动识别 · {status.asr === 'cuda' ? 'CUDA'
      : status.asrFallback ? 'CPU（CUDA 回退）' : 'CPU'}</span>}
    {status && speech.asr === 'local' && <>
      {status.online && <span>流式识别 · {status.online === 'cuda' ? 'CUDA' : status.onlineFallback ? 'CPU（CUDA 回退）' : 'CPU'}</span>}
      {status.state === 'ready' && <>
        <span>{status.timing
          ? '流式测速 · CPU ' + status.timing.cpuMs + ' ms / CUDA ' + status.timing.cudaMs + ' ms，已选 ' + status.timing.selected.toUpperCase()
          : '流式识别默认使用 CPU。可用模型自带的音频测速，自动选择设备。'}</span>
        <button type="button" disabled={disabled || waiting} onClick={() => void updateAcceleration(true)}>
          {testing ? '正在本机测速…' : '测试并选择流式识别设备'}
        </button>
      </>}
    </>}
    {status && speech.tts === 'local' && status.tts && <span>上次合成 · {status.tts === 'cuda' ? 'CUDA'
      : status.ttsFallback ? 'CPU（CUDA 回退）' : 'CPU'}</span>}
    {(status?.state === 'available' || status?.state === 'install-failed')
      && <button type="button" disabled={disabled || waiting} onClick={() => void updateAcceleration()}>
        安装 GPU 加速组件（约 1.6 GB）
      </button>}
    {error && <span role="alert">{error}</span>}
  </div>
}
