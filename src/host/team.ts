import { randomUUID } from 'node:crypto'
import type { AgentWorkspace, LlmComplete } from './agent-workspace'
import type { NativeWork, Selection } from './native-work'
import { acceptLocal, query, readJson, sendJson, type RouteHandler } from './http'
import { MAX_NOTES, pending, specialties, spokenKey, type JobStatus, type Member, type TeamView } from '../shared/team'
import { describeJob, describePlan, TeamJobs } from './team-jobs'
import { namedSteps, TeamPlanner } from './team-planner'
import { boundedReply, decideIntent } from './team-intent'

interface LocalAnswer {
  reply: string
  speaker: string
  member?: Member
  sleeping?: boolean
}
type Announce = (text: string, data: Record<string, unknown>) => Promise<string>

const nicknames: Record<string, RegExp> = {
  web: /检索|网页|上网|搜索/, code: /编程|程序|代码|开发/,
  slides: /幻灯片|演示文稿|ppt/, writing: /文稿|写作|写文章/,
}
const generic = /^(?:子代[理里]|子智能体|分代理|子助手|小助手)$/
const toMain = /^(?:请|帮我)?(?:回到|返回|切回|换回|回去找|叫回|让)?(?:主代[理里]|总代[理里]|主助手|主智能体)(?:回来|过来|唤醒|在吗|接着聊|继续聊天)?$/

export class Team {
  readonly jobs: TeamJobs
  onLeader?: (text: string, route: Selection, signal: AbortSignal, countdown?: () => Promise<void>) => Promise<string | undefined>
  private owner = ''
  private talking?: string
  private previous?: string
  private choosing = false
  private awakeSession?: string
  private lastWakeWord = ''
  private announced = new Set<string>()
  private planner: TeamPlanner
  private recent = new Set<string>()
  private offer?: { text: string; member: Member; scope: string; expires: number }
  private conversationScope = ''
  private conversation: { question: string; reply: string }[] = []

  constructor(private workspace: AgentWorkspace, work: NativeWork, private complete: LlmComplete) {
    this.jobs = new TeamJobs(workspace, work, complete)
    this.planner = new TeamPlanner(workspace, work, complete, this.jobs)
  }

  private get leader() { return this.workspace.active }
  private get members() { return this.leader.team?.members ?? [] }
  private get speaker() { return this.members.find(m => m.id === this.talking) }
  private get wakeWord() { return this.leader.team?.wakeWord ?? '' }
  private get semantic() { return this.leader.team?.semanticRouting !== false }

  sync() {
    if (this.owner !== this.leader.id) {
      this.planner.clear()
      this.jobs.notice = undefined
      this.announced.clear()
      this.owner = this.leader.id
      this.reset()
    }
    if (this.lastWakeWord !== this.wakeWord) {
      this.reset()
      this.lastWakeWord = this.wakeWord
    }
    if (this.talking && !this.speaker) this.focus()
    if (this.offer && (!this.semantic || this.offer.member !== this.speaker)) this.offer.expires = 0
  }

  private focus(member?: Member) {
    if (this.talking !== member?.id) {
      if (this.speaker) this.previous = this.talking
      this.conversation = []
      this.conversationScope = ''
    }
    this.talking = member?.id
    this.choosing = false
    this.offer = undefined
  }

  reset() {
    this.focus()
    this.previous = this.awakeSession = undefined
  }

  view(): TeamView {
    this.sync()
    const plan = this.planner.view
    const ready = plan?.steps ? { id: 'plan-' + plan.id, text: plan.warning ? '需要你在团队任务里手动分工。'
      : '已拟好 ' + plan.steps.length + ' 步分工，请在团队任务里核对。' } : undefined
    const waiting = this.jobs.all.find(j => j.status === 'waiting')
    const prompt = waiting && { id: waiting.id + '-' + waiting.updated, text: waiting.name + '需要你在团队任务里操作。' }
    const notice = [prompt, ready, this.jobs.notice].find(item => item && !this.announced.has(item.id))
    return {
      owner: this.owner, leader: this.leader.name, speaker: this.speaker?.name, wakeWord: this.wakeWord,
      members: this.members.map(({ id, name, kind }) => ({ id, name, kind })),
      jobs: this.jobs.view(), plan, semanticRouting: this.semantic,
      notice: this.speaker ? undefined : notice, error: this.workspace.error || undefined,
    }
  }

