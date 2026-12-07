import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'

/** Native/background workers use standard Node, including when DSH runs in Electron. */
export function nodeExecutable(modelRoot: string): string {
  if (!process.versions.electron) return process.execPath
  try {
    const executable = readFileSync(join(modelRoot, 'node-runtime.txt'), 'utf8').trim()
    if (isAbsolute(executable) && existsSync(executable)) return executable
  } catch { /* Fall back to a Node installation in PATH. */ }
  return process.platform === 'win32' ? 'node.exe' : 'node'
}
