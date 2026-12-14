import { argbCss } from '../utils/lyricColors'

export interface LyricDisplaySettings {
  playedColor: number
  unplayedColor: number
  backgroundColor: number
  shadowColor: number
  shadowEnabled?: boolean
  shadowRadius?: number
  estimatedWordTiming?: boolean
}

// The native defaults assume a dark overlay. Keep explicit colors intact on the player.
export function lyricDisplayStyle(settings?: LyricDisplaySettings, background: 'custom' | 'theme' = 'custom'): Record<string, string> {
  if (!settings) return {}
  const radius = Math.max(0, Math.min(8, settings.shadowRadius ?? 2))
  const themed = background === 'theme'
  const defaultShadow = (settings.shadowColor >>> 0) === 0x99000000 && radius === 2
  return {
    '--lyric-played': themed && (settings.playedColor >>> 0) === 0xff37cf88
      ? 'var(--player-lyric-highlight)' : argbCss(settings.playedColor),
    '--lyric-unplayed': themed && (settings.unplayedColor >>> 0) === 0xffd2d2d2
      ? 'var(--player-lyric-secondary)' : argbCss(settings.unplayedColor),
    '--lyric-background': themed ? 'transparent' : argbCss(settings.backgroundColor),
    '--lyric-shadow': settings.shadowEnabled !== false && radius > 0 && !(themed && defaultShadow)
      ? 'drop-shadow(0 1px ' + radius + 'px ' + argbCss(settings.shadowColor) + ')' : 'none'
  }
}
