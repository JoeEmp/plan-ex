# 发布到 dsh-market（awesome-dsh-plugin 注册表）

dshmarket.com 的插件清单来自策展注册表
[awesome-dsh-plugin/awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)：
向它提一个只含**一个条目文件**的 PR，站点与 dsh-market 会自动收录（通常一天内），
官方 Discover 索引（`dsh-plugin-catalog`）同样取数于该注册表。**不要**向
dsh-market/dsh-market 提条目 PR。

## 状态：✅ 已提交（2026-11-29）

- [x] 仓库已打 GitHub topic `dsh-plugin`
- [x] 条目文件 `data/plugins/JoeEmp__plan-ex.yml` 已推送到 fork 分支 `add-plan-ex`
- [x] PR [#19854](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/19854)
      已开到上游注册表（open，mergeable，仅含条目文件一个文件的差异）
- [ ] CI 校验与维护者审核合并（合并后站点与 dsh-market 自动收录）

## 收录前自查（已全部满足）

- [x] `package.json` 声明 `dsh.bundle`（+ `dsh.client`，浏览器 UI 必需）
- [x] 仓库公开、含真实工作代码、非 README-only
- [x] 仓库年龄 ≥ 1 天（2026-11-27 创建）
- [x] 源码无密钥、无外发端点（纯本地 UI 插件）
- [x] `screenshots.json` 已声明 1–8 张仓库内相对路径截图
- [ ] 仓库已打 GitHub topic `dsh-plugin`（需在 GitHub 仓库页手动添加）

## 提交内容

条目文件 `data/plugins/JoeEmp__plan-ex.yml`（已提交）：

```yaml
url: https://github.com/JoeEmp/plan-ex
name: JoeEmp/plan-ex
category: ui
description:
  en: Enhanced plan review for the Harness Web UI: selection comments, structured change requests, round-over-round red diffs, and independently annotatable acceptance cards with missing-field flags in the preview.
  zh: 为 Harness Web UI 的计划审阅增强：划词批注、结构化要求修改、按轮次标红差异，验收卡独立批注并在预览中提示缺字段。
```

规则要点：`description.en` 必填、单行、以句号结尾、无吹嘘；`description.zh` 可选，
缺省时由维护者补；`category` 只能取注册表声明值（本插件为 `ui`）；文件名必须是
`<owner>__<repo>.yml`。

## 已完成步骤

1. GitHub 仓库页 → Add topic → 勾选 `dsh-plugin`。
2. Fork `awesome-dsh-plugin/awesome-dsh-plugin`，分支 `add-plan-ex` 写入条目文件并推送。
3. PR [#19854](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/19854)
   已开到上游注册表，等待维护者审核合并。

## 安装（收录后）

```sh
dsh plugin --profile web add git+https://github.com/JoeEmp/plan-ex.git
```
