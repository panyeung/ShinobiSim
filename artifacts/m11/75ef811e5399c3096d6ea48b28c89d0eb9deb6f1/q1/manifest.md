# M11 smoke report

- generatedAt: 2026-12-30T12:13:30.507Z
- browserPath: /Applications/Brave Browser.app/Contents/MacOS/Brave Browser
- outDir: /Users/panyeung/Projects/ShinobiSim/.worktrees/m11-int/artifacts/m11/75ef811e5399c3096d6ea48b28c89d0eb9deb6f1/q1
- selected: B01, B02, B03, B04, B05, B06, B07, B08, B09
- ledger: 30 intents (27 ordinary + 3 developer), 12 manage ops, 9 session behaviours

| ID | 标题 | 来源 | viewports | driver | result | 断言 |
|---|---|---|---|---|---|---|
| B01 | 新建生涯与天下，选职业 | natural | 1280x900, 390x844, 768x1024 | implemented | PASS | 8/8 |
| B02 | 修行一次并推进到完成 | natural | 1280x900, 390x844 | implemented | FAIL | 4/5 |
| B03 | 地图选目的地并旅行到达 | natural | 1280x900, 390x844, 768x1024 | implemented | FAIL | 5/6 |
| B04 | 接受合约并到终态 | natural | 1280x900, 390x844 | implemented | FAIL | 4/5 |
| B05 | 发合约再撤销；转移资源 | natural | 1280x900, 390x844 | implemented | FAIL | 5/6 |
| B06 | 第 0 月看交锋；之后切磋一次 | natural | 1280x900, 390x844 | implemented | PASS | 11/11 |
| B07 | 小队交锋 | natural, staged | 1280x900, 390x844 | implemented | PASS | 8/8 |
| B08 | 保存 → 刷新 → 继续 → 导出 → 新 profile 导入 | natural | 1280x900, 390x844, 768x1024 | implemented | PASS | 13/13 |
| B09 | 主角死亡 | sandbox, staged | 1280x900, 390x844 | implemented | FAIL | 5/6 |

- B02 FAIL: 场景中断 — 缺少或不可见控件 skills.training.submit（需暴露 [data-m11-control="skills.training.submit"]）
- B03 FAIL: 场景中断 — 地图页缺少目的地选择控件 map.travel.free-submit
- B04 FAIL: 场景中断 — 合约页没有可接受的合约（缺少 accept_contract 控件）
- B05 FAIL: 场景中断 — 缺少或不可见控件 contracts.create.submit（需暴露 [data-m11-control="contracts.create.submit"]）
- B09 FAIL: 路由 developer 可直达 — 路由 developer 被重定向到 #/game/settings（期望 #/game/developer）

smoke:m11 PASS 4 FAIL 5
