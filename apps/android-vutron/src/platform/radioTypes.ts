import type { VutronTrack } from './vutronPlugin'

export type VutronRadioListKind = 'subscribed' | 'recommended' | 'search'
export interface VutronRadio {
  id: number; name: string; description: string; picUrl: string; picLocalUri: string
  creator: { userId?: number; nickname?: string; avatarUrl?: string }
  programCount: number; subscribed: boolean; category: string; price: number
}
export interface VutronRadioProgram {
  id: number; radioId: number; mainSongId: number; name: string; description: string
  coverUrl: string; coverLocalUri: string; duration: number; createTime: number; serialNum: number
  listenerCount: number; canAttemptPlayback: boolean; reason: string; track?: VutronTrack
}
export interface VutronRadioPage { userId: number; offset: number; nextOffset: number; total: number; hasMore: boolean }
export interface VutronRadioList extends VutronRadioPage { radios: VutronRadio[] }
export interface VutronRadioPrograms extends VutronRadioPage { programs: VutronRadioProgram[]; radioId: number; ascending: boolean }
export interface VutronRadioSubscription { userId: number; radioId: number; committed: boolean; refreshFailed?: boolean; radio?: VutronRadio }
