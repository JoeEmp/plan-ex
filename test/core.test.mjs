import assert from 'node:assert/strict'
import test from 'node:test'
import {
  acceptanceCards,
  buildSourceMap,
  charSpans,
  collectPlans,
  diffLines,
  formatAnnotations,
  hasAcceptanceSection,
  lineColumnAt,
  locateSelection,
  normalizeSelection,
  parseBlocks,
  parsePlanAddress,
  planSeries,
  planTitle,
  readAcceptanceCard,
  submittedPlan,
} from '../lib/core.js'

const PLAN = `# 登录改造

## 验收卡

\`\`\`mermaid
flowchart TB
  C1["卡1 · 批注<br/>完成条件：出现按钮<br/>收益信号：按钮可点<br/>停滞判据：连续 3 轮无进展<br/>停后动作：标记阻塞"]
\`\`\`

## 目标

把 **登录** 页面改成支持手机号。

- 保留原有邮箱入口
- 新增验证码登录

## 步骤

1. 修改 \`LoginForm\`
2. 补充测试

| 项 | 状态 |
| --- | --- |
| 表单 | 待改 |
`

test('planTitle reads the first heading', () => {
  assert.equal(planTitle(PLAN), '登录改造')
  assert.equal(planTitle('#\n'), undefined)
})

test('submittedPlan parses native and PTC calls', () => {
  const native = submittedPlan({
    type: 'tool/call',
    data: { name: 'exit_plan_mode', callId: 'c1', arguments: JSON.stringify({ plan: PLAN }) },
  })
  assert.equal(native.callId, 'c1')
  assert.equal(native.markdown, PLAN)
  assert.equal(submittedPlan({ type: 'tool/call', data: { name: 'other' } }), undefined)
  const ptc = submittedPlan({
    type: 'tool/ptc-dispatch',
    data: { name: 'exit_plan_mode', subCallId: 'c2', arguments: { plan: PLAN } },
  })
  assert.equal(ptc.callId, 'c2')
})

test('collectPlans keeps log order', () => {
  const plans = collectPlans([
    { event: { type: 'tool/call', data: { name: 'exit_plan_mode', callId: 'a', arguments: JSON.stringify({ plan: '# A' }) } } },
    { event: { type: 'other', data: {} } },
    { event: { type: 'tool/call', data: { name: 'exit_plan_mode', callId: 'b', arguments: JSON.stringify({ plan: '# B' }) } } },
  ])
  assert.deepEqual(plans.map(plan => plan.callId), ['a', 'b'])
})

test('collectPlans de-duplicates PTC start and settle events', () => {
  const one = { type: 'tool/ptc-dispatch-start', data: { name: 'exit_plan_mode', subCallId: 'c:ptc:1', arguments: { plan: '# A' } } }
  const two = { type: 'tool/ptc-dispatch', data: { name: 'exit_plan_mode', subCallId: 'c:ptc:1', arguments: { plan: '# A' } } }
  const plans = collectPlans([{ event: one }, { event: two }])
  assert.deepEqual(plans.map(plan => plan.callId), ['c:ptc:1'])
})

test('planSeries groups plans by unchanged title', () => {
  const plans = [
    { callId: '1', title: 'A', markdown: '# A' },
    { callId: '2', title: 'B', markdown: '# B' },
    { callId: '3', title: 'A', markdown: '# A v2' },
  ]
  assert.deepEqual(planSeries(plans, 'A').map(plan => plan.callId), ['1', '3'])
  assert.deepEqual(planSeries(plans, ' ').map(plan => plan.callId), ['1', '2', '3'])
})

test('parsePlanAddress decodes session and subagent addresses', () => {
  assert.deepEqual(parsePlanAddress('dsh-resource://plan/s1/c1'), {
    session: { kind: 'session', sessionId: 's1' }, callId: 'c1',
  })
  const sub = parsePlanAddress('dsh-resource://plan/subagent/p1/c1/one-shot/c2')
  assert.equal(sub.session.mode, 'one-shot')
  assert.equal(sub.callId, 'c2')
  assert.equal(parsePlanAddress('dsh-resource://plan-review/a/b'), undefined)
})

test('parseBlocks retains source lines', () => {
  const blocks = parseBlocks(PLAN)
  const heading = blocks.find(block => block.type === 'heading' && block.text === '登录改造')
  assert.equal(heading.start, 1)
  const code = blocks.find(block => block.type === 'code')
  assert.equal(code.lang, 'mermaid')
  assert.equal(code.start, 5)
  const list = blocks.find(block => block.type === 'list')
  assert.deepEqual(list.items.map(item => item.start), [14, 15])
  const table = blocks.find(block => block.type === 'table')
  assert.deepEqual(table.header, ['项', '状态'])
})

