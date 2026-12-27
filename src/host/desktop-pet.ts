import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { PET_IDS, PET_NAMES, PET_IDLE_MINUTES, PET_IDLE_MODES, XIAOLAN_POSES,
  type PetId, type PetView, type PetOverview } from '../shared/desktop-pet'
import { pending, spokenKey, statusLabels } from '../shared/team'
import { atomic, type AgentWorkspace, type LlmComplete } from './agent-workspace'
import { acceptLocal, query, readJson, sendJson, type RouteHandler } from './http'
import type { AgentTurn } from '../shared/contract'
import type { TeamJobs } from './team-jobs'

type Packet = Record<string, unknown>
type Pipe = { write(data: Packet): void; close(): void }
export type PetLauncher = (onEvent: (data: Packet) => void, onExit: () => void) => Pipe
type Preferences = Omit<PetView, 'error' | 'running' | 'focusSeconds'> & { provider: string; x?: number; y?: number }
const defaults: Preferences = { sharedChat: true, enabled: false, size: 148, calm: false, topmost: true, reminders: true,
  provider: '', model: '', sleeping: false, idleMode: 'keep', idleMinutes: 3 }
const flags = ['enabled', 'sharedChat', 'calm', 'topmost', 'reminders', 'sleeping'] as const
const validPosition = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 100000
const validName = (v: unknown): v is string => typeof v === 'string' && v.length <= 512 && !/[\r\n\0]/.test(v)

function withSettings(prior: Preferences, data: Packet) {
  const next = { ...prior }
  for (const flag of flags) {
    if (data[flag] === undefined) continue
    if (typeof data[flag] !== 'boolean') throw Error()
    next[flag] = data[flag]
  }
  if (data.size !== undefined) {
    if (typeof data.size !== 'number' || !Number.isInteger(data.size) || data.size < 100 || data.size > 220) throw Error()
    next.size = data.size
  }
  if (data.idleMode !== undefined) {
    if (typeof data.idleMode !== 'string' || !Object.hasOwn(PET_IDLE_MODES, data.idleMode)) throw Error()
    next.idleMode = data.idleMode as PetView['idleMode']
  }
  if (data.idleMinutes !== undefined) {
    if (typeof data.idleMinutes !== 'number' || !PET_IDLE_MINUTES.includes(data.idleMinutes)) throw Error()
    next.idleMinutes = data.idleMinutes
  }
  if (data.provider !== undefined || data.model !== undefined) {
    if (!validName(data.provider) || !validName(data.model) || !!data.provider !== !!data.model) throw Error()
    next.provider = data.provider
    next.model = data.model
  }
  return next
}

