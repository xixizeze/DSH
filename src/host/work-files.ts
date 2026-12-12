import { lstat, open, readdir, realpath } from 'node:fs/promises'
import { extname, join, parse, relative, resolve, sep } from 'node:path'

const textFiles = new Set('txt md mdx json jsonc ts tsx js jsx mjs cjs py rs go java c h cpp hpp cs css html xml csv yaml yml toml ini vue svelte sql sh ps1 bat log rst tex cmake kt swift'.split(' '))
const hidden = /^(?:\.|node_modules$|vendor$|target$|dist$|build$|__pycache__$)|credentials?|secrets?|password|private[_-]?key|api[_-]?key/i
const readable = (name: string) => textFiles.has(extname(name).slice(1).toLowerCase()) || /^(readme|license|makefile|dockerfile)$/i.test(name)

export async function workRoot(input: string) {
  if (!/^[a-z]:[\\/]/i.test(input) || input.slice(2).includes(':')) throw new Error('请输入本地绝对目录，例如 E:\\MyDIY\\dsh_plg。')
  const path = await realpath(resolve(input)).catch(() => '')
  if (!path || path === parse(path).root || !/^[a-z]:\\/i.test(path) || !(await lstat(path)).isDirectory())
    throw new Error('请选择存在的本地项目文件夹，不能选择整个磁盘。')
  return path
}

async function checked(root: string, path: string, directory: boolean) {
  if (path.length > 1024) throw new Error('路径过长')
  const parts = path === '.' && directory ? [] : path.split(/[\\/]/)
  let current = root
  for (const part of parts) {
    if (!part || hidden.test(part) || /[:*?"<>|\x00-\x1f]|[. ]$/.test(part) || /^(con|nul|prn|aux|com\d|lpt\d)(\.|$)/i.test(part))
      throw new Error('不允许此相对路径')
    current = join(current, part)
    if ((await lstat(current)).isSymbolicLink()) throw new Error('不读取链接')
  }
  const actual = await realpath(current)
  const rel = relative(root, actual)
  if (actual !== current || rel === '..' || rel.startsWith('..' + sep) || rel.includes(':')) throw new Error('目录边界无效')
  const info = await lstat(actual)
  if (directory ? !info.isDirectory() : !info.isFile() || info.nlink !== 1 || !readable(actual.split(sep).at(-1)!))
    throw new Error('仅支持普通文本文件和目录')
  return actual
}

async function readText(root: string, path: string) {
  const file = await open(await checked(root, path, false), 'r')
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024) throw new Error('文件过大或不是普通文件')
    const buf = Buffer.alloc(stat.size)
    const { bytesRead } = await file.read(buf, 0, buf.length, 0)
    if (buf.includes(0)) throw new Error('二进制文件')
    return buf.toString('utf8', 0, bytesRead)
  } finally { await file.close() }
}

export async function inspectProject(root: string, path: string, action: string, query: string, signal: AbortSignal, offset = 0) {
  signal.throwIfAborted()
  path = path.replace(/^\.[\\/]/, '') || '.'
  if (action === 'read') {
    const text = await readText(root, path)
    return text.slice(offset, offset + 8000) + (text.length > offset + 8000 ? '\n[截断，下次 offset=' + (offset + 8000) + ']' : '')
  }
  if (action !== 'list' && action !== 'search') throw new Error('无效操作')
  if (action === 'search' && (!query || query.length > 100)) throw new Error('请输入搜索词')
  const dirs = [path]
  const results: string[] = []
  let count = 0
  while (dirs.length) {
    const dir = dirs.shift()!
    const entries = await readdir(await checked(root, dir, true), { withFileTypes: true })
    for (const e of entries) {
      signal.throwIfAborted()
      if (++count > 600 || results.length >= 80) return results.join('\n').slice(0, 7500) + '\n[达到限制，请缩小目录]'
      if (hidden.test(e.name) || e.isSymbolicLink()) continue
      const name = dir === '.' ? e.name : dir + '/' + e.name
      if (action === 'list') results.push(name + (e.isDirectory() ? '/' : ''))
      else if (e.isDirectory()) dirs.push(name)
      else if (e.isFile() && readable(e.name)) {
        const text = await readText(root, name).catch(() => '')
        const index = text.toLowerCase().indexOf(query.toLowerCase())
        if (index >= 0) results.push(name + '  ' + text.slice(Math.max(0, index - 35), index + 120))
      }
    }
  }
  return results.join('\n').slice(0, 8000) || '无匹配项'
}
