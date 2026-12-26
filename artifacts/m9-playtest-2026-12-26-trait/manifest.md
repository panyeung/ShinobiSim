# M9-B2 真实浏览器 trait/meter 证据（manifest）

- **Exact head**：`9f59b60a3d5c721e7112c71b8633d4c3c31a8d9c`（`wt/m9-integration`）
- **真实日期**：`2026-12-25 20:06 HST`（记录时间；精确执行窗口 20:00–20:05 HST）
- **浏览器**：`/Applications/Brave Browser.app/Contents/MacOS/Brave Browser`（`playwright-core` 1.65.1 驱动，headless Chromium 家族）
- **控制台错误 / pageerror / 外部请求**：`0 / 0 / 0`
- **UI 路径纪律**：仅真实 UI（文件输入导入固定包、种子输入框、场景「以此场景新建世界」、角色下拉选择、推进月数下拉 + 推进按钮）；无直写 IndexedDB/存档/选择、无强制选择、无 fixture/阈值修改。

## A. 固定 fixture 验收（主证据）

| 项 | 值 |
|---|---|
| seed | `m9-custom-scenario-1`（默认 `m9-campaign-1` 已覆盖为验收 seed） |
| fixture 包 | `tests/fixtures/m9-custom-scenario.package.json`（6177 bytes） |
| 场景 | `m9-fixture-cultivation:scenario-jade-cultivation`（翡翠修行） |
| 规则 | `m9-fixture-cultivation:rule-spiritual-breakthrough`（灵气突破） |
| 同一角色 | `character_270c6faeb6ce` / **范青**（UI 72 个角色选项） |
| 触发月份与月次计数 | 第 **1 月** 触发 **5 次**（第 2–24 月 0 次），24 月累计 `5 / 上限 6` |
| 规则特质 | 新增 `m9-fixture-cultivation:trait-awakened-mark` → UI 仅显示 zh-CN **觉醒印记**（不显示原始 id） |
| 计量 | `m9-fixture-cultivation:meter-spiritual-energy` / **灵气**：期望 `3 → 0`，浏览器实测 `3 → 0`（一致） |

### 第 1 月规则历史（补充 UI 证据）

`rules-history-month1-desktop-1280x900.png` 与 `m9-b2-month1-observations.json`：

- `第 1 月 · 灵气突破 · 范青 · 选择「未命名选择」· 得分 8788` → `获得特质「觉醒印记」`、`计量「灵气」3 → 0`
- 另 4 条：陈锋、吕川、谢晴、程雪，同为得分 8788 / 觉醒印记 / 灵气 3→0；合计 5 条。

### 24 月推进与哈希

- `12 个月 + 12 个月` 两次 UI 推进，最终 `第 24 月 · 修订版 24 · 场景：翡翠修行`。
- UI `hashM9WorldState`（`m9-world-hash`）：
  - 第 0 月 `sha256:14b6bd3652179e7b43be4fab17afcbb7b0829b91338322a05b9246e1082c77ce`
  - 第 12 月 `sha256:9523937222aab5e86d376d2a711c24909148cce7a3e40556d2a4b81c4d6c04d6`
  - 第 24 月 `sha256:3571167270441926c6c950330d777a76ebd70c2ba0f4834b0b8822ed646460c`
- `artifacts/m9-scenarios/custom-scenario-24m/report.json`（与 `t_eb16b1e0` 报告一致）：
  - `packageHash`: `c919fe2f8a2e6278609dc951da9911c9ae67d6f8b43241069600e35350d60f80`
  - `contentHash`: `sha256:5b0b8488d0ee58e1466221fbed2d0d4811d60046fa66d08c71aa1c156125cee9`
  - `finalHash`: `sha256:8d5e02b07849ad0392a68480c6abee8a23278723fb1909b63c4f08478328d064`
  - `fixtureTraitAdded=true`、`fixtureMeterUpdated=true`、`ruleFiredCount=5`
