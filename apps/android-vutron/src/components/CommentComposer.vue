<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import type { VutronComment } from '../platform/commentTypes'

const props = defineProps<{
  enabled: boolean
  busy: boolean
  expired: boolean
  submit: (action: 'add' | 'reply', text: string, row?: VutronComment) => Promise<boolean>
}>()

// Keep draft edits local so each keystroke leaves the loaded thread untouched.
const text = ref(''), reply = ref<VutronComment>(), composer = ref<HTMLTextAreaElement>()
const length = computed(() => Array.from(text.value).length)

function replyTo(row: VutronComment) {
  reply.value = row
  void nextTick(() => composer.value?.focus({ preventScroll: true }))
}
async function send() {
  if (await props.submit(reply.value ? 'reply' : 'add', text.value, reply.value)) {
    text.value = ''
    reply.value = undefined
  }
}
defineExpose({ replyTo })
</script>

<template>
  <form v-if="enabled" class="comment-composer" @submit.prevent="send">
    <button v-if="reply" class="text-button reply-target" type="button" @click="reply = undefined">{{ $t('mobile.comments.replyTo', { name: reply.nickname }) }}</button>
    <textarea ref="composer" v-model="text" rows="2" :placeholder="$t('mobile.comments.draft')" :aria-label="$t('mobile.comments.content')" :disabled="busy || expired"></textarea>
    <div>
      <small :class="{ 'inline-error': length > 140 }">{{ length }}/140</small>
      <button class="secondary-button" :disabled="busy || expired || !text.trim() || length > 140">{{ $t(busy ? 'mobile.comments.sending' : reply ? 'mobile.comments.reply' : 'mobile.comments.send') }}</button>
    </div>
  </form>
</template>

<style scoped>
.comment-composer { background: var(--color-body-bg); padding-top: 10px; border-top: 1px solid var(--line); }
textarea { box-sizing: border-box; width: 100%; resize: vertical; max-height: 150px; border: 1px solid var(--line); border-radius: 12px; padding: 10px 12px; background: var(--surface-card); color: inherit; font: inherit; font-size: calc(14px * var(--ui-font-scale, 1)); user-select: text; transition: border-color var(--motion-feedback, 140ms) ease; }
textarea:focus { outline: none; border-color: var(--accent); }
.comment-composer > div { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 8px; }
.reply-target { margin-bottom: 6px; max-width: 100%; overflow-wrap: anywhere; }
small { color: var(--muted); font-size: calc(12px * var(--ui-font-scale, 1)); font-variant-numeric: tabular-nums; }
button:is(:focus-visible, [data-original-feedback]) { background: var(--accent-soft); }
button:disabled { opacity: .45; }
</style>
