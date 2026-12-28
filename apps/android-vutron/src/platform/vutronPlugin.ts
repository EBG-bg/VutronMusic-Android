import { registerPlugin, type Plugin } from '@capacitor/core'
import type { ProcessExitDiagnosticsPayload } from './processExitDiagnostics'
import type { VutronCommentTarget, VutronCommentQuery, VutronCommentPage } from './commentTypes'
import type {
  MusicPlugin, MusicPluginCatalog, PluginContext, PluginItem, PluginPlayback,
  PluginPlaylistProgress, PluginResult, PluginSourceCandidate, PlaylistCoverChange,
} from '../plugins/protocol'
import type { VutronMixedPlaylist, VutronMixedPlaylistPage, VutronMixedMutation, VutronMixedMutationResult } from './mixedPlaylistTypes'
import type { VutronRadio, VutronRadioProgram, VutronRadioList, VutronRadioListKind, VutronRadioPrograms, VutronRadioSubscription } from './radioTypes'

export interface VutronProfile { userId: number; nickname: string; avatarUrl?: string; isVip?: boolean }
export interface VutronPlaylist { picUrl?: string; picLocalUri?: string; createTime?: number; id: number; name: string; coverImgUrl?: string; coverLocalUri?: string; coverLoadError?: string; trackCount?: number; copywriter?: string; creatorUserId?: number; subscribed?: boolean; privacy?: number; description?: string; tags?: string[]; specialType?: number; offlineSnapshot?: boolean; offlineReason?: 'system' | 'unreachable' | 'request'; cacheOwnerId?: number; tracksIncomplete?: boolean; tracksLoadError?: string; pluginCacheKey?: string; pluginId?: string; pluginAccountScope?: string; cacheProviderName?: string }
export interface VutronPlaylistProgress { trackId?: number; position?: number; duration?: number; cueTrackNo?: number; updatedAt?: number; localEntryKey?: string; mixedEntryId?: string }
export interface VutronPlaylistTracksResult { tracks: VutronTrack[]; playlist?: VutronPlaylist; cached?: boolean; reused?: boolean; cacheSaved?: boolean; cacheSkipped?: boolean; incomplete?: boolean; message?: string }
export interface VutronPlaylistTracksProgress { requestToken: string; userId: number; playlistId: number; offset: number; total: number; tracks: VutronTrack[]; playlist?: VutronPlaylist }
export interface VutronNetworkState { enabled: boolean; manual?: boolean; connected?: boolean; reason?: 'system' | 'unreachable' | null }
export interface VutronOnlineLibrary { userId: number; playlists?: VutronPlaylist[]; likedIds?: number[]; playlist?: VutronPlaylist; tracks?: VutronTrack[]; committed?: boolean; refreshFailed?: boolean; deletedPlaylistId?: number; createdPlaylistId?: number; message?: string }
export interface VutronNeteaseMutation { action: 'like' | 'create' | 'edit' | 'delete' | 'add' | 'remove' | 'reorder'; playlistId?: number; trackId?: number; trackIds?: number[]; liked?: boolean; name?: string; description?: string; tags?: string[]; privacy?: number; refreshPlaylistId?: number }
export interface VutronLocalCollection { createTime?: number; id: string; name: string; trackCount: number; uri?: string; isLocalBundle?: boolean; permissionGranted?: boolean }
export interface VutronLocalLibrary { folders: VutronLocalCollection[]; playlists: VutronLocalCollection[]; excludedTrackCount?: number }
export interface VutronRemovedLocalTrack { id: string; name: string; artists: string[]; album: string; removedAt: number }
export interface VutronLibraryTask { kind: string; running: boolean; cancelled?: boolean; cancellable?: boolean; done: number; total: number }
export interface VutronLocalImportResult { cancelled?: boolean; playlist?: VutronLocalCollection; needsMode?: boolean; importToken?: string; audioCount?: number; canMatchOnline?: boolean; matched?: number; total?: number; failed?: number; matchingCancelled?: boolean; matchingPaused?: boolean; matchingFailed?: boolean }
export interface VutronTrack {
  /** Radio/program IDs are metadata; id remains the actual NetEase mainSong audio ID. */
  radioId?: number
  radioProgramId?: number
  mixedPlaylistId?: string
  mixedEntryId?: string
  mixedSourceKind?: 'netease' | 'local' | 'plugin'
  mixedAvailability?: 'available' | 'missing_local' | 'source_unavailable' | 'account_changed' | 'needs_relink' | 'cached_only'
  pluginId?: string
  pluginTrackId?: string
  pluginAccountScope?: string
  pluginSourceMethod?: string
  pluginPlaylistContext?: Record<string, unknown>
  pluginPlaylistOwner?: string
  pluginSourceContext?: Record<string, unknown>
  pluginTrack?: PluginItem
  cached?: boolean
  missingLocal?: boolean
  onlineOnly?: boolean
  offlineOnly?: boolean
  source?: string
  localEntryKey?: string
  localKey?: string
  localFolderId?: string
  localPlaylistId?: string
  localFileName?: string
  cueUri?: string
  cueTrackNo?: number
  cueOffsetMs?: number
  cueDurationMs?: number
  cueTitle?: string
  cuePerformer?: string
  cueAlbum?: string
  cueWarning?: string
  id: number
  name: string
  duration?: number
  picUrl?: string
  picLocalUri?: string
  artists?: string[]
  artistIds?: number[]
  guestCatalog?: boolean
  album?: string
  albumId?: number
  localUri?: string
  localPath?: string
  neteaseId?: number
  manualLocalAudio?: boolean
  matchedLocalAudio?: boolean
  originalLocalKey?: string
  trackVolumeKey?: string
  playlistVolumeKey?: string
  playlistVolumeName?: string
  playlistOrderScope?: string
  playlistOrderKey?: string
}
export interface VutronTrackSourceMatch {
  source: string; name: string; album: string; artists: string[]; duration: number
  identityRank: number; bitrate: number; audioType: string; lossless: boolean
}
export interface VutronBanner { id: number; picUrl?: string; picLocalUri?: string; type?: string; typeTitle?: string; url?: string; sourceId?: number }
export interface VutronArtist { id: number; name: string; picUrl?: string }
export interface VutronAlbum { id: number; name: string; picUrl?: string; artists?: VutronArtist[] }
export interface VutronHomeData {
  cached?: boolean
  banners: VutronBanner[]
  playlists: VutronPlaylist[]
  artists: VutronArtist[]
  albums: VutronAlbum[]
  charts: VutronPlaylist[]
  dailyTracks: VutronTrack[]
}
export type VutronSearchCategory = 'tracks' | 'albums' | 'artists' | 'playlists' | 'mvs'
export interface VutronMv { id: number; name: string; picUrl?: string; artists?: VutronArtist[] }
export type VutronSearchEntity = VutronArtist | VutronAlbum | VutronMv
export type VutronSearchItem = VutronTrack | VutronPlaylist | VutronSearchEntity
export interface VutronSearchResult { items: VutronSearchItem[]; count: number; page: number; nextPage: number }
export interface VutronLocalTrack extends VutronTrack {
  localUri: string
  source?: 'local' | 'cache'
  cached?: boolean
  bytes?: number
}
export interface VutronCacheStatus {
  /** A full response from a bridge that also supports policy-only polls. Older bridges omit this field. */
  policyOnly?: false
  capacityMb: number
  usedBytes: number
  trackCount: number
  libraryBytes?: number
  artworkCapacityMb?: number
  artworkBytes?: number
  artworkFull?: boolean
  libraryAutoCache?: boolean
  enabled?: boolean
  queued?: number
  downloading?: boolean
  downloadedBytes?: number
  downloadTotalBytes?: number
  error?: string
}
export interface VutronCachePolicy {
  policyOnly: true
  libraryAutoCache: boolean
  artworkFull: boolean
}
export interface VutronLyricPayload {
  lrc?: string
  tlyric?: string
  yrc?: string
  ytlrc?: string
}
export interface VutronLyricOverlaySettings {
  enabled: boolean
  locked: boolean
  translation: boolean
  nextLine: boolean
  wifiValidation: boolean
  estimatedWordTiming: boolean
  fontSize: number
  playedColor: number
  unplayedColor: number
  backgroundColor: number
  shadowColor: number
  shadowEnabled: boolean
  reducedMotion?: boolean
  /** Explicit preference wins over reducedMotion; system also uses the resolved accessibility flag. */
  motionPreference?: 'full' | 'system' | 'reduced'
  shadowRadius: number
  touchPassthroughPriority: boolean
  /** Android 16+ lyric notifications. Older bridges omit the capability flag. */
  liveLyricsSupported?: boolean
  liveLyrics?: boolean
  permissionGranted?: boolean
  currentLyricOffsetMs?: number
  temporaryHidden?: boolean
  temporaryHiddenRemainingMs?: number
}
export interface VutronPlaybackState {
  /** A matching revision permits the host to omit an unchanged track on the next poll. */
  trackRevision?: string
  abLoop?: VutronAbLoopState
  abLoopEnabled?: boolean
  loading?: boolean
  tuningApplied?: boolean
  rate?: number
  pitch?: number
  tuningWarning?: string
  playing: boolean
  buffering?: boolean
  trackId: number
  title: string
  artist: string
  duration: number
  position: number
  error: string
  errorCode?: string
  errorDetail?: string
  track?: VutronTrack
  quality?: string
  trackVolumePercent?: number
  playlistVolumePercent?: number
  queueIndex?: number
  queueToken?: string
  queueCount?: number
  mode?: number
  upNextCount?: number
}
export interface VutronPlaybackTuning { speed: number; pitch: number; prefetchWifi: boolean; actualSpeed: number; actualPitch: number; warning: string }
export interface VutronQueue { tracks: VutronTrack[]; index: number; upNext: VutronTrack[]; mode: number; queueToken?: string; undoToken?: string }
export type VutronSleepTimerMode = 'duration' | 'track' | 'count'
export interface VutronSleepTimerState {
  remainingMs: number
  deadlineMs?: number
  active?: boolean
  mode?: VutronSleepTimerMode
  waiting?: boolean
  afterDeadline?: 'pause' | 'track' | 'playlist'
  remainingTracks?: number
  fadeSeconds?: number
}
export interface VutronSleepTimerOptions { afterDeadline?: 'pause' | 'track' | 'playlist'; mode?: VutronSleepTimerMode; durationMs?: number; trackCount?: number; fadeSeconds?: number }
export interface VutronAbLoopState { trackKey: string; trackId: number; startMs: number; endMs: number; enabled: boolean; minSpanMs: number; durationMs: number; positionMs?: number }

