手工运维观察，非 manifest

# M8-C9a · main 首次真实 nightly / push-main CI 观察记录

观察时间：2026-12-22 UTC（本机 2026-12-21 HST），只读 `gh` 命令输出；未修改任何 workflow。

## 仓库与 main HEAD

- `gh repo view --json nameWithOwner,defaultBranchRef` → `panyeung/ShinobiSim`，默认分支 `main`。
- 观察时 `main` HEAD：`1ab1563923f1d0327aa224814e94898c314754d4`（M7 合并提交）。

## nightly.yml

dispatch 前 `gh run list --workflow=nightly.yml --limit 5` 输出为空（exit 0）→ M7 合并后 main 上尚无已存在的 nightly run。

手动 dispatch：`gh workflow run nightly.yml` → exit 0，返回
`https://github.com/panyeung/ShinobiSim/actions/runs/51017118204`。

run 记录：

| field | observed value |
|---|---|
| databaseId | 51017118204 |
| event | workflow_dispatch |
| headBranch | main |
| headSha | 1ab1563923f1d0327aa224814e94898c314754d4 |
| status | completed |
| conclusion | success |
| createdAt | 2026-12-22T09:01:41Z |
| updatedAt | 2026-12-22T09:25:22Z |
| url | https://github.com/panyeung/ShinobiSim/actions/runs/51017118204 |
| job | Golden and mutation reports (ID 157507602724)，23m24s，所有 step ✓ |

artifact 下载：`gh run download 51017118204 -R panyeung/ShinobiSim -n nightly-result`
→ exit 0，含 `nightly-result.json`、`logs/*.log`、`status/*.status`。

`nightly-result.json` 观察值：

- `workflow`: `"nightly"`
- `head`: `1ab1563923f1d0327aa224814e94898c314754d4`
- `finishedAt`: `2026-12-22T09:25:17.298Z`
- `ok`: `true`
- `missingScripts`: `[]`
- tasks：

| id | command | status | exitCode | durationMs |
|---|---|---|---:|---:|
| golden:run | npm run golden:run | pass | 0 | 1135000 |
| mutation:report | npm run mutation:report | pass | 0 | 223000 |
| mutation:report:m7 | npm run mutation:report:m7 | pass | 0 | 20000 |

（当前 nightly workflow 的三项任务全部通过；`mutation:report:m8` 按设计由 C9d 加入，本次观察中尚未包含。）

## ci.yml push: main

`gh run list --workflow=ci.yml --branch main --event push --limit 5` 观察值：

| databaseId | headSha | event | status | conclusion | createdAt | displayTitle |
|---|---|---|---|---|---|---|
| 50970326189 | 1ab1563923f1d0327aa224814e94898c314754d4 | push | completed | success | 2026-12-22T04:15:10Z | M7: Ruins, artifacts, creatures, pacts, spiritual realms and rare bre… |
| 50461921511 | ca1fcc8f292e2c1d28d9c8870f15104e8aedd376 | push | completed | success | 2026-12-19T07:50:46Z | M6: modular institutions, village founding, nations, war, research & … |
| 50170103976 | 303db85055be5695ad5ab870631e58f99b3fb167 | push | completed | success | 2026-12-17T22:11:50Z | Merge pull request #6 from panyeung/wt/t_7e3652cf |
| 50120242701 | f3300afd269899439a47864a18d20f95a2b58846 | push | completed | success | 2026-12-17T17:58:33Z | Merge pull request #5 from panyeung/wt/t_c7eecd41 |
| 49966625092 | 73513ea1ce287f8e1819940eedd02e04c1adba3e | push | completed | success | 2026-12-17T03:19:18Z | docs(decisions): record PR playtest review acceptance |

M7 合并后的首次 `push: main` CI run 为 50970326189（head `1ab1563923f1d0327aa224814e94898c314754d4`），
updatedAt `2026-12-22T05:32:40Z`，conclusion `success`，url
`https://github.com/panyeung/ShinobiSim/actions/runs/50970326189`。

## orchestrator cron 与 REVERT_PAT

- `hermes -p orchestrator cron list` 仅列出 1 个 job：`d5915e2ce72f`「Kanban 看护」（`0 * * * *`，deliver `bot-chat:assistant`）。`~/.hermes/profiles/orchestrator/cron/jobs.json` 中只有该 job；`grep main-red-watch ~/.hermes/profiles/orchestrator/config.yaml ~/.hermes/profiles/orchestrator/cron/jobs.json` 无匹配。**结论：`tools/main-red-watch.ts` 尚未注册为 orchestrator cron（属 orchestrator 侧配置）。**
- `gh secret list --json name,updatedAt` → `[]`（exit 0）。**结论：仓库 secrets 为空，`REVERT_PAT` 未配置**；因此 main 红时自动 revert 路径目前会退化为「workflow 明确失败 + 本地 revert 指引 + PAUSE」。
