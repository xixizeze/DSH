import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const dir = await mkdtemp(join(tmpdir(), 'dvp-md-'))
const outfile = join(dir, 'markdown.mjs')
await build({ entryPoints: ['src/client/markdown-render.ts'], bundle: true, format: 'esm', platform: 'node', outfile })
const { renderMarkdown } = await import(pathToFileURL(outfile).href)

const cases = [
  ['heading', '# 标题', '<h1>标题</h1>'],
  ['bold', '这是**粗体**文字', '<strong>粗体</strong>'],
  ['italic', '这是*斜体*文字', '<em>斜体</em>'],
  ['inline code', '运行 `npm test` 即可', '<code>npm test</code>'],
  ['fenced code', '```js\nconst a = 1\n```', '<pre><code class="language-js">const a = 1</code></pre>'],
  ['unclosed fence', '```\n还在流式输出', '<pre><code>还在流式输出</code></pre>'],
  ['link', '[DeepSeek](https://www.deepseek.com)', '<a href="https://www.deepseek.com" target="_blank" rel="noopener noreferrer">DeepSeek</a>'],
  ['unsafe link', '[x](javascript:alert(1))', 'javascript:alert(1)'],
  ['raw html', '<script>alert(1)</script>', '&lt;script&gt;alert(1)&lt;/script&gt;'],
  ['bare url', '看这个 https://example.com/a?b=1', '<a href="https://example.com/a?b=1" target="_blank" rel="noopener noreferrer">https://example.com/a?b=1</a>'],
  ['table', '| a | b |\n| --- | --- |\n| 1 | 2 |', '<table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>'],
  ['unordered list', '- 一\n- 二', '<ul><li>一</li><li>二</li></ul>'],
  ['ordered list', '1. 一\n2. 二', '<ol><li>一</li><li>二</li></ol>'],
  ['nested list', '- 一\n  - 二', '<ul><li>一<ul><li>二</li></ul></li></ul>'],
  ['quote', '> 引用', '<blockquote><p>引用</p></blockquote>'],
  ['strike', '~~删除~~', '<del>删除</del>'],
  ['line break', '第一行\n第二行', '第一行<br />第二行'],
]

for (const [name, input, expected] of cases) {
  const html = renderMarkdown(input)
  assert.ok(html.includes(expected), `${name}: expected ${expected} in ${html}`)
}

// 外链必须带安全属性；非 http(s) 链接不能生成 <a>。
const unsafe = renderMarkdown('[bad](javascript:alert(1))')
assert.ok(!unsafe.includes('<a '), 'javascript: link must not render as anchor')
const quoted = renderMarkdown('[x](https://a.example/"onmouseover="alert(1))')
assert.ok(!quoted.includes('onmouseover="alert(1)"'), 'href must be attribute-escaped')

// 流式半截文本不应抛错。
for (const partial of ['**未闭合', '[link](https://a.', '```py\nprint(', '| a |', '- ']) {
  assert.equal(typeof renderMarkdown(partial), 'string')
}

console.log('Markdown renderer passed:', cases.length + ' cases, unsafe links blocked, partial input tolerated.')
