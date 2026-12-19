<script setup lang="ts">
import { accent, accentPresets, appearance } from '../platform/appearance'
import CollapsibleSettingsCard from './CollapsibleSettingsCard.vue'
import { motionPreference, reducedMotion } from '../platform/motion'
import { floatingNavigation, fontScale, seamlessNavigationScrub } from '../platform/interfacePreferences'
import ThumbRange from './ThumbRange.vue'
import SettingsSwitchRow from './SettingsSwitchRow.vue'
import AccentColorEditor from './AccentColorEditor.vue'
</script>

<template>
  <CollapsibleSettingsCard class="appearance-settings" section-id="appearance" :title="$t('mobile.appearanceUi.title')" :subtitle="$t('settings.theme.' + appearance) + ' · ' + fontScale + '%'">
    <div class="segmented-control appearance-mode" role="group" :aria-label="$t('settings.nav.appearance')">
      <button type="button" :class="{ selected: appearance === 'light' }" :aria-pressed="appearance === 'light'" @click="appearance = 'light'">{{ $t('settings.theme.light') }}</button>
      <button type="button" :class="{ selected: appearance === 'dark' }" :aria-pressed="appearance === 'dark'" @click="appearance = 'dark'">{{ $t('settings.theme.dark') }}</button>
      <button type="button" :class="{ selected: appearance === 'auto' }" :aria-pressed="appearance === 'auto'" @click="appearance = 'auto'">{{ $t('settings.theme.auto') }}</button>
    </div>
    <div class="segmented-control motion-mode" role="group" :aria-label="$t('mobile.appearanceUi.motion')">
      <button type="button" :class="{ selected: motionPreference === 'full' }" :aria-pressed="motionPreference === 'full'" @click="motionPreference = 'full'">{{ $t('mobile.appearanceUi.full') }}</button>
      <button type="button" :class="{ selected: motionPreference === 'reduced' }" :aria-pressed="motionPreference === 'reduced'" @click="motionPreference = 'reduced'">{{ $t('mobile.appearanceUi.reduced') }}</button>
      <button type="button" :class="{ selected: motionPreference === 'system' }" :aria-pressed="motionPreference === 'system'" @click="motionPreference = 'system'">{{ $t('settings.theme.auto') }}</button>
    </div>
    <p v-if="motionPreference === 'system'" class="setting-note motion-status" role="status">{{ $t('mobile.appearanceUi.status', { mode: $t(reducedMotion ? 'mobile.appearanceUi.reduced' : 'mobile.appearanceUi.full') }) }}</p>
    <SettingsSwitchRow :label="$t('mobile.mobile150.floating')" :checked="floatingNavigation" @change="floatingNavigation = $event" />
    <SettingsSwitchRow :label="$t('mobile.appearanceUi.seamlessScrub')" :checked="seamlessNavigationScrub" @change="seamlessNavigationScrub = $event" />
    <p class="setting-note">{{ $t('mobile.appearanceUi.seamlessScrubHint') }}</p>
    <div class="accent-presets" role="group" :aria-label="$t('settings.theme.accent')">
      <button v-for="preset in accentPresets" :key="preset.name" type="button" :class="{ selected: accent.toLowerCase() === preset.color }" :aria-pressed="accent.toLowerCase() === preset.color" @click="accent = preset.color"><span :style="{ backgroundColor: preset.color }"></span><small>{{ $t(`mobile.appearanceUi.${preset.name}`) }}</small></button>
    </div>
    <AccentColorEditor />
    <div class="font-size-setting">
      <label for="interface-font-scale">{{ $t('mobile.refinements.fontSize') }}</label>
      <label class="percent-input">
        <input :value="fontScale" @change="fontScale = Number(($event.target as HTMLInputElement).value)" type="number" inputmode="numeric" min="100" max="150" step="5" :aria-label="$t('mobile.refinements.fontSize')" />
        <span>%</span>
      </label>
      <ThumbRange id="interface-font-scale" min="100" max="150" step="5" :value="fontScale" @input="fontScale = Number(($event.target as HTMLInputElement).value)" />
    </div>
    <p class="setting-note">{{ $t('mobile.refinements.fontHint') }}</p>
  </CollapsibleSettingsCard>
</template>

<style scoped>
.appearance-settings .segmented-control {
  background: var(--surface);
  padding: 3px;
  border: 0;
  gap: 2px;
}
.appearance-settings .segmented-control button { min-height: 40px; padding-inline: 3px; }
.appearance-settings .segmented-control button.selected { box-shadow: 0 1px 4px rgb(0 0 0 / 9%); }
.motion-mode { margin-top: 6px; }
.accent-presets { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); padding-top: 4px; margin-bottom: 4px; border-top: 1px solid var(--line); }
.accent-presets button {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 6px 0 4px;
  min-width: 0;
  min-height: 48px;
  border: 0;
  border-radius: var(--radius-control);
  background: transparent;
}
.accent-presets small { font-size: .6875rem; color: var(--muted); line-height: 1.3; }
.accent-presets button.selected small { color: var(--ink); font-weight: 700; }
.accent-presets button > span {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  box-shadow: inset 0 0 0 1px var(--line);
  outline: 2px solid transparent;
  outline-offset: 2px;
  transition: outline-color var(--motion-feedback) ease-out;
}
.accent-presets button.selected > span { outline-color: var(--ink); }
.font-size-setting {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  column-gap: 8px;
  align-items: center;
  margin-top: var(--settings-space);
  font-size: .8125rem;
  font-weight: 500;
}
.font-size-setting .percent-input { min-height: 44px; padding: 0 8px; background: var(--surface-card); }
.font-size-setting .thumb-range { grid-column: 1 / -1; }
.appearance-settings .font-size-setting + .setting-note { margin: 0; }
</style>
