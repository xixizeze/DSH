import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { extname } from 'node:path'
import { pathToFileURL } from 'node:url'
const require = createRequire(import.meta.url)
process.on('disconnect', () => process.exit())
process.once('message', async ({ path, bytes }: { path: string; bytes?: string }) => {
  try {
    const buffer = bytes !== undefined ? Buffer.from(bytes, 'base64') : await readFile(path)
    if (buffer.length > 20 * 1024 * 1024) throw new Error('文件超过 20 MB 上限。')
    let text: string
    switch (extname(path).toLowerCase()) {
      case '.docx': text = (await require('mammoth').extractRawText({ buffer })).value; break
      case '.pdf': {
        const pdfjs = await import(pathToFileURL(require.resolve('pdfjs-dist/legacy/build/pdf.mjs')).href)
        const document = await pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false,
          disableFontFace: true, useSystemFonts: false }).promise
        try {
          if (document.numPages > 500) throw new Error('PDF 超过 500 页，请拆分。')
          const pages: string[] = []
          for (let page = 1; page <= document.numPages; page++) {
            const data = await (await document.getPage(page)).getTextContent()
            pages.push(data.items.map((item: any) => item.str ?? '').join(' '))
          }
          text = pages.join('\n')
        } finally { await document.destroy() }
        break
      }
      default: text = new TextDecoder('utf-8', { fatal: true }).decode(buffer)
    }
    text = text.replace(/\u0000/g, '').trim()
    if (!text) throw new Error('没有可提取文字；扫描件请先 OCR。')
    if (text.length > 1_000_000) throw new Error('文字超过 100 万字符，请拆分文件。')
    process.send?.({ text })
  } catch (error) { process.send?.({ error: error instanceof Error ? error.message : String(error) }) }
})
