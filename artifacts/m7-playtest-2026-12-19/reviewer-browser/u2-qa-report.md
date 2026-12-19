# M7-U2 reviewer 真浏览器 QA（2026-12-19，wt/t_df07f00f @ 74e9e3f）

## 环境与引擎
- 页面由本 worktree `npm run build` 产物提供：`npx vite preview --port 4195 --strictPort --bypass-lock --host 127.0.0.1`，`curl` 返回 200。
- 浏览器工具实际引擎 / UA：`Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/158.0.0.0 Safari/537.36`（CDP daemon / HeadlessChrome）。**不是** Firefox/Safari/物理触控。
- 标题观测注意：browser harness 会给每个页面的 `document.title` 注入 `🐴 ` 前缀（用 `data:text/html,<title>SENTINEL_TITLE</title>` 验证：`🐴 SENTINEL_TITLE`）。因此工具内读到 `🐴 忍者编年史`，剥离 harness 标记后即应用标题 `忍者编年史`。不带 harness 的 `smoke:m6`（playwright-core）独立断言 entry / M6 视图 / reload 三处 `page.title()` 恰为 `忍者编年史`，三条 PASS。

## 实际执行的流程（真实 DOM/IndexedDB/localStorage）
1. 首次打开：M6 入口存在，预填为空，`localStorage['shinobi:m6-world'] === null`。
2. 点「创建 M6 世界并打开文明」→ M6 视图就绪，`localStorage` = `world_9209f7956ffe`，摘要「第 0 月 · 修订版 0」。
3. 返回入口 → 预填 `world_9209f7956ffe`。
4. 打开该世界 → 通过 CDP `DOM.setFileInputFiles` 把 `tests/fixtures/m6-portable-archive.json`（worldId `world_4971742dbe83`，rev 36，4,018,256 B）放进隐藏 file input 并派发 `change`：状态变为绿色 `已导入 M6 世界，修订版 36。`，`localStorage` 更新为 `world_4971742dbe83`。
5. 点返回 → 入口 `M6 世界 ID` 预填 `world_4971742dbe83`，storage 同值。
6. **刷新页面** → 标题仍为应用名（见上），预填仍为 `world_4971742dbe83`，storage 同值。
7. 点「打开 M6 世界」→ 视图摘要「M6 世界存档 · 第 36 月 · 修订版 36」，storage 仍为 `world_4971742dbe83`；即导入世界真正被重开，而非只改入口预填。
8. 390×844（`Emulation.setDeviceMetricsOverride`）：`innerWidth=390`、`documentElement.scrollWidth=390`（无水平溢出）；视图与入口预填截图均已取。
9. 键盘：CDP 真实 `Tab` 键后 `document.activeElement` = `[data-testid=m6-back]`，`:focus-visible=true`、`outlineStyle=solid`，截图中可见绿色聚焦环。

## 截图（均经 vision_analyze 确认为应用内容）
- `u2-desktop-entry.png`、`u2-desktop-view.png`
- `u2-imported-view-desktop.png`：绿色「已导入 M6 世界，修订版 36。」+「第 36 月 · 修订版 36」
- `u2-entry-after-reload-desktop.png`：滚动到 M6 入口面板，`M6 世界 ID` = `world_4971742dbe83`
- `u2-reopened-imported-view-desktop.png`：刷新后重开的世界 rev 36
- `u2-reopened-mobile-390x844.png`：390×844 M6 视图，无横向裁切
- `u2-entry-prefill-mobile-390x844.png`：390×844 入口预填 `world_4971742dbe83`
- `u2-mobile-keyboard-focus.png`：`m6-back` 的可见聚焦环

## 未覆盖 / 披露
- 未做 Firefox/Safari、物理触屏、屏幕阅读器、headed 桌面窗口（GUI 锁屏未确认解锁）。
- 未在真浏览器触发 localStorage 写失败；该分支由 `m6Entry`/`m6Ui` 单测与 `m6WorldSelectionProperty` 属性测试覆盖（warn 提示、内存已更新、storage 不变、不回滚）。
- create/load/migrate 路径的 localStorage 写失败只更新内存、无入口提示（coder handoff 已披露的残留风险）；本 QA 未判定为阻塞。
- 标题中的「M6」仅出现在分段标题「文明（M6）」，产品 `document.title` 无里程戳。
