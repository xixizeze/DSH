import { frames } from '../../assets/xiaolan/manifest.json'

export const XIAOLAN_POSES: Record<string, string> = Object.fromEntries(
  Object.entries(frames).map(([id, frame]) => [id, frame.label]),
)

export const PET_PATH = '/voice-pet/v1/desktop-pet'
export const PET_IDS = ['cat', 'penguin', 'deepseek'] as const
export type PetId = typeof PET_IDS[number]
export const PET_NAMES: Record<PetId, string> = { cat: '耄耋', penguin: '咕咕嘎嘎', deepseek: '小澜' }
export const PET_IDLE_MODES = { keep: '保持原样', nap: '打个盹', play: '玩接星星', auto: '随性玩耍或打盹' }
export const PET_IDLE_MINUTES = [1, 3, 5, 10, 15]

export interface PetOverview {
  chatVersion: string
  chatBusy: boolean
  selected: PetId
  pets: Record<PetId, PetView>
}

export interface PetView {
  sharedChat: boolean
  enabled: boolean
  running: boolean
  size: number
  topmost: boolean
  calm: boolean
  reminders: boolean
  sleeping: boolean
  idleMode: keyof typeof PET_IDLE_MODES
  idleMinutes: number
  focusSeconds: number
  model: string
  error?: string
}
