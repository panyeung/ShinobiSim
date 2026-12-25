# M8-MAINT-PERF-C2 — 校验清单（architect 裁定 §4/§3 → 证据映射）

- 卡：`t_49a7e2dd`（lane `m8-maint-perf`；父卡 R1 `t_16ed6647` 独立 reviewer 审查 + 真浏览器 QA）
- 工作树 / 分支：`/Users/panyeung/Projects/ShinobiSim/.worktrees/t_4b04cc58` / `wt/t_4b04cc58`
- C1 实现提交：`abb76dfdc32c3c09d4cecb4487e6d3fd8c79d495`；C1 证据提交：`c24f789d99e2741992c7f0b3f6ac377fd1344fb3`；C2 证据同步提交：本文件 + `browser/` 落库（`git show --stat HEAD` 见卡评论）
- 裁定来源：architect 卡 `t_6b6e184b` 评论 #616（批准 A「M5–M8 archive union 版本成功快路径 + 原 union 失败兜底」；否决 B/C）
- 类型：验收（证据同步）+ 契约实现边界 + 存档兼容影响。**不写 fast-check 属性测试**（一行理由：本卡仅落库证据与 md 校验清单，无产品/测试逻辑变化；C1 已带属性/差分测试）
- 证据目录：`artifacts/m8-maint-perf-2026-12-24/`（下表路径均相对仓库根；数值抄自下列文件与卡评论，不手写「通过」行）

## 1. 裁定 §4 / §3 验收项映射