  private answer(reply: string, member?: Member): LocalAnswer {
    return { reply, speaker: member?.name ?? this.leader.name, member }
  }

  private back() {
    this.focus()
    return this.answer('我在，咱们接着聊。')
  }

  private summon(member?: Member) {
    if (!member) {
      this.choosing = !!this.members.length
      return this.answer(this.choosing ? '想叫哪位？' + this.members.map(m => m.name).join('、') + '。'
        : '请先在设置里的代理团队添加子代理。', this.speaker)
    }
    const again = this.previous === member.id && !this.speaker
    const here = this.speaker === member
    this.focus(member)
    const job = this.jobs.all.find(j => j.memberId === member.id && pending(j.status))
    if (job) return this.answer('我在。' + describeJob(job), member)
    const greeting = {
      web: '今天想查点什么？', code: '想一起看看哪段代码？',
      writing: '想聊聊怎么写，还是一起改稿？', slides: '这次要讲什么主题？', custom: '我在听，你说。',
    }
    if (here) return this.answer(member.name + '还在听，你接着说。', member)
    if (again) return this.answer('是我，' + member.name + '。咱们接着聊。', member)
    return this.answer('我是' + member.name + '。' + greeting[member.kind], member)
  }

  private teamProgress() {
    const draft = this.planner.view
    if (draft) return this.answer(draft.warning ?? (draft.steps ? '分工已拟好，正在等你确认，还没执行。' : '正在拆分任务。'))
    const active = this.jobs.all.filter(j => pending(j.status))
    const plan = active.find(j => j.plan)?.plan ?? (!active.length ? this.jobs.all.find(j => j.plan)?.plan : undefined)
    if (plan) {
      const summary = describePlan(this.jobs.all.filter(j => j.plan?.id === plan.id))
      return this.answer(summary + active.filter(j => j.plan?.id !== plan.id).slice(0, 4).map(describeJob).join(''))
    }
    if (active.length) return this.progress()
    return this.answer(this.jobs.all.slice(0, 4).map(describeJob).join('') || '还没有协作任务。')
  }

  private progress(member?: Member) {
    const rank = (s: JobStatus) => s === 'queued' ? 1 : pending(s) ? 0 : 2
    const matches = this.jobs.all.filter(j => !member || j.memberId === member.id)
      .sort((a, b) => rank(a.status) - rank(b.status) || b.updated - a.updated)
    const jobs = member ? matches.slice(0, 1)
      : matches.filter((j, i) => matches.findIndex(x => x.memberId === j.memberId) === i).slice(0, 5)
    return this.answer(jobs.map(describeJob).join('') || '没有查到相关任务。', this.speaker)
  }

  // Casual questions stay with the selected speaker. This path has no native tools
  // and its short conversation is discarded on every handoff.
  private async talk(member: Member, text: string, route: Selection, parent: AbortSignal) {
    try {
      const reply = (await boundedReply(this.complete, { ...route, signal: parent, maxTokens: 700,
        system: '你是子代理' + member.name + '。' + member.persona + '\n职责：' + member.duty +
          '\n当前是简短的口头交流。只回答当句，不执行工作或声称已经派工。不能使用工具，不代替用户授权。',
        user: JSON.stringify({ 最近交流: this.conversation, 本句: text }),
      }, 25_000)).trim()
      parent.throwIfAborted()
      if (!reply) throw new Error()
      this.conversation = [...this.conversation.slice(-2), { question: text.slice(0, 600), reply: reply.slice(0, 600) }]
      return this.answer(reply, member)
    } catch {
      parent.throwIfAborted()
      return this.answer('暂时没能回答，刚才没有启动任务。', member)
    }
  }

  private async assign(member: Member, input: string, id: string, route: Selection) {
    const note = input.match(/^(?:请)?记住[：:，,\s]*(.+)$/s)?.[1].trim()
    let reply: string
    if (note) {
      const notes = [member.notes, note].filter(Boolean).join('\n')
      if (member.notes?.split('\n').includes(note)) reply = '这条已经记过了。'
      else if (notes.length > MAX_NOTES) reply = '专属记忆已满，请在管理团队里整理。'
      else {
        try {
          await this.workspace.command({ action: 'save-member', ...member, notes })
          reply = '我记住了，可以在管理团队里修改。'
        } catch { reply = '暂时无法保存，请等手头任务结束后再试。' }
      }
    } else reply = await this.jobs.start(member, input, id, route)
    this.focus()
    return this.answer(reply, member)
  }

