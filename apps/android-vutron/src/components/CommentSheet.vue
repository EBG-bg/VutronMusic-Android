<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { useAndroidShellStore } from '../stores/androidShell'
import { onlineTrackId } from '../stores/domains/neteaseLibrary'
import { isCurrentTrack } from '../platform/currentTrack'
import CommentComposer from './CommentComposer.vue'
import CommentText from './CommentText.vue'
import { createCommentThread } from '../composables/commentThread'
import type { VutronTrack } from '../platform/vutronPlugin'
import type { VutronComment, VutronCommentTarget } from '../platform/commentTypes'
import { actionDialog, askAction } from '../platform/actionDialog'
import { useModalFocus } from '../composables/modalFocus'
import { useModalIsolation } from '../composables/modalIsolation'
import { useSheetDrag } from '../composables/sheetDrag'
import ScrollReturn from './ScrollReturn.vue'
import { useCommentViewport } from '../composables/commentViewport'
import SheetDragHandle from './SheetDragHandle.vue'
import OriginalIcon from './OriginalIcon.vue'
import { useI18n } from 'vue-i18n'
const { t } = useI18n()
const viewportStyle = useCommentViewport()
const props = defineProps<{ track: VutronTrack; returnFocus?: HTMLElement }>(), emit = defineEmits<{ close: [] }>()
const store = useAndroidShellStore()
const target = computed<VutronCommentTarget>(() => ({ targetType: 'track', targetId: String(onlineTrackId(props.track)) }))
const account = computed(() => String(store.profile?.userId ?? ''))
const enabled = computed(() => store.onlineAvailable && Number(target.value.targetId) > 0)
const thread = createCommentThread(target, account, enabled)
const { comments, total, sort, loading, busy, error, more, floors, expired } = thread
const current = computed(() => {
  const { trackId, track } = store.playback
  return track && !track.radioProgramId && trackId === track.id && isCurrentTrack(props.track, track, 'netease:' + account.value)
})
const duration = computed(() => current.value && store.playback.duration > 0 ? store.playback.duration : props.track.duration)
const jumping = ref(false)
async function jumpTo(position: number) {
  if (!enabled.value || expired.value || jumping.value || props.track.radioProgramId || actionDialog.value) return
  if (duration.value && duration.value > 0 && position >= duration.value) return
  jumping.value = true
  try {
    if (current.value) await store.seek(position)
    else await store.play(props.track, undefined, undefined, position)
  } finally { jumping.value = false }
}
const composer = ref<InstanceType<typeof CommentComposer>>(), sheet = ref<HTMLElement>(), sentinel = ref<HTMLElement>()
const MAX_AUTO_COMMENTS = 300
let observer: IntersectionObserver | undefined
function visibleQuotes(replies: VutronComment["replies"], owner: VutronComment, self?: VutronComment) {
  return (replies || []).filter(quoted => {
    const id = String(quoted.id || "")
    if (id) return id !== String(owner.id) && (!self || id !== String(self.id))
    return !(quoted.nickname === owner.nickname && quoted.content === owner.content)
  })
}
function date(time: number) { return time > 0 ? new Date(time).toLocaleDateString() : '' }
const draftKey = computed(() => JSON.stringify(['netease', account.value, target.value.targetType, target.value.targetId]))
function replyTo(row: VutronComment) { composer.value?.replyTo({ id: row.id, nickname: row.nickname }) }
function collapseFloor(row: VutronComment,event: MouseEvent) {
  const trigger=(event.currentTarget as HTMLElement).closest('.comment-row')?.querySelector<HTMLButtonElement>('button[aria-controls]')
  thread.toggleFloor(row)
  void nextTick(()=>{trigger?.focus({preventScroll:true});trigger?.scrollIntoView({block:'nearest',behavior:'instant'})})
}
async function remove(row: VutronComment) {
  if (await askAction({ title: t('mobile.comments.delete'), message: t('mobile.comments.deleteHint'), confirmLabel: t('mobile.comments.delete'), cancelLabel: t('mobile.management.cancel') }) === 'confirm')
    await thread.submit('delete', '', row)
}
useModalFocus(sheet, { close: () => emit('close'), enabled: () => !actionDialog.value, returnFocus: () => props.returnFocus })
useModalIsolation(sheet)
useSheetDrag(sheet, { close: () => emit('close'), enabled: () => !actionDialog.value })
onMounted(() => {
  observer = new IntersectionObserver(entries => {
    if (entries[0]?.isIntersecting && comments.value.length > 0 && comments.value.length < MAX_AUTO_COMMENTS && !error.value)
      void thread.load()
  }, { root: sheet.value, rootMargin: '100px' })
  if (sentinel.value) observer.observe(sentinel.value)
})
onUnmounted(() => { observer?.disconnect() })
</script>
<template>
  <div class="comments-layer" :style="viewportStyle" @click.self="emit('close')">
    <section ref="sheet" class="comments-sheet" :inert="Boolean(actionDialog)" role="dialog" aria-modal="true" :aria-label="$t('mobile.comments.title')" tabindex="-1">
      <SheetDragHandle @close="emit('close')" />
      <header data-sheet-drag-handle><div><h2>{{ $t('mobile.comments.title') }} <small>{{ total }}</small></h2><p>{{ track.name }}</p></div><button class="icon-button" :aria-label="$t('mobile.common.close')" @click="emit('close')"><OriginalIcon name="close" /></button></header>
      <div class="comment-sort"><button v-for="item in [{ value: 99, label: 'recommended' }, { value: 2, label: 'hot' }, { value: 3, label: 'latest' }]" :key="item.value" :class="{ selected: sort === item.value }" :disabled="busy" @click="sort = item.value as 99 | 2 | 3; thread.load(true)">{{ $t('mobile.comments.' + item.label) }}</button></div>
      <p v-if="!enabled" class="setting-note">{{ $t('mobile.comments.offline') }}</p>
      <p v-if="error" class="inline-error" role="alert">{{ error }} <button v-if="!expired" class="text-button" :disabled="loading" @click="thread.load()">{{ $t('mobile.comments.retry') }}</button></p>
      <p v-if="!loading && !comments.length && !error && enabled" class="setting-note">{{ $t('mobile.comments.empty') }}</p>
      <article v-for="row in comments" :key="row.id" class="comment-row">
        <div class="comment-author"><b>{{ row.nickname }}</b><small>{{ date(row.time) }}</small></div>
        <p class="comment-content"><CommentText :text="row.content" :duration="duration" :deleted="row.deleted" @jump="jumpTo" /></p>
        <blockquote v-for="quoted in visibleQuotes(row.replies, row)" :key="quoted.id">{{ quoted.nickname ? quoted.nickname + '：' : '' }}<CommentText :text="quoted.content" :duration="duration" :deleted="row.deleted" @jump="jumpTo" /></blockquote>
        <div class="comment-actions">
          <button :disabled="busy || expired || row.deleted" :aria-pressed="row.liked" @click="thread.like(row)"><OriginalIcon :name="row.liked ? 'heartSolid' : 'heart'" />{{ row.likedCount || $t('mobile.comments.like') }}</button>
          <button :disabled="busy || expired || row.deleted" @click="replyTo(row)">{{ $t('mobile.comments.reply') }}</button>
          <button v-if="row.replyCount || floors[row.id]" :aria-expanded="Boolean(floors[row.id]?.expanded)" :aria-controls="'comment-floor-' + row.id" :disabled="!floors[row.id] && expired" @click="thread.toggleFloor(row)">{{ $t(floors[row.id]?.expanded ? 'mobile.playbackReview.collapseReplies' : 'mobile.comments.floor') }} {{ row.replyCount || '' }}</button>
          <button v-if="row.userId === account && !row.deleted" :disabled="busy || expired" @click="remove(row)">{{ $t('mobile.comments.delete') }}</button>
        </div>
        <div v-if="floors[row.id]" :id="'comment-floor-' + row.id" class="comment-floor-region" :class="{ expanded: floors[row.id].expanded }" :inert="!floors[row.id].expanded" :aria-hidden="!floors[row.id].expanded"><div class="comment-floor-clip"><section class="comment-floor">
          <article v-for="child in floors[row.id].rows" :key="child.id">
            <b>{{ child.nickname }}</b>
            <p class="comment-content"><CommentText :text="child.content" :duration="duration" :deleted="child.deleted" @jump="jumpTo" /></p>
            <blockquote v-for="quoted in visibleQuotes(child.replies, row, child)" :key="quoted.id">{{ quoted.nickname ? quoted.nickname + '：' : '' }}<CommentText :text="quoted.content" :duration="duration" :deleted="child.deleted" @jump="jumpTo" /></blockquote>
            <div class="comment-actions"><button :disabled="busy || expired || child.deleted" :aria-pressed="child.liked" @click="thread.like(child)"><OriginalIcon :name="child.liked ? 'heartSolid' : 'heart'" />{{ child.likedCount || $t('mobile.comments.like') }}</button><button :disabled="busy || expired || child.deleted" @click="replyTo(child)">{{ $t('mobile.comments.reply') }}</button><button v-if="child.userId === account && !child.deleted" :disabled="busy || expired" @click="remove(child)">{{ $t('mobile.comments.delete') }}</button></div>
          </article>
          <p v-if="floors[row.id].loading" class="setting-note" role="status">{{ $t('mobile.comments.loading') }}</p>
          <p v-if="floors[row.id].error" class="inline-error">{{ floors[row.id].error }}</p>
          <button v-if="floors[row.id].more || floors[row.id].error" class="text-button" :disabled="floors[row.id].loading || expired" @click="thread.loadFloor(row)">{{ $t(floors[row.id].loading ? 'mobile.comments.loading' : 'mobile.comments.moreReplies') }}</button>
          <button v-if="floors[row.id].expanded" type="button" class="text-button comment-floor-collapse" :aria-controls="'comment-floor-'+row.id" aria-expanded="true" @click="collapseFloor(row,$event)"><OriginalIcon name="up" />{{ $t('mobile.playbackReview.collapseReplies') }}</button>
        </section></div></div>
      </article>
      <p v-if="comments.length" class="comment-count" role="status">{{ $t('mobile.commentPerformance.shown', { count: comments.length, total }) }}<span v-if="comments.length >= MAX_AUTO_COMMENTS && more"> · {{ $t('mobile.commentPerformance.paused') }}</span></p>
      <div ref="sentinel" class="comment-more"><span v-if="loading">{{ $t('mobile.comments.loading') }}</span><button v-else-if="more && enabled && !expired" class="text-button" @click="thread.load()">{{ $t(comments.length >= MAX_AUTO_COMMENTS ? 'mobile.commentPerformance.continue' : 'mobile.comments.more') }}</button><span v-else-if="comments.length">{{ $t('mobile.comments.noMore') }}</span></div>
      <div class="comment-dock">
        <ScrollReturn :target="sheet" :key="JSON.stringify([account, target.targetId, sort])" />
        <CommentComposer v-if="enabled && account" :key="draftKey" ref="composer" :draft-key="draftKey" :busy="busy" :expired="expired"
          :submit="(text, reply) => thread.submit(reply ? 'reply' : 'add', text, reply && { id: String(reply.id) })" />
      </div>
    </section>
  </div>
