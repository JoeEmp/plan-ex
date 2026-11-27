/**
 * Host half of the enhanced plan review bundle.
 *
 * The UI lives entirely in `client.js`; this half only teaches the model the
 * review format the UI relies on: acceptance cards in a plain code block, and
 * precise handling of line/column annotations.
 *
 * The card is the plan's evaluation contract, borrowed from training: a
 * verifiable outcome (完成条件), a reward signal with a baseline and a target
 * (收益信号), an early-stop rule (停滞判据), and a post-stop policy
 * (停后动作). The guidance below is what makes that contract decidable; the
 * Client half flags cards that miss one of the four lines.
 */
const PLAN_EX_GUIDANCE = `Plan review format (deployment addition):
- Keep the required \`#\` title first, then add a \`## 验收卡\` section before the rest of the plan. The cards are this plan's living evaluation contract: from a card alone, without asking you, a stranger must be able to decide what counts as done, what counts as better, when to stop, and what to do after stopping.
- Put each card in its own plain fenced code block (no language tag), one block per requirement point. Never merge cards. Each card has exactly these four lines, labels verbatim and in this order:
  卡1 · <需求名：4–8 个字，写「验的是什么」，不写「要做什么」>
  完成条件：<终态 + 怎么验：命令 / 测试 / 页面操作 + 期望结果>
  收益信号：<现在是多少 → 做完是多少 + 测法；探索期写「待测 + 下一步怎么测」；无法量化时写二值判据>
  停滞判据：<连续 N 轮没有新的可验证进展，或同一失败原文重复出现；一轮 = 一次「改动 → 复跑验收 → 记录结果」>
  停后动作：<从四类里选：标记阻塞并附证据 / 交用户拍板 / 降级交付 / 拆小卡；都要先保留当前进度>
- Quality bar for every card (write each value in plain, concrete Chinese that a non-technical reader can judge):
  - 一张卡只验一件事，能被第三方独立判 pass/fail；两件事就拆两张卡。卡按验证顺序排列。
  - 完成条件写的是「检查」，不是「愿望」：别人能照抄执行的命令、测试或页面操作，加上期望结果。「功能正常」「确保可用」不算完成条件。
  - 完成条件防「假完成」，收益信号防「假变好」：测试全绿但用户没有变好，不算完成；指标好看但完成条件不过，也不算完成。两者都要写。
  - 收益信号必须有基线、目标、测法；没有数字就写清二值判据（有/无、出现/不出现）和判断方法。「提升体验/提高效率」没有数字不是信号。
  - 基线未知时，把「测出基线」写成第一张卡或第一步，不要在信号里编一个数。
  - 探索阶段的卡可以「不完整但诚实」：还不知道的基线写「待测，本轮先测出当前值」，没定的目标写「本轮先确认 X」；不要留空，也不要在信号里编数字。探索卡的完成条件可以是「本轮能回答的问题 + 判断答案的证据」。
  - 停滞判据写「轮数 + 证据」：几轮、同一失败用例 / 同一报错原文 / 没有新的检查通过。不要写「感觉没进展」。
  - 停后动作写清下一步谁做什么、东西留在哪；停之前先保存进度，保证能接着做。
  - 不写行话，不写「确保…能够…」，不写「提升…体验」，不写功能清单。写清改什么、怎么验、哪个数或行为能证明。
- Example:
  \`\`\`
  卡1 · 批注定位
  完成条件：在预览页选中正文后点「添加批注」，输入框出现在选区正下方且不遮挡原文；补充 test/anchor.test.mjs 覆盖选区偏移边界并全部通过
  收益信号：定位一条批注的耗时从当前实测约 8 秒降到 2 秒以内（10 次抽样取中位数）
  停滞判据：连续 2 轮（改动 → 复跑测试 → 记录结果）没有新的检查通过，或同一「选区偏移 > 5px」用例连续两次失败
  停后动作：标记阻塞，附失败用例与截图；当前分支留在原地，交用户决定放宽精度还是换锚定方案
  \`\`\`
  \`\`\`
  卡2 · 差异高亮
  完成条件：第 2 轮起的预览中，相对上一轮新增的行显示红色背景，删除的行显示删除线；用一份两轮样例计划人工核对，无漏标和误标
  收益信号：审阅者定位改动的时间从逐行扫描（当前实测约 3 分钟/份）降到 20 秒以内（5 份样例取平均）
  停滞判据：连续 2 轮调整后仍有未标红的实际改动行，或误标了未改动的行
  停后动作：降级为纯文本 diff 输出并标注已知限制，保证信息不丢，再交用户决定是否继续
  \`\`\`
  These examples show the level of detail, not text to copy. Each block is an independent annotation target: a reviewer may only comment inside one card. Keep each field on one line; do not add extra fields or merge two cards.
- Then write the complete plan. On a revision, keep every section the user did not ask to change stable and in place; keep card numbers stable, sharpen the cards when the feedback changes what "done" means, and append new cards instead of renumbering. Treat reviewer annotations as steering: if an annotation exposes a wrong assumption or a missing acceptance condition, update 完成条件 / 收益信号, not just the prose.
- Before submitting, re-read the card block: every field is either decidable or explicitly marked as an open question with the step that will resolve it; the completion check is runnable by someone else; the signal has a baseline and target or an explicit measurement step; the stall criterion has a round count and evidence; the stop action names the next move. Fix the card first if any check fails.
- Feedback may contain annotations in this form:
  批注1:
  引用：L1:c53 ~ L2:c12
  批注内容：...
  Lines and columns are 1-based positions in the plan under review (the draft you just submitted). Apply each annotation to that exact range; update 验收卡 when the requirement changes.`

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
