import { randomUUID } from 'node:crypto'
import type { Interaction, WorkQuestion } from '../shared/contract'

interface Request {
  agent: unknown
  signal?: AbortSignal
  toolName?: string
  callId?: string
  reason?: string
  questions?: WorkQuestion[]
}

export interface DshEvents {
  on(name: string, listener: (...args: any[]) => unknown, options?: { global: boolean; prepend?: boolean }): unknown
}

type Answer = { id: string; selected: string[]; custom?: string }
type Result = 'allowed-once' | 'rejected' | 'cancelled' | { answers: Answer[] }

export class Interactions {
  private pending = new Map<string, { card: Interaction; settle(value?: Result): void }>()

  async ask(req: Request, questions: boolean, args: string | undefined, signal: AbortSignal, send: (card: Interaction) => void) {
    const nonce = randomUUID()
    const card: Interaction = questions ? { nonce, questions: req.questions } :
      { nonce, tool: req.toolName ?? 'DSH', reason: req.reason, args }
    const until = AbortSignal.any([signal, AbortSignal.timeout(120_000), ...(req.signal ? [req.signal] : [])])
    if (until.aborted || (questions && !req.questions?.length)) throw new Error('交互已取消。')
    return new Promise<Result>((resolve, reject) => {
      const cancel = () => settle()
      const settle = (value?: Result) => {
        if (!this.pending.delete(nonce)) return
        until.removeEventListener('abort', cancel)
        if (value) resolve(value)
        else if (questions) reject(new Error('用户取消提问或等待超时。'))
        else resolve('cancelled')
      }
      this.pending.set(nonce, { card, settle })
      until.addEventListener('abort', cancel, { once: true })
      try { send(card) } catch { cancel() }
    })
  }

  answer(body: Record<string, unknown>) {
    const pending = this.pending.get(String(body.nonce))
    if (!pending) return false
    const { card, settle } = pending
    if (body.decision === 'cancel') settle()
    else if (card.questions) {
      const answers = body.answers as Answer[]
      if (!Array.isArray(answers) || answers.length !== card.questions.length) return false
      for (const [i, q] of card.questions.entries()) {
        const a = answers[i]
        if (!a || a.id !== q.id || !Array.isArray(a.selected) || (!q.multiSelect && a.selected.length > 1)
          || !a.selected.every(label => q.options?.some(o => o.label === label))
          || (a.custom !== undefined && (typeof a.custom !== 'string' || q.intent?.kind === 'approval'))
          || (!a.selected.length && !a.custom?.trim())) return false
      }
      settle({ answers })
    } else if (body.decision === 'once') settle('allowed-once')
    else if (body.decision === 'reject') settle('rejected')
    else return false
    return true
  }
  clear() { for (const entry of this.pending.values()) entry.settle() }
}
