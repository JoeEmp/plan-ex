/**
 * Pure helpers for the enhanced plan review UI.
 *
 * This module is deliberately free of React, DOM, and Harness imports: it is
 * unit tested directly and embedded into `client.js` by `build.mjs`.
 */

/** Matches a submitted plan in a logged native call or PTC dispatch. */
export function submittedPlan(event) {
  if (event.type !== 'tool/call' && event.type !== 'tool/ptc-dispatch-start' && event.type !== 'tool/ptc-dispatch') return undefined
  const data = event.data
  if (!record(data) || data.name !== 'exit_plan_mode') return undefined
  const callId = event.type === 'tool/call' ? data.callId : data.subCallId
  if (typeof callId !== 'string' || callId === '') return undefined
  let args = data.arguments
  if (event.type === 'tool/call') {
    if (typeof args !== 'string') return undefined
    try { args = JSON.parse(args) } catch (_error) { return undefined }
  }
  if (!record(args) || typeof args.plan !== 'string') return undefined
  const markdown = args.plan
  const title = planTitle(markdown)
  if (title === undefined) return undefined
  return { callId, markdown, title }
}

function record(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** First Markdown heading of a plan, used as its display title. */
export function planTitle(markdown) {
  const match = /^#\s+(\S[^\r\n]*)/.exec(markdown.trim())
  return match === null ? undefined : match[1]
}

/** Parse a `dsh-resource://plan/...` address. */
export function parsePlanAddress(address) {
  const match = /^dsh-resource:\/\/plan\/([^?#]+)$/.exec(address)
  if (match === null) return undefined
  try {
    const parts = match[1].split('/').map(decodeURIComponent)
    if (parts.some(part => part === '')) return undefined
    if (parts.length === 2) return { session: { kind: 'session', sessionId: parts[0] }, callId: parts[1] }
    if (parts.length === 5 && parts[0] === 'subagent') {
      return {
        session: { kind: 'subagent', parentSessionId: parts[1], childSessionId: parts[2], mode: parts[3] },
        callId: parts[4],
      }
    }
    return undefined
  } catch (_error) {
    return undefined
  }
}

/** Whether an address is a temporary plan review preview. */
export function isReviewPreviewAddress(address) {
  return /^dsh-resource:\/\/plan-review\/[^/?#]+\/[^/?#]+$/.test(address)
}

/** Collect every submitted plan from a batch of logged events, in log order. */
export function collectPlans(records) {
  const plans = []
  const seen = new Set()
  for (const entry of records) {
    const plan = submittedPlan(entry.event ?? entry)
    if (plan === undefined || seen.has(plan.callId)) continue
    seen.add(plan.callId)
    plans.push(plan)
  }
  return plans
}

/** Plans that belong to one review series, recognized by the unchanged plan title. */
export function planSeries(plans, title) {
  const wanted = String(title ?? '').trim()
  if (wanted === '') return plans
  return plans.filter(plan => String(plan.title ?? '').trim() === wanted)
}

function blankLine(line) {
  return /^\s*$/.test(line)
}

function fenceOpen(line) {
  const match = /^\s*```\s*([^\s`]*)\s*$/.exec(line)
  return match === null ? undefined : match[1] || ''
}

/**
 * Split plan Markdown into renderable blocks while retaining 1-based source
 * line numbers, so a later diff can mark exactly the blocks that changed.
 *
 * Supported: headings, paragraphs, ordered and unordered lists (flat with an
 * indent level), blockquotes, tables, horizontal rules, and fenced code.
 */
export function parseBlocks(markdown) {
  const lines = markdown.split('\n')
  const blocks = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (blankLine(line)) { i += 1; continue }
    const fence = fenceOpen(line)
    if (fence !== undefined) {
      const start = i
      i += 1
      const body = []
      while (i < lines.length && fenceOpen(lines[i]) === undefined) {
        body.push(lines[i])
        i += 1
      }
      const end = i < lines.length ? i : lines.length - 1
      if (i < lines.length) i += 1
      blocks.push({ type: 'code', lang: fence, text: body.join('\n'), start: start + 1, end: end + 1 })
      continue
    }
    const heading = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
    if (heading !== null) {
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2], start: i + 1, end: i + 1 })
      i += 1
      continue
    }
    if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      blocks.push({ type: 'hr', start: i + 1, end: i + 1 })
      i += 1
      continue
    }
    if (/^\s{0,3}>/.test(line)) {
      const start = i
      const body = []
      while (i < lines.length && /^\s{0,3}>/.test(lines[i])) {
        body.push(lines[i].replace(/^\s{0,3}>\s?/, ''))
        i += 1
      }
      blocks.push({ type: 'quote', text: body.join('\n'), start: start + 1, end: i })
      continue
    }
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[i + 1])) {
      const start = i
      const header = splitRow(line)
      const align = splitRow(lines[i + 1]).map(cell => {
        const left = cell.startsWith(':')
        const right = cell.endsWith(':')
        return left && right ? 'center' : right ? 'right' : left ? 'left' : 'left'
      })
      i += 2
      const rows = []
      const rowLines = []
      while (i < lines.length && lines[i].includes('|') && !blankLine(lines[i])) {
        rows.push(splitRow(lines[i]))
        rowLines.push(i + 1)
        i += 1
      }
      blocks.push({ type: 'table', header, align, rows, rowLines, start: start + 1, end: i })
      continue
    }
    const listItem = /^(\s*)(?:([-*+])|(\d+)[.)])\s+(.*)$/.exec(line)
    if (listItem !== null) {
      const start = i
      const ordered = listItem[3] !== undefined
      const items = []
      while (i < lines.length) {
        const match = /^(\s*)(?:([-*+])|(\d+)[.)])\s+(.*)$/.exec(lines[i])
        if (match === null) break
        let text = match[4]
        let checked
        const task = /^\[([ xX])\]\s+(.*)$/.exec(text)
        if (task !== null) { checked = task[1] !== ' '; text = task[2] }
        items.push({ text, indent: Math.floor(match[1].replace(/\t/g, '    ').length / 2), checked, start: i + 1 })
        i += 1
      }
      blocks.push({ type: 'list', ordered, items, start: start + 1, end: i })
      continue
    }
    const start = i
    const para = []
    while (i < lines.length && !blankLine(lines[i])) {
      const next = lines[i]
      if (para.length > 0 && (fenceOpen(next) !== undefined
        || /^\s{0,3}#{1,6}\s+/.test(next)
        || /^\s{0,3}>/.test(next)
        || /^(\s*)(?:([-*+])|(\d+)[.)])\s+/.test(next)
        || (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(next)))) break
      para.push(next)
      i += 1
    }
    blocks.push({ type: 'paragraph', text: para.join('\n'), start: start + 1, end: i })
  }
  return blocks
}