export interface VutronAppUpdateState {
  stateSession?: string
  stateRevision?: number
  currentChannel?: VutronReleaseChannel
  selectedChannel?: VutronReleaseChannel
  targetChannel?: VutronReleaseChannel | ''
  updateAvailable?: boolean
  operation?: 'update' | 'returnToStable'
  targetVersionCode?: number
  deliveryMode?: 'unknown' | 'inPlace' | 'reinstallRequired'
  compatibilityReason?: '' | 'LOWER_OR_EQUAL_VERSION_CODE' | 'DATA_COMPATIBILITY_UNKNOWN'
  dataSchema?: number
  acknowledgementToken?: string
  acknowledgementRequired?: boolean
  warningCodes?: string[]
  canInstallTarget?: boolean
  canExportInstaller?: boolean
  currentVersion: string
  comparisonVersion?: string
  installAllowed?: boolean
  autoCheckPaused?: boolean
  currentVersionCode: number
  autoCheck: boolean
  status: 'idle' | 'checking' | 'available' | 'upToDate' | 'noRelease' | 'downloading' | 'ready' | 'error' | 'permissionRequired'
  latestVersion?: string
  releaseUrl: string
  notes?: string
  progress: number
  downloadedBytes: number
  totalBytes: number
  error: string
  checkedAt: number
  retryAt?: number
  stableHint?: string
  canInstall: boolean
}