- **UI 与 report 哈希差异说明**：UI 走 `createM9ScenarioWorld` + `buildM9AdvanceCommand`（`interruptionPolicy='important-events'`，事件内嵌 UI 生成 `commandId`/`actorId`），而 `tools/m9-scenario-report.mts:663-667` 用 `interruptionPolicy='none'`；因此状态哈希必然不同，属结构性差异而非规则不一致。规则触发计数、zh-CN 特质与计量 3→0 均一致。

### 截图清单（全部经 vision_analyze 实际检视）

| 文件 | 视口 | 步骤 |
|---|---|---|
| `trait-before-desktop-1280x900.png` | 1280×900 | 第 0 月，范青，无规则特质，灵气 3 |
| `trait-after-desktop-1280x900.png` | 1280×900 | 第 24 月，范青，觉醒印记，灵气 0 |
| `trait-before-mobile-390x844.png` | 390×844 | 第 0 月，范青，无规则特质，灵气 3 |
| `trait-after-mobile-390x844.png` | 390×844 | 第 24 月，范青，觉醒印记，灵气 0，灵气突破 5/6 |
| `world-after-24m-desktop-1280x900.png` | 1280×900 | 第 24 月世界面（seed、修订版、状态哈希） |
| `rules-history-after-24m-desktop-1280x900.png` | 1280×900 | 第 24 月规则面（5/6、觉醒印记） |
| `rules-history-month1-desktop-1280x900.png` | 1280×900 | 补充第 1 月 5 条规则历史 |

两视口 `scrollWidth == innerWidth`（1280/1280、390/390），无横向溢出，无原始 M9 id 泄漏。

## B. 附加 `smoke:m9`（隔离 exact-head checkout）

- 命令：`CHROME_PATH="/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" npm run smoke:m9`
- 隔离临时 worktree：`/Users/panyeung/.hermes/profiles/reviewer/cache/scratch/m9-b2-smoke`（`git worktree add --detach ... 9f59b60`），结束后已 `git worktree remove --force`；未碰 `wt/*`、未回带改动。
- **真实退出码 `0`**；seed `m9-smoke-1`，第 3 月，`world_9fc6bd732ba7`，`stateHash=sha256:a058fb8347fedf721be38756456c524034047d829f95e09c3d99ebca0689a0b6`；11/11 步 PASS、348/348 断言通过、pageErrors 0、externalRequests 0、`stagedImportUsed=false`。
- **真实日期 `2026-12-25`**：执行器 `tools/m9-browser-smoke.mts:1198` 写入隔离 checkout 内 `artifacts/m9-playtest-2026-12-25/smoke-m9/`（43 文件）。全部复制到 `artifacts/m9-playtest-2026-12-26-trait/smoke-m9/`，逐文件「原路径 → 新路径」映射见 `manifest.json:smoke.source_path_mapping`；完整 stdout 存 `artifacts/m9-playtest-2026-12-26-trait/smoke-m9.log`（并复制为 `smoke-m9/smoke-m9.log`）。
- 未改 `tools/m9-browser-smoke.mts` 或任何测试/输出 API；`artifacts/m9-playtest-2026-12-25/**` 历史未覆盖。

## C. 工作区与脚本

- `git status --short`：无 tracked 修改；仅新增 `?? artifacts/m9-playtest-2026-12-26-trait/` 与既有 9 个 `artifacts/m4-playtest-2026-12-07/world_*-mobile.png`（保留不动）。
- Scratch 脚本：`/Users/panyeung/.hermes/profiles/reviewer/cache/scratch/m9-b2-trait-evidence.mts`、`m9-b2-month1-history.mts`；观测 JSON 同目录。
- 未验证 / 残余风险：非 Chromium 浏览器、物理触屏、读屏器、离线缓存；UI `hashM9WorldState` 与 report `finalHash` 结构性不同（见上）；证据目录有意未提交，留给 B3/docs 卡消费；完整 `npm run check` 属 `t_469641ff`。
