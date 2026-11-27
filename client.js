/**
 * Enhanced plan review: annotated drafts, structured change requests, and a
 * red diff against the previous round.
 *
 * This file is assembled by `build.mjs`, which splices `lib/core.js` in place
 * of the CORE marker. It must stay plain JavaScript: the module loader hands
 * it `require` for React only, and the Host's plugin guidance forbids relying
 * on Harness Client packages.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-plugin-plan-ex',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    /**
     * Pure helpers for the enhanced plan review UI.
     *
     * This module is deliberately free of React, DOM, and Harness imports: it is
     * unit tested directly and embedded into `client.js` by `build.mjs`.
     */

    /** Matches a submitted plan in a logged native call or PTC dispatch. */
    function submittedPlan(event) {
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
    function planTitle(markdown) {
      const match = /^#\s+(\S[^\r\n]*)/.exec(markdown.trim())
      return match === null ? undefined : match[1]
    }

    /** Parse a `dsh-resource://plan/...` address. */
    function parsePlanAddress(address) {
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
    function isReviewPreviewAddress(address) {
      return /^dsh-resource:\/\/plan-review\/[^/?#]+\/[^/?#]+$/.test(address)
    }

    /** Collect every submitted plan from a batch of logged events, in log order. */
    function collectPlans(records) {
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
    function planSeries(plans, title) {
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
    function parseBlocks(markdown) {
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
    function hasAcceptanceSection(markdown) {
      for (const line of markdown.split('\n')) {
        if (/^\s{0,3}#{1,6}\s*.*?(验收卡|验收标准|acceptance\s*cards?|acceptance\s*criteria)/i.test(line)) return true
      }
      return /完成条件[\s\S]*收益信号[\s\S]*停滞判据[\s\S]*停后动作/.test(markdown)
    }

    /** Labels of the four lines every acceptance card carries, in required order. */
    const CARD_FIELDS = ['完成条件', '收益信号', '停滞判据', '停后动作']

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
    function readAcceptanceCard(text) {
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
    function cardChunks(block) {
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
    function acceptanceCards(markdown) {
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
    function diffLines(previous, current) {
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
    function lineSimilarity(previous, current) {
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
    function charSpans(previous, current) {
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
    function buildSourceMap(markdown, options = {}) {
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
    function normalizeSelection(text) {
      return text.replace(/\s+/g, ' ').trim()
    }

    /** Convert a source offset to a 1-based line and column. */
    function lineColumnAt(source, offset) {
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
    function locateSelection(markdown, quote, scope, prefix, scopeCode) {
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
    function formatAnnotations(annotations) {
      return annotations.map((annotation, index) => {
        const start = `L${annotation.start.line}:c${annotation.start.column}`
        const end = `L${annotation.end.line}:c${annotation.end.column}`
        const note = String(annotation.note ?? '').trim()
        return `批注${index + 1}:\n引用：${start} ~ ${end}\n批注内容：${note}`
      }).join('\n\n')
    }

    /** Build the session address used for a session or subagent history read. */
    function sessionAddressFor(subagent) {
      return subagent === undefined
        ? { kind: 'session' }
        : { kind: 'subagent', parentSessionId: subagent.parentSessionId, childSessionId: subagent.childSessionId, mode: subagent.mode }
    }

    const NS = 'plan-ex'
    const PREVIEW_ID = '@local/dsh-plugin-plan-ex'
    const annotationStore = new Map()
    let nextAnnotationId = 0

    const TEXT = {
      zh: {
        'meta.title': '计划审阅批注',
        'meta.description': '为计划预览增加划词批注、结构化的“要求修改”消息，以及第 2 轮起的红色差异；每张验收卡是独立、可换行的代码块。',
        'preview.title': '计划',
        'preview.loading': '正在读取计划…',
        'preview.failed': '无法读取计划',
        'preview.unavailable': '计划预览不可用',
        'preview.expired': '临时计划预览已失效，请从仍在等待审批的卡片重新打开。',
        'preview.empty': '这份计划没有可显示的内容。',
        'annotate.add': '添加批注',
        'annotate.toggle': '批注',
        'annotate.toggleHint': '选中计划正文后可添加批注',
        'annotate.count': '{count} 条批注',
        'annotate.panelTitle': '批注',
        'annotate.placeholder': '输入批注内容…',
        'annotate.delete': '删除批注',
        'annotate.index': '批注 {index}',
        'annotate.empty': '选中计划正文，点击浮动的“添加批注”即可开始。',
        'annotate.useSystemButton': '完成后点击审阅卡上的『要求修改』发送',
        'annotate.sending': '正在发送…',
        'annotate.sent': '修改要求已发送，等待计划更新。',
        'annotate.noteRequired': '请为每条批注填写批注内容。',
        'annotate.noReview': '当前没有等待审阅的计划。',
        'annotate.locateFailed': '无法定位选区，请重新选择一段正文。',
        'annotate.singleCodeBlock': '批注不能跨验收卡或代码块；请在一张卡内选择。',
        'annotate.failed': '发送失败：{message}',
        'cards.missing': '本计划未包含「验收卡」代码块（完成条件 / 收益信号 / 停滞判据 / 停后动作）。',
        'cards.incomplete': '验收卡 {complete}/{total} 张完整：{detail}',
        'cards.gap': '卡{card} 缺「{fields}」',
        'cards.field.outcome': '完成条件',
        'cards.field.signal': '收益信号',
        'cards.field.stall': '停滞判据',
        'cards.field.stop': '停后动作',
        'cards.fieldSeparator': '、',
        'cards.gapSeparator': '；',
        'diff.round': '第 {round} 轮',
        'diff.legend': '红色为相对上一轮的修改',
        'common.close': '关闭',
      },
      en: {
        'meta.title': 'Plan review annotations',
        'meta.description': 'Adds selection comments, structured change requests, red round-over-round diffs, and one wrapping code block per acceptance card to the plan preview.',
        'preview.title': 'Plan',
        'preview.loading': 'Loading plan…',
        'preview.failed': 'Could not load plan',
        'preview.unavailable': 'Plan preview is unavailable',
        'preview.expired': 'This temporary plan preview has expired. Reopen it from the pending review card.',
        'preview.empty': 'This plan has no displayable content.',
        'annotate.add': 'Add comment',
        'annotate.toggle': 'Comments',
        'annotate.toggleHint': 'Select plan text to add a comment',
        'annotate.count': '{count} comments',
        'annotate.panelTitle': 'Comments',
        'annotate.placeholder': 'Write a comment…',
        'annotate.delete': 'Delete comment',
        'annotate.index': 'Comment {index}',
        'annotate.empty': 'Select plan text and use the floating “Add comment” button to start.',
        'annotate.useSystemButton': 'When ready, click “Request changes” on the review card',
        'annotate.sending': 'Sending…',
        'annotate.sent': 'Change request sent; waiting for the revised plan.',
        'annotate.noteRequired': 'Write a comment for every annotation.',
        'annotate.noReview': 'There is no plan awaiting review.',
        'annotate.locateFailed': 'Could not locate that selection. Select a span of plan text again.',
        'annotate.singleCodeBlock': 'A comment cannot span acceptance cards or code blocks; select inside one card.',
        'annotate.failed': 'Could not send: {message}',
        'cards.missing': 'This plan has no acceptance-card code block (outcome / signal / stall criterion / stop action).',
        'cards.incomplete': 'Acceptance cards complete: {complete}/{total} — {detail}',
        'cards.gap': 'card {card} is missing {fields}',
        'cards.field.outcome': 'completion condition',
        'cards.field.signal': 'benefit signal',
        'cards.field.stall': 'stall criterion',
        'cards.field.stop': 'stop action',
        'cards.fieldSeparator': ', ',
        'cards.gapSeparator': '; ',
        'diff.round': 'Round {round}',
        'diff.legend': 'Red marks what changed from the previous round',
        'common.close': 'Close',
      },
    }

    // The four card labels are fixed product vocabulary; only their display
    // name in the incomplete-card hint follows the active locale.
    const CARD_FIELD_KEYS = {
      '完成条件': 'cards.field.outcome',
      '收益信号': 'cards.field.signal',
      '停滞判据': 'cards.field.stall',
      '停后动作': 'cards.field.stop',
    }

    const STYLE = `
.px-root{height:100%;display:flex;flex-direction:column;position:relative;overflow:hidden;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}
.px-topbar{flex:none;display:flex;align-items:center;gap:8px;min-height:38px;padding:6px 14px;border-bottom:1px solid var(--dsw-alias-border-l1);box-sizing:border-box}
.px-round{flex:none;font-size:12px;font-weight:600;color:var(--dsw-alias-brand-primary)}
.px-legend{flex:1;min-width:0;font-size:11px;line-height:16px;color:var(--dsw-alias-state-error-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.px-legend::before{content:"";display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:5px;background:var(--dsw-alias-state-error-primary);vertical-align:0}
.px-spacer{flex:1}
.px-toggle{flex:none;box-sizing:border-box;height:26px;padding:0 9px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:24px;cursor:pointer}
.px-toggle:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
.px-toggle[data-active=true]{color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}
.px-main{flex:1;display:flex;min-height:0;position:relative;container-type:inline-size}
.px-scroll{flex:1;min-width:0;overflow:auto;padding:20px 24px 36px;box-sizing:border-box;position:relative}
.px-document{color:var(--dsw-alias-label-primary);font-size:14px;line-height:1.75;overflow-wrap:anywhere}
.px-document h1,.px-document h2,.px-document h3,.px-document h4,.px-document h5,.px-document h6{margin:1.1em 0 .5em;line-height:1.35;font-weight:600}
.px-document h1{font-size:22px;margin-top:.2em}
.px-document h2{font-size:18px;border-bottom:1px solid var(--dsw-alias-border-l1);padding-bottom:.25em}
.px-document h3{font-size:16px}
.px-document h4,.px-document h5,.px-document h6{font-size:14px}
.px-document p{margin:.55em 0}
.px-document ul,.px-document ol{margin:.4em 0;padding-left:1.4em}
.px-document li{margin:.2em 0}
.px-document blockquote{margin:.6em 0;padding:.2em .9em;border-left:2px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary)}
.px-document hr{border:0;border-top:1px solid var(--dsw-alias-border-l1);margin:1em 0}
.px-document a{color:var(--dsw-alias-brand-primary);text-decoration:none}
.px-document a:hover{text-decoration:underline}
.px-document code{font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:.9em;background:var(--dsw-alias-bg-layer-2);border-radius:4px;padding:.1em .3em}
.px-document pre{margin:.6em 0;padding:12px 14px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);overflow:auto;line-height:1.55}
.px-document pre[data-plan-ex-card-gap]{border-style:dashed;border-color:var(--dsw-alias-state-warn-primary)}
.px-document pre code{background:none;padding:0;font-size:12.5px;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word}
.px-document table{border-collapse:collapse;margin:.7em 0;font-size:13px;display:block;overflow:auto}
.px-document th,.px-document td{border:1px solid var(--dsw-alias-border-l1);padding:5px 9px;text-align:left;vertical-align:top}
.px-document th{background:var(--dsw-alias-bg-layer-2);font-weight:600}
.px-changed{color:var(--dsw-alias-state-error-primary)}
.px-changed a{color:inherit}
.px-line{display:block}
.px-hit{background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 16%, transparent);border-radius:2px;box-decoration-break:clone;-webkit-box-decoration-break:clone}
.px-code .px-hit{background:none;color:var(--dsw-alias-state-error-primary);font-weight:600;text-decoration:underline;text-decoration-color:color-mix(in srgb, var(--dsw-alias-state-error-primary) 45%, transparent)}
.px-cards-missing{margin:0 0 18px;padding:8px 10px;border:1px dashed var(--dsw-alias-border-l2);border-radius:8px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.px-cards-incomplete{margin:0 0 18px;padding:8px 10px;border:1px dashed var(--dsw-alias-state-warn-primary);border-radius:8px;font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary)}
.px-float{position:absolute;z-index:20;transform:translate(-50%,-100%);box-sizing:border-box;height:30px;padding:0 11px;border:none;border-radius:7px;background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-base);font:inherit;font-size:12px;line-height:30px;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.18);white-space:nowrap}
.px-float:hover{filter:brightness(1.06)}
.px-panel{flex:none;width:clamp(240px,40%,340px);min-height:0;display:flex;flex-direction:column;border-left:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);box-sizing:border-box}
.px-panel-head{flex:none;display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--dsw-alias-border-l1);font-size:13px;font-weight:600}
.px-panel-count{font-weight:400;color:var(--dsw-alias-label-secondary);font-size:12px}
.px-panel-body{flex:1;min-height:0;overflow:auto;padding:10px 12px;display:flex;flex-direction:column;gap:10px}
.px-empty{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);padding:4px 2px}
.px-annotation{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-base);padding:9px 10px;display:flex;flex-direction:column;gap:6px}
.px-ann-head{display:flex;align-items:center;gap:6px}
.px-ann-name{font-size:12px;font-weight:600;flex:1;min-width:0}
.px-icon-btn{flex:none;width:20px;height:20px;padding:0;border:none;border-radius:4px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:14px;line-height:18px;cursor:pointer}
.px-icon-btn:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
.px-cite{font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:10.5px;line-height:15px;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.px-quote{margin:0;padding:5px 8px;border-left:2px solid var(--dsw-alias-state-warn-primary);background:var(--dsw-alias-bg-layer-2);font-size:11.5px;line-height:16px;color:var(--dsw-alias-label-secondary);max-height:64px;overflow:auto;white-space:pre-wrap}
.px-textarea{width:100%;box-sizing:border-box;min-height:62px;resize:vertical;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:17px;padding:6px 8px}
.px-textarea:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}
.px-panel-foot{flex:none;border-top:1px solid var(--dsw-alias-border-l1);padding:9px 12px}
.px-foot-status{flex:1;min-width:0;font-size:11px;line-height:15px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.px-foot-status[data-kind=error]{color:var(--dsw-alias-state-error-primary)}
.px-foot-status[data-kind=success]{color:var(--dsw-alias-state-success-primary)}
.px-message{padding:24px;font-size:13px;line-height:19px;color:var(--dsw-alias-label-secondary)}
.px-message p{margin:6px 0 0}
@container (max-width:680px){
.px-panel{position:absolute;top:0;right:0;bottom:0;width:min(340px,92%);z-index:10;border-left:1px solid var(--dsw-alias-border-l1);box-shadow:-12px 0 28px rgba(0,0,0,.14)}
}
@media (max-width:760px){
.px-scroll{padding:16px 18px 28px}
}
`

    function translate(dict, key, values) {
      let text = dict[key] ?? TEXT.en[key] ?? key
      if (values !== undefined) {
        for (const [name, value] of Object.entries(values)) text = text.split(`{${name}}`).join(String(value))
      }
      return text
    }

    function installStyles(ctx) {
      ctx.effect(() => {
        if (typeof document === 'undefined') return () => {}
        const tag = document.createElement('style')
        tag.dataset.dshPluginPlanEx = ''
        tag.textContent = STYLE
        document.head.appendChild(tag)
        return () => { tag.remove() }
      }, 'plan-ex: styles')
    }

    function readSessionPlans(ctx, address, signal) {
      return (async () => {
        const first = await ctx.remote.session.events({ address, maxMessages: 200 }, signal)
        if (!first.ok) return []
        let records = first.value.records.slice()
        let hasMore = first.value.hasMore
        let cursor = first.value.cursor
        // A first page can contain only the newest plan. Keep reading a few more
        // pages even when the page reports no more, so a revision still finds
        // the round it replaced.
        for (let page = 0; page < 40; page += 1) {
          if (collectPlans(records).length >= 12) break
          if (!hasMore && page >= 2) break
          const beforeSeq = records[0]?.event.seq
          if (beforeSeq === undefined) break
          const next = await ctx.remote.session.page({ address, throughSeq: cursor, beforeSeq, maxMessages: 200 }, signal)
          if (!next.ok) break
          const older = next.value.records
          if (older.length === 0) break
          const oldestSeq = older[0]?.event.seq
          if (oldestSeq !== undefined && records.some(record => record.event?.seq === oldestSeq)) break
          records = [...older, ...records]
          hasMore = next.value.hasMore
          cursor = next.value.cursor ?? cursor
        }
        return collectPlans(records)
      })().catch(() => [])
    }

    function renderInline(text, keyBase) {
      const nodes = []
      const pattern = /(\*\*[^*\n]+\*\*|__[^_\n]+__|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\)|\*[^*\n]+\*|_[^_\n]+_|https?:\/\/[^\s<]+)/g
      let last = 0
      let index = 0
      let match
      while ((match = pattern.exec(text)) !== null) {
        if (match.index > last) nodes.push(text.slice(last, match.index))
        const token = match[0]
        const key = `${keyBase}-${index}`
        index += 1
        if (token.startsWith('**') && token.endsWith('**')) nodes.push(h('strong', { key }, renderInline(token.slice(2, -2), key)))
        else if (token.startsWith('__') && token.endsWith('__')) nodes.push(h('strong', { key }, renderInline(token.slice(2, -2), key)))
        else if (token.startsWith('`') && token.endsWith('`')) nodes.push(h('code', { key }, token.slice(1, -1)))
        else if (token.startsWith('[')) {
          const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(token)
          if (link !== null && !/^(?:javascript|data|vbscript):/i.test(link[2])) {
            nodes.push(h('a', { key, href: link[2], target: '_blank', rel: 'noreferrer' }, link[1]))
          } else nodes.push(token)
        } else if (token.startsWith('*') && token.endsWith('*')) nodes.push(h('em', { key }, renderInline(token.slice(1, -1), key)))
        else if (token.startsWith('_') && token.endsWith('_')) nodes.push(h('em', { key }, renderInline(token.slice(1, -1), key)))
        else if (/^https?:/i.test(token)) nodes.push(h('a', { key, href: token, target: '_blank', rel: 'noreferrer' }, token))
        else nodes.push(token)
        last = match.index + token.length
      }
      if (last < text.length) nodes.push(text.slice(last))
      return nodes
    }


    function intersects(startLine, endLine, changed) {
      for (let line = startLine; line <= endLine; line += 1) {
        if (changed.has(line - 1)) return true
      }
      return false
    }

    // Per-line character diff of the previous plan text, so a changed line is
    // highlighted only over its edited characters instead of the whole row.
    function buildLineHits(previousMarkdown, currentMarkdown, changed) {
      const hits = new Map()
      if (previousMarkdown === undefined || currentMarkdown === undefined || changed.size === 0) return hits
      const oldLines = String(previousMarkdown).split('\n')
      const newLines = String(currentMarkdown).split('\n')
      // Pair each changed line with its best match among nearby lines; pure
      // insertions and real rewrites stay unpaired and keep full marking.
      const pairs = []
      for (const index of changed) {
        const current = newLines[index]
        if (current === undefined || current.trim() === '') continue
        let best = null
        let bestSim = 0
        for (let offset = -4; offset <= 4; offset += 1) {
          const candidateIndex = index + offset
          if (candidateIndex < 0 || candidateIndex >= oldLines.length) continue
          const candidate = oldLines[candidateIndex]
          if (candidate === undefined || candidate.trim() === '') continue
          const similarity = lineSimilarity(candidate, current)
          if (similarity > bestSim) { bestSim = similarity; best = { candidate, candidateIndex } }
        }
        if (best !== null && bestSim >= 0.5) pairs.push({ index, ...best })
      }
      // One old line may only serve one new line: keep the better pairing.
      const used = new Set()
      pairs.sort((left, right) => lineSimilarity(right.candidate, newLines[right.index]) - lineSimilarity(left.candidate, newLines[left.index]))
      for (const pair of pairs) {
        if (used.has(pair.candidateIndex)) continue
        used.add(pair.candidateIndex)
        const spans = charSpans(pair.candidate, newLines[pair.index])
        if (spans !== undefined && spans !== null && spans.length > 0) hits.set(pair.index, spans)
      }
      return hits
    }

    // Render one source line as plain text; when `spans` gives character ranges
    // the edited parts get a red background and the rest stays neutral.
    function renderTextLine(text, spans, keyBase) {
      if (spans === undefined || spans.length === 0) return text
      const nodes = []
      let cursor = 0
      for (let index = 0; index < spans.length; index += 1) {
        const start = Math.max(cursor, spans[index][0])
        const end = Math.min(text.length, spans[index][1])
        if (end <= start) continue
        if (start > cursor) nodes.push(text.slice(cursor, start))
        nodes.push(h('span', { key: `${keyBase}-hit-${index}`, className: 'px-hit' }, text.slice(start, end)))
        cursor = end
      }
      if (cursor < text.length) nodes.push(text.slice(cursor))
      return nodes
    }

    function renderBlock(block, key, changed, lineHits) {
      const className = []
      if (intersects(block.start, block.end, changed)) className.push('px-changed')
      const extra = className.length === 0 ? {} : { className: className.join(' ') }
      const common = { key, 'data-src-line': block.start, 'data-src-end': block.end, ...extra }
      switch (block.type) {
        case 'heading': {
          const level = Math.min(6, Math.max(1, block.level))
          return h(`h${level}`, common, renderInline(block.text, key))
        }
        case 'paragraph': {
          const lines = String(block.text).split('\n')
          if (lines.length > 1) {
            return h('p', common, lines.map((line, index) => {
              const srcLine = block.start + index
              return h('span', { key: `l${index}`, className: 'px-line' }, ...(lineHits?.get(srcLine - 1) === undefined ? renderInline(line, `${key}-l${index}`) : renderTextLine(line, lineHits.get(srcLine - 1), `${key}-l${index}`)))
            }))
          }
          const spans = lineHits?.get(block.start - 1)
          return h('p', common, spans === undefined ? renderInline(block.text, key) : renderTextLine(block.text, spans, key))
        }
        case 'quote':
          return h('blockquote', common, renderInline(block.text.replace(/\n/g, ' '), key))
        case 'hr':
          return h('hr', common)
        case 'code': {
          const chunks = cardChunks(block)
          if (chunks !== undefined) {
            return chunks.map((chunk, index) => {
              const classes = []
              if (intersects(chunk.start, chunk.end, changed)) classes.push('px-changed')
              const props = {
                key: `${key}-card-${index}`,
                'data-src-line': chunk.start,
                'data-src-end': chunk.end,
                'data-plan-ex-code': '',
              }
              if (classes.length > 0) props.className = classes.join(' ')
              const card = readAcceptanceCard(chunk.text)
              if (card !== undefined && card.gaps.length > 0) props['data-plan-ex-card-gap'] = card.gaps.join(' ')
              const codeLines = String(chunk.text).split('\n').map((line, lineIndex) => {
                const spans = lineHits?.get(chunk.start + lineIndex - 1)
                return h('span', { key: lineIndex, className: 'px-line px-code' }, ...(spans === undefined ? [line] : renderTextLine(line, spans, `${key}-card-${index}-l${lineIndex}`)))
              })
              return h('pre', props, h('code', { className: block.lang === '' ? undefined : `language-${block.lang}` }, ...codeLines))
            })
          }
          const codeLines = String(block.text).split('\n').map((line, lineIndex) => {
            const spans = lineHits?.get(block.start + lineIndex)
            return h('span', { key: lineIndex, className: 'px-line px-code' }, ...(spans === undefined ? [line] : renderTextLine(line, spans, `${key}-l${lineIndex}`)))
          })
          const props = { ...common, 'data-plan-ex-code': '' }
          const card = readAcceptanceCard(block.text)
          if (card !== undefined && card.gaps.length > 0) props['data-plan-ex-card-gap'] = card.gaps.join(' ')
          return h('pre', props, h('code', { className: block.lang === '' ? undefined : `language-${block.lang}` }, ...codeLines))
        }
        case 'table':
          return h('div', { key, className: 'px-table-wrap' },
            h('table', null,
              h('thead', null, h('tr', { 'data-src-line': block.start, 'data-src-end': block.start, className: changed.has(block.start - 1) ? 'px-changed' : undefined },
                block.header.map((cell, index) => h('th', { key: index }, renderInline(cell, `${key}-h${index}`))))),
              h('tbody', null, block.rows.map((row, rowIndex) => h('tr', {
                key: rowIndex,
                'data-src-line': block.rowLines[rowIndex],
                'data-src-end': block.rowLines[rowIndex],
                className: changed.has(block.rowLines[rowIndex] - 1) ? 'px-changed' : undefined,
              }, row.map((cell, cellIndex) => h('td', { key: cellIndex }, renderInline(cell, `${key}-${rowIndex}-${cellIndex}`))))))))
        case 'list': {
          const items = block.items.map((item, index) => h('li', {
            key: index,
            'data-src-line': item.start,
            'data-src-end': item.start,
            className: changed.has(item.start - 1) ? 'px-changed' : undefined,
            style: item.indent > 0 ? { marginLeft: `${item.indent * 16}px` } : undefined,
          }, item.checked === undefined
            ? (lineHits?.get(item.start - 1) === undefined ? renderInline(item.text, `${key}-${index}`) : renderTextLine(item.text, lineHits.get(item.start - 1), `${key}-${index}`))
            : [h('input', { key: 'check', type: 'checkbox', checked: item.checked, readOnly: true, disabled: true }), ' ', renderInline(item.text, `${key}-${index}`)]))
          return h(block.ordered ? 'ol' : 'ul', { key }, items)
        }
        default:
          return null
      }
    }

    function sameChanged(left, right) {
      if (left === right) return true
      if (left.size !== right.size) return false
      for (const line of left) if (!right.has(line)) return false
      return true
    }

    const PlanDocument = React.memo(function PlanDocument({ markdown, changed, lineHits }) {
      const blocks = useMemo(() => parseBlocks(markdown), [markdown])
      if (blocks.length === 0) return null
      return h('div', { className: 'px-document' }, blocks.map((block, index) => renderBlock(block, `b${index}`, changed, lineHits)))
    }, (previous, next) => previous.markdown === next.markdown && sameChanged(previous.changed, next.changed) && previous.lineHits === next.lineHits)

    class PlanExBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { error: null }
      }

      static getDerivedStateFromError(error) {
        return { error }
      }

      componentDidCatch(error) {
        if (typeof console !== 'undefined') console.error('plan-ex: preview failed', error)
      }

      render() {
        if (this.state.error !== null) {
          return h('div', { className: 'px-message', role: 'alert' },
            h('div', null, this.props.t('preview.failed')),
            h('p', null, this.state.error instanceof Error ? this.state.error.message : String(this.state.error)))
        }
        return this.props.children
      }
    }

    function planReviewQuestion(pending) {
      if (pending === undefined || pending === null || pending.kind !== 'plan-review') return undefined
      const questions = pending.questions ?? []
      return questions.find(question => question !== undefined && question.intent !== undefined && question.intent.kind === 'plan-review') ?? questions[0]
    }

    function planReviewMatches(question, callId, planMarkdown) {
      if (question === undefined) return false
      const wanted = question.intent?.callId
      if (wanted !== undefined && callId !== undefined) return String(wanted) === String(callId)
      return question.detail === planMarkdown
    }

    function isAnswerable(pending) {
      return pending !== undefined && pending.review === undefined
        && (typeof pending.snapshot !== 'function' || pending.snapshot().channel !== 'none')
    }

    function PlanExPreview(props) {
      const { useTabInfo, useResource, useSessionStatus, sessionId, loadPlans, t } = props
      const tab = useTabInfo()
      const address = tab.tab.navigation.address
      const resource = useResource(address)
      const temporary = isReviewPreviewAddress(address)
      const params = tab.tab.navigation.params
      const plan = temporary
        ? (params !== undefined && 'planReview' in params ? params.planReview : undefined)
        : resource.value
      const parsedAddress = temporary ? undefined : parsePlanAddress(address)
      const callId = parsedAddress === undefined ? undefined : parsedAddress.callId
      const pending = useSessionStatus(snapshot => sessionId === undefined ? undefined : snapshot.get(sessionId)?.pendingInteraction)
      const reviewQuestion = planReviewQuestion(pending)
      const reviewMatches = planReviewMatches(reviewQuestion, callId, plan?.markdown)

      const key = `${String(sessionId ?? '')}:${callId ?? address}`
      const [annotations, setAnnotations] = useState(() => annotationStore.get(key) ?? [])
      const [panelOpen, setPanelOpen] = useState(() => (annotationStore.get(key) ?? []).length > 0)
      const [plans, setPlans] = useState([])
      const [floating, setFloating] = useState(null)
      const [busy, setBusy] = useState(false)
      const [sent, setSent] = useState(false)
      const [error, setError] = useState(null)
      const rootRef = useRef(null)
      const documentRef = useRef(null)
      const textareaRefs = useRef({})
      const storeKeyRef = useRef(key)
      const annotationsRef = useRef(annotations)

      useEffect(() => { annotationsRef.current = annotations }, [annotations])
      useEffect(() => {
        if (storeKeyRef.current !== key) { storeKeyRef.current = key; return }
        annotationStore.set(key, annotations)
      }, [key, annotations])
      useEffect(() => { setAnnotations(annotationStore.get(key) ?? []); setPanelOpen((annotationStore.get(key) ?? []).length > 0); setSent(false); setError(null); setFloating(null) }, [key])
      useEffect(() => {
        if (plan === undefined || loadPlans === undefined) return undefined
        const controller = new AbortController()
        setPlans([])
        loadPlans(temporary ? undefined : address, controller.signal).then(list => { if (!controller.signal.aborted) setPlans(list) }, () => { if (!controller.signal.aborted) setPlans([]) })
        return () => controller.abort()
      }, [loadPlans, plan?.markdown, temporary, address])

      // Cards are only actionable when they parse as fenced blocks; the
      // summary below reads them. The missing-section note keeps the original
      // section-level check, so a legacy heading alone is not flagged.
      const cards = useMemo(() => plan === undefined ? [] : acceptanceCards(plan.markdown), [plan?.markdown])
      const hasCards = useMemo(() => plan === undefined ? false : hasAcceptanceSection(plan.markdown), [plan?.markdown])
      // A card that misses a field cannot be verified; name every gap once at
      // the top so the reviewer knows what to ask for before approving.
      const cardGaps = useMemo(() => cards.filter(card => card.gaps.length > 0), [cards])
      const cardGapsNote = useMemo(() => {
        if (cardGaps.length === 0) return undefined
        const detail = cardGaps.map(card => t('cards.gap', {
          card: card.number ?? card.position,
          fields: card.gaps.map(field => t(CARD_FIELD_KEYS[field] ?? field)).join(t('cards.fieldSeparator')),
        })).join(t('cards.gapSeparator'))
        return t('cards.incomplete', { complete: cards.length - cardGaps.length, total: cards.length, detail })
      }, [cards, cardGaps, t])
      const series = useMemo(() => plan === undefined ? [] : planSeries(plans, plan.title), [plans, plan?.title])
      const currentIndex = useMemo(() => {
        if (plan === undefined) return -1
        if (callId !== undefined) {
          const byId = series.findIndex(item => String(item.callId) === String(callId))
          if (byId !== -1) return byId
        }
        return series.findIndex(item => item.markdown === plan.markdown)
      }, [series, callId, plan?.markdown])
      const previous = currentIndex > 0 ? series[currentIndex - 1] : undefined
      const round = currentIndex >= 0 ? currentIndex + 1 : undefined
      const changed = useMemo(() => previous === undefined || plan === undefined ? new Set() : diffLines(previous.markdown, plan.markdown), [previous, plan?.markdown])
      const lineHits = useMemo(() => previous === undefined || plan === undefined ? new Map() : buildLineHits(previous.markdown, plan.markdown, changed), [previous, plan?.markdown, changed])
      const bodyKey = useMemo(() => [...changed].sort((left, right) => left - right).join(','), [changed])

      // Use the system review card's own "Request changes" (Discuss) button:
      // wrap this pending question's dismiss so annotations become the custom
      // answer, while an empty set keeps the button's original behavior.
      useEffect(() => {
        if (pending === undefined || !reviewMatches || reviewQuestion === undefined || plan === undefined) return undefined
        if (typeof pending.dismiss !== 'function') return undefined
        const original = pending.dismiss
        const wrapped = async () => {
          const list = annotationsRef.current
          if (list.length === 0) return original.call(pending)
          const missing = list.some(annotation => annotation.note.trim() === '')
          if (missing) {
            const failure = new Error(t('annotate.noteRequired'))
            setError(failure.message)
            throw failure
          }
          if (!isAnswerable(pending)) {
            const failure = new Error(t('annotate.noReview'))
            setError(failure.message)
            throw failure
          }
          const approve = reviewQuestion.intent?.approve
          const decline = (reviewQuestion.options ?? []).find(option => option.label !== approve)
          const selected = decline === undefined ? [] : [decline.label]
          setBusy(true)
          setError(null)
          setSent(false)
          try {
            const channel = typeof pending.snapshot === 'function' ? pending.snapshot().channel : 'waterfall'
            await pending.answer({ answers: [{ id: reviewQuestion.id, selected, custom: formatAnnotations(list) }] })
            if (channel === 'rpc') {
              try { await original.call(pending) } catch (_error) { /* The answer already reached the agent. */ }
            }
            setSent(true)
            setAnnotations([])
            setPanelOpen(true)
            return undefined
          } catch (cause) {
            const message = cause instanceof Error ? cause.message : String(cause)
            setError(t('annotate.failed', { message }))
            throw cause
          } finally {
            setBusy(false)
          }
        }
        pending.dismiss = wrapped
        return () => { if (pending.dismiss === wrapped) pending.dismiss = original }
      }, [pending, reviewMatches, reviewQuestion, plan?.markdown, t])

      const handleSelection = useCallback(() => {
        const root = rootRef.current
        const document = documentRef.current
        if (root === null || document === null) return
        const selection = window.getSelection()
        if (selection === null || selection.isCollapsed || selection.rangeCount === 0) { setFloating(null); return }
        const range = selection.getRangeAt(0)
        if (!document.contains(range.commonAncestorContainer)) { setFloating(null); return }
        const quote = selection.toString()
        if (quote.trim().length < 1) { setFloating(null); return }
        const rect = range.getBoundingClientRect()
        const rootRect = root.getBoundingClientRect()
        const startNode = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement
        const endNode = range.endContainer.nodeType === 1 ? range.endContainer : range.endContainer.parentElement
        const block = startNode === null ? null : startNode.closest('[data-src-line]')
        const endBlock = endNode === null ? null : endNode.closest('[data-src-line]')
        let codeBlocks = 0
        let codeBlock = null
        for (const element of document.querySelectorAll('[data-plan-ex-code]')) {
          if (!document.contains(element) || !range.intersectsNode(element)) continue
          codeBlocks += 1
          codeBlock = element
        }
        const singleCodeBlock = codeBlocks === 0 || (codeBlocks === 1 && block === codeBlock && endBlock === codeBlock)
        let prefix = ''
        if (block !== null) {
          try {
            const blockRange = window.document.createRange()
            blockRange.selectNodeContents(block)
            blockRange.setEnd(range.startContainer, range.startOffset)
            prefix = blockRange.toString()
          } catch (_error) {
            prefix = ''
          }
        }
        const top = rect.width === 0 && rect.height === 0
          ? 12
          : Math.max(6, rect.top - rootRect.top - 36)
        const left = rect.width === 0 && rect.height === 0
          ? 60
          : Math.min(Math.max(52, rect.left - rootRect.left + rect.width / 2), Math.max(52, rootRect.width - 52))
        setFloating({
          top,
          left,
          quote,
          start: block === null ? undefined : Number(block.dataset.srcLine),
          end: block === null ? undefined : Number(block.dataset.srcEnd),
          prefix: prefix.slice(-160),
          singleCodeBlock,
          scopeIsCode: block !== null && block.getAttribute('data-plan-ex-code') !== null,
        })
      }, [])

      const addAnnotation = useCallback(() => {
        if (floating === null || plan === undefined) return
        if (floating.singleCodeBlock === false) {
          setError(t('annotate.singleCodeBlock'))
          setPanelOpen(true)
          return
        }
        const scope = Number.isFinite(floating.start) ? { start: floating.start, end: Number.isFinite(floating.end) ? floating.end : floating.start } : undefined
        const located = locateSelection(plan.markdown, floating.quote, scope, floating.prefix, floating.scopeIsCode)
        if (located === undefined) { setError(t('annotate.locateFailed')); setPanelOpen(true); return }
        nextAnnotationId += 1
        const annotation = {
          id: `a${nextAnnotationId}`,
          quote: floating.quote.trim().slice(0, 400),
          note: '',
          start: located.start,
          end: located.end,
        }
        setAnnotations(previousList => [...previousList, annotation])
        setPanelOpen(true)
        setFloating(null)
        setError(null)
        window.getSelection()?.removeAllRanges()
        requestAnimationFrame(() => {
          const node = textareaRefs.current[annotation.id]
          if (node !== undefined) node.focus()
        })
      }, [floating, plan?.markdown, t])

      if (plan === undefined) {
        return h('div', { className: 'px-message', role: 'status' },
          temporary ? t('preview.expired') : resource.status === 'none' ? t('preview.unavailable') : resource.status === 'failed' ? t('preview.failed') : t('preview.loading'))
      }

      const documentView = h('div', {
        className: 'px-scroll',
        ref: documentRef,
        onMouseUp: handleSelection,
        onKeyUp: handleSelection,
        onMouseDown: () => setFloating(null),
        onScroll: () => setFloating(null),
      },
      round !== undefined && round > 1 && !hasCards
        ? h('div', { className: 'px-cards-missing', role: 'note' }, t('cards.missing'))
        : null,
      cardGapsNote === undefined
        ? null
        : h('div', { className: 'px-cards-incomplete', role: 'note', 'data-plan-ex-card-gaps': cardGaps.length }, cardGapsNote),
      h('div', { key: `plan-body:${bodyKey}` }, h(PlanDocument, { markdown: plan.markdown, changed, lineHits })))

      const panel = panelOpen
        ? h('aside', { className: 'px-panel', 'aria-label': t('annotate.panelTitle') },
          h('div', { className: 'px-panel-head' },
            h('span', null, t('annotate.panelTitle')),
            h('span', { className: 'px-panel-count' }, t('annotate.count', { count: annotations.length })),
            h('span', { className: 'px-spacer' }),
            h('button', { type: 'button', className: 'px-icon-btn', title: t('common.close'), 'aria-label': t('common.close'), onClick: () => setPanelOpen(false) }, '×')),
          h('div', { className: 'px-panel-body' },
            annotations.length === 0
              ? h('div', { className: 'px-empty' }, t('annotate.empty'))
              : annotations.map((annotation, index) => h('div', { key: annotation.id, className: 'px-annotation', 'data-plan-ex-annotation': annotation.id },
                h('div', { className: 'px-ann-head' },
                  h('span', { className: 'px-ann-name' }, t('annotate.index', { index: index + 1 })),
                  h('button', {
                    type: 'button',
                    className: 'px-icon-btn',
                    title: t('annotate.delete'),
                    'aria-label': t('annotate.delete'),
                    onClick: () => setAnnotations(previousList => previousList.filter(item => item.id !== annotation.id)),
                  }, '×')),
                h('div', { className: 'px-cite' }, `L${annotation.start.line}:c${annotation.start.column} ~ L${annotation.end.line}:c${annotation.end.column}`),
                h('blockquote', { className: 'px-quote' }, annotation.quote),
                h('textarea', {
                  className: 'px-textarea',
                  value: annotation.note,
                  placeholder: t('annotate.placeholder'),
                  'aria-label': t('annotate.index', { index: index + 1 }),
                  ref: node => { if (node === null) delete textareaRefs.current[annotation.id]; else textareaRefs.current[annotation.id] = node },
                  onChange: event => {
                    const value = event.target.value
                    setAnnotations(previousList => previousList.map(item => item.id === annotation.id ? { ...item, note: value } : item))
                  },
                })))),
          h('div', { className: 'px-panel-foot' },
            h('span', {
              className: 'px-foot-status',
              role: 'status',
              'data-kind': error !== null ? 'error' : sent ? 'success' : undefined,
            }, error ?? (busy ? t('annotate.sending') : sent ? t('annotate.sent') : annotations.length === 0 ? t('annotate.empty') : reviewMatches ? t('annotate.useSystemButton') : t('annotate.noReview')))))
        : null

      return h('div', {
        className: 'px-root',
        ref: rootRef,
        'data-plan-ex-preview': callId ?? address,
        role: 'region',
        'aria-label': plan.title ?? t('preview.title'),
      },
        h('div', { className: 'px-topbar' },
          round !== undefined ? h('span', { className: 'px-round' }, t('diff.round', { round })) : null,
          changed.size > 0 ? h('span', { className: 'px-legend' }, t('diff.legend')) : h('span', { className: 'px-spacer' }),
          h('button', {
            type: 'button',
            className: 'px-toggle',
            'data-active': panelOpen ? 'true' : 'false',
            'aria-pressed': panelOpen,
            title: t('annotate.toggleHint'),
            onClick: () => setPanelOpen(value => !value),
          }, annotations.length === 0 ? t('annotate.toggle') : `${t('annotate.toggle')} (${annotations.length})`)),
        h('div', { className: 'px-main' },
          documentView,
          panel),
        floating === null ? null : h('button', {
          type: 'button',
          className: 'px-float',
          style: { top: floating.top, left: floating.left },
          onMouseDown: event => event.preventDefault(),
          onClick: addAnnotation,
        }, t('annotate.add')))
    }

    function PlanExTitle({ useTabInfo, useResource, t }) {
      const tab = useTabInfo()
      const address = tab.tab.navigation.address
      const resource = useResource(address)
      const params = tab.tab.navigation.params
      const plan = isReviewPreviewAddress(address)
        ? (params !== undefined && 'planReview' in params ? params.planReview : undefined)
        : resource.value
      return h('span', { 'data-plan-ex-title': '', style: { display: 'inline-flex', alignItems: 'center', gap: '5px', minWidth: 0 } },
        h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true, style: { flex: 'none' } },
          h('path', { d: 'M4 1.75h5.25L12.5 5v9.25H4Z', stroke: 'currentColor', strokeWidth: 1.2, strokeLinejoin: 'round' }),
          h('path', { d: 'M9.25 1.75V5h3.25', stroke: 'currentColor', strokeWidth: 1.2, strokeLinejoin: 'round' }),
          h('path', { d: 'M6 8h6M6 10.5h6M6 13h3.5', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' })),
        h('span', { style: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, plan?.title ?? t('preview.title')))
    }

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, 'zh', TEXT.zh), 'plan-ex: zh dictionary')
      ctx.effect(() => ctx.locale.register(NS, 'en', TEXT.en), 'plan-ex: en dictionary')
      const t = ctx.locale.bind(NS)
      installStyles(ctx)

      ctx.effect(() => ctx.sidebarRightTabs.register({
        id: PREVIEW_ID,
        kind: 'plan',
        keepMounted: true,
        patterns: ['dsh-resource://plan/**', 'dsh-resource://plan-review/**'],
        canOpen: address => parsePlanAddress(address) !== undefined || isReviewPreviewAddress(address),
        title: () => t('preview.title'),
      }), 'plan-ex: plan tab type')

      ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab',
        key: PREVIEW_ID,
        locale: NS,
        inject: (sessionId) => ({
          loadPlans: (target, signal) => {
            const parsed = typeof target === 'string' ? parsePlanAddress(target) : undefined
            return readSessionPlans(ctx, parsed === undefined ? { kind: 'session', sessionId } : parsed.session, signal)
          },
        }),
      }, (props) => {
        const bound = props.t ?? ((key, values) => translate(TEXT.en, key, values))
        return h(PlanExBoundary, { t: bound }, h(PlanExPreview, { ...props, t: bound }))
      }))

      ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab.title',
        key: PREVIEW_ID,
        locale: NS,
      }, PlanExTitle))
    }
    return { inject: ['slots', 'locale', 'remote', 'remote.session', 'sidebarRightTabs'], apply }
  },
})
