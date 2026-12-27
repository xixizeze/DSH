import { randomUUID } from 'node:crypto'
import { MAX_PERSONA_CHARS, type AgentState, type AgentTurn, type ReasoningOptions } from '../shared/contract'
import { AgentWorkspace } from './agent-workspace'
import { estimateTokens } from './retrieval'

interface TextBlock {
  type: 'text'
  text: string
}

type AssistantBlock = TextBlock
  | { type: 'reasoning'; text: string }
  | { type: 'tool-call'; id: string; name: string; arguments: string }

type LlmMessage = { role: 'user'; content: TextBlock[] }
  | { role: 'assistant'; id: string; content: AssistantBlock[];
    source: { kind: 'model'; provider: string; model: string; replayState?: unknown } }
  | { role: 'tool'; id: string; toolCallId: string; content: TextBlock[]; isError: boolean;
    source: { kind: 'tool'; callId: string } }

interface LlmChunk {
  type: string
  index?: number
  text?: string
  block?: AssistantBlock
  reason?: { kind?: string }
  replayState?: unknown
}

interface ToolSchema {
  name: string
  description: string
  parameters: object
}

export interface LlmService {
  listProviders(): Array<{ id?: string; provider?: string; name?: string; label?: string }>
  listModels(provider: string): Promise<Array<{ id?: string; name?: string }>>
  resolveModelInfo?(provider: string, model: string, signal: AbortSignal): Promise<{ reasoning?: ReasoningOptions }>
  stream(options: {
    provider: string
    model: string
    system: string
    messages: LlmMessage[]
    tools?: ToolSchema[]
    reasoningEffort?: string
    maxTokens: number
    signal: AbortSignal
  }): AsyncIterable<LlmChunk>
}

const defaultInstruction = '你是一个友好、自然的中文语音桌宠。'
const voiceInstruction = '使用适合播报的简短口语，通常一到三句，只输出要说给用户听的内容。'
const interruptionInstruction = '历史中标记为回答或播报中断的轮次，用户的问题仍然有效。生成过的内容不代表用户已经听到。用户说先不要回答、暂停时，遵从暂停并保留话题；之后说继续回答、接着说时，结合最近的实质问题和补充继续回答，不要把暂停指令当作新话题，也不要在已有明确问题时反问需要回答什么。用户明确换题时以新问题为准。'
const clockTool: ToolSchema = {
  name: 'get_local_time',
  description: '读取运行桌宠的电脑当前日期、星期和时间。用户询问现在几点、今天日期或星期时调用。',
  parameters: { type: 'object', properties: {}, additionalProperties: false },
}
const maxReplyChars = 6000

