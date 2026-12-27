import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const windows = process.env.SystemRoot || 'C:/Windows'
const framework = join(windows, 'Microsoft.NET/Framework64/v4.0.30319')
const metadata = join(windows, 'System32/WinMetadata')
const options = { cwd: root, windowsHide: true, stdio: 'inherit' }

export function buildGlance(fixtures = false) {
  if (process.platform !== 'win32') throw Error('Building the companion helper requires Windows x64.')
  mkdirSync(join(root, 'dist'), { recursive: true })
  const output = join(root, 'dist', fixtures ? 'glance-test.exe' : 'glance.exe')
  const refs = [
    ...['System', 'System.Core', 'System.Drawing', 'System.Web.Extensions', 'System.Runtime',
      'System.Runtime.WindowsRuntime', 'System.Runtime.InteropServices.WindowsRuntime'].map(name => join(framework, name + '.dll')),
    ...['Foundation', 'Media', 'Storage', 'Graphics', 'Globalization'].map(name => join(metadata, 'Windows.' + name + '.winmd')),
  ]
  execFileSync(join(framework, 'csc.exe'), [
    '/nologo', '/utf8output', '/codepage:65001', '/platform:x64', '/target:exe', '/optimize+', '/out:' + output,
    ...refs.map(file => '/reference:' + file), join(root, 'windows/Glance.cs'),
    ...(fixtures ? ['/reference:' + join(framework, 'System.Windows.Forms.dll'),
      '/main:DshGlance.GlanceFixtures', join(root, 'scripts/GlanceFixtures.cs')] : []),
  ], options)
  return output
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const test = process.argv.includes('--test')
  const exe = buildGlance(test)
  if (test) execFileSync(exe, [], { ...options, timeout: 20000 })
}