export type VutronReleaseChannel = 'stable' | 'preview'

export interface VutronMusicPlugin extends Plugin {
  getNeteaseRadios?(options: { userId: number; kind?: VutronRadioListKind; keywords?: string; offset?: number; limit?: number; requestToken?: string }): Promise<VutronRadioList>
  getNeteaseRadioDetail?(options: { userId: number; radioId: number; requestToken?: string }): Promise<{ userId: number; radio: VutronRadio }>
  getNeteaseRadioPrograms?(options: { userId: number; radioId: number; offset?: number; limit?: number; ascending?: boolean; requestToken?: string }): Promise<VutronRadioPrograms>
  getNeteaseRadioProgram?(options: { userId: number; programId: number; requestToken?: string }): Promise<{ userId: number; program: VutronRadioProgram }>
  setNeteaseRadioSubscription?(options: { userId: number; radioId: number; subscribed: boolean }): Promise<VutronRadioSubscription>
  getMixedPlaylists?(): Promise<{ playlists: VutronMixedPlaylist[] }>
  getProcessExitDiagnostics?(options?: { limit?: number }): Promise<ProcessExitDiagnosticsPayload>
  getMixedPlaylistTracks?(options: { playlistId: string; offset?: number; limit?: number; expectedRevision?: number }): Promise<VutronMixedPlaylistPage>
  manageMixedPlaylist?(options: VutronMixedMutation): Promise<VutronMixedMutationResult>
  playMixedPlaylist?(options: { playlistId: string; expectedRevision: number; entryId: string; position?: number }): Promise<void>
  listMusicPlugins(): Promise<{ plugins: MusicPlugin[]; catalog?: MusicPluginCatalog[] }>
  importMusicPlugin(): Promise<{ cancelled?: boolean; plugin?: MusicPlugin; plugins?: MusicPlugin[]; catalog?: MusicPluginCatalog[] }>
  manageMusicPlugin(options: {
    action: 'install' | 'enable' | 'disable' | 'reset' | 'remove' | 'instance' | 'logs' | 'configure'
      | 'sourceLink' | 'sourcePriorities' | 'setSourcePriorities' | 'sourceCandidates'
    id?: string; name?: string; enabled?: boolean; baseUrl?: string
    fromPluginId?: string; fromTrack?: PluginPlayback['track']; fromAccountScope?: string
    toPluginId?: string; toTrack?: PluginPlayback['track']; toAccountScope?: string; matched?: number
    lyric?: string[]; comment?: string[]; pluginId?: string; accountScope?: string
    track?: PluginPlayback['track']; kind?: 'lyric' | 'comment'
  }): Promise<{
    plugin?: MusicPlugin; plugins?: MusicPlugin[]; catalog?: MusicPluginCatalog[]; logs?: string[] | string
    candidates?: PluginSourceCandidate[]; lyric?: string[]; comment?: string[]; [key: string]: unknown
  }>
  callMusicPlugin(options: { pluginId: string; accountScope?: string; method: string; params: PluginContext; requestToken?: string }): Promise<PluginResult>
  renderMusicPluginQr?(options: { url: string }): Promise<{ imageData: string }>
  setMusicPluginPlaylistCover?(options: { pluginId: string; accountScope: string; playlistId: string; cover: string }): Promise<{ changed: boolean; cover: string; customCover: boolean }>
  resolveMusicPluginArtwork?(options: { pluginId: string; accountScope?: string; uri: string; sourceContext: PluginContext; size?: number }): Promise<{ uri: string }>
  resolveMusicPluginMedia?(options: { pluginId: string; uri: string; sourceContext: PluginContext }): Promise<{ uri: string }>
  playMusicPlugin(options: PluginPlayback & { index?: number; position?: number }): Promise<{ track: VutronTrack }>
  getMusicPluginPlaylistProgress(options: { pluginId: string; accountScope?: string; playlistKey: string }): Promise<PluginPlaylistProgress>
  queueMusicPlugin(options: { pluginId: string; accountScope?: string; track?: PluginPlayback['track']; tracks?: PluginPlayback['track'][]; action: 'next' | 'append' }): Promise<VutronQueue>
  setSystemAppearance(options: { dark: boolean }): Promise<void>
  getNeteaseListenSync(options: { userId: number }): Promise<{ enabled: boolean }>
  setNeteaseListenSync(options: { userId: number; enabled: boolean }): Promise<{ enabled: boolean }>
  getPlaybackTuning(): Promise<VutronPlaybackTuning>
  updatePlaybackTuning(options: Partial<Pick<VutronPlaybackTuning, 'speed' | 'pitch' | 'prefetchWifi'>>): Promise<VutronPlaybackTuning>
  getComments(options: VutronCommentQuery): Promise<VutronCommentPage>
  getCommentReplies(options: VutronCommentTarget & { parentId: string; cursor: string }): Promise<VutronCommentPage>
  manageComment(options: VutronCommentTarget & { action: 'like' | 'add' | 'reply' | 'delete'; commentId?: string; liked?: boolean; content?: string }): Promise<{ committed: boolean }>
  getAppUpdateState(): Promise<VutronAppUpdateState>
  setAutoCheckUpdates(options: { enabled: boolean }): Promise<VutronAppUpdateState>
  setAppUpdateChannel?(options: { channel: VutronReleaseChannel }): Promise<VutronAppUpdateState>
  acknowledgeAppUpdate?(options: { token: string }): Promise<VutronAppUpdateState>
  exportAppUpdateInstaller?(): Promise<{ cancelled?: boolean; exported: boolean; state?: VutronAppUpdateState }>
  checkAppUpdate(options: { manual: boolean }): Promise<VutronAppUpdateState>
  downloadAppUpdate(): Promise<VutronAppUpdateState>
  installAppUpdate(): Promise<VutronAppUpdateState>
  getLocalOnly(): Promise<VutronNetworkState>
  retryConnectivity?(): Promise<VutronNetworkState>
  setLocalOnly(options: { enabled: boolean; manual?: boolean }): Promise<VutronNetworkState>
  getSession(options?: { refresh?: boolean }): Promise<{ loggedIn: boolean; profile?: VutronProfile; sessionSaved?: boolean; restorePending?: boolean }>
  loginWithCookie(options: { cookie: string }): Promise<{ profile: VutronProfile }>
  createQrLogin?(): Promise<{ key: string; url: string; imageData: string }>
  checkQrLogin?(options: { key: string }): Promise<{ code: number; message?: string; loggedIn?: boolean; profile?: VutronProfile }>
  cancelQrLogin?(options: { key: string }): Promise<void>
  logout(): Promise<void>
  getPlaylists(options: { userId: number }): Promise<{ playlists: VutronPlaylist[]; cached?: boolean }>
  getPlaylistTracks(options: { playlistId: number; playlist?: VutronPlaylist; userId?: number; requestToken?: string; cacheOnly?: boolean; forceRefresh?: boolean }): Promise<VutronPlaylistTracksResult>
  cancelLibraryRead?(options: { requestToken: string }): Promise<{ cancelled: boolean }>
  getLikedTrackIds?(): Promise<{ userId: number; likedIds: number[] }>
  getOnlineLibrary?(options: { playlistId?: number }): Promise<VutronOnlineLibrary>
  manageNeteaseLibrary?(options: VutronNeteaseMutation): Promise<VutronOnlineLibrary>
  getCachedPlaylists?(): Promise<{ playlists: VutronPlaylist[] }>
  getCachedPlaylistTracks?(options: { playlistId: number; pluginCacheKey?: string }): Promise<{ tracks: VutronTrack[] }>
  deleteCachedPlaylist?(options: { playlistId: number; userId?: number; pluginCacheKey?: string }): Promise<{ removed: boolean }>
  cachePluginPlaylist?(options: { pluginId: string; accountScope: string; playlist: Pick<PluginItem, 'id' | 'name' | 'picUrl' | 'sourceContext' | 'trackCount'> }): Promise<{ count: number; cancelled?: boolean }>
  getLocalLibrary?(): Promise<VutronLocalLibrary>
  saveDesktopExporter?(): Promise<{ saved: boolean }>
  importLocalPlaylist?(): Promise<VutronLocalImportResult>
  completeLocalPlaylistImport?(options: { importToken: string; matchOnline: boolean }): Promise<VutronLocalImportResult>
  discardLocalPlaylistImport?(options: { importToken: string }): Promise<void>
  getLocalPlaylistTracks?(options: { playlistId: string }): Promise<{ tracks: VutronTrack[] }>
  getLocalFolderTracks?(options: { folderId: string }): Promise<{ tracks: VutronTrack[] }>
  cachePlaylist?(options: { playlistId: number }): Promise<{ count?: number; cancelled?: boolean }>
  cacheAllPlaylists?(): Promise<{ cachedPlaylists: number; cachedTracks: number; failedPlaylists: number; pendingCovers?: number; cancelled?: boolean }>
  getHomeData?(): Promise<VutronHomeData>
  searchSuggestions?(options: { keywords: string; requestToken?: string }): Promise<{ suggestions: string[] }>
  search?(options: { category: VutronSearchCategory; keywords: string; page: number; requestToken?: string }): Promise<VutronSearchResult>
  getEntityTracks?(options: { category: 'albums' | 'artists'; id: number; requestToken?: string }): Promise<{ tracks: VutronTrack[]; picUrl?: string }>
  openMv?(options: { id: number }): Promise<void>
  play(options: { track: VutronTrack; queue?: VutronTrack[]; index?: number; position?: number }): Promise<void>
  getPlaylistProgress?(options: { scope: string; playlistKey: string }): Promise<VutronPlaylistProgress>
  next(): Promise<void>
  previous(): Promise<void>
  getPlaybackQueue?(options?: { resolveArtwork?: boolean }): Promise<VutronQueue>
  addToPlayNext?(options: { track?: VutronTrack; tracks?: VutronTrack[] }): Promise<VutronQueue>
  appendToPlaybackQueue?(options: { track?: VutronTrack; tracks?: VutronTrack[] }): Promise<VutronQueue>
  playQueueIndex?(options: { index: number; upNext?: boolean }): Promise<VutronQueue>
  removeQueueTrack?(options: { index: number; upNext?: boolean }): Promise<VutronQueue>
  clearPlayNext?(): Promise<VutronQueue>
  undoPlaybackQueue?(options: { undoToken: string }): Promise<VutronQueue>
  exportUserBackup?(options: { frontend: Record<string, string>; orders: Record<string, unknown>; includePrivacy?: boolean; includeCache?: boolean; language: string }): Promise<{ cancelled?: boolean; collectionCount?: number; mixedCollectionCount?: number; cacheItems?: number }>
  inspectUserBackup?(options?: Record<string, never>): Promise<{ cancelled?: boolean; requestId?: string; archive?: boolean; collectionCount?: number; mixedCollectionCount?: number; trackCount?: number; cacheItems?: number; audioItems?: number; cacheRequiredBytes?: number; cacheAvailableBytes?: number; hasAccounts?: boolean }>
  cancelUserBackupImport?(options: { requestId: string }): Promise<void>
  completeUserBackupImport?(options: { requestId: string; includePrivacy: boolean; includeCache?: boolean; language: string }): Promise<{ cancelled?: boolean; frontend?: Record<string, string>; orders?: Record<string, unknown>; collectionCount?: number; collectionSkipped?: number; mixedCollectionCount?: number; mixedCollectionSkipped?: number; cacheItems?: number; cacheSkipped?: number; cacheIncomplete?: boolean; neteaseRestored?: boolean; pluginAccountsRestored?: number; pluginAccountsSkipped?: number; pluginPlaylistCoversRestored?: PlaylistCoverChange[] }>
  reorderLocalPlaybackQueue?(options: { collectionId: string; keys: string[] }): Promise<VutronQueue>
  pause(): Promise<void>
  resume(): Promise<void>
  stop(): Promise<void>
  restorePlayback(): Promise<{ restored: boolean }>
  getPlaybackState(options?: { knownTrackRevision: string }): Promise<VutronPlaybackState>
  seek?(options: { position: number }): Promise<void>
  getLyrics?(options: { trackId: number }): Promise<VutronLyricPayload>
  pickMusicFolder?(): Promise<{ uri?: string; name?: string }>
  pickPlaylistCover?(): Promise<{ cancelled?: boolean; dataUri?: string }>
  scanLocalMusic?(options?: { folderId?: string }): Promise<{ tracks: VutronLocalTrack[]; cancelled?: boolean; complete?: boolean; warnings?: { folderId: string; message: string }[] }>
  getLocalMusicIndex?(): Promise<{ tracks: VutronLocalTrack[]; indexed: boolean; updatedAt: number; incomplete?: boolean; retryAfter?: number }>
  setPlaybackMode?(options: { mode: number }): Promise<{ mode: number }>
  getCacheStatus?(options: { policyOnly: true }): Promise<VutronCachePolicy | VutronCacheStatus>
  getCacheStatus?(): Promise<VutronCacheStatus>
  getArtwork?(options: { url: string; localUri?: string; size?: number }): Promise<{ uri: string }>
  setCacheCapacity?(options: { capacityMb: number }): Promise<VutronCacheStatus>
  setCacheEnabled?(options: { enabled: boolean }): Promise<VutronCacheStatus>
  setLibraryAutoCache?(options: { enabled: boolean }): Promise<VutronCacheStatus>
  setArtworkCacheCapacity?(options: { capacityMb: number }): Promise<VutronCacheStatus>
  cacheTrack?(options: { track: VutronTrack }): Promise<{ cached: boolean }>
  getCachedTracks?(): Promise<{ tracks: VutronLocalTrack[] }>
  clearCache?(): Promise<void>
  deleteCachedTrack?(options: { trackId: number }): Promise<{ removed: boolean; inUse?: boolean }>
  deleteCachedTracks?(options: { trackIds: number[] }): Promise<{ removed: number; skipped: number; failed: number }>
  manageLocalLibrary?(options: { action: 'removeTrack' | 'removeTracks' | 'deletePlaylist' | 'forgetFolder' | 'restoreRemoved' | 'restoreTrack' | 'restoreRemoval'; track?: VutronTrack; tracks?: VutronTrack[]; collectionId?: string; recordId?: string; stopCurrent?: boolean }): Promise<{ changed: boolean; requiresStop?: boolean; undoToken?: string; removedCount?: number }>
  getRemovedLocalTracks?(options?: { offset?: number; limit?: number }): Promise<{ records: VutronRemovedLocalTrack[]; total?: number }>
  cancelLibraryTask?(): Promise<VutronLibraryTask>
  getLibraryTaskState?(): Promise<VutronLibraryTask>
  getLyricOverlaySettings?(): Promise<VutronLyricOverlaySettings>
  updateLyricOverlaySettings?(options: { settings: Partial<VutronLyricOverlaySettings> }): Promise<VutronLyricOverlaySettings>
  setLyricOverlayEnabled?(options: { enabled: boolean }): Promise<VutronLyricOverlaySettings>
  showLyricOverlay?(): Promise<VutronLyricOverlaySettings>
  hideLyricOverlay?(): Promise<VutronLyricOverlaySettings>
  temporaryHideLyricOverlay?(options: { durationMs: number }): Promise<VutronLyricOverlaySettings>
  restoreLyricOverlay?(): Promise<VutronLyricOverlaySettings>
  setLyricOffset?(options: { trackId: number; offsetMs: number; track?: VutronTrack }): Promise<void>
  getSleepTimer?(): Promise<VutronSleepTimerState>
  setSleepTimer?(options: VutronSleepTimerOptions): Promise<VutronSleepTimerState>
  clearSleepTimer?(): Promise<VutronSleepTimerState>
  getAbLoop?(): Promise<VutronAbLoopState>
  setAbLoop?(options: { action?: 'set' | 'clear'; expectedTrackKey: string; startMs?: number; endMs?: number; enabled?: boolean }): Promise<VutronAbLoopState>
  getSourceSettings(): Promise<{ autoMatch: boolean }>
  updateSourceSettings(options: { autoMatch: boolean }): Promise<{ autoMatch: boolean }>
  localAudioChoice?(options: {track: VutronTrack; target?: string; localKey?: string}): Promise<{ target: string; localKey: string }>
  getTrackSourceMatches(options: { trackId: number }): Promise<{ matches: VutronTrackSourceMatch[]; override: string }>
  setTrackSourceOverride(options: { trackId: number; source: string }): Promise<{ changed: boolean; source: string }>
  getVolumeSettings(options?: { track?: VutronTrack; playlistKey?: string }): Promise<{ trackPercent: number; playlistPercent: number }>
  setTrackVolume(options: { percent: number; track?: VutronTrack }): Promise<{ trackPercent: number; playlistPercent: number }>
  setPlaylistVolume(options: { playlistKey: string; percent: number }): Promise<{ trackPercent: number; playlistPercent: number }>
}

export const vutronPlugin = registerPlugin<VutronMusicPlugin>('VutronMusic')
