export function terms(text: string): string[] {
  const lower = text.toLowerCase()
  const result: string[] = Array.from(lower.match(/[a-z0-9_]{2,}/g) ?? [])
  for (const span of lower.match(/[\p{Script=Han}]+/gu) ?? []) {
    for (let i = 0; i + 1 < span.length; i++) result.push(span.slice(i, i + 2))
  }
  return result
}
export function queryTerms(text: string) {
  let expanded = text
  if (/紧急|优先|下周|本周|安排|计划/.test(text)) expanded += ' 工作计划 截止 期限 任务 日程 优先 紧急'
  if (/生日|出生/.test(text)) expanded += ' 生日 出生日期'
  return [...new Set(terms(expanded))].slice(0, 100)
}
export interface SearchDocument<T> { text: string; data: T }
export class SearchIndex<T> {
  private rows: { text: string; data: T; terms: Set<string> }[] = []
  private frequency = new Map<string, number>()
  constructor(documents: SearchDocument<T>[]) {
    for (const document of documents) this.add(document)
  }
  add({ text, data }: SearchDocument<T>) {
    const row = { text, data, terms: new Set(terms(text)) }
    this.rows.push(row)
    for (const term of row.terms) this.frequency.set(term, (this.frequency.get(term) ?? 0) + 1)
  }
  search(query: string, count = 6, accept: (data: T) => boolean = () => true) {
    const tokens = queryTerms(query)
    const original = new Set(terms(query))
    return this.rows.filter((row) => accept(row.data)).map((row) => {
      let score = 0
      for (const term of tokens) if (row.terms.has(term)) score += (original.has(term) ? 1 : 0.25) * Math.log(1 + this.rows.length / (this.frequency.get(term) ?? 1))
      if (row.text.includes(query) && query.length > 2) score += 5
      score /= Math.sqrt(1 + row.terms.size / 100)
      return { ...row.data, text: row.text, score }
    }).filter((row) => row.score > 0).sort((a, b) => b.score - a.score).slice(0, count)
  }
}
export function estimateTokens(text: string) {
  const ascii = (text.match(/[\x00-\x7f]/g) ?? []).length
  return Math.ceil(ascii / 3 + (text.length - ascii) * 2)
}
export function truncateTokens(text: string, budget: number) {
  let end = text.length
  while (end > 0 && estimateTokens(text.slice(0, end)) > budget) end = Math.floor(end * 0.85)
  return text.slice(0, end)
}
