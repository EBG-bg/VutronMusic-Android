<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { accent } from '../platform/appearance'
import { argbToHsv, hsvToArgb } from '../utils/lyricColors'
import ThumbRange from './ThumbRange.vue'
import CollapsibleSettingsCard from './CollapsibleSettingsCard.vue'
const draft = ref(accent.value)
const rememberedHue = ref(0)
const hsv = computed(() => argbToHsv((0xff000000 | parseInt(accent.value.slice(1), 16)) >>> 0, rememberedHue.value))
watch(accent, value => { draft.value = value })
function update(kind: 'hue' | 'saturation' | 'value', event: Event) {
  const number = Number((event.target as HTMLInputElement).value)
  if (kind === 'hue') rememberedHue.value = number
  accent.value = '#' + (hsvToArgb({ ...hsv.value, [kind]: kind === 'hue' ? number : number / 100, alpha: 255 }) & 0xffffff).toString(16).padStart(6, '0')
}
function commitHex() { if (/^#[0-9a-f]{6}$/i.test(draft.value)) accent.value = draft.value; else draft.value = accent.value }
</script>
<template>
  <CollapsibleSettingsCard section-id="appearance-accent" class="accent-editor" :title="$t('mobile.appearanceUi.custom')" :remember="false"><template #heading><span class="accent-preview" :style="{ background: accent }"></span><span>{{ $t('mobile.appearanceUi.custom') }}</span><small>{{ accent.toUpperCase() }}</small></template>
    <label class="accent-hex">HEX<input v-model="draft" maxlength="7" spellcheck="false" aria-label="HEX" @change="commitHex" @keydown.enter="commitHex" /></label>
    <label v-for="kind in (['hue', 'saturation', 'value'] as const)" :key="kind" class="accent-channel"><span>{{ $t('mobile.refinements.' + kind) }}</span><ThumbRange :min="0" :max="kind === 'hue' ? 359 : 100" :value="kind === 'hue' ? hsv.hue : Math.round(hsv[kind] * 100)" :aria-label="$t('mobile.refinements.' + kind)" @input="update(kind, $event)" /><output>{{ Math.round(kind === 'hue' ? hsv.hue : hsv[kind] * 100) }}</output></label>
  </CollapsibleSettingsCard>
</template>
<style scoped>
.accent-editor { margin: 0; padding: 0 10px; border: 1px solid var(--line); border-radius: var(--radius-control); }
.accent-editor :deep(> summary) { min-height: 44px; margin: 0 -10px; padding: 4px 10px; }
.accent-editor :deep(.settings-title) { display: flex; align-items: center; gap: 8px; font-size: .8125rem; }
.accent-editor :deep(.settings-title) > span:not(.accent-preview) { min-width: 0; overflow-wrap: anywhere; }
.accent-editor small { margin-left: auto; color: var(--muted); font-size: .6875rem; font-variant-numeric: tabular-nums; white-space: nowrap; }
.accent-preview { flex: 0 0 21px; width: 21px; height: 21px; border-radius: 50%; border: 1px solid var(--line); }
.accent-editor :deep(.settings-collapse-inner) { margin-top: 0; padding-block: 6px; }
.accent-hex { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: .8125rem; }
.accent-hex input { min-width: 0; width: 10ch; padding: 8px; border: 1px solid var(--line); border-radius: 10px; color: var(--ink); background: var(--surface); }
.accent-channel { display: grid; grid-template-columns: minmax(4em, 30%) minmax(0, 1fr) 3.5ch; gap: 6px; align-items: center; min-height: 44px; font-size: .75rem; }
.accent-channel > span { min-width: 0; overflow-wrap: anywhere; }
.accent-channel:lang(en) { grid-template-columns: 5.25em minmax(0, 1fr) 3.5ch; }
output { text-align: right; font-variant-numeric: tabular-nums; }
@media (max-width: 360px) {
  .accent-editor small { display: none; }
}
</style>