function splitRow(line) {
  let body = line.trim()
  if (body.startsWith('|')) body = body.slice(1)
  if (body.endsWith('|')) body = body.slice(0, -1)
  return body.split('|').map(cell => cell.trim())
}

/** Whether the plan carries an acceptance-card section. */
export function hasAcceptanceSection(markdown) {
  for (const line of markdown.split('\n')) {
    if (/^\s{0,3}#{1,6}\s*.*?(验收卡|验收标准|acceptance\s*cards?|acceptance\s*criteria)/i.test(line)) return true
  }
  return /完成条件[\s\S]*收益信号[\s\S]*停滞判据[\s\S]*停后动作/.test(markdown)
}

/** Labels of the four lines every acceptance card carries, in required order. */
export const CARD_FIELDS = ['完成条件', '收益信号', '停滞判据', '停后动作']

const CARD_HEAD = /^\s*卡\s*(\d+)\s*(?:[·・:：.、\-—]\s*)?(.*)$/
const CARD_LABEL = /^\s*(完成条件|收益信号|停滞判据|停后动作)\s*[：:]\s*(.*)$/

/**
 * Read one acceptance card from the body of a fenced block.
 *
 * A card starts with `卡N · 名称` and carries the four labels in order. A block
 * without the header is still read as a card when it holds at least one label.
 * `gaps` lists the missing or empty fields in `CARD_FIELDS` order, so the
 * preview can point the reviewer at the line that still needs work; `complete`
 * is true only when all four lines have content.
 *
 * @returns the card, or undefined when the text has neither header nor label.
 */
export function readAcceptanceCard(text) {
  const lines = String(text ?? '').split('\n')
  let number
  let title
  const fields = new Map()
  for (const line of lines) {
    if (number === undefined) {
      const head = CARD_HEAD.exec(line)
      if (head !== null) {
        number = Number(head[1])
        title = head[2].trim()
        continue
      }
    }
    const label = CARD_LABEL.exec(line)
    if (label !== null && !fields.has(label[1])) fields.set(label[1], label[2].trim())
  }
  if (number === undefined && fields.size === 0) return undefined
  const gaps = CARD_FIELDS.filter(name => (fields.get(name) ?? '') === '')
  return {
    number,
    title: title === '' ? undefined : title,
    fields,
    gaps,
    complete: gaps.length === 0,
  }
}

/**
 * Split a fenced code block that holds several legacy `卡N` cards into one
 * chunk per card, retaining 1-based source line numbers. Long cards from older
 * plans stay individually annotatable this way.
 *
 * @returns the chunks, or undefined when the block is not a multi-card block.
 */
export function cardChunks(block) {
  if (block === undefined || block.type !== 'code') return undefined
  const text = String(block.text ?? '')
  if (!CARD_FIELDS.some(name => text.includes(name))) return undefined
  const lines = text.split('\n')
  const starts = []
  for (let index = 0; index < lines.length; index += 1) {
    if (/^\s*卡\s*\d+\b/.test(lines[index])) starts.push(index)
  }
  if (starts.length < 2) return undefined
  const contentStart = block.start + 1
  const chunks = []
  for (let index = 0; index < starts.length; index += 1) {
    const from = starts[index]
    let to = index + 1 < starts.length ? starts[index + 1] - 1 : lines.length - 1
    while (to >= from && lines[to].trim() === '') to -= 1
    if (to < from) continue
    chunks.push({ text: lines.slice(from, to + 1).join('\n'), start: contentStart + from, end: contentStart + to })
  }
  if (starts[0] > 0) {
    let to = starts[0] - 1
    while (to >= 0 && lines[to].trim() === '') to -= 1
    if (to >= 0) chunks.unshift({ text: lines.slice(0, to + 1).join('\n'), start: contentStart, end: contentStart + to })
  }
  return chunks.length > 1 ? chunks : undefined
}

/**
 * Collect every acceptance card in plan Markdown, in source order.
 *
 * Cards are plain fenced blocks; a block that still holds several cards is
 * split first. Tagged blocks (a mermaid diagram, for example) are not cards.
 * Each result carries `position` (1-based card order), `number`/`title` from
 * the `卡N` header, the four field values, `gaps`, `complete`, and its source
 * line window.
 */
export function acceptanceCards(markdown) {
  const cards = []
  for (const block of parseBlocks(String(markdown ?? ''))) {
    if (block.type !== 'code') continue
    const chunks = cardChunks(block)
    if (chunks !== undefined) {
      for (const chunk of chunks) {
        const card = readAcceptanceCard(chunk.text)
        if (card === undefined) continue
        cards.push({ ...card, position: cards.length + 1, start: chunk.start, end: chunk.end })
      }
      continue
    }
    const card = readAcceptanceCard(block.text)
    if (card === undefined) continue
    cards.push({ ...card, position: cards.length + 1, start: block.start, end: block.end })
  }
  return cards
}

/**
 * Return the 0-based line indices of `current` that were not matched by an
 * LCS against `previous`. Deleted lines have no representation; modified and
 * inserted lines are marked.
 */
export function diffLines(previous, current) {
  const a = previous.split('\n')
  const b = current.split('\n')
  if (a.length === 0) return new Set(b.map((_line, index) => index))
  const changed = new Set()
  if (a.length * b.length > 4_000_000) {
    const counts = new Map()
    for (const line of a) counts.set(line, (counts.get(line) ?? 0) + 1)
    for (let j = 0; j < b.length; j += 1) {
      const left = counts.get(b[j]) ?? 0
      if (left > 0) counts.set(b[j], left - 1)
      else changed.add(j)
    }
    return changed
  }
  const width = b.length + 1
  const dp = new Uint32Array((a.length + 1) * width)
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      dp[i * width + j] = a[i] === b[j]
        ? dp[(i + 1) * width + j + 1] + 1
        : Math.max(dp[(i + 1) * width + j], dp[i * width + j + 1])
    }
  }
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i += 1; j += 1 }
    else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) i += 1
    else { changed.add(j); j += 1 }
  }
  while (j < b.length) { changed.add(j); j += 1 }
  return changed
}

