import { computed, ref, watch } from 'vue'
import { Capacitor } from '@capacitor/core'
import { vutronPlugin } from './vutronPlugin'
import originalStyles from '../../../../src/renderer/assets/css/global.scss?raw'

// Reuse desktop tokens, excluding Electron layout rules such as min-width:768px.
const originalThemeBlocks = originalStyles.match(/:root,\s*\[data-theme='light'\]\s*\{[^}]*\}|\[data-theme='dark'\]\s*\{[^}]*\}/g)
if (!originalThemeBlocks || originalThemeBlocks.length !== 2) throw new Error('原版主题变量未找到，请检查 global.scss')
const themeStyle = document.createElement('style')
themeStyle.dataset.vutronOriginalTheme = 'true'
themeStyle.textContent = originalThemeBlocks.join('\n')
document.head.append(themeStyle)

// Exact presets from src/renderer/store/settings.ts; cyan matches the user's desktop.
export const accentPresets = [
  { name: 'blue', label: '蓝色', color: '#335eea' },
  { name: 'purple', label: '紫色', color: '#8854d0' },
  { name: 'orange', label: '橙色', color: '#ea8833' },
  { name: 'cyan', label: '青色', color: '#1db9b5' }
] as const
export type Appearance = 'auto' | 'light' | 'dark'
const storedAppearance = localStorage.getItem('vutron:appearance')
const storedAccent = localStorage.getItem('vutron:accent')
export const appearance = ref<Appearance>(storedAppearance === 'light' || storedAppearance === 'dark' ? storedAppearance : 'auto')
export const accent = ref(storedAccent && /^#[0-9a-f]{6}$/i.test(storedAccent) ? storedAccent : '#1db9b5')
const media = window.matchMedia('(prefers-color-scheme: dark)')
const systemDark = ref(media.matches)
media.addEventListener('change', event => { systemDark.value = event.matches })
export const resolvedAppearance = computed(() => appearance.value === 'auto' ? systemDark.value ? 'dark' : 'light' : appearance.value)
// Android 15 makes the status bar transparent. Keep its icons and the native
// inset background in step with the actual theme, including restored settings.
watch(resolvedAppearance, value => {
  if (!Capacitor.isNativePlatform()) return
  void vutronPlugin.setSystemAppearance({ dark: value === 'dark' }).catch(error => {
    console.warn('Unable to synchronize Android system bar appearance', error)
  })
}, { immediate: true })
function luminance(rgb: number[]) {
  const [r, g, b] = rgb.map(value => {
    const channel = value / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

// Keep the chosen swatch intact. A switch or slider needs at least 3:1 against
// both the surrounding neutral panel and the moving thumb, even with neon colors.
function controlAccent(rgb: number[], dark: boolean) {
  const target = dark ? 255 : 0
  for (let step = 0; step < 32; step++) {
    const tone = rgb.map(value => Math.round(value + (target - value) * step / 32))
    const lightness = luminance(tone)
    if (dark ? lightness >= 0.2 : lightness <= 0.23) return 'rgb(' + tone.join(' ') + ')'
  }
  return dark ? '#fff' : '#000'
}

watch([appearance, accent, resolvedAppearance], () => {
  const root = document.documentElement
  root.dataset.theme = resolvedAppearance.value
  root.style.colorScheme = resolvedAppearance.value
  root.style.setProperty('--color-primary', accent.value)
  const rgb = [1, 3, 5].map(start => parseInt(accent.value.slice(start, start + 2), 16))
  root.style.setProperty('--on-accent', luminance(rgb) > 0.179 ? '#000' : '#fff')
  root.style.setProperty('--control-accent', controlAccent(rgb, resolvedAppearance.value === 'dark'))
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', resolvedAppearance.value === 'dark' ? '#222222' : '#ffffff')
  if (localStorage.getItem('vutron:appearance') !== appearance.value) localStorage.setItem('vutron:appearance', appearance.value)
  if (localStorage.getItem('vutron:accent') !== accent.value) localStorage.setItem('vutron:accent', accent.value)
}, { immediate: true })
