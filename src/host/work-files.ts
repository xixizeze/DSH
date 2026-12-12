import { lstat, realpath } from 'node:fs/promises'
import { parse, resolve } from 'node:path'

export async function workRoot(input: string) {
  if (!/^[a-z]:[\\/]/i.test(input) || input.slice(2).includes(':')) throw new Error('请输入本地绝对目录，例如 E:\\MyDIY\\dsh_plg。')
  const path = await realpath(resolve(input)).catch(() => '')
  if (!path || path === parse(path).root || !/^[a-z]:\\/i.test(path) || !(await lstat(path)).isDirectory())
    throw new Error('请选择存在的本地项目文件夹，不能选择整个磁盘。')
  return path
}
