<script setup lang="ts">
import { provide } from 'vue'
import { navigationPreviewKey } from '../composables/navigationPreview'

withDefaults(defineProps<{ tab?: string; inline?: boolean }>(), { tab: '' })
provide(navigationPreviewKey, true)
</script>

<template>
  <slot v-if="inline" :tab="tab" />
  <div v-else class="swipe-peek" inert aria-hidden="true"><slot :tab="tab" /></div>
</template>
