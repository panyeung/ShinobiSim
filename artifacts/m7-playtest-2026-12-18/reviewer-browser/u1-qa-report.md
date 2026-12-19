# M7-U1（M6 UX-A）独立 reviewer 真浏览器 QA 报告

- 日期：2026-12-18（HST）
- 分支/提交：`wt/t_994b5734` @ `57367b6`（单提交，父 `ca1fcc8`，开工与收尾树干净）
- 服务：`npx vite preview --port 4188 --strictPort --bypass-lock`，`curl` 返回 `HTTP=200`
- 浏览器引擎/UA：CDP daemon / HeadlessChrome，`Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/158.0.0.0 Safari/537.36`
- 视口：桌面 1440×900；移动 390×844（`Emulation.setDeviceMetricsOverride`）

## 实际走过的流程与观察

1. 入口填种子 `m6-campaign-1` → 点「创建 M6 世界并打开文明」→ `m6-view` 就绪，`m6-status` = `M6 文明页已就绪。`
2. 目的地选 `shinobi-m3:province-p7`（第7省）：旅行按钮 `disabled=true`，原因 `m6-travel-reason` = **当前无法前往该省**（zh-CN），`aria-describedby="m6-travel-reason"` 与原因节点 id 对齐。下拉仍列出全部 8 个省份（hidden-leaf / river-crossing / training-ground / p4 / p5 / p6 / p7 / p8）。
3. 目的地切到 `shinobi-m1:location-river-crossing`（河姆渡口，P2）：按钮 `disabled=false`、原因空串。
4. 点「开始旅行」：命令提交后旅行按钮禁用、原因 = `受控角色正在进行其他活动`（占用门保留）。逐月推进 2 个月后（世界摘要到「第 2 月 · 修订版 3」），原因 = **受控角色已在目的地**，旅行按钮仍禁用，而「开始训练」重新启用——确认 P2 完成到达，不是全禁用。
5. 键盘走查（390×844）：聚焦 `m6-travel-destination` 后按 Tab：
   - 当旅行按钮因已在目的地而禁用时，Tab 正确跳过它，落到 `m6-train-skill`，焦点环 `outline: solid 3px`；
   - 切到仍可达目的地（hidden-leaf / training-ground，按钮 enabled）后，Tab 落到 `m6-travel`（BUTTON），焦点环 `outline: solid 3px`。
6. 390×844 下 P7 禁用与原因完整可见，无横向溢出（`documentElement.scrollWidth > clientWidth` = false）。

## 截图（均已用 vision_analyze 确认是应用内容，非空白/锁屏）

- `u1-desktop-p7-disabled.png` — 桌面：P7 选中、开始旅行禁用、原因「当前无法前往该省」。
- `u1-desktop-p2-enabled.png` — 桌面：P2 选中、开始旅行启用、原因空。
- `u1-desktop-p2-arrived.png` — 桌面：旅行 2 月后到达，原因「受控角色已在目的地」，训练启用。
- `u1-mobile-390x844-p7-disabled.png` — 移动 390×844：P7 禁用 + zh-CN 原因，无裁切/溢出。
- `u1-mobile-390x844-p2-keyboard.png` — 移动：Tab 落在启用的开始旅行按钮，焦点环可见。

## 范围外/未覆盖（如实记录）

- 仅 headless Chromium（CDP daemon）；未覆盖 Firefox/Safari、真机触摸、屏幕阅读器、离线缓存。
- 未做真桌面窗口 `computer_use` 截图（本机 GUI 此前为锁屏，见历史卡 `t_5fd31956`）；本卡要求的是真浏览器 QA，浏览器工具为首要证据。
- 页面 `document.title` 仍为「忍者编年史 — M0 诊断」——这是同批 UX-B（U2 / `t_df07f00f`）的范围，不是本卡 U1 的缺陷，未改、未记为 U1 finding。
- 浏览器 tab 共享 localStorage/IndexedDB：中途一次 tab 重置后世界从持久化恢复，后续用枚举 destinations 的方式完成键盘检查，不影响 U1 判定。
