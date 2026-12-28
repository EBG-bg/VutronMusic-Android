<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useCommentDraft, type CommentReply } from '../composables/commentDraft'

const props = defineProps<{
  draftKey: string
  busy: boolean
  expired?: boolean
  submit: (text: string, reply?: CommentReply) => Promise<boolean>
}>()

const draft = useCommentDraft(props.draftKey)
const { state } = draft
const composer = ref<HTMLTextAreaElement>()
const text = computed({ get: () => state.text, set: value => draft.edit(value, state.reply) })
const length = computed(() => Array.from(text.value).length)

function replyTo(row?: CommentReply) {
  draft.edit(text.value, row)
  void nextTick(() => composer.value?.focus({ preventScroll: true }))
}
function send() {
  if (!props.busy && !props.expired) void draft.send(props.submit)
}
defineExpose({ replyTo })
</script>

<template>
  <form class="comment-composer" @submit.prevent="send">
    <button v-if="state.reply" class="text-button reply-target" type="button" :disabled="busy" @click="replyTo()">{{ $t('mobile.comments.replyTo', { name: state.reply.nickname }) }}</button>
    <textarea ref="composer" v-model="text" rows="2" :placeholder="$t('mobile.comments.draft')" :aria-label="$t('mobile.comments.content')" :disabled="busy || expired"></textarea>
    <div>
      <small :class="{ 'inline-error': length > 140 }">{{ length }}/140</small>
      <button v-if="text" type="button" class="text-button clear-draft" :disabled="busy" @click="draft.clear">{{ $t('mobile.comments.clearDraft') }}</button>
      <button type="submit" class="secondary-button" :disabled="busy || expired || state.sending || !text.trim() || length > 140">{{ $t(busy || state.sending ? 'mobile.comments.sending' : state.reply ? 'mobile.comments.reply' : 'mobile.comments.send') }}</button>
    </div>
    <small v-if="state.failed" class="inline-error" role="status">{{ $t('mobile.comments.draftUnavailable') }}</small>
  </form>
</template>

<style scoped>
.comment-composer { background: var(--color-body-bg); padding-top: 10px; border-top: 1px solid var(--line); }
textarea { box-sizing: border-box; width: 100%; resize: vertical; max-height: 150px; border: 1px solid var(--line); border-radius: 12px; padding: 10px 12px; background: var(--surface-card); color: inherit; font: inherit; font-size: calc(14px * var(--ui-font-scale, 1)); user-select: text; transition: border-color var(--motion-feedback, 140ms) ease; }
textarea:focus { outline: none; border-color: var(--accent); }
.comment-composer > div { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 8px; }
.reply-target { margin-bottom: 6px; max-width: 100%; overflow-wrap: anywhere; }
.clear-draft { margin-inline-start: auto; font-size: calc(12px * var(--ui-font-scale, 1)); color: var(--muted); min-height: 40px; }
small { color: var(--muted); font-size: calc(12px * var(--ui-font-scale, 1)); font-variant-numeric: tabular-nums; }
@media (max-width: 360px), (max-height: 450px) {
  .comment-composer > div { gap: 5px; }
  .comment-composer button { padding-inline: 6px; }
}
button:is(:focus-visible, [data-original-feedback]) { background: var(--accent-soft); }
button:disabled { opacity: .45; }
</style>
