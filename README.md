# Plan review annotations

Enhanced plan review for the Harness Web UI. When a plan is presented for
approval, the sidebar preview becomes an annotated draft:

- Select text in the plan and use the floating **添加批注 / Add comment** button.
- Each annotation appears in the side panel with its source range
  (`Lx:cy ~ Lx:cy`) and a comment box.
- Use the review card's own **要求修改 / Request changes** button. When the
  preview holds annotations, that button sends one structured message to the
  agent: `批注N:` / `引用：Lx:cy ~ Lx:cy` / `批注内容：…`. With no annotations
  it keeps its original behavior (return to the composer). The side panel has
  no separate send button.
- From round 2 on, content changed since the previous round is red, and the
  round number is shown in the header.
- The `## 验收卡` section uses one plain fenced code block per card
  (`完成条件 / 收益信号 / 停滞判据 / 停后动作`), so each card is an independent
  selectable block. Long card lines wrap in the preview, and a legacy block
  that still contains several `卡N` cards is split into per-card blocks when
  rendered. An annotation must stay inside one code block/card; it cannot
  span two cards or run from a normal section into a card.

The Host half adds the plan-format guidance that asks the model for those
acceptance cards and for precise handling of annotation ranges. The bundle's
patch also takes over the `plan-mode` row that the Web layer disables by
default, so `/plan` is available while this bundle is enabled.

## Build

`client.js` is assembled from `lib/core.js` and `src/client.part.js`:

```sh
node build.mjs
node --test test/*.test.mjs
```
