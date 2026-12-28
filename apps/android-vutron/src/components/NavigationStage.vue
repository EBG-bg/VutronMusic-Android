<script setup lang="ts">
import NavigationPeek from './NavigationPeek.vue'

defineProps<{ tab: string; transient: boolean }>()
</script>

<template>
  <div class="page-stage" data-slide-active :inert="transient">
    <NavigationPeek v-if="transient" inline><slot name="preview" :tab="tab" /></NavigationPeek>
    <slot v-else />
  </div>
</template>
