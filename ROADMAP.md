# Stage-gated roadmap

> 分支 `claude/rebuild-game` 重写了实现。这份文档描述的是设计或旧实现，与新代码不同之处见 [重做说明](docs/REBUILD.md)。

No fixed deadlines. Each stage requires independent QA and director acceptance before the next stage. Every stage delivers a runnable browser build or, for M0, a minimal diagnostic interface. Numeric proposals remain provisional until explicitly approved for their stage. Current stage status: [STATUS.md](STATUS.md).

| Stage | Deliverables | Acceptance gate |
|---|---|---|
| M0 | Repository, engine command contract, seeded RNG, calendar, registry, worker, save/import/export, CI | Same seed hash; atomic save recovery; headless and browser smoke tests |
| M1 | Seeded character roster, goal/action utility, training, aging, travel, inspector, M0 migration and migration-preserving IndexedDB upgrade | Accepted 2026-11-29 after independent QA and observer-mode play review. Director accepted the documented mobile, non-Chromium, offline-after-caching and screen-reader gaps. |
| M2 | Relationships, kinship, genetics, education, mortality, succession and archive | Accepted 2026-12-01 and merged to main; see [M2 design](docs/M2_DESIGN.md), [test plan](docs/M2_TEST_PLAN.md) and [playtest](docs/M2_PLAYTEST.md). |
| M3 | Eight-province map, settlements, clans, offices, economy and contracts | Accepted after integration and Chrome playtest; see [M3 test plan](docs/M3_TEST_PLAN.md). |
| M4 | Combat basics, duels/squads, conditional orders, injuries and recovery | Accepted 2026-12-08 after full automated checks, headed Edge smoke and visible Edge GUI playtest. Natural fresh-world 3v3 and reachability of the 1169/1200 safety envelope remain unproven and are not claimed. See [combat design](COMBAT_DESIGN.md), [M4 test plan](docs/M4_TEST_PLAN.md) and [implementation plan](docs/superpowers/plans/2026-12-05-m4-combat.md). |
| M5 | Integrated playable miniature world, responsive UI, history, sandbox settings | Manual three-generation campaign; multiple seeds; save/load and mobile validation |
| M6 | Modular institutions, village founding, nations, war, expanded research and economy | Merged (PR #7); see the [M6 design](docs/M6_DESIGN.md), [test plan](docs/M6_TEST_PLAN.md) and [QA report](docs/M6_QA_REPORT.md). Gate: Emergent political change; war costs and peace; knowledge invention and loss |
| M7 | Ruins, artifacts, creatures, contracts, spiritual realms and rare breakthroughs | Merged 2026-12-22 (PR #8); see the [M7 design](docs/M7_DESIGN.md), [test plan](docs/M7_TEST_PLAN.md) and [QA report](docs/M7_QA_REPORT.md). |
| M8 | Historical starts, snapshots, branches, Legends Mode, sharing | Merged 2026-12-24 (PR #9); see the [M8 design](docs/M8_DESIGN.md), [test plan](docs/M8_TEST_PLAN.md) and [QA report](docs/M8_QA_REPORT.md). Gate: Branch isolation; historical selection; compatible replay and archive recovery |
| M9 | Restored player command loop and relic recovery; declarative rules, mod manager, visual editors, total conversions | Designed 2026-12-25, not implemented; see the [M9 design](docs/M9_DESIGN.md) and [test plan](docs/M9_TEST_PLAN.md). Gate: Validated package loading; compatibility and security tests; custom scenario playable |
| M10 | Temperament, beliefs, qualifications, disease and medicine, partnerships and natural births, creation modes, retirement, assisted play | Designed 2026-12-25, not implemented; see the [M10 design](docs/M10_DESIGN.md). Gate: five creation modes, three natural generations, beliefs separate from facts, and the disease–treatment loop all usable from the public UI |

## M0 task order
M0-01 inspect/create dedicated repository after director selects location; record baseline and dependency/license research. M0-02 establish TypeScript build, test and lint scripts. M0-03 implement IDs, clock, RNG and canonical state hashing. M0-04 implement typed command/query and atomic tick. M0-05 worker adapter and minimal diagnostic UI. M0-06 persistence, export/import and recovery. M0-07 CI, headless harness, independent review and playable handoff. Each task depends on prior contract where applicable; isolate parallel work.

## M5 vertical slice
Proposed 60–100 named NPCs, four clans, six settlements, four bloodlines, 15–20 techniques and four initial professions. Player trains, travels, accepts a contract, fights or avoids conflict, builds relationships, teaches knowledge, ages and succeeds to an eligible character. Repeat through three generations; compare distinct histories. Include a shortened test scenario without changing standard lifespan rules. Do not require village founding for MVP; clan leadership changes suffice.

## Deferred scope
Large wars, detailed manufacturing, immortality, advanced realms, cloud, AI prose, visual mod editors, advanced branching and multiplayer are not MVP. Multiplayer is outside approved scope. Preserve extension points only when needed; avoid speculative frameworks.
