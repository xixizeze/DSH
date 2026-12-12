import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const dir = await mkdtemp(join(tmpdir(), 'dvp-md-'))

async function bundle(entry, name) {
  const outfile = join(dir, name)
  await build({ entryPoints: [entry], bundle: true, format: 'esm', platform: 'node', outfile })
  return import(pathToFileURL(outfile).href)
}

const { renderMarkdown } = await bundle('src/client/markdown-render.ts', 'markdown.mjs')
const { expandLocalPath, isInsideRoot } = await bundle('src/shared/local-path.ts', 'local-path.mjs')

const cases = [
  ['heading', '# 标题', '<h1>标题</h1>'],
  ['bold', '这是**粗体**文字', '<strong>粗体</strong>'],
  ['italic', '这是*斜体*文字', '<em>斜体</em>'],
  ['inline code', '运行 `npm test` 即可', '<code>npm test</code>'],
  ['code fence wrapper', '```js\nconst a = 1\n```', '<pre class="dvp-md-pre">'],
  ['code language class', '```js\nconst a = 1\n```', 'class="language-js"'],
  ['code keyword', '```js\nconst a = 1\n```', '<span class="tok-keyword">const</span>'],
  ['code string', '```js\nconst a = "hi"\n```', '<span class="tok-string">&quot;hi&quot;</span>'],
  ['code comment', '```js\n// note\nconst a = 1\n```', '<span class="tok-comment">// note</span>'],
  ['json property', '```json\n{"name": "大肥鱼", "level": 2}\n```', '<span class="tok-property">&quot;name&quot;</span>'],
  ['json number', '```json\n{"level": 2}\n```', '<span class="tok-number">2</span>'],
  ['unclosed fence', '```\n还在流式输出', '<pre class="dvp-md-pre"><code>还在流式输出</code></pre>'],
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
  ['inline math', '公式 $x^2$ 结尾', '<math'],
  ['display math', '$$\n\\frac{1}{2}\n$$', '<math'],
  ['path chip', '文件在 E:\\MyDIY\\dsh_plg\\README.md 里', 'data-path="E:\\MyDIY\\dsh_plg\\README.md"'],
  ['path link', '[README](E:\\a\\b.md)', 'data-path="E:\\a\\b.md"'],
  ['home path', '在 ~/notes/today.md 里', 'data-path="~/notes/today.md"'],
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
for (const partial of ['**未闭合', '[link](https://a.', '```py\nprint(', '| a |', '- ', '$$\n\\frac{1', '$x^']) {
  assert.equal(typeof renderMarkdown(partial), 'string')
}

// 本地路径工具：展开与越界判断。
assert.equal(expandLocalPath('%USERPROFILE%\\x', { USERPROFILE: 'C:\\Users\\u' }, 'C:\\Users\\u'), 'C:\\Users\\u\\x')
assert.equal(expandLocalPath('~/notes/a.md', {}, 'C:\\Users\\u'), 'C:\\Users\\u/notes/a.md')
assert.equal(isInsideRoot('C:\\a', 'C:\\a\\b'), true)
assert.equal(isInsideRoot('C:\\a', 'C:\\ab'), false)
assert.equal(isInsideRoot('C:\\a', 'C:\\A\\B'), true)

console.log('Markdown renderer passed:', cases.length + ' cases, links/paths/math/highlight, unsafe links blocked, partial input tolerated.')