| # | 裁定条目 | 证据文件 | 实测结果 / 数字（原始输出摘录） |
|---|---|---|---|
| §4-1 | 旧实现 oracle 独立性（从旧组合公式重建，不从新实现生成 expected；旧实现上性质本应绿） | `tests/unit/versionedEventUnion.test.ts`、`artifacts/m8-maint-perf-2026-12-24/old-oracle-unmodified-green.txt`、`artifacts/m8-maint-perf-2026-12-24/versionedEventUnion-green.txt` | 未改 `f254e5b` 上跑 oracle：`Test Files 1 passed (1)` / `Tests 11 passed (11)` / 4.29s；恢复正确实现后 `Tests 16 passed (16)` / 4.16s |
| §4-1 | 旧/新等价性：success 一致、成功输出深等且 JSON 序列化顺序一致、失败完整 `error.issues`（嵌套联合/path/code/message/顺序）一致、不改输入 | `tests/unit/versionedEventUnion.test.ts`（`expectSameParse` 差分）、`artifacts/m8-maint-perf-2026-12-24/targeted-tests.txt` | 定向 12 文件：`Test Files 12 passed (12)` / `Tests 172 passed (172)` / `Duration 1306.47s` / `TARGETED_EXIT=0` |
| §4-1 | 覆盖清单：无版本/1..8、未知/缺失/错类型版本、所有 M5–M8 专用 + bridge 类型、额外键/缺字段/错 payload/预算/refinement、混合历史尾、可能重叠候选、任意 JSON/`fc.jsonValue()` | `tests/unit/versionedEventUnion.test.ts:1232-1775` | 测试行：`:1233` 逐层路由不改成功 fixture；`:1241` 全部专用+bridge 类型；`:1257` 当前版本候选无歧义（下层 archive 拒绝当前版本 fixture）；`:1268` 保留原 union aborting/mixed 分支 issue 形状；`:1287` 嵌套 array/object `superRefine` partial payload；`:1311` 版本边界（缺失/1..8/未知/错类型）；`:1357` 额外键/缺字段/错 payload/预算/refinement；`:1447` 混合多版本历史尾；`:1478` 任意 JSON + `fc.jsonValue()`；`:1621` 逐层 fast-check 定向变异差分；`:1683`/`:1731`/`:1759` 辅助器谓词表与路由性质 |
| §4-2 | 红证据：M5–M8 等价性/路由/诊断/partial payload 变异须被抓到 | `artifacts/m8-maint-perf-2026-12-24/red-mutation/mutation-1-fabricated-fastpath-issues.txt`、`.../mutation-2-relaxed-predicate.txt`、`.../mutation-3-dropped-lower-version-branch.txt`、`.../mutation-4-dropped-partial-payload.txt` | mutation 1 `8 failed \| 8 passed (16)`；mutation 2 `1 failed \| 15 passed (16)`；mutation 3 `10 failed \| 6 passed (16)`；mutation 4 `1 failed \| 15 passed (16)` |
| §4-2 | TDD 首红（helper 尚不存在） | `artifacts/m8-maint-perf-2026-12-24/tdd-red-missing-helper.txt` | `Test Files 1 failed (1)` / `Tests no tests` / `Error: Cannot find module '../../src/simulation/core/versionedEventUnion'` |
| §4-3 | N=60/120/240 旧 `f254e5b` vs 新 `abb76df` final hash 逐 N 相等、耗时、事件数、机器信息、同 seed/registry/环境 | `artifacts/m8-maint-perf-2026-12-24/n-old-f254e5b-N{60,120,240}.txt`、`n-new-abb76df-N{60,120,240}.txt`、`artifacts/m8-maint-perf-2026-12-24/SUMMARY.md`（同 driver 同输入实测表） | 见下方 §2：3 个 N 的 `hashM8WorldState` 逐 N 相等，eventSequence / events / archiveFloorSequence 相等 |
| §4-4 | 必跑项原始输出：定向 vitest、`npm run typecheck`、`npm run lint`、完整 `npm run check`、`npm run smoke:m8`、`m8HistoricalStart` 单跑 | `artifacts/m8-maint-perf-2026-12-24/targeted-tests.txt`、`typecheck-after.txt`、`lint-after.txt`、`check.txt`、`check-run1-no-chrome-path.txt`、`smoke-m8.txt`、`historical-start-after.txt`、`docs-check.txt` | 见下方 §4 表（含 R1 独立重跑：targeted 1305.10s exit 0、typecheck 13s exit 0、lint 11s exit 0、docs:check 1s exit 0） |
| §4-5 | golden/compat fixture 全部字节不变，不用更新 expected 修绿 | `git diff origin/main...HEAD -- tests/fixtures`、`git diff f254e5b..HEAD --stat -- tests/fixtures` | 两条命令均空输出（0 字节变化） |
| §4-5 | 文档维护例外：`docs/M8_DESIGN.md` 仅 §2.2 验证器「一字不改」条款追加例外引用；`DECISIONS.md` 仅表外 maintenance note，D01–D45 与计数工具不变 | `git diff f254e5b..HEAD -- docs/M8_DESIGN.md DECISIONS.md`、`artifacts/m8-maint-perf-2026-12-24/docs-check.txt` | `M8_DESIGN.md` diff 仅 §2.2 一处（+2/-1 行）；`DECISIONS.md` +4 行 `## Maintenance notes`；`grep -c '^| D[0-9][0-9] |' DECISIONS.md` = 45；docs:check 原文 `docs:check passed (50 Markdown files, 45 decisions, local links, README scripts)` |
| §4-5 | N=180 保留现有完整测试 | `tests/unit/m8WorldCreation.test.ts` | `:304` `HISTORICAL_MENU = [60, 120, 180, 240]` 未改；`:397/:401/:405/:409` N=60/120/180/240 显式例（timeout 900_000/1_900_000/2_900_000/4_000_000）保留 |
| §4-6 | N=240 真实浏览器 worker 创建 + 进度/取消可用证据；记录实际浏览器/机器；是否 >900s 回 architect | `artifacts/m8-maint-perf-2026-12-24/browser/qa-report.md` + 9 张 PNG（清单见 §3） | wall **161.863s**（< 900s，R3 回退线未触发）；cancel 在 17/240 月完成；0 page/console error；engine/UA/机器见 §3 |
| §3 | flake：`m8WorldCreation.test.ts` 0 月/60 月拆成两个显式 fast-check 用例，各 `numRuns >= 2`、保留种子维度与 hash/origin/month/revision 断言；不提高 timeout | `tests/unit/m8WorldCreation.test.ts` | `:457` 0 月例与 `:472` 60 月例：各 `numRuns: 2`、`timeout: 1_000_000`（与拆前一致，未提高）；`:487` `archive and revision do not shrink as N grows`（`numRuns: 8`）保留 |

## 2. N=60/120/240 旧/新实测（同 seed / registry / 环境，单进程 `maxWorkers=1`）

固定输入：`seed = 'm8-maint-perf-2026-12-24'`、`REGISTRY = createM8ContentRegistry()`；机器：`Mac.lan` Darwin 27.2.0 arm64 Apple M4、`hw.ncpu=10`、Node `v26.15.1`、TZ 解析 `Pacific/Honolulu`；每 N `events: 2119`、`archiveFloorSequence: 1`。

| N | commit | hashM8WorldState（final） | eventSequence | createMs（旧→新） | 倍率 |
|---|---|---|---|---:|---:|
| 60 | `f254e5b` → `abb76df` | `sha256:2eedd795d3f7e0ffeba44615ff7a1486d26d35dd36c747623ee68719b923c231`（相等） | 10031 = 10031 | 125605.896 → 35761.318 | 3.51× |
| 120 | `f254e5b` → `abb76df` | `sha256:a4425a62d48d2f641bd8beb4683854619e9c341d7b4ffce6cac35269da838860`（相等） | 19965 = 19965 | 247991.178 → 75598.537 | 3.28× |
| 240 | `f254e5b` → `abb76df` | `sha256:f837ade772006b17091d0df1420b3ea1b4d2e806ea2e6355c4d738efd7589dca`（相等） | 39886 = 39886 | 427227.496 → 156242.436 | 2.73× |

