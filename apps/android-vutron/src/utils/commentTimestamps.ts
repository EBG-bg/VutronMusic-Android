export type CommentPart = { text: string; position?: number }

// Consume links and entire numeric sequences before validating clocks. A bad
// field in 1:65:20 must not turn its last two fields into a separate button.
const tokens = /\b(?:[a-z][\w+.-]*:\/\/|www\.|(?:[\w-]+\.)+[\w-]+[/?#:])[^\s，。！？、；（）【】<>]*|\d+(?:[:：]\d+)+/gi
const clock = /^(?:(\d{1,2})[:：])?(\d{1,2})[:：]([0-5]\d)$/
const datePrefix = /(?:\d{1,4}[-./年]\d{1,2}[-./月]\d{1,4}日?|\d{1,2}月\d{1,2}日|上午|下午|早上|晚上|凌晨|今天|昨天|明天)[ \tT]*$/i

/** Preserve every original character, including line breaks and full-width colons. */
export function commentParts(text: string, duration?: number): CommentPart[] {
  const parts: CommentPart[] = []
  let cursor = 0
  for (const token of text.matchAll(tokens)) {
    const value = token[0], match = clock.exec(value)
    if (!match) continue
    const start = token.index, end = start + value.length
    const before = text.slice(Math.max(0, start - 32), start)
    const after = text.slice(end, end + 8)
    if (datePrefix.test(before) || /(?:[a-z_]|\d[:：]+|(?:^|\s)[-−])$/i.test(before)
      || /^(?:[a-z_]|[:：]+\d|\.\d|\s*(?:am|pm)\b)/i.test(after)) continue
    const [, hours, minutes, seconds] = match
    if (hours && (minutes.length !== 2 || Number(minutes) > 59)) continue
    const position = ((Number(hours ?? 0) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000
    if (duration && duration > 0 && position >= duration) continue
    if (cursor < start) parts.push({ text: text.slice(cursor, start) })
    parts.push({ text: value, position })
    cursor = end
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor) })
  return parts
}

// A timeline needs at least two lines starting with a playable time. Keep the
// original separators in text nodes so selection and copying round-trip.
export function commentLines(text: string, duration?: number) {
  const fields = text.split(/(\r\n|\r|\n)/)
  const rows: { parts: CommentPart[]; newline: string; time: string }[] = []
  for (let index = 0; index < fields.length; index += 2) {
    const parts = commentParts(fields[index], duration)
    const first = parts[0]
    rows.push({ parts, newline: fields[index + 1] || '', time: first?.position === undefined ? '' : first.text })
  }
  const timeline = rows.filter(row => row.time).length >= 2
  return rows.map((row, index) => ({
    ...row,
    timed: timeline && Boolean(row.time),
    section: timeline && !row.time && Boolean(rows[index + 1]?.time) && row.parts.length === 1 && row.parts[0].position === undefined,
  }))
}
