# M8-MAINT-PERF-C1 — 真浏览器 N=240 历史起点创建 / 进度 / 取消 QA

- 审查卡：`t_16ed6647`；实现卡：`t_4b04cc58`（HEAD `c24f789d99e2741992c7f0b3f6ac377fd1344fb3`，实现提交 `abb76df`）
- 工作树：`/Users/panyeung/Projects/ShinobiSim/.worktrees/t_4b04cc58`
- 构建：`npm run build` exit 0（`dist/assets/index-CJJeG6X9.js` 等）；静态服务：`npx vite preview --host 127.0.0.1 --port 55373 --strictPort --bypass-lock`，`curl/ fetch` HTTP **200**
- 日期时间（HST / UTC-10）：2026-12-24 20:55:40 – 20:58:55（ISO 2026-12-25T06:55:40.869Z – 06:58:55.417Z）
- 机器：`Mac.lan`，`darwin arm64`，Apple M4，`hw.ncpu=10`，Node `v26.15.1`，TZ `Pacific/Honolulu`
- 浏览器 / engine：**headless Chromium-family（playwright-core，实际可执行文件 `/Applications/Brave Browser.app/Contents/MacOS/Brave Browser`，`--disable-webgl`）**
- UA：`Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36`
- 存储：全新 browser context（空 IndexedDB / localStorage），页面标题 `忍者编年史`
- 驱动：`artifacts/m8-maint-perf-2026-12-24/scratch/n240-qa.mts`（gitignored scratch，不提交）；原始采样 JSON：`artifacts/m8-maint-perf-2026-12-24/scratch/n240-qa-results.json`
- 页面错误 / console.error：**0**

## 逐步结果

### 1. 入口页与封闭菜单（MET）
DOM 读出 `[data-testid="m8-historical-start"]` 的 5 个选项（封闭菜单，无自由输入 240 之外的值）：
- `0` → `0 年（新世界，0 月）`
- `60` → `5 年（60 月）`
- `120` → `10 年（120 月）`
- `180` → `15 年（180 月）`
- `240` → `20 年（240 月）`

选中 `240`；截图 desktop 1280×900 + mobile 390×844，vision 核对为 app 内容，M8「历史起点」显示 `20 年（240 月）`，mobile 无页面级横向溢出。

### 2. 首次 240 月历史起点：逐月进度 + 取消可用（MET）
- 点击 `[data-testid="m8-create"]`（06:55:42.391Z）；`[data-testid="m8-cancel-create"]` 在 **127 ms** 后变为 enabled（DOM `!disabled` 实测）。
- 进度原文逐条推进（节选）：`正在创建历史起点：0/240 个月（修订版 0，第 0 月）` → `7/240` → `9/240` → `12/240` → `14/240` → `16/240 个月（修订版 16，第 16 月）`。
- 截图进行中 desktop + mobile；vision 核对为 app 内容，desktop 可见 `正在创建历史起点：0/240 …`、`27/240 …` 等帧与 `取消创建` 按钮。
- 点击取消（06:55:50 左右），207 ms 后状态转为 warn：`已取消创建：完成 17/240 个月，未留下任何世界。` 进度行同文案；取消原因回到 `当前没有正在进行的创建`。
- `[data-testid="m8-view"]` 数量 **0**（未打开 M8 视图）；点 `刷新世界列表` 后 `m8-stored-row` 数量 **0**，空态 `尚无已存储的 M8 世界。`。截图取消态 desktop + mobile 由 vision 核对。