</template>
<style scoped>
.comments-layer { position: fixed; inset: auto 0 0; height: 100dvh; z-index: 125; background: var(--scrim); backdrop-filter: blur(5px); -webkit-backdrop-filter: blur(5px); display: flex; align-items: flex-end; justify-content: center; }
.comments-sheet { width: min(100%, 640px); max-height: 90%; overflow: auto; overscroll-behavior: contain; background: var(--color-body-bg); color: var(--color-text); border: 1px solid var(--line); border-bottom: 0; border-radius: var(--radius-sheet) var(--radius-sheet) 0 0; padding: 16px 16px 0; box-shadow: var(--shadow-sheet); }
header { display: flex; align-items: center; gap: 12px; padding: 0 2px 12px; border-bottom: 1px solid var(--line); }
header > div { flex: 1; min-width: 0; }
h2 { margin: 0; font-size: calc(18px * var(--ui-font-scale, 1)); font-weight: 700; }
h2 small { font-weight: 500; font-variant-numeric: tabular-nums; margin-left: 4px; }
header p { margin: 4px 0 0; color: var(--muted); font-size: calc(12px * var(--ui-font-scale, 1)); overflow-wrap: anywhere; }
small { color: var(--muted); font-size: calc(12px * var(--ui-font-scale, 1)); font-variant-numeric: tabular-nums; }
.comment-sort, .comment-actions { display: flex; gap: 6px; flex-wrap: wrap; }
.comment-sort { position: sticky; top: -16px; background: var(--color-body-bg); padding: 10px 0; border-bottom: 1px solid var(--line); z-index: 1; }
.comment-sort button, .comment-actions button { border: 0; background: transparent; color: inherit; border-radius: 10px; padding: 8px 11px; transition: background-color 125ms ease, color 125ms ease; display: inline-flex; gap: 5px; align-items: center; font-variant-numeric: tabular-nums; }
button:is(:focus-visible, [data-original-feedback]), .comment-sort .selected { background: var(--accent-soft); }
.comment-sort .selected { color: var(--accent-ink); font-weight: 600; }
button[aria-pressed=true] { color: var(--accent-ink); }
button:disabled { opacity: .45; }
@media (hover: hover) { .comment-actions button:hover, .comment-sort button:hover { background: var(--accent-soft); } }
.comment-row { padding: 14px 0; border-bottom: 1px solid var(--line); content-visibility: auto; contain-intrinsic-size: auto 160px; }
.comment-author { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; font-size: calc(13px * var(--ui-font-scale, 1)); }
.comment-floor article { content-visibility: auto; contain-intrinsic-size: auto 96px; }
.comment-floor-region { display: grid; grid-template-rows: 0fr; opacity: 0; transition: grid-template-rows var(--motion-state) ease, opacity var(--motion-state) ease; }
.comment-floor-region.expanded { grid-template-rows: 1fr; opacity: 1; }
.comment-floor-clip { min-height: 0; overflow: hidden; }
html[data-motion='reduced'] .comment-floor-region { transition: none; }
.comment-count { color: var(--muted); font-size: calc(12px * var(--ui-font-scale, 1)); line-height: 1.5; font-variant-numeric: tabular-nums; }
.comment-content { white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; line-height: 1.65; font-size: calc(14px * var(--ui-font-scale, 1)); margin: 8px 0; }
blockquote { margin: 8px 0; padding: 9px 12px; border: 1px solid var(--line); border-radius: 11px; background: var(--surface-card); white-space: pre-wrap; overflow-wrap: anywhere; font-size: calc(12px * var(--ui-font-scale, 1)); line-height: 1.65; color: var(--muted); user-select: text; }
.comment-actions { font-size: calc(12px * var(--ui-font-scale, 1)); color: var(--muted); }
.comment-floor { border: 1px solid var(--line); background: var(--surface-card); border-radius: 14px; padding: 10px 12px; margin-top: 8px; }
.comment-floor article + article { margin-top: 12px; border-top: 1px solid var(--line); padding-top: 10px; }
.comment-more { min-height: 44px; display: grid; place-items: center; font-size: calc(12px * var(--ui-font-scale, 1)); color: var(--muted); }
</style>
