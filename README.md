# dsh-approval-pill

A compact approval pill in the session header for [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness).

**English** · [简体中文说明](#简体中文说明)

![Approval pill expanded](assets/screenshot-1.png)

## What it does

- **Approve across sessions in place**: Sits in the session header utilities row. When any session is running or waiting for approval, it shows a small pill such as `1 待批 · 2 运行`. Open it to click **Allow** or **Reject** without leaving your current session. Decisions call DSH's official approval handles, so the native approval card in the other session closes at the same time.
- **Bot group approval integration (optional)**: If [dsh-bot-crew](https://github.com/goodbyele7-afk/dsh-bot-crew) is installed, pending approval cards inside Bot group chats are also listed (tagged `Bot 群`) and can be approved or rejected right from the pill, or jumped to the room. When `dsh-bot-crew` is absent, nothing changes and nothing extra is called.
- **Completion notice**: When a session finishes running, a short-lived `1 完成` indicator appears on the pill (expires after 90 seconds or when opened).
- **Clean layout & safety**:
  - No decorative clutter: each row shows a status dot, session title, optional tag, tool name, two-line reason, and compact buttons.
  - Pressing `Esc` while the popover is open only closes the popover and stops propagation, so it never triggers DSH's global reject-approval shortcut.
  - Batch allow (`全部允许（N）`) uses a two-step confirmation and acts only on the items present at the first click.
  - Hides completely when nothing is running or waiting. Uses a `Ctrl+Shift+M` global shortcut to toggle from any page.
- **Pure client plugin**: The Host entry registers no HTTP routes and no event listeners.

## Installation

### Prebuilt tarball from GitHub Release

```bash
dsh plugin --profile <profile> add "https://github.com/goodbyele7-afk/dsh-approval-pill/releases/latest/download/dsh-approval-pill.tgz"
```

### From GitHub source

```bash
dsh plugin --profile <profile> add "https://github.com/goodbyele7-afk/dsh-approval-pill"
```

Restart DSH or refresh the page after installing.

## Compatibility note when upgrading from the local preview name

If you previously installed the local preview package `@local/dsh-mission-control` (slot id `mission-control-pill`), remove it before adding `dsh-approval-pill` so the header does not render two pills.

## License

MIT

---

## 简体中文说明

在会话标题栏右侧放一颗精简的审批胶囊，留在当前聊天窗口就能直接批准或拒绝其他会话（以及 Bot 群聊）的工具权限请求。

### 功能一览

- **跨会话原地审批**：有待批准的会话时胶囊变为琥珀色，显示 `N 待批`；展开后直接点「允许 / 拒绝」，调用 DSH 官方审批句柄，目标会话输入框上方的原生审批框同步收起。
- **联动 Bot 群聊审批（可选）**：如果本机装了 [dsh-bot-crew](https://github.com/goodbyele7-afk/dsh-bot-crew)，群聊里等待批准的卡片也会自动出现在胶囊里（标有 `Bot 群` 标签），可直接批准/拒绝或点「去群聊」跳过去；没装 Bot Crew 时自动忽略。
- **跑完提醒**：会话从运行中变为完成时，胶囊短暂提示 `N 完成`（90 秒后自动消失，或点开后清除）。
- **清爽界面与防误触**：
  - 无花哨图标，每行只保留状态点、会话名、工具名、两行原因摘要和按钮；
  - 弹层打开时按 `Esc` 只收起弹层，已阻断事件冒泡，绝不会误拒后台审批；
  - 「全部允许」需点两次确认，只批准第一次点击时已存在的请求快照；
  - 空闲时完全隐藏；支持全局快捷键 `Ctrl+Shift+M` 呼出/收起。
- **纯客户端插件**：Host 端不注册任何 HTTP 接口、不加后台监听器，零额外后台开销。

### 安装

```bash
# 方式一：预构建包（推荐）
dsh plugin --profile <你的profile> add "https://github.com/goodbyele7-afk/dsh-approval-pill/releases/latest/download/dsh-approval-pill.tgz"

# 方式二：从 GitHub 仓库安装
dsh plugin --profile <你的profile> add "https://github.com/goodbyele7-afk/dsh-approval-pill"
```

安装后重启 DSH 或刷新页面。

> 如果你之前用过本地预览版 `@local/dsh-mission-control`（插槽 id `mission-control-pill`），请先卸载旧包再装本插件，避免标题栏同时出现两颗胶囊。

## License

MIT
