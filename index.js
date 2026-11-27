/**
 * Host half of the enhanced plan review bundle.
 *
 * The UI lives entirely in `client.js`; this half only teaches the model the
 * review format the UI relies on: acceptance cards in a plain code block, and
 * precise handling of line/column annotations.
 */
const PLAN_EX_GUIDANCE = `Plan review format (deployment addition):
- Keep the required \`#\` title first, then add a \`## 验收卡\` section before the rest of the plan. Put each card in its own plain fenced code block (no language tag), one block per requirement point. Do not merge cards into one block.
  Each card has exactly four fields. Write them in plain, concrete Chinese that a non-technical stakeholder can read — no jargon, no boilerplate, no filler like "确保…能够…" or "提升…体验". Be specific about what changes, how to check it, and what number or behavior proves it.
  卡1 · <两三个字的需求名>
  完成条件：<具体可验证的终态，写成"当 X 时，Y 能做到 Z"或"打开 A 页面，看到 B 结果">
  收益信号：<用户或业务侧能感知到的变化，带基线和目标值，例如"首页加载从 3s 降到 1.5s 以内">
  停滞判据：<连续几轮没进展或重复同一报错就停，写明具体轮数和现象>
  停后动作：<停下来之后做什么：标记阻塞 / 交给用户确认 / 降级方案 / 拆成更小的卡>
  Example:
  \`\`\`
  卡1 · 批注定位
  完成条件：在预览页选中一段文字后点"批注"，弹出的输入框锚定在选区正下方，不遮挡原文
  收益信号：不同类型dom组合的选中的测试用例通过数不断提高
  停滞判据：连续 2 轮修复后仍有选区偏移 > 5px 的用例，或同一边界 case 反复出现
  停后动作：标记阻塞，列出剩余失败用例交给用户决定是否放宽精度要求
  \`\`\`
  \`\`\`
  卡2 · 差异高亮
  完成条件：第 2 轮起的预览中，相对上一轮新增的行显示红色背景，删除的行显示删除线
  收益信号：reviewer 肉眼定位改动的时间从逐行扫描缩短到一眼可见，无需手动 diff
  停滞判据：连续 2 轮调整后仍有未标红的实际改动行，或误标了未改动的行
  停后动作：降级为纯文本 diff 输出，保证信息不丢
  \`\`\`
  Each block is an independent annotation target: a reviewer may only comment inside one card. Long lines wrap automatically; keep the four lines in the card's own block.
- Then write the complete plan. Keep the heading text and the four labels exactly as above.
- On a revision (round 2 or later), keep every section the user did not ask to change stable and in place; change only what the feedback requires, so the UI can show just the modified content.
- Feedback may contain annotations in this form:
  批注1:
  引用：L1:c53 ~ L2:c12
  批注内容：...
  Lines and columns are 1-based positions in the plan under review (the draft you just submitted). Apply each annotation to that exact range; update the 验收卡 section when the requirement changes.`

/** Prompt section seams this plugin needs. */
export const inject = ['systemPrompt']

/**
 * Register the conditional plan-review guidance.
 * @param ctx - Host plugin context.
 */
export function apply(ctx) {
  ctx.effect(() => ctx.systemPrompt.section({
    name: 'plan-ex:review-format',
    order: ctx.systemPrompt.getSectionOrder('PLAN_POLICY') + 1,
    text: (context) => {
      const agent = context.agent
      if (agent === undefined) return ''
      const planMode = ctx.get('planMode')
      if (planMode === undefined) return ''
      try {
        return planMode.get(agent).active ? PLAN_EX_GUIDANCE : ''
      } catch (_error) {
        return ''
      }
    },
  }), 'plan-ex: review format guidance')
}