### 3. 再次 240 月并等待完成（MET；R3 15 分钟回退线未触发）
- 第二次点击创建起算：2026-12-24 20:55:51.654 HST（06:55:51.654Z）；`[data-testid="m8-view"]` 可见完成。
- **实际浏览器 wall 时间：161.863 秒（2 分 41.9 秒）**，远低于 R3 的 900 秒回退线。
- 进度逐月推进采样共 49 条，从 `10/240 个月（修订版 10，第 10 月）` 连续到 `240/240 个月（修订版 240，第 240 月）`。
- 完成后进入 M8 视图并选起始角色：
  - 世界摘要：`M8 世界存档 · 第 240 月 · 修订版 240`；当前分支 `主线`；状态哈希 `sha256:4879c0d433d546b9ae3928fb06cd0acb23945be14d9698356b1ba3296db2f4b9`（64 hex，desktop vision 与 DOM 一致）；写锁 `此分支写锁：已由当前标签页持有`；绿条 `M8 时间线页已就绪。`
  - 起点角色候选 1 项，确认按钮可点；点击后当前受控角色从 `无` 变为 `第1席位持有者`；Legends 总览 `最早月：0 · 最新月：240 · 头序列：39498`，人物 72 / 家族 4 / 地点 21 / 技法 12 / 器物 4 / 事件 75；全程 0 page/console error。
  - 截图完成态 desktop + mobile，vision 核对为已加载的 M8 世界视图，无空白/锁屏/旧帧。

## 截图清单（尺寸为 PNG 实际像素；fullPage 截取，宽度等于视口宽度）

| 文件 | 视口 | PNG 像素 | sha256 |
|---|---|---|---|
| `n240-01-menu-desktop-1280x900.png` | 1280×900 | 1280×3502 | `cee02e330b677bb5cca4de487952e1d5fc203d058aad3a61ea9ed62773550717` |
| `n240-01-menu-mobile-390x844.png` | 390×844 | 390×4243 | `9a40585819943e296b0304714f200a3fba15a1e72f57925ccf7fa0aa8fd85255` |
| `n240-02-progress-desktop-1280x900.png` | 1280×900 | 1280×3502 | `53bdbc7db995ff8c798aa6d11f4d434f35b0fb8ca79cfa44b340a1cd0c30796e` |
| `n240-02-progress-mobile-390x844.png` | 390×844 | 390×4243 | `6a4e3c7012b4a2e98bf3882f43da2898c489a64ae58f837317f526d4d79e3435` |
| `n240-03-cancelled-desktop-1280x900.png` | 1280×900 | 1280×3556 | `692db9cebc41ea25204ee33cd6c4e90b3f7dcba38f32ddfef31c516871c1a7c4` |
| `n240-03-cancelled-mobile-390x844.png` | 390×844 | 390×4319 | `45b7f9a5588790955f34ee84ae8188b632c15633f38ffc18c90830f7d1c0bd1b` |
| `n240-04-progress-second-desktop-1280x900.png` | 1280×900 | 1280×3556 | `0f59a145be2b0e19273674c7350e46a7c9925a5dd6617fc442cf82803b780338` |
| `n240-05-completed-world-desktop-1280x900.png` | 1280×900 | 1280×2927 | `077c1e756300d663f76df0d1c7b5f677c4df4ab2a0138cd90ae483aa3a513b83` |
| `n240-05-completed-world-mobile-390x844.png` | 390×844 | 390×4656 | `60aa8bd39d0c3eee93d816d8a282f85f0110efe85a56a594de55aac334336f36` |

vision 核对覆盖：01 desktop/mobile、02 desktop、03 desktop/mobile、04 desktop、05 desktop/mobile（共 7/9；02 mobile 未单独 vision，但与同帧 02 desktop 及 DOM 采样同源）。

## 缺口 / 披露
- 本 QA 使用 headless Chromium-family（Brave 可执行文件）；未覆盖非 Chromium 引擎、物理触屏、屏幕阅读器、离线缓存。
- 测试期间共享主机上有其它 worktree 的测试进程在运行（`t_ba4c4485` 的 vitest）；161.863s 为本次真浏览器实测值，不是独占机器的性能基准。
- 完成态截图时因刚触发「确认起点角色」，页面部分无关按钮短暂显示 `正在处理其他操作` 的 busy 提示；世界本身已加载就绪（`M8 时间线页已就绪。`、摘要/哈希/Legends 完整填充），0 页面错误。
- 移动端 vision OCR 曾把换行的状态哈希误读为 66 位；desktop vision 与页面 DOM 确认实际为 64 位 `sha256:4879c0d433d546b9ae3928fb06cd0acb23945be14d9698356b1ba3296db2f4b9`。
- 本目录证据为未跟踪文件（不 `git add`/`git commit`），由后续 coder 证据同步卡提交。
