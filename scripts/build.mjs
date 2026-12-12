import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('../', import.meta.url))
const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
const options = { absWorkingDir: root, bundle: true, logLevel: 'info' }

await Promise.all([
  build({
    ...options,
    entryPoints: { host: 'src/host/index.ts', 'speech-worker': 'src/host/speech-worker.ts', 'knowledge-worker': 'src/host/knowledge-worker.ts' },
    outdir: 'dist',
    format: 'esm',
    platform: 'node',
    target: 'node22',
  }),
  build({
    ...options,
    entryPoints: ['src/client/microphone-worklet.js'],
    outfile: 'dist/microphone.js',
    format: 'esm',
    platform: 'browser',
    target: 'chrome130',
  }),
  build({
    ...options,
    entryPoints: ['src/client/index.ts'],
    outfile: 'dist/client.js',
    format: 'cjs',
    platform: 'browser',
    target: 'chrome130',
    minify: true,
    external: ['react'],
    // DSH 将宿主的 require 注入 factory，客户端由它获得 React。
    banner: {
      js: 'window.__ModuleLoader__.load({ id: ' + JSON.stringify(manifest.name) +
        ', factory(require) { const module = { exports: {} };',
    },
    footer: { js: 'return module.exports; } });' },
  }),
])
