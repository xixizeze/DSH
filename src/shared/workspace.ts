import type { AgentTurn } from './contract'

export const WORKSPACE_PATH = '/voice-pet/v1/workspace'
export const KNOWLEDGE_FILE_PATH = '/voice-pet/v1/knowledge-file'
export interface MemoryEntry {
  id: string; text: string; summary: string
  /** explicit=用户自述，observation=话题观察，digest=会话纪要，fact=旧版模型提炼（迁移用） */
  kind: 'explicit' | 'observation' | 'digest' | 'fact'
  pinned: boolean
  createdAt: string; lastUsed: string; evidence: string[]
  quotes?: string[]
}
/** 用户画像的一条特征，独立于会话记忆长期维护。 */
export interface ProfileTrait {
  id: string; text: string; createdAt: string; updatedAt: string
}
export interface SavedTurn extends AgentTurn { id: string; createdAt: string }
export interface ContextUsage {
  limit: number; input: number; output: number; reserve: number; compressedAt?: string
  summary: string; sources: KnowledgeSource[]; estimated: true
  /** 摘要 + 未归档对话的估算占用；压缩后应明显下降。 */
  workingSet?: number
}
export interface KnowledgeSource {
  libraryId: string; fileId: string; name: string; excerpt: string; score: number
}
export interface KnowledgeFile {
  id: string; name: string; modifiedAt: string; hash: string; status: 'ready' | 'error'
  error?: string; chunks: string[]
}
export interface Library {
  id: string; name: string; path: string; managed: boolean; files: KnowledgeFile[]
  scannedAt?: string; error?: string
}
export interface AgentProfile {
  conversationKey?: string
  id: string; name: string; persona: string; libraryIds: string[]; turns: SavedTurn[]
  memories: MemoryEntry[]; excludedEvidence: string[]; summary: string; summaryThrough: number
  windowTokens: number; reserveTokens: number; memoryDays: number
  /** 自动沉淀间隔（分钟）；0 表示关闭。 */
  distillMinutes: number
  /** 已经做过记忆抽取的对话条数；之后新增的对话才需要沉淀。 */
  digestThrough: number
  /** 持续维护的用户画像；与会话记忆分开显示。 */
  profile: ProfileTrait[]
  lastDistilled?: string; usage: ContextUsage
  /** 最近一次沉淀：时间与新增记忆的 id，供界面回显“本次沉淀了哪些条目”。仅在真正新增时更新。 */
  lastDistill?: { at: string; added: string[] }
  /** 最近一次沉淀运行（可能没有新增），用于区分“本次没有新增”和“上次新增了什么”。 */
  lastDistillRun?: { at: string; added: string[] }
}
export interface WorkspaceView {
  activeId: string; agents: { id: string; name: string }[]
  agent: Omit<AgentProfile, 'turns' | 'excludedEvidence'> & { turnCount: number }
  libraries: (Omit<Library, 'files'> & { files: Omit<KnowledgeFile, 'chunks'>[] })[]
  dataRoot: string; libraryRoot: string; indexing: boolean; distilling: boolean
  /** 还有多少轮对话没有被记忆抽取。 */
  pendingDistill: number
  error?: string
}
