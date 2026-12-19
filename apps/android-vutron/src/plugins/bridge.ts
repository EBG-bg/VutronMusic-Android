import { vutronPlugin } from '../platform/vutronPlugin'
import type { VutronMusicPlugin } from '../platform/vutronPlugin'

type RequiredPluginMethods = Pick<VutronMusicPlugin,
  'listMusicPlugins' | 'importMusicPlugin' | 'manageMusicPlugin' | 'callMusicPlugin'>
type OptionalPluginMethods = Partial<Pick<VutronMusicPlugin,
  'cancelLibraryRead' | 'renderMusicPluginQr' | 'pickPlaylistCover' | 'setMusicPluginPlaylistCover'
  | 'resolveMusicPluginArtwork' | 'resolveMusicPluginMedia' | 'playMusicPlugin'
  | 'getMusicPluginPlaylistProgress' | 'queueMusicPlugin'>>

export type MusicPluginBridge = RequiredPluginMethods & OptionalPluginMethods
export const musicPluginBridge: MusicPluginBridge = vutronPlugin