  async handle(text: string, id: string, route: Selection, continuous?: string, signal = new AbortController().signal, projectId?: string | null,
    countdown?: () => Promise<void>): Promise<LocalAnswer | undefined> {
    this.sync()
    const key = spokenKey(text)
    if (id && (this.recent.has(id) || this.jobs.all.some(j => j.id === id || j.plan?.id === id))) return this.answer('这条消息已经处理过了。')
    const reply = await this.route(text, key, id || randomUUID(), route, continuous, signal, projectId, countdown)
    if (reply && id) {
      this.recent.add(id)
      if (this.recent.size > 256) this.recent.delete(this.recent.values().next().value!)
    }
    return reply
  }

  private async route(text: string, key: string, id: string, route: Selection, continuous: string | undefined, signal: AbortSignal, projectId?: string | null,
    countdown?: () => Promise<void>): Promise<LocalAnswer | undefined> {
    if (this.wakeWord ? key === spokenKey(this.wakeWord) : /^(唤醒主代理|主代理唤醒)$/.test(key)) {
      this.reset()
      this.awakeSession = continuous
      return this.answer('我在。')
    }
    if (continuous && this.wakeWord) {
      if (this.awakeSession !== continuous) return { ...this.answer(''), sleeping: true }
      if (/^(?:先休息吧?|进入待机|先待机|休眠吧?)$/.test(key)) {
        this.reset()
        return { ...this.answer('好的，需要时叫我。'), sleeping: true }
      }
    }
    const current = this.speaker
    if (!current && !this.choosing && this.onLeader) {
      const local = await this.onLeader(text, route, signal, countdown)
      if (local !== undefined) return this.answer(local)
    }
    // Profile edits mutate members in place. Compare values, not object identity,
    // before carrying chat or a pending task across turns.
    const scopeFor = (m?: Member) => JSON.stringify([this.owner, route.provider, route.model, projectId, continuous,
      m?.id, m?.name, m?.kind, m?.duty, m?.persona, m?.notes, m?.recallLast])
    const scope = scopeFor(current)
    if (scope !== this.conversationScope) {
      this.conversationScope = scope
      this.conversation = []
    }
    const offer = this.offer
    this.offer = undefined
    const quoted = /^[“"‘'「『《].+[”"’'」』》][。！？.!?]*$/s.test(text)
    const negative = /^(?:请|你|麻烦你)?(?:别|先别|不要|不想|不必|不用|不需要|先不|暂时不|无需)(?:再|把|去|让|执行|叫|切|换|派|交|找|请|动|召唤|安排|启动|转|开始|改|写|做)|(?:先别|先不要|暂时不要|别再|不要再|暂时不做|不需要做)/.test(key)
    const question = /[?？]|(?:的意思是什么|是什么意思|是指什么|多久|多长时间|可行吗|怎么样|怎么做|能不能|吗|行不行|好不好)[。！!?？]*$/.test(text)
    // spokenKey strips quotes. They must never turn a quotation into a command.
    if (quoted && (this.members.length || this.jobs.all.length)) return this.answer('我把这句当作引用，没有执行操作。', current)
    if (this.members.length && negative && (current || this.choosing || /代理|助手|同事|过来|切换|任务/.test(key)
      || this.members.some(m => key.includes(spokenKey(m.name))))) return this.answer('好的，保持现在的对话，不派新任务。', current)
    if (offer && !question && /^(?:好[的啊呀吧]?|是[的啊]?|嗯+|行|没错|可以|确认|就这么办|交给你[了吧]?|开始吧?|你来吧|对[的啊]?)$/.test(key)) {
      if (current !== offer.member || scope !== offer.scope || Date.now() >= offer.expires)
        return this.answer('刚才的交接已失效，请重新说一下要做的事。', current)
      return this.assign(current, offer.text, id, route)
    }
    if (toMain.test(key) || (current && key === spokenKey(this.leader.name)) || ((current || this.choosing) && /^(?:回去吧|退下吧|没事了|不用了|取消|算了|先不用了|不必了)$/.test(key)))
      return this.back()
    if (/^(?:现在)?(?:有哪些子代理|叫谁来|团队都有谁|子代理都有谁|有哪些分代理)$/.test(key)) {
      return this.answer(this.members.map(m => m.name + '负责' + (m.kind === 'custom' ? m.duty.slice(0, 30) : specialties[m.kind].label)).join('。')
        || '还没有子代理，可以在设置里添加。')
    }
    if (/^(?:查看|查询|汇报|看看)?(?:团队|协作|分工)(?:任务)?(?:的)?(?:进度|进展|状态|怎么样了|到哪了)(?:如何|怎么样了?)?$/.test(key))
      return this.teamProgress()
    const plan = text.trim().match(/^(?:请|帮我|请帮我)?(?:团队协作|团队分工|让团队协作|安排团队协作|让团队一起|分工完成|\/plan\b)[：:，,\s]*([\s\S]*)$/i)
    const goal = plan?.[1].trim() ?? text.trim()
    const steps = namedSteps(goal, this.members)
    if (plan || steps) {
      this.focus()
      this.jobs.notice = undefined
      return this.answer(await this.planner.propose(goal, id, route, steps))
    }

    // Keep explicit controls local. Only a literally identified task can be cancelled.
    const members = [...this.members].sort((a, b) => b.name.length - a.name.length)
    const byName = (name: string) => members.find(m => spokenKey(m.name) === name)
    const cancel = key.match(/^(?:请|帮我)?(?:取消|停止|终止|撤销)(.{0,28}?)(?:的)?(?:任务|工作|派工)$/)
    if (cancel && !question) {
      const target = cancel[1] ? byName(cancel[1]) : current
      if (cancel[1] && !target) return this.answer('没有确定要取消哪一项，请在团队任务里选择。', current)
      const jobs = this.jobs.all.filter(j => pending(j.status) && (!target || target.id === j.memberId))
      if (jobs.length !== 1) return this.answer(jobs.length ? '有多项任务，请在团队任务里选择要取消的步骤。' : '没有可取消的任务。')
      this.jobs.cancel(jobs[0])
      return this.answer('已取消' + jobs[0].name + '的任务，已执行的操作不会撤销。')
    }
    const progress = key.match(/^(?:查看|看看|查询|汇报)?(.{0,26}?)(?:的)?(?:任务|工作)?(?:进度|进展|到哪了|到哪一步了?|怎么样了?|如何了?|咋样了?|做好了?吗|好了吗|完成了?吗|结束了?吗|在忙什么|在做什么|在干什么|安排了什么|什么任务|任务状态|汇报工作)(?:如何|怎么样了?|呢|啊|呀|了没)?$/)
    if (progress) {
      const target = byName(progress[1])
      if (target || (!progress[1] && this.jobs.all.length)) return this.progress(target ?? current)
    }
    if (!members.length && !generic.test(key) && !/子代[理里]|分代理|子助手|子智能体/.test(key)) return
    const bare = byName(key)
    if (bare) return this.summon(bare)
    const call = key.match(/^(?:请|帮我|麻烦你)?(?:把|让|请|叫|召唤|喊)?(.{1,26}?)(?:叫过来|过来一下|过来|来一下|出来|接听|上来|叫来|接管|在吗)(?:吧|一下)?$/)
      ?? key.match(/^(?:请|帮我)?(?:叫|找|召唤|切换到|切到|换成|转到)(.{1,26})$/)
    const target = call?.[1] ?? key
    const called = call && byName(target)
    if (called) return this.summon(called)
    if (generic.test(target)) return this.summon(members.length === 1 ? members[0] : undefined)
    if (!members.length) return
    if ((current || this.choosing) && /^(?:不要|不用|先别|别|先不|等一下|等等|不需要)(?:了|吧|执行|开始|动|做)?$/.test(key))
      return this.answer('好的，我先不动。', current)

    // An unambiguous direct assignment keeps the old one-turn workflow. Do not
    // mistake a conversational handoff or a quoted question for a tool request.
    const direct = text.trim().match(/^(?:请|帮我)?(?:让|交给|请)\s*(.*)$/s)?.[1]
    const named = direct && members.find(m => direct.startsWith(m.name))
    const indirect = question || negative || /^(?:如果|假如|比如|举例|听说|要是|我说的是)|(?:聊一聊|聊聊|聊两句|先不用|不用做|别写|别做|不要|别改|不必|不用了|先等等|先不做|先停|暂缓|先放放)/.test(key)
    if (named && direct && !indirect) {
      const input = direct.slice(named.name.length).replace(/^[，,：:\s]*(?:帮我|去|来)?[，,：:\s]*/, '')
      if (!spokenKey(input)) return this.summon(named)
      if (/^(?:记住|运行|执行|检查|核对|测试|修复|编写|写|修改|整理|生成|搜索|查找|检索|查一下|打开|制作|撰写|总结|分析|翻译|做一|准备|完成|润色|校对)/.test(input)) {
        this.focus(named)
        return this.assign(named, input, id, route)
      }
    }
    if (current) {
      if (/^(?:你好|在吗|你是谁|你能做什么|你负责什么)$/.test(key))
        return this.answer('我是' + current.name + '。' + current.duty.slice(0, 100), current)
      if (/^(?:请)?记住[：:，,\s]*.+$/s.test(text)) return this.assign(current, text, id, route)
    }

    if (!this.semantic && indirect && (current || named)) return this.answer('好的，先不派任务。', current)
    const previous = members.find(m => m.id === this.previous)
    const decision = this.semantic ? await decideIntent(this.complete, route, text, {
      leader: this.leader.name, members, current, previous, choosing: this.choosing, jobs: this.jobs.all,
    }, signal) : undefined
    signal.throwIfAborted()
    if (decision) {
      const { intent, member } = decision
      if (intent === 'main') return this.back()
      if (intent === 'clarify') return this.summon()
      if (intent === 'progress') return this.progress(member)
      if (intent === 'summon') return this.summon(member)
      if (intent === 'consult' && member) {
        this.focus(member)
        this.conversationScope = scopeFor(member)
        return this.talk(member, text, route, signal)
      }
      if (intent === 'assign' && member) {
        // Model output can select a speaker, never supply task text or authorize
        // a new recipient to start work. Only forward the user's actual utterance.
        if (current === member && !indirect && !this.choosing) return this.assign(member, text, id, route)
        this.focus(member)
        this.offer = { member, text, scope: scopeFor(member), expires: Date.now() + 90_000 }
        return this.answer('我是' + member.name + '。刚才这件事交给我做吗？', member)
      }
      this.choosing = false
      return current ? this.talk(current, text, route, signal) : undefined
    }

    // Local fallback when semantic selection is disabled, unavailable or too slow.
    if ((call && !negative) || this.choosing) {
      const matches = members.filter(m => nicknames[m.kind]?.test(target))
      if (matches.length === 1) return this.summon(matches[0])
      if (this.choosing || /代理|助手|智能体/.test(target) || matches.length) return this.summon()
    }
    if (named && direct && !indirect) {
      const input = direct.slice(named.name.length).replace(/^[，,：:\s]+/, '')
      if (!this.semantic) {
        this.focus(named)
        return this.assign(named, input, id, route)
      }
      return this.summon(named)
    }
    if (current) {
      if (this.semantic) return this.answer('我没听准你的意思。想交代任务可以说“让' + current.name + '”再加具体工作。', current)
      return this.assign(current, text, id, route)
    }
    return undefined
  }

  routeHandler(announce: Announce): RouteHandler {
    return async (req, res) => {
      const write = req.method === 'POST'
      if (!acceptLocal(req, res, write ? 'POST' : 'GET')) return
      if (req.headers['x-voice-pet-request'] !== 'team' || (write && req.headers['content-type'] !== 'application/json'))
        return sendJson(res, 415, { error: '团队请求格式无效。' })
      try {
        await this.workspace.ready
        const body = write ? await readJson(req, 65536) as Record<string, unknown> : undefined
        if ((write ? body?.agentId : query(req).get('agentId')) !== this.leader.id)
          return sendJson(res, 412, { error: '主代理已切换，请刷新。' })
        if (!write) return sendJson(res, 200, this.view())
        this.sync()
        if (body?.action === 'start-plan' || body?.action === 'discard-plan')
          return sendJson(res, 200, await this.planner.action(body))
        if (body?.action === 'announce') {
          const notice = this.view().notice
          if (!notice || body.id !== notice.id || this.announced.has(notice.id)
            || (this.wakeWord && (!body.session || body.session !== this.awakeSession))) return sendJson(res, 200, {})
          const audio = await announce(notice.text, body)
          if (this.view().notice?.id !== notice.id) return sendJson(res, 200, {})
          this.announced.add(notice.id)
          if (this.announced.size > 100) this.announced.delete(this.announced.values().next().value!)
          return sendJson(res, 200, { audio })
        }
        if (!body) throw new Error('团队请求无效。')
        return sendJson(res, 200, await this.jobs.action(body))
      } catch (error) {
        sendJson(res, 400, { error: error instanceof Error ? error.message : '团队操作失败。' })
      }
    }
  }

  dispose() {
    this.planner.clear()
    this.jobs.dispose()
  }
}
