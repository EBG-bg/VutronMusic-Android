import { onBeforeUnmount, onMounted, reactive } from 'vue'

export interface CommentReply { id: string | number; nickname: string }
interface StoredDraft { text: string; reply?: CommentReply }
const storageKey = 'vutron:comment-drafts:v1'
const capacity = 32
const maxLength = 4096

// Never retain the comment body, avatar, plugin context or session of the person being replied to.
function readDrafts() {
  const drafts = new Map<string, StoredDraft>()
  const raw = localStorage.getItem(storageKey)
  if (!raw) return drafts
  let entries: unknown
  try { entries = JSON.parse(raw) } catch { return drafts }
  if (!Array.isArray(entries)) return drafts
  for (const entry of entries.slice(-capacity)) {
    if (!Array.isArray(entry)) continue
    const [key, draft] = entry
    if (typeof key !== 'string' || typeof draft?.text !== 'string' || !draft.text.trim() || draft.text.length > maxLength) continue
    const reply = draft.reply
    if (reply !== undefined && (typeof reply?.nickname !== 'string' ||
      !(typeof reply.id === 'string' && reply.id || Number.isSafeInteger(reply.id)))) continue
    drafts.set(key, { text: draft.text, reply: reply && { id: reply.id, nickname: reply.nickname } })
  }
  return drafts
}

function createDraft(key: string) {
  let initial: StoredDraft | undefined, unavailable = false
  try { initial = readDrafts().get(key) } catch { unavailable = true }
  const state = reactive({ text: initial?.text ?? '', reply: initial?.reply, failed: unavailable, sending: false })
  let timer: ReturnType<typeof setTimeout> | undefined, revision = 0, dirty = false
  function flush() {
    clearTimeout(timer)
    if (!dirty) return
    try {
      if (state.text.length > maxLength) { state.failed = true; return }
      const drafts = readDrafts()
      drafts.delete(key)
      if (state.text.trim()) drafts.set(key, { text: state.text, reply: state.reply })
      if (drafts.size) localStorage.setItem(storageKey, JSON.stringify([...drafts].slice(-capacity)))
      else localStorage.removeItem(storageKey)
      dirty = state.failed = false
    } catch { state.failed = true }
  }
  function edit(text: string, reply?: CommentReply) {
    state.text = text
    state.reply = reply && { id: reply.id, nickname: reply.nickname }
    revision++
    dirty = true
    clearTimeout(timer)
    if (!text.trim()) flush()
    else timer = setTimeout(flush, 350)
  }
  function clear() { edit('') }
  const draft = {
    state, edit, flush, clear, users: 0,
    release() {
      flush()
      if (!draft.users && !state.sending) active.delete(key)
    },
    async send(submit: (text: string, reply?: CommentReply) => Promise<boolean>) {
      if (state.sending || !state.text.trim() || Array.from(state.text).length > 140) return
      const submitted = revision
      state.sending = true
      flush()
      try {
        if (await submit(state.text, state.reply) && submitted === revision) clear()
      } finally {
        state.sending = false
        if (!draft.users) draft.release()
      }
    },
  }
  return draft
}

// A reopened sheet shares an outstanding write. Its completion only consumes the submitted revision.
const active = new Map<string, ReturnType<typeof createDraft>>()
export function useCommentDraft(key: string) {
  const draft = active.get(key) ?? createDraft(key)
  active.set(key, draft)
  draft.users++
  const onVisibility = () => { if (document.hidden) draft.flush() }
  onMounted(() => {
    window.addEventListener('pagehide', draft.flush)
    document.addEventListener('visibilitychange', onVisibility)
  })
  onBeforeUnmount(() => {
    window.removeEventListener('pagehide', draft.flush)
    document.removeEventListener('visibilitychange', onVisibility)
    draft.users--
    draft.release()
  })
  return draft
}
