import React, { useMemo } from 'react'
import { renderMarkdown } from './markdown-render'

/**
 * 聊天气泡用的 Markdown 渲染器。HTML 由本地渲染器生成且全部转义，
 * 因此可以安全地交给 innerHTML；外链统一在新标签页打开。
 */
export function Markdown({ text, className }: { text: string; className?: string }) {
  const html = useMemo(() => renderMarkdown(text), [text])

  function onClick(event: React.MouseEvent<HTMLDivElement>) {
    const anchor = (event.target as HTMLElement).closest?.('a[href]') as HTMLAnchorElement | null
    if (!anchor) return
    const href = anchor.getAttribute('href') ?? ''
    if (!/^(https?:\/\/|mailto:)/i.test(href)) return
    event.preventDefault()
    event.stopPropagation()
    window.open(href, '_blank', 'noopener,noreferrer')
  }

  return <div className={'dvp-md' + (className ? ' ' + className : '')}
    onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />
}
