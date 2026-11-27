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

    /*__CORE__*/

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
