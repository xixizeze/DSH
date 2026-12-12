/**
 * 极简 Markdown 渲染器：把模型回复和用户输入渲染成白名单 HTML。
 *
 * 设计取舍：
 * - 不引入第三方解析器，避免额外依赖和体积；
 * - 所有文本先转义，只生成固定标签，因此可以安全地交给 innerHTML；
 * - 只允许 http(s)/mailto 链接，其余（javascript:、data:）按纯文本处理；
 * - 流式输出时可以渲染半截文本：未闭合的代码围栏按代码块处理，未闭合的强调保持原样。
 */

import temml from 'temml'
import { highlight } from './syntax'

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char)
}

function mathHtml(tex: string, display: boolean): string {
  const source = tex.trim()
  if (!source) return ''
  try {
    const mathml = temml.renderToString(source, { displayMode: display, throwOnError: false })
      .replace(/<script/gi, '&lt;script')
    return display
      ? '<div class="dvp-md-math dvp-md-math-block">' + mathml + '</div>'
      : '<span class="dvp-md-math">' + mathml + '</span>'
  } catch {
    return '<code>' + escapeHtml(source) + '</code>'
  }
}

const inlineMath = /^\$(?!\s)([^$\n]*?)(?<!\s)\$/

/** 判断一段文字是否像一个本地绝对路径。 */
const pathPatterns = [
  /^(?:[A-Za-z]:[\\/][^\s<>"'`|]+)/,
  /^(?:\\\\[^\s<>"'`|]+)/,
  /^(?:~[\\/][^\s<>"'`|]+)/,
  /^(?:%[A-Za-z_][A-Za-z0-9_]*%[\\/][^\s<>"'`|]+)/,
]

function trimPath(path: string): string {
  return path.replace(/[.,;:!?，。；：！？）】]+$/, '')
}

function matchPath(text: string): string | undefined {
  for (const pattern of pathPatterns) {
    const found = pattern.exec(text)
    if (!found) continue
    const path = trimPath(found[0])
    if (path.length >= 4 && /[\\/]/.test(path)) return path
  }
  return undefined
}

function pathChip(path: string, label = path): string {
  return '<a href="#" class="dvp-md-path" data-path="' + escapeAttr(path) + '" title="在资源管理器中显示">'
    + escapeHtml(label) + '</a>'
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
      if (href) {
        out += '<a href="' + escapeAttr(href) + '" target="_blank" rel="noopener noreferrer">' + renderInline(link[1]) + '</a>'
      } else {
        const local = matchPath(link[2])
        out += local ? pathChip(local, link[1] || local) : escapeHtml(link[0])
      }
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
    const math = inlineMath.exec(rest)
    if (math && /[\\^_=+\-*/]|[A-Za-z\u4e00-\u9fa5]/.test(math[1])) {
      out += mathHtml(math[1], false)
      index += math[0].length
      continue
    }
    const local = matchPath(rest)
    if (local) {
      out += pathChip(local)
      index += local.length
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
  const html = '<div class="dvp-md-table"><table><thead><tr>' + head.map((text) => cell('th', text)).join('') + '</tr></thead>'
    + '<tbody>' + rows.map((row) => '<tr>' + head.map((_, i) => cell('td', row[i] ?? '')).join('') + '</tr>').join('') + '</tbody></table></div>'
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
      let closed = false
      while (index < lines.length && !new RegExp('^ {0,3}' + marker + '{3,}\\s*$').test(lines[index])) {
        body.push(lines[index])
        index++
      }
      if (index < lines.length) {
        closed = true
        index++
      }
      const lang = (fence[2] || '').toLowerCase().replace(/[^\w+#.-]/g, '')
      const code = body.join('\n')
      // 流式过程中代码可能还没闭合，先不高亮，避免半截字符串闪烁。
      const html = closed && lang ? highlight(code, lang) : escapeHtml(code)
      out.push('<pre class="dvp-md-pre"><code' + (lang ? ' class="language-' + lang + '"' : '') + '>' + html + '</code></pre>')
      continue
    }

    if (line.trim().startsWith('$$')) {
      const first = line.trim().slice(2)
      let tex = first
      index++
      if (!first.endsWith('$$')) {
        const body: string[] = []
        while (index < lines.length && !lines[index].trim().endsWith('$$')) {
          body.push(lines[index])
          index++
        }
        if (index < lines.length) {
          body.push(lines[index].trim().slice(0, -2))
          index++
        }
        tex = [first, ...body].join('\n')
      } else {
        tex = first.slice(0, -2)
      }
      out.push(mathHtml(tex, true))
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
