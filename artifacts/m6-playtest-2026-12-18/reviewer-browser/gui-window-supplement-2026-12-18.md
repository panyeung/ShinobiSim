# Lane 3 GUI 桌面窗口补测 — 环境失败（capability blocker）证据说明

- 时间：2026-12-18 19:26:46–19:28:20 HST（记录时间 19:28:20 HST）
- 执行者：reviewer（只读 QA；本卡为独立补测子卡 `t_5fd31956`）
- 被测 head：`wt/t_669789e4` @ `2f394002a2c53e862225ca68c312a8b8883f1bea`
- 结论：**GUI 桌面窗口截图子项 = 环境失败 capability blocker（未 MET）**。GUI 会话保持锁屏，`computer_use` 无法取得任何可见应用窗口；按卡面分支 B 如实记录，不声称 MET。
- 原 `docs/M6_QA_REPORT.md` 记录（第 14/19/87 行等「未覆盖 / 未使用 computer_use」）**原文保留为历史**，补测块仅追加在报告末尾。

## 1. head 与树基线（原始终端输出）

```text
=== DATE ===
2026-12-18 19:26:46 HST
=== HEAD ===
2f394002a2c53e862225ca68c312a8b8883f1bea
=== STATUS ===
?? artifacts/m4-playtest-2026-12-07/world_5d0f7e76578a-1797651106234-fresh-squad-mobile.png
?? artifacts/m4-playtest-2026-12-07/world_778c890fa810-1797647666696-fresh-squad-mobile.png
?? artifacts/m4-playtest-2026-12-07/world_7bf87082428d-04-fresh-travel-mobile.png
?? artifacts/m4-playtest-2026-12-07/world_7bf87082428d-05-fresh-duel-mobile.png
?? artifacts/m4-playtest-2026-12-07/world_b22990161f67-1797637807462-fresh-squad-mobile.png
?? artifacts/m4-playtest-2026-12-07/world_c84af7066dff-04-fresh-travel-mobile.png
?? artifacts/m4-playtest-2026-12-07/world_c84af7066dff-05-fresh-duel-mobile.png
?? artifacts/m4-playtest-2026-12-07/world_e71d454f71f2-04-fresh-travel-mobile.png
?? artifacts/m4-playtest-2026-12-07/world_e71d454f71f2-05-fresh-duel-mobile.png
?? artifacts/m6/
=== END STATUS ===
```

HEAD 与卡面指定 SHA 一致。基线含上轮遗留的未跟踪文件（m4 PNG、`artifacts/m6/`），**非本次补测产生**，本次未改动它们。

## 2. 锁屏检查命令与原始输出

命令：`ioreg -n Root -d1 -a | grep -A3 CGSSessionScreenIsLocked`，时间 19:28:20 HST：

```text
			<key>CGSSessionScreenIsLocked</key>
			<true/>
			<key>CGSSessionScreenLockedTime</key>
			<integer>1797656244</integer>
```

`CGSSessionScreenIsLocked = true`，`CGSSessionScreenLockedTime = 1797656244`（早于本次开工时间 19:26 HST，说明锁屏在本次补测之前已存在，非本次造成）。

佐证 — 命令 `pmset -g assertions`（节选）：

```text
   UserIsActive                   1
   PreventUserIdleDisplaySleep    0
   PreventSystemSleep             0
   PreventSystemSleepSecurityIndicator 0
   PreventUserIdleSystemSleep     1
   pid 546(powerd): [0x0009fdf000018122] 37:22:34 PreventUserIdleSystemSleep named: "Powerd - Prevent sleep while display is on"
   pid 603(WindowServer): [0x0009fdf000098121] 08:49:31 UserIsActive named: "com.apple.iohideventsystem.queue.tickle serviceID:1000636f1 service:AppleUserHIDEventService product:G502 HERO Gaming Mouse eventType:17"
```

`PreventUserIdleDisplaySleep = 0`；`UserIsActive` 来自 HID 鼠标事件计数，不代表 GUI 会话已解锁。

## 3. 尝试过的动作与结果