/**
 * Similarity of two lines on a 0..1 scale: 1 - (character edits / longer length).
 * Used to reject accidental line pairings before showing character spans.
 */
export function lineSimilarity(previous, current) {
  const a = Array.from(String(previous ?? ''))
  const b = Array.from(String(current ?? ''))
  if (a.length === 0 && b.length === 0) return 1
  if (a.length === 0 || b.length === 0) return 0
  let prevRow = new Uint32Array(b.length + 1)
  for (let j = 0; j <= b.length; j += 1) prevRow[j] = j
  for (let i = 1; i <= a.length; i += 1) {
    const row = new Uint32Array(b.length + 1)
    row[0] = i
    for (let j = 1; j <= b.length; j += 1) {
      row[j] = Math.min(prevRow[j] + 1, row[j - 1] + 1, prevRow[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    prevRow = row
  }
  return 1 - prevRow[b.length] / Math.max(a.length, b.length)
}

/**
 * Character-level diff of one line pair for the round overlay.
 *
 * Returns undefined when the change is noise the reader should not see in red:
 * - only whitespace differs (an added or removed space is invisible, and a
 *   whole-line re-wrap is never worth marking);
 * - the edit spans more than 60% of the longer line — that is a rewrite, not a
 *   character tweak, so the caller falls back to the plain line marking.
 *
 * Otherwise returns merged `[start, end)` ranges over `current` (0-based, end
 * exclusive) covering exactly the inserted/replaced characters. Deletions are
 * not represented; they already have no line in the new plan.
 */
export function charSpans(previous, current) {
  const a = Array.from(String(previous ?? ''))
  const b = Array.from(String(current ?? ''))
  if (a.join('').replace(/\s+/g, '') === b.join('').replace(/\s+/g, '')) return undefined
  const n = a.length
  const m = b.length
  if (n === 0 && m === 0) return undefined
  if (n === 0) return [[0, m]]
  if (m === 0) return null
  // A line pair that is mostly different is an accidental pairing from the
  // LCS walk; let the caller try other offsets or mark the whole line.
  if (lineSimilarity(a.join(''), b.join('')) < 0.5) return undefined
  // Common prefix/suffix first keeps the DP small for LLM tweaks.
  let p = 0
  while (p < n && p < m && a[p] === b[p]) p += 1
  let s = 0
  while (s < n - p && s < m - p && a[n - 1 - s] === b[m - 1 - s]) s += 1
  const mid = a.slice(p, n - s)
  const midb = b.slice(p, m - s)
  if (mid.length * midb.length > 250_000) return null
  const width = midb.length + 1
  const dp = new Uint32Array((mid.length + 1) * width)
  for (let i = mid.length - 1; i >= 0; i -= 1) {
    for (let j = midb.length - 1; j >= 0; j -= 1) {
      dp[i * width + j] = mid[i] === midb[j]
        ? dp[(i + 1) * width + j + 1] + 1
        : Math.max(dp[(i + 1) * width + j], dp[i * width + j + 1])
    }
  }
  const runs = []
  let i = 0
  let j = 0
  while (i < mid.length && j < midb.length) {
    if (mid[i] === midb[j]) { i += 1; j += 1 }
    else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) i += 1
    else { runs.push([j, j + 1]); j += 1 }
  }
  if (j < midb.length) runs.push([j, midb.length])
  if (runs.length === 0) return null
  // Merge nearby edits: "A -> B" and ", C -> D" on one sentence read better as
  // two small marks than as alternating single-character highlights.
  const spans = []
  for (const run of runs) {
    const last = spans[spans.length - 1]
    if (last !== undefined && run[0] - last[1] <= 4) last[1] = run[1]
    else spans.push([run[0], run[1]])
  }
  for (const span of spans) { span[0] += p; span[1] += p }
  const touched = spans.reduce((total, span) => total + span[1] - span[0], 0)
  if (touched > Math.max(n, m) * 0.6) return undefined
  return spans
}

/**
 * Build a normalized view of plan Markdown with a back-map to source offsets.
 * Markdown punctuation is dropped and whitespace is collapsed, which lets a
 * selection taken from rendered text be located in the source.
 */
export function buildSourceMap(markdown, options = {}) {
  if (options.code === true) {
    const map = []
    let out = ''
    for (let i = 0; i < markdown.length; i += 1) {
      const ch = markdown[i]
      if (/\s/.test(ch)) {
        if (out.length > 0 && out[out.length - 1] !== ' ') { out += ' '; map.push(i) }
      } else {
        out += ch
        map.push(i)
      }
    }
    while (out.endsWith(' ')) { out = out.slice(0, -1); map.pop() }
    return { text: out, map }
  }
  const map = []
  let out = ''
  let i = 0
  let atLineStart = true
  let inFence = false
  let inLinkText = false

  const push = (ch, index) => {
    out += ch
    map.push(index)
  }
  const space = (index) => {
    if (out.length > 0 && out[out.length - 1] !== ' ') push(' ', index)
  }

  while (i < markdown.length) {
    const ch = markdown[i]

    if (inFence) {
      if (atLineStart) {
        const rest = markdown.slice(i)
        if (/^[ \t]{0,3}```/.test(rest)) {
          const newline = markdown.indexOf('\n', i)
          i = newline === -1 ? markdown.length : newline
          inFence = false
          continue
        }
        atLineStart = false
      }
      if (ch === '\n') { space(i); atLineStart = true; i += 1; continue }
      if (/\s/.test(ch)) { space(i); i += 1; continue }
      push(ch, i)
      i += 1
      continue
    }

    if (atLineStart) {
      const rest = markdown.slice(i)
      if (/^[ \t]{0,3}```/.test(rest)) {
        const newline = markdown.indexOf('\n', i)
        i = newline === -1 ? markdown.length : newline
        inFence = true
        continue
      }
      const heading = /^[ \t]{0,3}#{1,6}[ \t]+/.exec(rest)
      if (heading !== null) { i += heading[0].length; atLineStart = false; continue }
      const quote = /^[ \t]{0,3}>[ \t]?/.exec(rest)
      if (quote !== null) { i += quote[0].length; atLineStart = false; continue }
      const bullet = /^[ \t]{0,3}(?:[-*+]|\d+[.)])[ \t]+/.exec(rest)
      if (bullet !== null) { i += bullet[0].length; atLineStart = false; continue }
      atLineStart = false
    }

    if (ch === '\n') { space(i); atLineStart = true; i += 1; continue }
    if (/\s/.test(ch)) { space(i); i += 1; continue }

    // Inline code keeps its content verbatim; only the backtick markers are removed.
    if (ch === '`') {
      const newline = markdown.indexOf('\n', i + 1)
      const close = markdown.indexOf('`', i + 1)
      if (close === -1 || (newline !== -1 && close > newline)) { push(ch, i); i += 1; continue }
      for (let k = i + 1; k < close; k += 1) {
        const inner = markdown[k]
        if (/\s/.test(inner)) space(k)
        else push(inner, k)
      }
      i = close + 1
      continue
    }

    // Link text is rendered; the brackets and the destination are not.
    if (ch === '[') {
      const close = markdown.indexOf(']', i + 1)
      if (close !== -1 && markdown[close + 1] === '(' && markdown.indexOf(')', close + 2) !== -1) {
        inLinkText = true
        i += 1
        continue
      }
      push(ch, i)
      i += 1
      continue
    }
    if (inLinkText && ch === ']') {
      if (markdown[i + 1] === '(') {
        const close = markdown.indexOf(')', i + 2)
        if (close !== -1) {
          inLinkText = false
          i = close + 1
          continue
        }
      }
      inLinkText = false
      i += 1
      continue
    }

    // Emphasis markers are not rendered; underscores inside identifiers are.
    if (ch === '*' || ch === '_') {
      const previous = markdown[i - 1]
      const next = markdown[i + 1]
      const wordPrevious = previous !== undefined && /[\p{L}\p{N}]/u.test(previous)
      const wordNext = next !== undefined && /[\p{L}\p{N}]/u.test(next)
      if (wordPrevious && wordNext) { push(ch, i); i += 1; continue }
      i += 1
      continue
    }

    // Table cell separators are structural, not text.
    if (ch === '|') { i += 1; continue }

    if (ch === ']' && markdown[i + 1] === '(') {
      const close = markdown.indexOf(')', i + 2)
      if (close !== -1) { i = close + 1; continue }
    }

    push(ch, i)
    i += 1
  }

  while (out.endsWith(' ')) {
    out = out.slice(0, -1)
    map.pop()
  }
  return { text: out, map }
}
/** Collapse runs of whitespace and trim, for selection lookup. */
export function normalizeSelection(text) {
  return text.replace(/\s+/g, ' ').trim()
}

/** Convert a source offset to a 1-based line and column. */
export function lineColumnAt(source, offset) {
  const before = source.slice(0, offset)
  const line = before.split('\n').length
  const lastBreak = before.lastIndexOf('\n')
  const column = offset - lastBreak
  return { line, column }
}

/**
 * Resolve a rendered-text selection to 1-based source line/column bounds.
 *
 * @param markdown source document.
 * @param quote selection text.
 * @param scope optional 1-based inclusive source line window from the block
 *   that owns the selection, which disambiguates repeated text.
 * @returns `{ start, end }` or undefined when the selection cannot be located.
 */
export function locateSelection(markdown, quote, scope, prefix, scopeCode) {
  const needle = normalizeSelection(quote)
  if (needle === '') return undefined
  const normalizedPrefix = normalizeSelection(prefix ?? '')
  const full = buildSourceMap(markdown)

  const search = (text, map, offset) => {
    const attempts = []
    if (normalizedPrefix !== '') {
      attempts.push({ value: `${normalizedPrefix} ${needle}`, lead: normalizedPrefix.length + 1 })
      if (needle.length > 0) attempts.push({ value: `${normalizedPrefix}${needle}`, lead: normalizedPrefix.length })
    }
    attempts.push({ value: needle, lead: 0 })
    for (const attempt of attempts) {
      const index = text.indexOf(attempt.value)
      if (index === -1) continue
      const quoteIndex = index + attempt.lead
      if (quoteIndex < 0 || quoteIndex + needle.length > text.length) continue
      const start = offset + map[quoteIndex]
      const end = offset + map[quoteIndex + needle.length - 1] + 1
      return { start: lineColumnAt(markdown, start), end: lineColumnAt(markdown, end - 1) }
    }
    return undefined
  }

  let segment = ''
  let segmentOffset = 0
  if (scope !== undefined) {
    const lines = markdown.split('\n')
    const from = Math.max(1, scope.start) - 1
    const to = Math.min(lines.length, scope.end)
    for (let i = 0; i < from; i += 1) segmentOffset += lines[i].length + 1
    segment = lines.slice(from, to).join('\n')
    const partial = buildSourceMap(segment, { code: scopeCode === true })
    const found = search(partial.text, partial.map, segmentOffset)
    if (found !== undefined) return found
  }

  const raw = quote.trim()
  const rawSearch = (text, offset) => {
    if (raw === '') return undefined
    const index = text.indexOf(raw)
    if (index === -1) return undefined
    return {
      start: lineColumnAt(markdown, offset + index),
      end: lineColumnAt(markdown, offset + index + raw.length - 1),
    }
  }
  if (scope !== undefined) {
    const scoped = rawSearch(segment, segmentOffset)
    if (scoped !== undefined) return scoped
  }
  const global = rawSearch(markdown, 0)
  if (global !== undefined) return global

  // A DOM selection across block elements may omit the whitespace that the
  // source has at block boundaries. Compare again with all whitespace removed;
  // the character map still yields exact source line/column positions.
  const compact = (value, positions) => {
    const chars = []
    const mapped = []
    for (let k = 0; k < value.length; k += 1) {
      if (value[k] === ' ') continue
      chars.push(value[k])
      mapped.push(positions[k])
    }
    return { text: chars.join(''), map: mapped }
  }
  const compactNeedle = needle.replace(/ /g, '')
  const compactPrefix = normalizedPrefix.replace(/ /g, '')
  const compactSearch = (text, positions, offset) => {
    if (compactNeedle === '') return undefined
    const source = compact(text, positions)
    const attempts = []
    if (compactPrefix !== '') {
      attempts.push({ value: compactPrefix + compactNeedle, lead: compactPrefix.length })
    }
    attempts.push({ value: compactNeedle, lead: 0 })
    for (const attempt of attempts) {
      const index = source.text.indexOf(attempt.value)
      if (index === -1) continue
      const quoteIndex = index + attempt.lead
      if (quoteIndex < 0 || quoteIndex + compactNeedle.length > source.text.length) continue
      const start = offset + source.map[quoteIndex]
      const end = offset + source.map[quoteIndex + compactNeedle.length - 1] + 1
      return { start: lineColumnAt(markdown, start), end: lineColumnAt(markdown, end - 1) }
    }
    return undefined
  }
  if (scope !== undefined) {
    const scopedMap = buildSourceMap(segment, { code: scopeCode === true })
    const scopedCompact = compactSearch(scopedMap.text, scopedMap.map, segmentOffset)
    if (scopedCompact !== undefined) return scopedCompact
  }
  const nested = compactSearch(full.text, full.map, 0)
  if (nested !== undefined) return nested
  return search(full.text, full.map, 0)
}
/** Render the structured feedback sent to the agent for a set of annotations. */
export function formatAnnotations(annotations) {
  return annotations.map((annotation, index) => {
    const start = `L${annotation.start.line}:c${annotation.start.column}`
    const end = `L${annotation.end.line}:c${annotation.end.column}`
    const note = String(annotation.note ?? '').trim()
    return `批注${index + 1}:\n引用：${start} ~ ${end}\n批注内容：${note}`
  }).join('\n\n')
}

/** Build the session address used for a session or subagent history read. */
export function sessionAddressFor(subagent) {
  return subagent === undefined
    ? { kind: 'session' }
    : { kind: 'subagent', parentSessionId: subagent.parentSessionId, childSessionId: subagent.childSessionId, mode: subagent.mode }
}