无墙钟速度断言（测试内无任何时间阈值）。

## 3. 真浏览器 N=240 QA（R1 `t_16ed6647`，本卡落库未重跑）

- 报告：`artifacts/m8-maint-perf-2026-12-24/browser/qa-report.md`（sha256 `5538d44a05580568f12c00885faff26b1184becfa3acd930e03675a124806990`，6707 B）
- engine / browser：headless Chromium-family（playwright-core，可执行文件 `/Applications/Brave Browser.app/Contents/MacOS/Brave Browser`，`--disable-webgl`）；UA `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36`
- 机器：`Mac.lan` darwin arm64 Apple M4、`hw.ncpu=10`、Node `v26.15.1`、TZ `Pacific/Honolulu`；时间 2026-12-24 20:55:40 – 20:58:55 HST；构建 `npm run build` exit 0，静态服务 `vite preview` 返回 HTTP 200
- 创建：完整 N=240 wall **161.863s**（< 900s，不回 architect）；进度采样 49 条到 `240/240 个月（修订版 240，第 240 月）`；完成态摘要 `M8 世界存档 · 第 240 月 · 修订版 240`、分支 `主线`、状态哈希 `sha256:4879c0d433d546b9ae3928fb06cd0acb23945be14d9698356b1ba3296db2f4b9`、写锁 `此分支写锁：已由当前标签页持有`、绿条 `M8 时间线页已就绪。`；起点角色候选 1 项，确认后当前受控角色 `无` → `第1席位持有者`；Legends 总览 `最早月：0 · 最新月：240 · 头序列：39498`，人物 72 / 家族 4 / 地点 21 / 技法 12 / 器物 4 / 事件 75
- 取消：`m8-cancel-create` 在 127 ms 后可点；取消态 `已取消创建：完成 17/240 个月，未留下任何世界。`；`m8-view` 数量 0；刷新世界列表后 `m8-stored-row` 数量 0（`尚无已存储的 M8 世界。`）
- 菜单：`[data-testid="m8-historical-start"]` 封闭 5 选项 0/60/120/180/240（选中 240）；页面/console error **0**

| 截图文件（`artifacts/m8-maint-perf-2026-12-24/browser/` 下） | 视口 | PNG 像素 | 字节 | sha256（本卡 `shasum -a 256` 复核与 qa-report 一致） |
|---|---|---|---:|---|
| `n240-01-menu-desktop-1280x900.png` | 1280×900 | 1280×3502 | 441023 | `cee02e330b677bb5cca4de487952e1d5fc203d058aad3a61ea9ed62773550717` |
| `n240-01-menu-mobile-390x844.png` | 390×844 | 390×4243 | 320671 | `9a40585819943e296b0304714f200a3fba15a1e72f57925ccf7fa0aa8fd85255` |
| `n240-02-progress-desktop-1280x900.png` | 1280×900 | 1280×3502 | 436397 | `53bdbc7db995ff8c798aa6d11f4d434f35b0fb8ca79cfa44b340a1cd0c30796e` |
| `n240-02-progress-mobile-390x844.png` | 390×844 | 390×4243 | 315918 | `6a4e3c7012b4a2e98bf3882f43da2898c489a64ae58f837317f526d4d79e3435` |
| `n240-03-cancelled-desktop-1280x900.png` | 1280×900 | 1280×3556 | 445647 | `692db9cebc41ea25204ee33cd6c4e90b3f7dcba38f32ddfef31c516871c1a7c4` |
| `n240-03-cancelled-mobile-390x844.png` | 390×844 | 390×4319 | 324941 | `45b7f9a5588790955f34ee84ae8188b632c15633f38ffc18c90830f7d1c0bd1b` |
| `n240-04-progress-second-desktop-1280x900.png` | 1280×900 | 1280×3556 | 440584 | `0f59a145be2b0e19273674c7350e46a7c9925a5dd6617fc442cf82803b780338` |
| `n240-05-completed-world-desktop-1280x900.png` | 1280×900 | 1280×2927 | 492080 | `077c1e756300d663f76df0d1c7b5f677c4df4ab2a0138cd90ae483aa3a513b83` |
| `n240-05-completed-world-mobile-390x844.png` | 390×844 | 390×4656 | 362872 | `60aa8bd39d0c3eee93d816d8a282f85f0110efe85a56a594de55aac334336f36` |

vision 覆盖（qa-report 原文）：7/9 张经 vision 核对（`n240-02-progress-mobile` 未单独 vision，与同帧 desktop 及 DOM 采样同源）。

