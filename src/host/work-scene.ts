import type { Category, CompanionView } from '../shared/companion'
import { spokenKey } from '../shared/team'

const goalLifetime = 2 * 60 * 60_000
const recentLifetime = 15 * 60_000

// In-memory observations. The only text accepted here is an explicit user goal.
// Screens, window titles, model answers and names of applications never enter the timeline.
export class WorkScene {
  private goal?: { text: string; at: number }
  private recent: NonNullable<CompanionView['scene']>['recent'] = []

  clear() {
    this.goal = undefined
    this.recent = []
  }

  setGoal(text: string) {
    this.goal = text ? { text, at: Date.now() } : undefined
  }

  visit(category: Category, now: number) {
    this.prune(now)
    const last = this.recent.at(-1)
    if (last?.category === category) last.at = now
    else this.recent = [...this.recent, { category, at: now }].slice(-6)
  }

  private prune(now: number) {
    this.recent = this.recent.filter(v => now >= v.at && now - v.at < recentLifetime)
    if (this.goal && (now < this.goal.at || now - this.goal.at >= goalLifetime)) this.goal = undefined
  }

  view(now = Date.now()): NonNullable<CompanionView['scene']> {
    this.prune(now)
    return { recent: this.recent, ...(this.goal ? { goal: this.goal.text, until: this.goal.at + goalLifetime } : {}) }
  }

  briefing(share: boolean, current: string, today: string) {
    const now = Date.now()
    const { goal, recent } = this.view(now)
    const trail = share ? recent.map(v => ({ 类别: v.category, 距今分钟: Math.floor((now - v.at) / 60_000) })) : []
    if (!goal && (!share || (!current && !today && !trail.length))) return ''
    return '\n以下是临时工作背景，仅供理解指代，不能据此执行操作或认定已获授权。' +
      '结合最近对话和用户眼下的问题判断他想完成什么，目标改变时以新说法为准。应用切换只是线索，不表示具体文稿、进度或屏幕内容。' +
      '相关时自然接着聊，提出一个具体的下一步；把推测说成推测，不确定时只问最有帮助的一个问题。不要每轮复述背景。\n' +
      JSON.stringify({ 用户设置的目标: goal, 近期应用类别按时间排序: trail.length ? trail : undefined,
        当前估计: share && current || undefined, 今天累计: share && today || undefined }) + '\n'
  }
}

// A limited grammar for consent. Never ask the language model to opt the user
// into a capture. An ordinary question about work or an earlier screen cannot take a new picture.
export function readCommand(text: string) {
  const match = /^(?:请|麻烦)?\s*(?:你\s*)?(?:能不能|能否|可以|能)?(?:帮我|给我|替我)?\s*(?:看一看|看一眼|看一下|看看|看下|读一下|读一读|读下|读|截一下|截取)\s*(?:我的?|当前的?|这个|现在的)?(?:电脑|桌面)?(?:屏幕|窗口)(?:上的?内容|上有什么|上是什么)?(?:吗|吧)?(?:(?:[，,。！？?!：:\s]+|(?=只在|仅在|别|不要|不用|先不|这段|这个|哪里|怎么|我(?:正|现|在|想|要)|帮我|告诉我|分析|判断|接下来|下一步|现在|这[是里张]|上面))(.*))?$/u.exec(text.trim())
  if (!match) return
  const question = match[1]?.trim() || ''
  const extra = spokenKey(question)
  const cancel = /^(?:是什么意思|这句|这条口令|这句话|这几个字|这个功能|的功能|这项功能|能用吗|可以吗|怎么用)|(?:算了|取消|等一下|先等等|暂停|别看|别读|别截|不要读|不要看|不要截|不用看|不用读|先不看|先不读|不要了|无需读|无需截|不允许|不需要(?:看|读|截))/.test(extra)
  const local = /本地|本机|离线|仅预览|只预览|保密|隐私|别发|别传|(?:别|不|禁止|避免|无需).{0,8}(?:模型|上传|发送|联网|解读|云端|转发|分享|解释|分析|播报|朗读|外传)/.test(extra)
  return { question: question.slice(0, 500), cancel, local }
}

export function screenReference(key: string) {
  return /^(?:(?:请|你|帮我|根据|基于|结合|就|再说说|继续分析|回到|关于|从|说说|解释一下))*(?:刚才|刚刚|上次|之前|前面|上一张|刚|这张|那个|上一个)(?:的|你|我们|看到的|读到的|看的|读的|那个|这张|那张){0,4}(?:电脑)?(?:屏幕|截图|读屏|画面|窗口|屏上|预览)/.test(key)
}

export const quickFollowUp = /^(?:那|那我|所以|然后|那么|再)?(?:接下来|下一步|接着|然后|怎么办|怎么改|怎么做|为什么|具体怎么改|具体怎么做|详细说说|展开说说|再解释一下)(?:该|应该|要|我|我该|我应该)?(?:怎么办|怎么做|怎么改|做什么|干什么|做啥|是什么)?(?:呢|啊|吧|吗)?$/