test('hasAcceptanceSection recognizes the card heading', () => {
  assert.equal(hasAcceptanceSection(PLAN), true)
  assert.equal(hasAcceptanceSection('# T\n\n正文'), false)
  assert.equal(hasAcceptanceSection('## Acceptance Cards\n'), true)
})

const CARD_PLAN = `# 登录改造

## 验收卡

\`\`\`
卡1 · 批注定位
完成条件：选中文字后出现「添加批注」按钮
收益信号：定位耗时从 8 秒降到 2 秒
停滞判据：连续 2 轮没有新的检查通过
停后动作：标记阻塞并附失败用例
\`\`\`

\`\`\`
卡2 · 差异高亮
完成条件：新增行标红
收益信号：
停滞判据：连续 2 轮仍有漏标
\`\`\`
`

test('readAcceptanceCard reads the header and four fields', () => {
  const card = readAcceptanceCard('卡1 · 批注定位\n完成条件：出现按钮\n收益信号：8 秒降到 2 秒\n停滞判据：连续 2 轮\n停后动作：标记阻塞')
  assert.equal(card.number, 1)
  assert.equal(card.title, '批注定位')
  assert.equal(card.fields.get('完成条件'), '出现按钮')
  assert.deepEqual(card.gaps, [])
  assert.equal(card.complete, true)
  assert.equal(readAcceptanceCard('```js\nconst a = 1\n```'), undefined)
})

test('readAcceptanceCard reports empty and missing fields in card order', () => {
  const card = readAcceptanceCard('卡2 · 差异高亮\n完成条件：新增行标红\n收益信号：\n停滞判据：连续 2 轮仍有漏标')
  assert.deepEqual(card.gaps, ['收益信号', '停后动作'])
  assert.equal(card.complete, false)
})

test('readAcceptanceCard accepts colon variants and a header without a title', () => {
  const card = readAcceptanceCard('卡1\n完成条件: x\n收益信号:y\n停滞判据：z\n停后动作：w')
  assert.equal(card.number, 1)
  assert.equal(card.title, undefined)
  assert.equal(card.complete, true)
})

test('acceptanceCards collects cards from separate blocks in source order', () => {
  const cards = acceptanceCards(CARD_PLAN)
  assert.deepEqual(cards.map(card => card.number), [1, 2])
  assert.deepEqual(cards.map(card => card.complete), [true, false])
  assert.deepEqual(cards[1].gaps, ['收益信号', '停后动作'])
  assert.equal(cards[0].start, 5)
  assert.equal(cards[0].end, 11)
  assert.deepEqual(cards.map(card => card.position), [1, 2])
})

test('acceptanceCards splits a legacy block that holds several cards', () => {
  const markdown = '## 验收卡\n\n```\n卡1\n完成条件：a\n收益信号：b\n停滞判据：c\n停后动作：d\n\n卡2\n完成条件：e\n收益信号：f\n停滞判据：g\n停后动作：h\n```\n'
  const cards = acceptanceCards(markdown)
  assert.deepEqual(cards.map(card => card.number), [1, 2])
  assert.ok(cards.every(card => card.complete))
})

test('acceptanceCards ignores non-card fenced blocks', () => {
  assert.deepEqual(acceptanceCards('# T\n\n```js\nconst x = 1\n```\n'), [])
})

test('diffLines marks only changed current lines', () => {
  const changed = diffLines('a\nb\nc', 'a\nB\nc\nd')
  assert.deepEqual([...changed].sort((left, right) => left - right), [1, 3])
})

test('lineColumnAt is 1-based', () => {
  assert.deepEqual(lineColumnAt('ab\ncd', 4), { line: 2, column: 2 })
})

test('locateSelection finds rendered text in markdown source', () => {
  const plain = locateSelection(PLAN, '改成支持手机号')
  assert.deepEqual(plain.start, { line: 12, column: 12 })
  assert.deepEqual(plain.end, { line: 12, column: 18 })
})

test('locateSelection tolerates emphasis markers', () => {
  const located = locateSelection(PLAN, '登录', { start: 12, end: 12 })
  assert.equal(located.start.line, 12)
  assert.equal(located.start.column, 5)
})

test('locateSelection scopes repeated text to the owning block', () => {
  const located = locateSelection(PLAN, '修改', { start: 19, end: 19 })
  assert.equal(located.start.line, 19)
})

