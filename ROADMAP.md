# Stage-gated roadmap
No fixed deadlines. Each stage requires independent QA and director acceptance before the next stage. Every stage delivers a runnable browser build or, for M0, a minimal diagnostic interface. Numeric proposals remain provisional until explicitly approved for their stage. Current stage status: [STATUS.md](STATUS.md).

| Stage | Deliverables | Acceptance gate |
|---|---|---|
| M0 | Repository, engine command contract, seeded RNG, calendar, registry, worker, save/import/export, CI | Same seed hash; atomic save recovery; headless and browser smoke tests |
| M1 | Seeded character roster, goal/action utility, training, aging, travel, inspector, M0 migration and migration-preserving IndexedDB upgrade | Accepted 2026-11-29 after independent QA and observer-mode play review. Director accepted the documented mobile, non-Chromium, offline-after-caching and screen-reader gaps. |
| M2 | Relationships, kinship, genetics, education, mortality, succession and archive | Accepted 2026-12-01 and merged to main; see [M2 design](docs/M2_DESIGN.md), [test plan](docs/M2_TEST_PLAN.md) and [playtest](docs/M2_PLAYTEST.md). |
| M3 | Eight-province map, settlements, clans, offices, economy and contracts | Accepted after integration and Chrome playtest; see [M3 test plan](docs/M3_TEST_PLAN.md). |
| M4 | Combat basics, duels/squads, conditional orders, injuries and recovery | Accepted 2026-12-08 after full automated checks, headed Edge smoke and visible Edge GUI playtest. Natural fresh-world 3v3 and reachability of the 1169/1200 safety envelope remain unproven and are not claimed. See [combat design](COMBAT_DESIGN.md), [M4 test plan](docs/M4_TEST_PLAN.md) and [implementation plan](docs/superpowers/plans/2026-12-05-m4-combat.md). |
| M5 | Integrated playable miniature world, responsive UI, history, sandbox settings | Manual three-generation campaign; multiple seeds; save/load and mobile validation |
| M6 | Modular institutions, village founding, nations, war, expanded research and economy | In progress (2026-12-17, design recorded in [M6 design](docs/M6_DESIGN.md)); Emergent political change; war costs and peace; knowledge invention and loss |
| M7 | Ruins, artifacts, creatures, contracts, spiritual realms and rare breakthroughs | Merged 2026-12-22 (PR #8); see the [M7 design](docs/M7_DESIGN.md), [test plan](docs/M7_TEST_PLAN.md) and [QA report](docs/M7_QA_REPORT.md). |
| M8 | Historical starts, snapshots, branches, Legends Mode, sharing | Merged 2026-12-24 (PR #9); see the [M8 design](docs/M8_DESIGN.md), [test plan](docs/M8_TEST_PLAN.md) and [QA report](docs/M8_QA_REPORT.md). |
| M9 | Declarative rules, mod manager, visual editors, total conversions | Old-line delivery consolidated into origin/main `57fd593` (2026-12-26); historical evidence and unverified items remain in [M9 test plan](docs/M9_TEST_PLAN.md). Consolidation is not a claim that every historical gap was closed. |
| M10 stage 1 | Unified Preact 11 shell, menu/create/continue, people/events/month loop, new UI saves/portable envelope, settings/developer mode | Merged 2026-12-28 (PR #23, `1b1db0e`); stage-1 acceptance only. [UI design](docs/M10_UI_UNIFY.md), [test plan](docs/M10_TEST_PLAN.md), [QA report](docs/M10_QA_REPORT.md). |
| M11 | Unified UI player loop on the existing engines: M6 career and civilization profile, M9 standard and history profile, intents/preflight/domain reads, mods and scenarios, G1–G5; legacy views unchanged | Design and plan recorded 2026-12-28; implementation not started, not accepted. [M11 design](docs/M11_DESIGN.md), [plan](docs/M11_PLAN.md), [test plan](docs/M11_TEST_PLAN.md). Replaces the former "M10 stage 2" row. |

M10 status (2026-12-28): stage 1 merged in PR #23 (`1b1db0e`); stage 2 is superseded by M11 (D56). M11 status (2026-12-28): architect design `t_cf216b73` and planner implementation plan `t_bf14a7d7` recorded (D56–D60 approved by architect); implementation not started; no passing record. M12 is not committed: [M11 design §9](docs/M11_DESIGN.md#9-后续里程碑候选不在本次授权内) lists only candidate follow-ups (engine integration giving one world all commands, and legacy cleanup after M11 evidence); the Manager decides scope and budget.

## M0 task order
M0-01 inspect/create dedicated repository after director selects location; record baseline and dependency/license research. M0-02 establish TypeScript build, test and lint scripts. M0-03 implement IDs, clock, RNG and canonical state hashing. M0-04 implement typed command/query and atomic tick. M0-05 worker adapter and minimal diagnostic UI. M0-06 persistence, export/import and recovery. M0-07 CI, headless harness, independent review and playable handoff. Each task depends on prior contract where applicable; isolate parallel work.

## M5 vertical slice
Proposed 60–100 named NPCs, four clans, six settlements, four bloodlines, 15–20 techniques and four initial professions. Player trains, travels, accepts a contract, fights or avoids conflict, builds relationships, teaches knowledge, ages and succeeds to an eligible character. Repeat through three generations; compare distinct histories. Include a shortened test scenario without changing standard lifespan rules. Do not require village founding for MVP; clan leadership changes suffice.

## Deferred scope
Large wars, detailed manufacturing, immortality, advanced realms, cloud, AI prose, visual mod editors, advanced branching and multiplayer are not MVP. Multiplayer is outside approved scope. Preserve extension points only when needed; avoid speculative frameworks.
