<script setup lang="ts">
import { computed } from 'vue'
import { commentLines } from '../utils/commentTimestamps'

const props = defineProps<{ text: string; duration?: number; deleted?: boolean }>()
const emit = defineEmits<{ jump: [position: number] }>()
const lines = computed(() => !props.deleted && /[:：]/.test(props.text) ? commentLines(props.text, props.duration) : undefined)

let pressedAt: number | undefined
function jump(position: number, event: MouseEvent) {
  // WebView can synthesize a click on long-press before updating the selection.
  const held = pressedAt !== undefined && event.timeStamp - pressedAt >= 420
  pressedAt = undefined
  if ((event.detail && held) || window.getSelection()?.isCollapsed === false) return
  emit('jump', position)
}
</script>

<template>
  <template v-if="lines">
    <template v-for="(line, row) in lines" :key="row">
      <span :class="{ 'timeline-line': line.timed, 'timeline-section': line.section, hours: line.time.length > 5, wide: line.time.includes('：') }">
        <template v-for="(part, index) in line.parts" :key="index">
          <template v-if="part.position === undefined">{{ part.text }}</template>
          <button v-else type="button" class="comment-timestamp" :aria-label="$t('mobile.comments.jumpTo', { time: part.text })"
            @pointerdown="pressedAt = $event.timeStamp" @click="jump(part.position, $event)">{{ part.text }}</button>
        </template>
      </span>{{ line.newline }}
    </template>
  </template>
  <template v-else>{{ text }}</template>
</template>

<style scoped>
.comment-timestamp {
  display: inline-block;
  border: 0;
  border-radius: .42em;
  padding: .08em .38em;
  background: var(--accent-soft);
  color: var(--accent-ink);
  font: inherit;
  font-size: .96em;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  line-height: 1.42;
  white-space: nowrap;
  -webkit-user-select: text;
  -webkit-touch-callout: default;
  user-select: text;
}
.comment-timestamp:active, .comment-timestamp:focus-visible { background: var(--accent-border); }
.timeline-section { display: inline-block; margin: .48em 0 .14em; font-weight: 630; }
.timeline-line {
  --time-width: 3.7em;
  display: inline-block;
  width: 100%;
  padding-inline-start: calc(var(--time-width) + .5em);
  vertical-align: top;
}
.timeline-line.wide { --time-width: 4.35em; }
.timeline-line.hours { --time-width: 5.35em; }
.timeline-line.hours.wide { --time-width: 6.6em; }
.timeline-line > .comment-timestamp:first-child {
  width: var(--time-width);
  margin: 0 .25em 0 calc(-1 * var(--time-width) - .5em);
  min-height: 34px;
  border-block: 2px solid transparent;
  border-radius: .42em / calc(.42em + 2px);
  background-clip: padding-box;
  padding-inline: 0;
  font-size: 1em;
  vertical-align: baseline;
}
</style>
