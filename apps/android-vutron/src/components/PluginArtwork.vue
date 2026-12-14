<script setup lang="ts">
import { computed, inject, onMounted, onUnmounted, ref, watch } from 'vue'
import CoverImage from './CoverImage.vue'
import { musicPluginBridge } from '../plugins/bridge'
import type { PluginContext } from '../plugins/protocol'
import { ensureMusicPluginsLoaded, getCachedMusicPlugins, onMusicSourcesChanged } from '../plugins/useMusicSources'
import { canDisplayLocalPluginArtwork } from '../platform/playlistCoverDraft'
import { extractErrorCode } from '../platform/featureErrors'
import { observeArtworkVisibility } from '../composables/artworkVisibility'
import { navigationPreviewKey } from '../composables/navigationPreview'
import { artworkPixelEdge } from '@vutronmusic/core/artwork'

const props = withDefaults(defineProps<{
  pluginId: string
  accountScope?: string
  uri?: string
  sourceContext?: PluginContext
  eager?: boolean
  size?: 'auto' | 'small' | 'large'
}>(), { uri: '', sourceContext: () => ({}), size: 'auto' })
const emit = defineEmits<{ unavailable: [uri: string] }>()
const preview = inject(navigationPreviewKey, false)
const root = ref<HTMLElement>(), resolved = ref(''), visible = ref(false)
const localArtwork = computed(() => /^(file:|content:|data:image\/)/i.test(props.uri))
const previewSrc = computed(() => {
  if (!props.uri) return ''
  if (localArtwork.value && props.accountScope) {
    return canDisplayLocalPluginArtwork(props.pluginId, props.accountScope, getCachedMusicPlugins()) ? props.uri : ''
  }
  return props.uri
})
let stopObserving: (() => void) | undefined, stopSources: (() => void) | undefined, generation = 0, alive = true
async function load(reset = true) {
  const token = ++generation
  if (reset) resolved.value = ''
  if (!visible.value || !props.uri) return
  try {
    if (localArtwork.value) {
      if (props.accountScope) {
        const plugins = getCachedMusicPlugins() ?? await ensureMusicPluginsLoaded()
        if (!alive || token !== generation) return
        if (!canDisplayLocalPluginArtwork(props.pluginId, props.accountScope, plugins)) {
          resolved.value = ''
          return
        }
      }
      if (alive && token === generation) resolved.value = props.uri
      return
    }
    const size = props.size === 'large' ? 512 : artworkPixelEdge(root.value?.clientWidth || (props.size === 'small' ? 48 : 160), window.devicePixelRatio)
    if (!musicPluginBridge.resolveMusicPluginArtwork) return
    const response = await musicPluginBridge.resolveMusicPluginArtwork({
      pluginId: props.pluginId,
      accountScope: props.accountScope,
      uri: props.uri,
      sourceContext: props.sourceContext,
      size,
    })
    if (alive && token === generation) {
      resolved.value = response.uri
      if (!response.uri) emit('unavailable', props.uri)
    }
  } catch (cause) {
    if (!alive || token !== generation) return
    resolved.value = ''
    if (!localArtwork.value) emit('unavailable', props.uri)
    const code = extractErrorCode(cause)
    console.warn('Plugin artwork unavailable', code && !/^(data:|file:|content:|https?:)/i.test(code) ? code : 'ARTWORK_UNAVAILABLE')
  }
}
if (!preview) {
  watch(() => [props.pluginId, props.accountScope, props.uri, props.sourceContext, visible.value], () => { void load() })
  watch(() => props.size, () => { void load(false) }, { flush: 'post' })
  onMounted(() => {
    stopSources = onMusicSourcesChanged(() => { void load(true) })
    if (props.eager || !('IntersectionObserver' in window)) { visible.value = true; return }
    if (root.value) stopObserving = observeArtworkVisibility(root.value, '160px', () => { visible.value = true })
  })
  onUnmounted(() => { alive = false; ++generation; stopObserving?.(); stopSources?.() })
}
</script>
<template><span ref="root" class="plugin-artwork"><CoverImage :src="preview ? previewSrc : resolved" :size="size" loading="eager" alt="" :prepared="!localArtwork" @error="!preview && resolved && !localArtwork && emit('unavailable', uri)" /></span></template>
<style scoped>.plugin-artwork { display:block; overflow:hidden; border-radius:inherit; aspect-ratio:1; background:var(--surface); }.plugin-artwork :deep(img) { display:block; width:100%; height:100%; object-fit:cover; }</style>