| 动作 | 命令 / 调用 | 结果 |
|---|---|---|
| 尝试以真实浏览器打开本地页 | `open -a Safari`（打开后准备进入 `http://127.0.0.1:<port>/`） | `open exit=0`，但**未构建/启动 preview**（锁屏下真实窗口不可用，按分支 B 不进入分支 A 步骤 2a）；GUI 无可见 Safari 窗口，故放弃继续 |
| 前台进程探测 | `osascript -e 'tell application "System Events" to get name of every process whose frontmost is true'` | 返回 `Hermes Agent`（非 Safari/浏览器） |
| 桌面窗口截图（前窗） | `computer_use(action="capture", mode="som")` | `width=1440, height=24, app="Hermes Agent"`，`0 interactable elements`；辅助视觉：几乎空白的 1440×24 细条，无标题/菜单/按钮/文本 — 符合 skill 描述的锁屏退化捕获 |
| 全屏合成抓图 | `computer_use(action="capture", app="screen", mode="vision")` | `width=1456, height=819`，`0 interactable elements`；辅助视觉：**仅有金门大桥日落壁纸，无任何应用窗口/菜单栏/Dock/登录控件** |
| 窗口枚举 | `computer_use(action="list_windows")` | 仅 2 个 `Hermes Agent` 窗口（window_id 7776/7238），**无 Safari、无浏览器、无应用窗口** |

`computer_use` 原始截图路径（scratch，24h 清理）：
- 前窗细条：`/Users/panyeung/.hermes/profiles/reviewer/cache/images/computer_use_0176732255f24773a83611f9c279e55e.png`
- 全屏壁纸：`/Users/panyeung/.hermes/profiles/reviewer/cache/images/computer_use_8288fac0f753405daae338db80242069.png`

## 4. vision_analyze 结论与落盘证据

对上述全屏抓图调用 `vision_analyze`，结论原文要点：

> 截图仅包含一张全屏壁纸照片（金门大桥、红色桥塔与悬索、岩石海岸、日落天空），**没有应用窗口、标题栏、菜单栏、工具栏、文本、光标、Dock、密码框、用户图标或时钟**。它不是带应用内容的应用窗口；与壁纸-only 桌面或锁屏一致，但因缺少可见登录控件，单凭截图不足以证明锁屏处于激活状态。

全屏抓图已落盘为持久证据（放在证据根目录 `artifacts/m6-playtest-2026-12-18/`，**不放入 `reviewer-browser/`**）：

- 路径：`artifacts/m6-playtest-2026-12-18/gui-window-locked-2f39400-2026-12-18.png`
- 像素尺寸：`1456 × 819`（RGBA，non-interlaced）
- sha256：`dd7cf43457b7b0d4b949d85b55d227b43ffba7ef360a4dbdd57dcaad3891a2b1`

放置位置说明：`tests/tools/screenshotsManifest.test.ts:72-73` 将 `reviewer-browser/screenshots.sha256` 硬锁为 **23 条**，向该目录加第 24 张 PNG 会使 `npm run check` 变红；本卡不允许改 `tests/**`，故锁屏证据 PNG 放证据根目录（该处 manifest 只覆盖 `smoke-m5`/`smoke-m6`，不受影响）。`reviewer-browser/screenshots.sha256` 保持 23 行不变，并已用生成器 `npx tsx tools/screenshot-hash-manifest.mts --root artifacts/m6-playtest-2026-12-18/reviewer-browser --include .` 对拍确认逐字节一致（diff 无差异）。

## 5. 引擎 / UA / 视口 / head

- head：`2f394002a2c53e862225ca68c312a8b8883f1bea`
- 引擎 / UA / 视口：**无法从桌面窗口路线取得**——没有任何可见应用窗口可供确认，本卡不把既往 HeadlessChrome/CDP 视口模拟数据冒充为 GUI 桌面窗口证据。
- 桌面窗口 PNG：无（未能生成有效应用窗口截图；本文件第 4 节的 PNG 是锁屏壁纸证据，非应用内容截图）。

## 6. 下一步（复测条件）

需 Controller 解锁 macOS GUI 会话（确认 `ioreg -n Root -d1 -a | grep CGSSessionScreenIsLocked` 返回 `<false/>`）后，重跑一张**同范围** reviewer 小卡：在 worktree head `2f39400` 构建并 `npx vite preview --port <空闲> --strictPort`（必要时 `--bypass-lock`），`curl` 确认 200，用真实可见窗口打开并进入 M6 文明页签，`computer_use` 截取桌面窗口 PNG，`vision_analyze` 确认是应用内容（非锁屏/非空白），再把该 PNG 与 sha256 写进 `docs/M6_QA_REPORT.md` 补测块并把子项标为 MET（补测）。注意：新增 PNG 到 `reviewer-browser/` 需同步 `tests/tools/screenshotsManifest.test.ts` 的条目数（当前硬锁 23），否则 `npm run check` 变红——该测试改动须在允许改 `tests/**` 的卡内完成。
