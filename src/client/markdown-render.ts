/**
 * 极简 Markdown 渲染器：把模型回复和用户输入渲染成白名单 HTML。
 *
 * 设计取舍：
 * - 不引入第三方解析器，避免额外依赖和体积；
 * - 所有文本先转义，只生成固定标签，因此可以安全地交给 innerHTML；
 * - 只允许 http(s)/mailto 链接，其余（javascript:、data:）按纯文本处理；
 * - 流式输出时可以渲染半截文本：未闭合的代码围栏按代码块处理，未闭合的强调保持原样。
 */

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char)
}

function escapeAttr(text: string): string {
  return escapeHtml(text).replace(/`/g, '&#96;')
}

/** 只放行 http(s) 与 mailto，避免 javascript:/data: 注入。 */
function safeUrl(raw: string): string | undefined {
  const url = raw.trim()
  if (!url || /\s/.test(url)) return undefined
  return /^(https?:\/\/|mailto:)/i.test(url) ? url : undefined
}

const codeSpan = /^`([^`\n]+)`/
const linkSpan = /^\[([^\]\n]*)\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/
const angleLink = /^<((?:https?:\/\/|mailto:)[^>\s]+)>/
const bareUrl = /^https?:\/\/[^\s<>"'）】]+/
const strongSpan = /^(\*\*|__)([\s\S]+?)\1/
const emphasisSpan = /^(\*|_)([^*_\n]+?)\1/
const strikeSpan = /^~~([^~\n]+?)~~/

export function renderInline(text: string): string {
  let out = ''
  let index = 0
  while (index < text.length) {
    const rest = text.slice(index)
    const code = codeSpan.exec(rest)
    if (code) {
      out += '<code>' + escapeHtml(code[1]) + '</code>'
      index += code[0].length
      continue
    }
    const link = linkSpan.exec(rest)
    if (link) {
      const href = safeUrl(link[2])
      out += href
        ? '<a href="' + escapeAttr(href) + '" target="_blank" rel="noopener noreferrer">' + renderInline(link[1]) + '</a>'
        : escapeHtml(link[0])
      index += link[0].length
      continue
    }
    const angle = angleLink.exec(rest)
    if (angle) {
      const href = safeUrl(angle[1])
      if (href) {
        out += '<a href="' + escapeAttr(href) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(angle[1]) + '</a>'
        index += angle[0].length
        continue
      }
    }
    const bare = bareUrl.exec(rest)
    if (bare) {
      const url = bare[0].replace(/[.,;:!?，。；：！？）】]+$/, '')
      out += '<a href="' + escapeAttr(url) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(url) + '</a>'
      index += url.length
      continue
    }
    const strong = strongSpan.exec(rest)
    if (strong) {
      out += '<strong>' + renderInline(strong[2]) + '</strong>'
      index += strong[0].length
      continue
    }
    const strike = strikeSpan.exec(rest)
    if (strike) {
      out += '<del>' + renderInline(strike[1]) + '</del>'
      index += strike[0].length
      continue
    }
    const emphasis = emphasisSpan.exec(rest)
    if (emphasis) {
      out += '<em>' + renderInline(emphasis[2]) + '</em>'
      index += emphasis[0].length
      continue
    }
    const char = text[index]
    out += char === '\n' ? '<br />' : escapeHtml(char)
    index++
  }
  return out
}

function fenceMatch(line: string): RegExpExecArray | null {
  return /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)\s*$/.exec(line)
}

function isListItem(line: string): boolean {
  return /^ {0,3}([-*+]|\d+[.)])\s+/.test(line)
}

function isTableStart(lines: string[], index: number): boolean {
  if (!lines[index]?.includes('|')) return false
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[index + 1] ?? '')
}

function isBlockStart(lines: string[], index: number): boolean {
  const line = lines[index]
  return !!fenceMatch(line)
    || /^ {0,3}#{1,6}\s+/.test(line)
    || /^ {0,3}>/.test(line)
    || /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)
    || isListItem(line)
    || isTableStart(lines, index)
}

function tableCells(line: string): string[] {
  let text = line.trim()
  if (text.startsWith('|')) text = text.slice(1)
  if (text.endsWith('|')) text = text.slice(0, -1)
  return text.split('|').map((cell) => cell.trim())
}

function renderTable(lines: string[], start: number): { html: string; next: number } {
  const head = tableCells(lines[start])
  const rows: string[][] = []
  let index = start + 2
  while (index < lines.length && lines[index].includes('|') && lines[index].trim()) {
    rows.push(tableCells(lines[index]))
    index++
  }
  const cell = (tag: 'th' | 'td', text: string) => '<' + tag + '>' + renderInline(text) + '</' + tag + '>'
  const html = '<table><thead><tr>' + head.map((text) => cell('th', text)).join('') + '</tr></thead>'
    + '<tbody>' + rows.map((row) => '<tr>' + head.map((_, i) => cell('td', row[i] ?? '')).join('') + '</tr>').join('') + '</tbody></table>'
  return { html, next: index }
}

interface ListItem {
  text: string
  children: string[]
}

function renderList(lines: string[], start: number): { html: string; next: number } {
  const first = /^( *)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[start])
  if (!first) return { html: '', next: start + 1 }
  const baseIndent = first[1].length
  const ordered = /^\d/.test(first[2])
  const tag = ordered ? 'ol' : 'ul'
  const items: ListItem[] = []
  let index = start
  while (index < lines.length) {
    const item = /^( *)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[index])
    if (!item) break
    const indent = item[1].length
    if (indent < baseIndent) break
    if (indent > baseIndent) {
      const nested = renderList(lines, index)
      items[items.length - 1]?.children.push(nested.html)
      index = nested.next
      continue
    }
    const entry: ListItem = { text: item[3], children: [] }
    items.push(entry)
    index++
    while (index < lines.length) {
      const line = lines[index]
      if (!line.trim()) break
      const continuation = /^( *)(.*)$/.exec(line)
      if (!continuation) break
      const nextItem = /^( *)([-*+]|\d+[.)])\s+/.test(line)
      if (nextItem) break
      if (continuation[1].length > baseIndent) {
        entry.text += ' ' + continuation[2].trim()
        index++
        continue
      }
      break
    }
  }
  const html = '<' + tag + '>' + items.map((entry) => '<li>' + renderInline(entry.text) + entry.children.join('') + '</li>').join('') + '</' + tag + '>'
  return { html, next: index }
}