test('locateSelection uses the rendered prefix to pick the right occurrence', () => {
  const markdown = '# T\n\n登录页说明。另一个登录页在这里。\n'
  const second = locateSelection(markdown, '登录页', { start: 3, end: 3 }, '登录页说明。另一个')
  assert.equal(second.start.column, 10)
  const noPrefix = locateSelection(markdown, '登录页', { start: 3, end: 3 })
  assert.equal(noPrefix.start.column, 1)
})

test('locateSelection reads literal link syntax inside inline code', () => {
  const markdown = '# T\n\n- `[client.js:782](dsh-plugin-issues/client.js:782) request.json` 只读 response.status\n'
  const located = locateSelection(markdown, '[client.js:782](dsh-plugin-issues/client.js:782) request.json', { start: 3, end: 3 })
  assert.equal(located.start.line, 3)
  assert.equal(located.start.column, 4)
})

test('locateSelection reads literal link syntax inside a fenced block', () => {
  const markdown = '# T\n\n```\n[client.js:782](dsh-plugin-issues/client.js:782) request.json\n```\n'
  const located = locateSelection(markdown, '[client.js:782](dsh-plugin-issues/client.js:782) request.json')
  assert.equal(located.start.line, 4)
  assert.equal(located.start.column, 1)
})

test('locateSelection keeps literal code characters in a code scope', () => {
  const markdown = '```\n卡1\n完成条件：GET /list with * and [x](y)\n```\n'
  const located = locateSelection(markdown, 'GET /list with * and [x](y)', { start: 3, end: 3 }, '', true)
  assert.equal(located.start.line, 3)
  assert.equal(located.start.column, 6)
})

test('buildSourceMap code mode keeps Markdown characters literal', () => {
  const map = buildSourceMap('a * b [x](y) | c', { code: true })
  assert.equal(map.text, 'a * b [x](y) | c')
})

test('locateSelection tolerates missing whitespace at block boundaries', () => {
  const markdown = '# T\n\n第一段。\n\n- 第二段。\n- 第三段。\n'
  const located = locateSelection(markdown, '第一段。第二段。第三段。')
  assert.deepEqual(located.start, { line: 3, column: 1 })
  assert.deepEqual(located.end, { line: 6, column: 6 })
})

test('normalizeSelection and formatAnnotations produce the required shape', () => {
  assert.equal(normalizeSelection('  a \n b  '), 'a b')
  const text = formatAnnotations([
    { start: { line: 1, column: 5 }, end: { line: 2, column: 3 }, note: '  请补充边界  ' },
    { start: { line: 4, column: 1 }, end: { line: 4, column: 9 }, note: '措辞调整' },
  ])
  assert.equal(text, '批注1:\n引用：L1:c5 ~ L2:c3\n批注内容：请补充边界\n\n批注2:\n引用：L4:c1 ~ L4:c9\n批注内容：措辞调整')
  assert.equal(formatAnnotations([{ start: { line: 1, column: 1 }, end: { line: 1, column: 2 }, note: ' x ' }]).endsWith('x'), true)
})

test('buildSourceMap keeps underscores inside identifiers', () => {
  const source = '调用 snake_case_name 函数'
  const map = buildSourceMap(source)
  assert.equal(map.text, '调用 snake_case_name 函数')
  const located = locateSelection('调用 snake_case_name 函数', 'snake_case_name')
  assert.equal(located.start.column, 4)
  assert.equal(located.end.column, 18)
})

test('buildSourceMap strips markdown syntax and maps back', () => {
  const source = '# 标题\n\n**加粗** 和 `code`'
  const map = buildSourceMap(source)
  assert.equal(map.text, '标题 加粗 和 code')
  assert.equal(source[map.map[0]], '标')
  const index = map.text.indexOf('code')
  assert.equal(source.slice(map.map[index], map.map[index] + 4), 'code')
})

test('charSpans returns only the edited character ranges', () => {
  assert.deepEqual(charSpans('限流窗口为60秒', '限流窗口为30秒'), [[5, 6]])
  assert.deepEqual(charSpans('the retry count is three', 'the retry count is four'), [[19, 22]])
})

test('charSpans suppresses whitespace-only changes', () => {
  assert.equal(charSpans('a b c', 'a  b c'), undefined)
  assert.equal(charSpans('no space here', 'nospacehere'), undefined)
})

test('charSpans falls back to line marking for rewrites', () => {
  assert.equal(charSpans('完全重写的第一句话内容', '这是另一句完全不同的话啊啊啊'), undefined)
})

test('charSpans handles insertions and empty sides', () => {
  assert.deepEqual(charSpans('ab', 'aXb'), [[1, 2]])
  assert.deepEqual(charSpans('', 'abc'), [[0, 3]])
  assert.equal(charSpans('abc', ''), null)
})
