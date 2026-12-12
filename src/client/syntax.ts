/**
 * 轻量语法高亮：按语言族做单遍扫描，输出带 tok-* 类的 HTML。
 * 只做「够用」的关键字/字符串/数字/注释/函数名着色，不追求完整语法树。
 */

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char)
}

function span(cls: string, text: string): string {
  return '<span class="tok-' + cls + '">' + escapeHtml(text) + '</span>'
}

type Family = 'js' | 'py' | 'sh' | 'json' | 'sql' | 'css' | 'html' | 'yaml' | 'diff' | 'text'

const KEYWORDS: Record<Family, string[]> = {
  js: ['const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'break',
    'continue', 'new', 'class', 'extends', 'super', 'this', 'typeof', 'instanceof', 'in', 'of', 'try', 'catch', 'finally',
    'throw', 'async', 'await', 'import', 'from', 'export', 'default', 'yield', 'static', 'get', 'set', 'interface',
    'type', 'enum', 'implements', 'namespace', 'declare', 'abstract', 'readonly', 'as', 'satisfies', 'keyof', 'infer',
    'true', 'false', 'null', 'undefined', 'void', 'never', 'unknown', 'any', 'string', 'number', 'boolean', 'public',
    'private', 'protected', 'override'],
  py: ['def', 'class', 'return', 'if', 'elif', 'else', 'for', 'while', 'in', 'is', 'not', 'and', 'or', 'None', 'True',
    'False', 'import', 'from', 'as', 'with', 'try', 'except', 'finally', 'raise', 'lambda', 'pass', 'break', 'continue',
    'global', 'nonlocal', 'assert', 'yield', 'async', 'await', 'del', 'match', 'case', 'self'],
  sh: ['if', 'then', 'else', 'elif', 'fi', 'for', 'while', 'do', 'done', 'case', 'esac', 'function', 'in', 'return',
    'local', 'export', 'echo', 'cd', 'set', 'unset', 'read', 'exit', 'source', 'alias', 'until', 'foreach', 'param',
    'begin', 'process', 'end', 'try', 'catch', 'finally', 'throw'],
  json: ['true', 'false', 'null'],
  sql: ['select', 'from', 'where', 'insert', 'into', 'update', 'delete', 'join', 'left', 'right', 'inner', 'outer',
    'on', 'group', 'by', 'order', 'having', 'limit', 'offset', 'create', 'table', 'index', 'drop', 'alter', 'values',
    'set', 'as', 'and', 'or', 'not', 'null', 'distinct', 'union', 'all', 'case', 'when', 'then', 'else', 'end',
    'primary', 'key', 'foreign', 'references', 'default', 'constraint', 'asc', 'desc'],
  css: [],
  html: [],
  yaml: ['true', 'false', 'null', 'yes', 'no'],
  diff: [],
  text: [],
}

function familyOf(lang: string): Family {
  const value = lang.toLowerCase()
  if (/^(js|jsx|ts|tsx|javascript|typescript|mjs|cjs|java|c|h|cpp|cc|cs|csharp|go|rust|rs|swift|kt|kotlin|scala|php)$/.test(value)) return 'js'
  if (/^(py|python)$/.test(value)) return 'py'
  if (/^(sh|bash|shell|zsh|ps1|powershell|bat|cmd)$/.test(value)) return 'sh'
  if (/^(json|jsonc)$/.test(value)) return 'json'
  if (/^(sql|mysql|postgres|sqlite)$/.test(value)) return 'sql'
  if (/^(css|scss|less)$/.test(value)) return 'css'
  if (/^(html|xml|svg|vue|svelte)$/.test(value)) return 'html'
  if (/^(yaml|yml|toml|ini|conf|config)$/.test(value)) return 'yaml'
  if (/^(diff|patch)$/.test(value)) return 'diff'
  return 'text'
}

const WORD = /[A-Za-z_$][\w$]*/y
const NUMBER = /(?:0[xX][\da-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)/y
const STRING = /(?:"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)/y
const OPERATORS = '+-*/%=<>!&|^~?:'

function diffHtml(code: string): string {
  return code.split('\n').map((line) => {
    if (line.startsWith('+')) return '<span class="tok-add">' + escapeHtml(line) + '</span>'
    if (line.startsWith('-')) return '<span class="tok-del">' + escapeHtml(line) + '</span>'
    if (line.startsWith('@@')) return '<span class="tok-hunk">' + escapeHtml(line) + '</span>'
    return escapeHtml(line)
  }).join('\n')
}

function htmlHtml(code: string): string {
  let out = ''
  let index = 0
  while (index < code.length) {
    if (code.startsWith('<!--', index)) {
      const end = code.indexOf('-->', index + 4)
      const stop = end < 0 ? code.length : end + 3
      out += span('comment', code.slice(index, stop))
      index = stop
      continue
    }
    if (code[index] === '<') {
      const end = code.indexOf('>', index + 1)
      const stop = end < 0 ? code.length : end + 1
      const tag = code.slice(index, stop)
      const name = /^<\/?\s*([A-Za-z][\w:-]*)/.exec(tag)?.[1] ?? ''
      out += '<span class="tok-tag">' + escapeHtml(tag.slice(0, 1 + (tag.startsWith('</') ? 1 : 0))) + '</span>'
      out += span('tag', tag.slice(1 + (tag.startsWith('</') ? 1 : 0), 1 + (tag.startsWith('</') ? 1 : 0) + name.length))
      out += escapeHtml(tag.slice(1 + (tag.startsWith('</') ? 1 : 0) + name.length))
      index = stop
      continue
    }
    out += escapeHtml(code[index])
    index++
  }
  return out
}

export function highlight(code: string, lang: string): string {
  const family = familyOf(lang)
  if (family === 'text') return escapeHtml(code)
  if (family === 'diff') return diffHtml(code)
  if (family === 'html') return htmlHtml(code)
  const keywords = new Set(KEYWORDS[family])
  const lineComment = family === 'py' || family === 'sh' || family === 'yaml' ? /#[^\n]*/y : /\/\/[^\n]*/y
  const blockComment = /\/\*[\s\S]*?\*\//y
  let out = ''
  let index = 0
  while (index < code.length) {
    lineComment.lastIndex = index
    const line = lineComment.exec(code)
    if (line) {
      out += span('comment', line[0])
      index += line[0].length
      continue
    }
    blockComment.lastIndex = index
    const block = blockComment.exec(code)
    if (block) {
      out += span('comment', block[0])
      index += block[0].length
      continue
    }
    STRING.lastIndex = index
    const string = STRING.exec(code)
    if (string) {
      const isProperty = /^\s*:/.test(code.slice(index + string[0].length))
      out += span(isProperty ? 'property' : 'string', string[0])
      index += string[0].length
      continue
    }
    NUMBER.lastIndex = index
    const number = NUMBER.exec(code)
    if (number) {
      out += span('number', number[0])
      index += number[0].length
      continue
    }
    WORD.lastIndex = index
    const word = WORD.exec(code)
    if (word) {
      const text = word[0]
      if (keywords.has(text)) out += span('keyword', text)
      else if (code[index + text.length] === '(') out += span('function', text)
      else if (family === 'js' && /^[A-Z]/.test(text)) out += span('class', text)
      else out += escapeHtml(text)
      index += text.length
      continue
    }
    const char = code[index]
    if (OPERATORS.includes(char)) out += span('operator', char)
    else out += escapeHtml(char)
    index++
  }
  return out
}
