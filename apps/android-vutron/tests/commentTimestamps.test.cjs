const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const source = fs.readFileSync(path.join(__dirname, '../src/utils/commentTimestamps.ts'), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
const parser = {}
require('node:vm').runInNewContext(compiled.outputText, { exports: parser })

function positions(text, duration) {
  const parts = Array.from(parser.commentParts(text, duration))
  assert.equal(parts.map(part => part.text).join(''), text, 'All input, separators and whitespace survive')
  return parts.filter(part => part.position !== undefined).map(part => part.position)
}

test('comment timelines preserve multilingual captions, original delimiters and zero', () => {
  assert.deepEqual(positions('0:00 Intro\n00:03 첫 곡\r\n副歌：03:59，结束 1：01：06。\n80:05'), [0, 3000, 239000, 3666000, 4805000])
  assert.deepEqual(positions('前奏 00:03–00:39，副歌 1:29-2:01，重复 1:29'), [3000, 39000, 89000, 121000, 89000])
  assert.deepEqual(positions('<img src=x>\n  00：03  #1 & lyrics  '), [3000])
})

test('comment timestamps obey the playable interval when duration becomes known', () => {
  assert.deepEqual(positions('0:00 01:59 02:00 02:05 1:09:34', 120000), [0, 119000])
  assert.deepEqual(positions('0:00 02:00', 120001), [0, 120000])
  assert.deepEqual(positions('10:42', 0), [642000])
})

test('malformed clock fields, fractions, clock dates and URLs stay plain text', () => {
  const examples = [
    '99:61 1:00:60 1:60:02 3:1:02 02:2 12:45:67:09 123:12 1::01:43 -03:24 1:23.456',
    '2026/10/30 03:59，2026年12月31日 11:25，2025-07-21T01:23:08Z，今天 10:35，10:32 AM',
    'https://example.com/list/0:03?at=1:23 www.example.net/#03:08 example.org/00:02 http://127.0.0.1:3000/t:1:05',
    '无时间点\n<img src=x onerror=alert(1)>',
  ]
  for (const text of examples) assert.deepEqual(positions(text), [], text)
  assert.deepEqual(positions('链接 https://example.net/p/01:51，听听 00:05'), [5000])
})

test('a list keeps original newlines while isolated timestamps stay inline', () => {
  const source = '阶段一\r\n00:03 First\r\n\n01:33 Second\n末尾 02：30\n'
  const rows = Array.from(parser.commentLines(source))
  assert.equal(rows.map(row => row.parts.map(part => part.text).join('') + row.newline).join(''), source)
  assert.deepEqual(rows.map(row => row.timed), [false, true, false, true, false, false])
  assert.equal(rows[0].section, true)
  for (const text of ['副歌 03:26', '0:01 单行 00:09', '55:93 无效\n01:20 正常', '00:03 有效\n02:00 太长']) {
    assert.equal(parser.commentLines(text, 100000).some(row => row.timed || row.section), false)
  }
})