export function createAgent(llm: LlmService, workspace = new AgentWorkspace()) {
  return {
    async state(): Promise<AgentState> {
      await workspace.ready
      return { persona: workspace.active.persona, turns: workspace.active.turns.slice(-100) }
    },
    async save(prompt: string): Promise<void> {
      await workspace.ready
      if (prompt.length > MAX_PERSONA_CHARS) throw new Error('人格过长。')
      await workspace.clearConversation()
      workspace.active.persona = prompt
      await workspace.save()
    },
    async reset(): Promise<void> {
      await workspace.clearConversation()
      await workspace.save()
    },
    remember(turn: AgentTurn, id = '') { return workspace.remember(turn, id) },
    interrupt(id: string) { return workspace.interrupt(id) },
    async reply(provider: string, model: string, transcript: string, signal: AbortSignal, reasoningEffort?: string, onText?: (delta: string) => Promise<void>, briefing = '', fromWidget = false) {
      await workspace.ready
      signal.throwIfAborted()
      const active = workspace.active
      const prompt = active.persona
      const systemBase = [prompt || defaultInstruction, voiceInstruction,
        fromWidget ? '你就是当前主代理，用户正在通过桌面挂件延续同一段对话。用简短纯文本回复。这里不能执行工具、发起任务或批准操作，涉及操作请引导用户回到主窗口。'
          : '当前宿主未提供原生工具，不能操作文件。',
        '当前本机日期：' + new Intl.DateTimeFormat('zh-CN', { dateStyle: 'full' }).format(new Date()),
        ...(active.turns.some((turn) => turn.interrupted) ? [interruptionInstruction] : [])].join('\n\n') + briefing
      const context = workspace.context(transcript, estimateTokens(systemBase))
      const messages: LlmMessage[] = context.turns.flatMap((turn): LlmMessage[] => [
        { role: 'user', content: text(turn.transcript) },
        {
          role: 'assistant', id: randomUUID(), content: text(turn.interrupted
            ? '[回答或播报已中断，以下内容仅为已生成文本，不能假定用户已听完。]\n' + (turn.reply || '尚未生成回答。')
            : turn.reply),
          source: { kind: 'model', provider, model },
        },
      ])
      messages.push({ role: 'user', content: text(transcript) })
      const options = {
        provider, model, system: systemBase + (context.supplement ? '\n\n' + context.supplement : ''),
        messages, maxTokens: context.maxTokens, signal,
        ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
      }
      const emit = async (delta: string) => {
        active.usage.output += estimateTokens(delta)
        await onText?.(delta)
      }
      if (fromWidget) {
        const answer = await readReply(llm.stream(options), signal, emit)
        if (answer.reason === 'tool-calls' || answer.reason === 'max-tokens') throw new Error('Incomplete desktop reply')
        return { reply: requireText(answer.text), usedClock: false }
      }
      const first = await readReply(llm.stream({ ...options, tools: [clockTool] }), signal, emit)
      if (first.reason !== 'tool-calls') {
        return { reply: requireText(first.text), usedClock: false }
      }

      const calls = first.blocks.filter((block) => block.type === 'tool-call')
      if (calls.length !== 1 || calls[0].name !== clockTool.name || !emptyArguments(calls[0].arguments)) {
        throw new Error('Invalid Agent tool request')
      }
      const call = calls[0]
      signal.throwIfAborted()
      const currentTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'full', timeStyle: 'medium' }).format(new Date())
      messages.push({
        role: 'assistant', id: randomUUID(), content: first.blocks,
        source: { kind: 'model', provider, model, replayState: first.replayState },
      }, {
        role: 'tool', id: randomUUID(), toolCallId: call.id, isError: false,
        source: { kind: 'tool', callId: call.id }, content: text(currentTime),
      })
      const final = await readReply(llm.stream(options), signal, emit)
      if (final.reason === 'tool-calls') throw new Error('Agent tool budget exceeded')
      return { reply: requireText(first.text + final.text), usedClock: true }
    },
  }
}

function text(value: string): TextBlock[] {
  return [{ type: 'text', text: value }]
}

function requireText(value: string): string {
  const reply = value.trim()
  if (!reply) throw new Error('Empty model answer')
  return reply
}

async function readReply(stream: AsyncIterable<LlmChunk>, signal: AbortSignal, onText?: (delta: string) => Promise<void>) {
  let text = ''
  let reason: string | undefined
  let replayState: unknown
  const blocks = new Map<number, AssistantBlock>()
  for await (const chunk of stream) {
    signal.throwIfAborted()
    if (chunk.type === 'text-delta' && chunk.text) {
      const delta = chunk.text.slice(0, maxReplyChars - text.length)
      text += delta
      if (delta) await onText?.(delta)
    } else if (chunk.type === 'block-end' && chunk.block && chunk.index !== undefined) {
      blocks.set(chunk.index, chunk.block)
    } else if (chunk.type === 'finish') {
      reason = chunk.reason?.kind
      replayState = chunk.replayState
    }
  }
  signal.throwIfAborted()
  if (reason === 'error' || reason === 'aborted') throw new Error('Model call failed')
  const completed = [...blocks.entries()].sort(([a], [b]) => a - b).map(([, block]) => block)
  if (!text) {
    text = completed.filter((block) => block.type === 'text').map((block) => block.text).join('').slice(0, maxReplyChars)
    if (text) await onText?.(text)
  }
  return { text, reason, blocks: completed, replayState }
}

function emptyArguments(value: string): boolean {
  try {
    const parsed: unknown = JSON.parse(value)
    return !!parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Object.keys(parsed).length === 0
  } catch {
    return false
  }
}