function renderBlocks(lines: string[]): string {
  const out: string[] = []
  let index = 0
  while (index < lines.length) {
    const line = lines[index]
    if (!line.trim()) {
      index++
      continue
    }

    const fence = fenceMatch(line)
    if (fence) {
      const marker = fence[1][0]
      const body: string[] = []
      index++
      while (index < lines.length && !new RegExp('^ {0,3}' + marker + '{3,}\\s*$').test(lines[index])) {
        body.push(lines[index])
        index++
      }
      if (index < lines.length) index++
      const lang = (fence[2] || '').toLowerCase().replace(/[^\w+#.-]/g, '')
      out.push('<pre><code' + (lang ? ' class="language-' + lang + '"' : '') + '>' + escapeHtml(body.join('\n')) + '</code></pre>')
      continue
    }

    const heading = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line)
    if (heading) {
      const level = heading[1].length
      out.push('<h' + level + '>' + renderInline(heading[2]) + '</h' + level + '>')
      index++
      continue
    }

    if (/^ {0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      out.push('<hr />')
      index++
      continue
    }

    if (/^ {0,3}>/.test(line)) {
      const body: string[] = []
      while (index < lines.length) {
        const quoted = /^ {0,3}>\s?(.*)$/.exec(lines[index])
        if (!quoted) break
        body.push(quoted[1])
        index++
      }
      out.push('<blockquote>' + renderBlocks(body) + '</blockquote>')
      continue
    }

    if (isTableStart(lines, index)) {
      const table = renderTable(lines, index)
      out.push(table.html)
      index = table.next
      continue
    }

    if (isListItem(line)) {
      const list = renderList(lines, index)
      out.push(list.html)
      index = list.next
      continue
    }

    const body: string[] = []
    while (index < lines.length && lines[index].trim() && !isBlockStart(lines, index)) {
      body.push(lines[index])
      index++
    }
    out.push('<p>' + body.map((item) => renderInline(item)).join('<br />') + '</p>')
  }
  return out.join('')
}

export function renderMarkdown(source: string): string {
  return renderBlocks(source.replace(/\r\n?/g, '\n').split('\n'))
}
