export const COMPANION_PATH = '/voice-pet/v1/companion'
export const intervals = [30, 60, 180, 300] as const
export const categories = ['编程', '阅读', '浏览', '写作', '表格', '演示', '数据分析', '设计', '影音', '文件整理', '其他'] as const
export type Category = typeof categories[number]
export interface CompanionOptions {
  enabled: boolean
  seconds: typeof intervals[number]
  background: boolean
  journal: boolean
  prompts: 'off' | 'gentle' | 'lively'
  share: boolean
  voiceRead: boolean
  voiceExplain: boolean
}
export const defaults: CompanionOptions = {
  enabled: false, seconds: 60, background: false, journal: false,
  prompts: 'gentle', share: false, voiceRead: false, voiceExplain: false,
}
export interface ActivityDay {
  date: string
  seconds: Partial<Record<Category, number>>
}
export interface Activity {
  app: string
  category: Category
  background: string[]
  at: number
  since: number
}
export interface CompanionView {
  owner: string
  options: CompanionOptions
  status: 'off' | 'paused' | 'waiting' | 'active' | 'idle' | 'blocked' | 'error'
  last?: Activity
  days: ActivityDay[]
  today: string
  tip?: { at: number; text: string }
  error?: string
  scene?: { goal?: string; until?: number; recent: { category: Category; at: number }[] }
  screen?: { at: number; app: string; text: string; id: string; question?: string }
  answer?: string
}
