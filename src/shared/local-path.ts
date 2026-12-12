import { homedir } from 'node:os'
import { isAbsolute, relative, resolve } from 'node:path'

/** 把用户或模型写出的各种路径写法归一成绝对路径候选。 */
export function expandLocalPath(raw: string, env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  let path = raw.trim().replace(/^["'`]|["'`]$/g, '')
  if (!path) return ''
  if (/^file:\/\//i.test(path)) {
    try {
      path = decodeURIComponent(new URL(path).pathname)
      if (/^\/[A-Za-z]:/.test(path)) path = path.slice(1)
    } catch {
      return ''
    }
  }
  path = path.replace(/^%([A-Za-z_][A-Za-z0-9_]*)%/, (_, name: string) => env[name] ?? '')
  if (path === '~') return home
  if (path.startsWith('~/') || path.startsWith('~\\')) path = home + path.slice(1)
  return path
}

/** 判断 target 是否位于 root 之内（Windows 下大小写不敏感）。 */
export function isInsideRoot(root: string, target: string): boolean {
  const base = resolve(root).toLowerCase()
  const file = resolve(target).toLowerCase()
  if (file === base) return true
  const rel = relative(base, file)
  return !!rel && !rel.startsWith('..') && !isAbsolute(rel)
}

export function isAbsoluteLocalPath(path: string): boolean {
  return isAbsolute(path) && /^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(path)
}
