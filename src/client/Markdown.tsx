import React, { useMemo, useState } from 'react'
import { REVEAL_PATH } from '../shared/contract'
import { renderMarkdown } from './markdown-render'

/**
 * 聊天气泡用的 Markdown 渲染器。HTML 由本地渲染器生成且全部转义，
 * 因此可以安全地交给 innerHTML；外链在新标签页打开，本地路径交给 Host 在资源管理器中定位。
 */
export function Markdown({ text, className }: { text: string; className?: string }) {
  const html = useMemo(() => renderMarkdown(text), [text])
  const [notice, setNotice] = useState('')

  async function reveal(path: string) {
    setNotice('')
    try {
      const response = await fetch(REVEAL_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Voice-Pet-Request': 'reveal' },
        body: JSON.stringify({ path }),
      })
      if (response.ok) return
      const body = await response.json().catch(() => ({})) as { error?: string }
      setNotice(body.error || '无法打开该路径。')
    } catch {
      setNotice('无法连接桌宠 Host。')
    }
  }

  function onClick(event: React.MouseEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement
    const pathEl = target.closest?.('[data-path]') as HTMLElement | null
    if (pathEl) {
      event.preventDefault()
      event.stopPropagation()
      void reveal(pathEl.getAttribute('data-path') ?? '')
      return
    }
    const anchor = target.closest?.('a[href]') as HTMLAnchorElement | null
    if (!anchor) return
    const href = anchor.getAttribute('href') ?? ''
    if (!/^(https?:\/\/|mailto:)/i.test(href)) return
    event.preventDefault()
    event.stopPropagation()
    window.open(href, '_blank', 'noopener,noreferrer')
  }

  return <>
    <div className={'dvp-md' + (className ? ' ' + className : '')}
      onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />
    {notice && <div className="dvp-md-note" role="status">{notice}</div>}
  </>
}