const launch: PetLauncher = (receive, onExit) => {
  // This is a GUI subsystem executable. It receives no transcripts or keys on its command line.
  const child = spawn(fileURLToPath(new URL('./desktop-pet.exe', import.meta.url)), [], {
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    child.stdin.end()
    if (child.pid && child.exitCode === null) setTimeout(() => {
      if (child.exitCode === null) child.kill()
    }, 2000).unref()
  }
  const failed = () => { if (!closed) { close(); onExit() } }
  child.once('error', failed)
  child.once('exit', failed)
  child.stdin.on('error', failed)
  child.stdout.on('error', failed)
  createInterface({ input: child.stdout }).on('error', failed).on('line', line => {
    if (closed || line.length > 16384) return
    try {
      const data = JSON.parse(line)
      if (data && typeof data === 'object') receive(data)
    } catch { /* Ignore malformed window events. */ }
  })
  return {
    write: data => { if (!closed && child.stdin.writable) child.stdin.write(JSON.stringify(data) + '\n') },
    close,
  }
}

function perPet<T>(create: (id: PetId) => T): Record<PetId, T> {
  return { cat: create('cat'), penguin: create('penguin'), deepseek: create('deepseek') }
}
function validId(id: unknown): id is PetId {
  return PET_IDS.some(value => value === id)
}

const characters: Record<PetId, { persona: string; introduction: string; focus: string; rest: string }> = {
  cat: {
    persona: '你是圆脸橘猫耄耋，嘴硬心软，偶尔假装哈气。可以有一点小脾气，别挖苦用户。',
    introduction: '我是耄耋。谁说我在哈气？我只是在给你的茶吹凉。',
    focus: '我守着这 25 分钟。你忙，我先把爪子收好。',
    rest: '跟我一起伸个懒腰吧。',
  },
  penguin: {
    persona: '你是小企鹅咕咕嘎嘎，面无表情，偶尔一本正经地说句冷幽默，说完又若无其事地摇摆。',
    introduction: '咕咕。嘎嘎。刚才那四个字就是我的全名。',
    focus: '倒计时 25 分钟。我负责站岗，顺便摇晃一下。',
    rest: '现在可以合理合法地发呆了。',
  },
  deepseek: {
    persona: '你是蓝发小鲸鱼女孩小澜，温柔机灵，解开难题时会有点小得意。遇到困难会陪用户一起想办法。',
    introduction: '我是小澜。看见我的鲸鱼尾巴了吗？想通一道题，它就会翘起来。',
    focus: '这 25 分钟我来计时。你安心做手头的事。',
    rest: '喝口水，放松一下肩膀吧。',
  },
}

interface SharedChat {
  busy(): boolean
  validModel(provider: string, model: string): boolean
  companion(provider: string, model: string, input: string, signal: AbortSignal, countdown: () => Promise<void>):
    Promise<{text: string; expiresInMs?: number} | undefined>
  reply(provider: string, model: string, text: string, signal: AbortSignal): Promise<string>
}

// Fit a recent snapshot in PetHost's 131072-character JSON line, including escaping.
// Project the two visible messages only, never internal fields, references or tools.
function visibleHistory(turns: AgentTurn[]) {
  const result: AgentTurn[] = []
  let left = 128_000
  const limit = (s: string) => s.length <= 8000 ? s : s.slice(0, 8000) + '…（全文见主窗口）'
  for (const t of turns.slice(-40).reverse()) {
    const turn = { transcript: limit(t.transcript), reply: limit(t.reply), interrupted: t.interrupted === true }
    left -= JSON.stringify(turn).length + 1
    if (left < 0) break
    result.unshift(turn)
  }
  return result
}

// Only the independent mode holds a temporary local chat.
class Companion {
  prefs = { ...defaults }
  pipe?: Pipe
  started = false
  starting?: Promise<void>
  finishStart?: () => void
  lastState?: string
  focusEnd = 0
  error?: string
  turn?: AbortController
  temporary = false
  chatKey = randomUUID()
  expanded = false
  displayed = ''
  history: { question: string; answer: string }[] = []

  constructor(readonly id: PetId) {}

  restore(data: Packet) {
    const options = withSettings(defaults, data)
    if (validPosition(data.x) && validPosition(data.y)) Object.assign(options, { x: data.x, y: data.y })
    this.prefs = options
  }

  remaining(now: number) { return Math.max(0, Math.ceil((this.focusEnd - now) / 1000)) }

  snapshot(now: number): PetView {
    const { provider, x, y, ...prefs } = this.prefs
    return { ...prefs, running: this.started, focusSeconds: this.remaining(now), error: this.error }
  }

  clear() {
    this.turn?.abort()
    this.turn = undefined
    this.temporary = false
    this.history = []
    this.pipe?.write({ type: 'clear', chatKey: this.chatKey })
    this.chatKey = randomUUID()
    this.expanded = false
    this.displayed = ''
    // A submission may be crossing the pipe as the leader changes. Always
    // acknowledge the idle input state even if both leaders share a name.
    this.lastState = ''
  }

  bubble(text: string, mood = 'happy') {
    if (!this.prefs.sleeping) this.pipe?.write({ type: 'bubble', text, mood })
  }

  stop() {
    const pipe = this.pipe
    this.pipe = undefined
    this.started = this.expanded = false
    this.finishStart?.()
    this.starting = undefined
    this.focusEnd = 0
    this.clear()
    pipe?.close()
  }

  update(leader: string, mood: string, focusSeconds: number, model: string) {
    const { size, calm, topmost, sleeping, idleMode, idleMinutes, sharedChat, x, y } = this.prefs
    const state = { type: 'state', petId: this.id, size, calm, topmost, sleeping, focusSeconds, model, mood,
      leader, sharedChat, chatKey: this.chatKey, idleMode, idleMinutes, busy: !!this.turn }
    const serialized = JSON.stringify(state)
    if (serialized === this.lastState) return
    const first = this.lastState === undefined
    this.lastState = serialized
    this.pipe?.write(first && x !== undefined && y !== undefined ? { ...state, x, y } : state)
  }
}

export class DesktopPet {
  private file: string
  private ready: Promise<void>
  private selected: PetId = 'deepseek'
  private pets = perPet(id => new Companion(id))
  private all = Object.values(this.pets)
  private timer?: NodeJS.Timeout
  private stopped = false
  private owner = ''
  private activity = { mood: 'idle', until: 0 }
  private statuses = new Map<string, string>()
  private deferred = false
  private saving = Promise.resolve()
  private saveError?: string
  private chosenModel?: { owner: string; provider: string; model: string }
  shared?: SharedChat

  sharedBusy() { return this.all.some(pet => pet.prefs.sharedChat && !!pet.turn) }

  private modelFor(pet: Companion) {
    return pet.prefs.sharedChat && this.chosenModel?.owner === this.workspace.activeId ? this.chosenModel : pet.prefs
  }

  private sendHistory(pet: Companion) {
    const version = this.workspace.chatVersion
    if (!pet.prefs.sharedChat || !pet.expanded || !pet.started || pet.turn ||
      this.owner !== this.workspace.activeId || pet.displayed === version) return
    pet.pipe?.write({ type: 'history', chatKey: pet.chatKey, turns: visibleHistory(this.workspace.active.turns) })
    pet.displayed = version
  }

  constructor(private workspace: AgentWorkspace, private jobs: TeamJobs, private complete: LlmComplete,
    private launcher: PetLauncher = launch, private clock: () => number = Date.now) {
    this.file = join(workspace.anchor, 'desktop-pet.json')
    this.ready = this.restore().catch(() => { this.saveError = '无法读取桌面挂件设置，请检查本地数据目录。' })
  }

  private async restore() {
    await this.workspace.ready
    const raw = await readFile(this.file, 'utf8').catch(e => { if (e.code !== 'ENOENT') throw e })
    if (!raw || this.stopped) return
    const data = JSON.parse(raw)
    // Preserve settings from the original single-widget preview, including its position.
    const records = data.pets ?? { deepseek: data }
    if (validId(data.selected)) this.selected = data.selected
    for (const pet of this.all) {
      if (!records[pet.id]) continue
      try { pet.restore(records[pet.id]) }
      catch { pet.error = PET_NAMES[pet.id] + '的设置读取失败，已恢复默认值。' }
    }
    for (const pet of this.all) if (pet.prefs.enabled) this.start(pet)
  }

  private save() {
    // Serialize writes from the three independent pipes and the settings panel.
    const value = { selected: this.selected, pets: perPet(id => ({ ...this.pets[id].prefs })) }
    this.saving = this.saving.then(async () => {
      await atomic(this.file, value)
      this.saveError = undefined
    }).catch(() => { this.saveError = '这次挂件设置未能保存，重启后可能恢复原设置。' })
    return this.saving
  }

  private snapshot(): PetOverview {
    const now = this.clock()
    return { chatVersion: this.workspace.chatVersion, chatBusy: this.sharedBusy(),
      selected: this.selected, pets: perPet(id => {
        const view = this.pets[id].snapshot(now)
        view.model = this.modelFor(this.pets[id]).model
        view.error ??= this.saveError
        return view
      }) }
  }

  private start(pet: Companion) {
    if (this.stopped || pet.pipe) return
    pet.error = undefined
    pet.lastState = undefined
    let pipe: Pipe | undefined
    const failed = () => {
      if (this.stopped || pet.pipe !== pipe) return
      pet.stop()
      pet.error = PET_NAMES[pet.id] + '的窗口没有正常启动或已退出，请点击“重新启动”。'
      this.sync()
    }
    try {
      pipe = pet.pipe = this.launcher(event => {
        if (pipe && pet.pipe === pipe && !this.stopped) this.receive(pet, event)
      }, failed)
      pet.starting = new Promise<void>(resolve => {
        const deadline = setTimeout(failed, 7500)
        pet.finishStart = () => { clearTimeout(deadline); resolve(); pet.finishStart = undefined }
      })
      this.sync()
    } catch { failed() }
  }

  private focus(pet: Companion, enabled: boolean) {
    if (!pet.pipe || !!pet.focusEnd === enabled) return
    if (enabled && pet.prefs.sleeping) { pet.prefs.sleeping = false; void this.save() }
    pet.focusEnd = enabled ? this.clock() + 25 * 60_000 : 0
    pet.bubble(enabled ? characters[pet.id].focus : '好，专注到这里。',
      pet.id === 'deepseek' ? enabled ? 'focus' : 'break' : 'happy')
    this.sync()
  }

  private change(pet: Companion, data: Packet, select = false) {
    const before = pet.prefs
    pet.prefs = withSettings(before, data)
    if (select) this.selected = pet.id
    pet.error = undefined
    if (!pet.prefs.enabled) pet.stop()
    else if (!pet.pipe) this.start(pet)
    else {
      if (pet.prefs.sleeping) pet.focusEnd = 0
      if (pet.prefs.sharedChat !== before.sharedChat || pet.prefs.model !== before.model ||
        pet.prefs.provider !== before.provider) pet.clear()
    }
    this.sync()
    return this.save()
  }

  private receive(pet: Companion, data: Packet) {
    if (data.type === 'ready') {
      pet.started = true
      pet.finishStart?.()
      return
    }
    if (!pet.started) return
    if (['chat', 'sharedChat', 'ask', 'clear', 'cancel'].includes(String(data.type)) &&
      (data.chatKey !== pet.chatKey || this.owner !== this.workspace.activeId)) return
    switch (data.type) {
      case 'chat':
        if (typeof data.open !== 'boolean') break
        pet.expanded = data.open
        pet.displayed = ''
        if (data.open) this.sendHistory(pet)
        break
      case 'sharedChat':
        if (typeof data.enabled === 'boolean') void this.change(pet, { sharedChat: data.enabled })
        break
      case 'hide': void this.change(pet, { enabled: false }); break
      case 'position':
        if (!validPosition(data.x) || !validPosition(data.y)) break
        pet.prefs.x = Math.round(data.x)
        pet.prefs.y = Math.round(data.y)
        void this.save()
        break
      case 'focus': if (typeof data.enabled === 'boolean') this.focus(pet, data.enabled); break
      case 'sleep': case 'topmost':
        if (typeof data.enabled === 'boolean') void this.change(pet, { [data.type === 'sleep' ? 'sleeping' : 'topmost']: data.enabled })
        break
      case 'clear':
        if (!pet.prefs.sharedChat) { pet.clear(); this.sync() }
        break
      case 'ask': if (typeof data.text === 'string') void this.ask(pet, data.text.trim()); break
      case 'cancel':
        if (pet.turn) {
          pet.turn.abort()
          pet.turn = undefined
          pet.pipe?.write({ type: 'reply', chatKey: pet.chatKey, ...(pet.temporary
            ? { ephemeral: true, text: '已停止。' } : { text: '停下来啦。想换个话题也可以。' }) })
          pet.temporary = false
          this.sync()
        }
        break
    }
  }

  clear() {
    for (const pet of this.all) pet.clear()
    this.sync()
  }

  forgetScreen() {
    for (const pet of this.all) if (pet.started && pet.prefs.sharedChat)
      pet.pipe?.write({ type: 'forget-screen', chatKey: pet.chatKey })
  }

  isQuiet(): boolean {
    const running = this.all.filter(pet => pet.started)
    const now = this.clock()
    return running.some(pet => pet.remaining(now) > 0) ||
      (running.length > 0 && running.every(pet => pet.prefs.sleeping))
  }

  // Optional companion messages must never interrupt a task or displace an approval.
  nudge(text: string): boolean {
    if (!text.trim() || this.stopped || this.owner !== this.workspace.activeId || this.isQuiet() ||
      (this.activity.until > this.clock() && this.activity.mood !== 'idle') ||
      this.jobs.all.some(job => pending(job.status))) return false
    const eligible = this.all.filter(pet => pet.started && pet.pipe && !pet.turn &&
      pet.prefs.reminders && !pet.prefs.sleeping)
    const speaker = eligible.find(pet => pet.id === this.selected) ?? eligible[0]
    if (!speaker) return false
    speaker.bubble(text.trim())
    return true
  }

  // Broadcast coarse status only. Job titles, private messages and microphone data
  // never enter the mood stream. Announce each change on at most one awake pet.
  sync() {
    if (this.stopped) return
    const active = this.all.filter(pet => pet.pipe)
    if (!active.some(pet => pet.prefs.sharedChat)) this.chosenModel = undefined
    if (!active.length) {
      clearInterval(this.timer)
      this.timer = undefined
      this.owner = ''
      this.deferred = false
      this.activity.until = 0
      return
    }
    if (!this.timer) {
      this.timer = setInterval(() => this.sync(), 1000)
      this.timer.unref()
    }
    const leader = this.workspace.active
    if (!leader) return
    const now = this.clock(), jobs = this.jobs.all
    const statuses = new Map(jobs.map(j => [j.id, j.status]))
    if (this.owner !== leader.id) {
      // The first message to a fresh window must always be state, never clear.
      for (const pet of active) if (pet.lastState) pet.clear()
      this.owner = leader.id
      this.statuses = statuses
      this.activity.until = 0
      this.deferred = false
    }
    const waiting = jobs.filter(j => j.status === 'waiting')
    const changed = jobs.filter(j => j.status !== this.statuses.get(j.id))
    this.statuses = statuses
    const attention = waiting.some(j => changed.includes(j))
    const finished = changed.filter(j => ['done', 'failed', 'blocked', 'interrupted'].includes(j.status))
    const working = jobs.some(j => pending(j.status))
    const elapsed: Companion[] = []
    for (const pet of active) {
      const seconds = pet.remaining(now)
      if (pet.focusEnd && !seconds) { pet.focusEnd = 0; elapsed.push(pet) }
      const mood = pet.prefs.sleeping ? 'sleep' : pet.turn ? 'thinking' :
        this.activity.until > now && this.activity.mood !== 'idle' ? this.activity.mood :
        seconds ? 'focus' : waiting.length ? 'attention' : working ? 'working' : 'idle'
      pet.update(leader.name, mood, seconds, this.modelFor(pet).model)
      this.sendHistory(pet)
    }
    const eligible = active.filter(pet => !pet.prefs.sleeping && pet.prefs.reminders)
    const speaker = eligible.find(pet => pet.id === this.selected) ?? eligible[0]
    let notice = '', expression = 'attention'
    if (!speaker) this.deferred = false
    else if (active.some(pet => pet.focusEnd)) this.deferred ||= attention || !!finished.length
    else {
      if (attention || (this.deferred && waiting.length)) notice = '团队有事等你确认，去 DSH 看看吧。'
      else if (this.deferred || finished.length) {
        const ok = !this.deferred && finished.every(j => j.status === 'done')
        notice = ok ? '任务完成啦！结果在「团队任务」里。' : '团队任务有更新，点开 DSH 看看吧。'
        if (ok) expression = 'done'
      }
      this.deferred = false
    }
    for (const pet of elapsed) pet.bubble('25 分钟到啦！' + (pet === speaker && notice ? notice : characters[pet.id].rest),
      pet.id === 'deepseek' ? 'break' : 'done')
    if (notice && speaker && !elapsed.includes(speaker)) speaker.bubble(notice, expression)
  }

  private local(pet: Companion, input: string) {
    const key = spokenKey(input)
    const remaining = pet.remaining(this.clock())
    if (/^(你是谁|你叫什么(名字)?|自我介绍)$/.test(key)) return characters[pet.id].introduction
    if (/^(现在)?(几点了?|什么时间|几点钟)$/.test(key))
      return '现在是 ' + new Date(this.clock()).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) + '。'
    if (/^(开始专注|专注25分钟|开始番茄钟)$/.test(key)) {
      this.focus(pet, true)
      return '计时中，还剩 ' + Math.ceil(pet.remaining(this.clock()) / 60) + ' 分钟。专注的时候我会把任务提醒留到结束再说。'
    }
    if (/^(结束专注|停止专注|取消番茄钟)$/.test(key)) {
      if (!remaining) return '现在没有在计时。'
      this.focus(pet, false)
      return '专注已结束。起来活动一下吧。'
    }
    if (/^(专注还剩多久|还剩多久|计时还剩多久)$/.test(key))
      return remaining ? '还剩 ' + Math.floor(remaining / 60) + ' 分 ' + (remaining % 60) + ' 秒。' : '还没有开始计时。'
    if (/^(团队进度|任务进度|团队怎么样了)$/.test(key)) {
      const jobs = this.jobs.all.slice(0, 5)
      return jobs.map(j => j.name + ' · ' + statusLabels[j.status]).join('\n') || '团队暂时没有任务。'
    }
    if (/^(帮助|你能做什么|你会什么)$/.test(key))
      return '我能陪你聊聊，也能在这里看时间、记番茄钟。试试发“开始专注”或“团队进度”。要执行工作或语音聊天，请右键唤回 DSH。'
  }

  private async ask(pet: Companion, input: string) {
    if (this.owner !== this.workspace.activeId) { this.sync(); return }
    const { sharedChat } = pet.prefs
    if (pet.turn || (sharedChat && !pet.expanded)) return
    const reply = (text: string, error = false, retry = false, expiresInMs?: number) =>
      pet.pipe?.write({ type: 'reply', chatKey: pet.chatKey, text: sharedChat && !pet.expanded ? '' : text,
        error, ...(retry ? { retry } : {}), ...(pet.temporary ? { ephemeral: true, expiresInMs } : {}) })
    if (sharedChat && (this.sharedBusy() || this.shared?.busy())) {
      reply('主代理正在回复另一条消息，请稍后再发。', true, true)
      return
    }
    this.sync()
    const owner = this.owner, controller = pet.turn = new AbortController()
    const conversation = this.workspace.active.conversationKey
    const { provider, model } = this.modelFor(pet)
    const active = () => pet.turn === controller && owner === this.workspace.activeId &&
      this.workspace.active.conversationKey === conversation && pet.pipe
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(90000)])
    try {
      if (!input || input.length > 2000) throw Error()
      let text = sharedChat && model && /^(你是谁|你叫什么(名字)?|自我介绍)$/.test(spokenKey(input))
        ? undefined : this.local(pet, input)
      if (!text && sharedChat && this.shared) {
        pet.temporary = true
        this.sync()
        const result = await this.shared.companion(provider, model, input, signal, async () => {
          if (!active() || !pet.expanded) throw Error()
          pet.pipe?.write({ type: 'screen-countdown', chatKey: pet.chatKey, seconds: 3 })
        })
        if (!active()) return
        signal.throwIfAborted()
        if (result) {
          reply(result.text, false, false, result.expiresInMs)
          return
        }
        pet.temporary = false
      }
      if (!text && !model) text = '还没有选好模型。请在 DSH 选择模型后重新显示' + PET_NAMES[pet.id] + '。也可以先发“帮助”。'
      if (!text && sharedChat) {
        if (!this.shared) throw Error()
        this.sync()
        const answer = await this.shared.reply(provider, model, input, signal)
        signal.throwIfAborted()
        if (!active() || !answer.trim()) return
        // Commit once, only after a complete response for this live chat.
        this.workspace.remember({ transcript: input, reply: answer, petId: pet.id }, randomUUID())
        await this.workspace.flush()
        text = answer
      }
      if (!text) {
        this.sync()
        const leader = this.workspace.active
        const system = [leader.persona, characters[pet.id].persona,
          '沿用主代理' + leader.name + '的人格，用自己的语气陪用户聊天。尊重用户的情绪，讨论正事时直接回答，少玩梗。优先用简短的纯文本，避免套话和频繁自称。',
          '这里只能文字聊天，不能看屏幕、访问文件或私信、执行任务或代替用户授权。不要假装完成操作。用户可以单独发“开始专注”“结束专注”“团队进度”使用本地功能。',
          '本地时间为' + new Date(this.clock()).toLocaleString('zh-CN')].join('\n')
        text = (await this.complete({ provider, model, signal, maxTokens: 1100, system,
          user: JSON.stringify({ 最近聊天: pet.history, 当前消息: input }) })).trim().slice(0, 5000)
        signal.throwIfAborted()
        if (!text) throw Error()
        if (active()) pet.history = [...pet.history, { question: input.slice(0, 800), answer: text.slice(0, 1200) }].slice(-6)
      }
      if (active()) reply(text)
    } catch {
      if (active()) reply(signal.aborted ? '等得有点久，请再试一次。' :
        '刚才没能接上对话，请检查 DSH 的模型和网络。', true)
    } finally {
      if (pet.turn === controller) { pet.turn = undefined; pet.temporary = false; this.sync() }
    }
  }

  private async command(data: Packet) {
    const id = data.petId === undefined ? this.selected : data.petId
    if (!validId(id)) throw Error()
    const pet = this.pets[id]
    if (data.action === 'chat-model') {
      if (!validName(data.model) || !validName(data.provider) || !!data.model !== !!data.provider) throw Error()
      if (data.model && !this.shared?.validModel(data.provider, data.model)) throw Error()
      this.chosenModel = { owner: this.workspace.activeId, provider: data.provider, model: data.model }
    } else if (data.action === 'select') {
      this.selected = id
      await this.save()
    } else if (data.action === 'settings') {
      await this.change(pet, data, true)
      if (data.enabled === true) await pet.starting
    } else if (data.action === 'home' && pet.pipe) {
      delete pet.prefs.x
      delete pet.prefs.y
      pet.pipe.write({ type: 'home' })
      await this.save()
    } else if (data.action === 'focus' && pet.pipe && typeof data.enabled === 'boolean') this.focus(pet, data.enabled)
    else if (data.action === 'activity' && typeof data.mood === 'string' &&
      ['idle', 'listening', 'thinking', 'speaking'].includes(data.mood)) {
      this.activity = { mood: data.mood, until: this.clock() + 10000 }
    } else throw Error()
  }

  readonly route: RouteHandler = async (req, res) => {
    const write = req.method === 'POST'
    if (!acceptLocal(req, res, write ? 'POST' : 'GET')) return
    const params = query(req)
    if (!write && params.get('preview') === '1') {
      const id = params.get('petId') ?? 'deepseek'
      if (!validId(id)) return sendJson(res, 400, { error: '没有这个桌面挂件。' })
      const pose = params.get('pose')
      if (pose !== null && (params.get('petId') !== 'deepseek' || !Object.hasOwn(XIAOLAN_POSES, pose)))
        return sendJson(res, 400, { error: '没有这个桌宠表情。' })
      try {
        const path = pose ? '../assets/xiaolan/sprites/' + pose + '.png' : './desktop-pet-' + id + '.png'
        const image = await readFile(fileURLToPath(new URL(path, import.meta.url)))
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' })
        res.end(image)
      } catch { sendJson(res, 404, { error: '挂件预览不可用。' }) }
      return
    }
    if (req.headers['x-voice-pet-request'] !== 'desktop-pet' || (write && req.headers['content-type'] !== 'application/json'))
      return sendJson(res, 415, { error: '请通过桌面挂件设置操作。' })
    await this.ready
    try {
      const data = write ? await readJson(req, 8192) as Packet : undefined
      if (this.stopped || params.get('agentId') !== this.workspace.activeId)
        return sendJson(res, 409, { error: '主代理已变化，请刷新。' })
      if (write) {
        if (!data || typeof data !== 'object') throw Error()
        await this.command(data)
      }
      this.sync()
      sendJson(res, 200, this.snapshot())
    } catch { sendJson(res, 400, { error: '挂件设置无效，请刷新后重试。' }) }
  }

  dispose() {
    this.stopped = true
    clearInterval(this.timer)
    for (const pet of this.all) pet.stop()
  }
}