## 4. 必跑项原始输出（C1 实测，本卡核对）

| 检查 | 命令 | 原始输出 / 结果 | 证据文件 |
|---|---|---|---|
| 定向 12 文件 | `npx vitest run tests/unit/versionedEventUnion.test.ts tests/unit/m5Types.test.ts tests/unit/m5SharedContract.test.ts tests/unit/m6SharedContract.test.ts tests/unit/m7Contract.test.ts tests/unit/m8Contract.test.ts tests/unit/m8State.test.ts tests/unit/m8StateLegacy.test.ts tests/unit/m8WorldCreation.test.ts tests/integration/m8HistoricalStart.test.ts tests/persistence/m8Migration.test.ts tests/workers/m8EngineService.test.ts --maxWorkers=1` | `Test Files 12 passed (12)` / `Tests 172 passed (172)` / `Duration 1306.47s` / `TARGETED_EXIT=0` | `targeted-tests.txt` |
| typecheck | `npm run typecheck` | `tsc --noEmit`（日志 2 行 npm notice，无报错）；C1 SUMMARY 记 exit 0；R1 独立重跑 13s exit 0 | `typecheck-after.txt` |
| lint | `npm run lint` | `dead-code: 0 dead, 1 allowlisted, 547 redundant-export warnings, 60 type-only unused (info)` / real 9.721s；C1 SUMMARY 记 exit 0；R1 独立重跑 11s exit 0 | `lint-after.txt` |
| docs:check | `npm run docs:check` | `docs:check passed (50 Markdown files, 45 decisions, local links, README scripts)` | `docs-check.txt` |
| 完整 check | `CHROME_PATH="/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" npm run check` | `Test Files 251 passed (251)` / `Tests 2942 passed (2942)`；`M0 headless smoke PASS`；`M4 browser smoke PASS`；`CHECK_EXIT=0`；real 45m26.573s | `check.txt` |
| 完整 check 首跑（缺 `CHROME_PATH`） | 同上，未设 `CHROME_PATH` | 251 文件 / 2942 测试全绿后 `smoke:m4` 报 `Chrome or Edge was not found; set CHROME_PATH to its executable.`（如实保留） | `check-run1-no-chrome-path.txt` |
| M8 smoke | `CHROME_PATH="/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" npm run smoke:m8` | 14 steps（entry-historical-start / historical-start-cancelled / historical-start-created / start-character-selected / advance-3-months / snapshot-created / branch-restored / branch-created-from-head / branch-switched / legends-overview-list / legends-detail / export-gzip / import-fresh-partition / reopen-imported）/ 28 screenshots / `pageErrors: 0` / real 3m43.818s | `smoke-m8.txt` |
| historical-start 单跑 | `npx vitest run tests/integration/m8HistoricalStart.test.ts --maxWorkers=1` | `Test Files 1 passed (1)` / `Tests 4 passed (4)` / `Duration 71.53s` / real 1m12.018s（对照旧 nightly 480s 上限） | `historical-start-after.txt` |

## 5. 未验证项与缺口（如实）

- `npm run mutation:report:m8`（全部 10 mutants）未在本卡/C1 跑：按裁定 §5 属 ship 卡在最终 PR head 上执行；本目录只含 4 个定向 mutation 红证据（`red-mutation/*.txt`）。
- 最终 PR exact-head CI manifest 12 项、exact-head nightly 4 任务、`npm run gate:merge -- m8 <PR>`、architect 终审、master-reviewer 二审、PAUSE 与合并路径均属 ship 卡/合并流程，本卡未跑也未宣称绿。
- 浏览器 QA 仅 headless Chromium-family（Brave 可执行文件）；未覆盖非 Chromium 引擎、物理触屏、屏幕阅读器、离线缓存。
- 浏览器测量期间共享主机有其它 worktree 的测试进程（`t_ba4c4485` vitest）；161.863s 是本次实测值，不是独占机器基准；Node 侧新旧对比同样为同机单进程顺序执行，非独占基准。
- 本卡仅新增 `CHECKLIST.md` + `browser/` 证据并核对文件/哈希；未重跑 C1 的 targeted vitest / 完整 `npm run check` / `smoke:m8` / 浏览器 QA（依据 R1 `t_16ed6647` 独立重跑结果与 C1 日志，见 §4）。
- 完成态截图时因刚触发确认起点角色，部分无关按钮短暂显示 `正在处理其他操作`（qa-report 已披露）；移动端 vision OCR 曾误读哈希长度，desktop vision 与 DOM 确认为 64 位。
- 本清单不宣称 R3 关闭：按裁定 §4，R3 由 ship 卡/architect 依据本目录 N=240 实测（161.863s < 900s）判定。
