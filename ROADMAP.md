# Stage-gated roadmap
No fixed deadlines. Each stage requires independent QA and director acceptance before the next stage. Every stage delivers a runnable browser build or, for M0, a minimal diagnostic interface. Numeric proposals remain provisional until explicitly approved for their stage.

| Stage | Deliverables | Acceptance gate |
|---|---|---|
| M0 | Repository, engine command contract, seeded RNG, calendar, registry, worker, save/import/export, CI | Same seed hash; atomic save recovery; headless and browser smoke tests |
| M1 | Seeded character roster, goal/action utility, training, aging, travel, inspector, M0 migration and migration-preserving IndexedDB upgrade | Accepted 2026-11-29 after independent QA and observer-mode play review. Director accepted the documented mobile, non-Chromium, offline-after-caching and screen-reader gaps. |
| M2 | Relationships, parentage, genetics, education, mortality, succession, archive | **Current status:** M2 contract approved 2026-11-29. Integrated implementation, independent source review, automated gates and production-browser Playtest are complete on `feature/m2-subsystems`; [PR #1](https://github.com/panyeung/ShinobiSim/pull/1) is open for director review. Director acceptance remains pending. Explicit birth commands defer fertility to M5. The observer may focus any living NPC; succession transfers focus, and no eligible heir returns the world to observer mode. Exports above 8 MiB are refused without compression.<br>**Acceptance conditions:** Pass M0/M1 regression and migrations, implementation self-check, independent Codex review and regression, production Chromium smoke, headless three-generation report, archive recovery/export checks, and director review of the playable observer handoff. See the [M2 acceptance boundary](docs/M2_DESIGN.md#acceptance-boundary), [M2 test plan](docs/M2_TEST_PLAN.md), and [manual browser Playtest](manual%20test/M2-playtest.md). M3 remains blocked until M2 is accepted. |
| M3 | Eight-province map, settlements, clans, offices, economy, contracts, diplomacy | Travel and contract loop; resource conservation; role-gated orders; leadership changes |
| M4 | Foundational techniques, duels/squads, conditional orders, injuries, recovery | Reproducible combat; counterplay; persistent injuries; retreat/capture/death outcomes |
| M5 | Integrated playable miniature world, responsive UI, history, sandbox settings | Manual three-generation campaign; multiple seeds; save/load and mobile validation |
| M6 | Modular institutions, village founding, nations, war, expanded research and economy | Emergent political change; war costs and peace; knowledge invention and loss |
| M7 | Ruins, artifacts, creatures, contracts, spiritual realms and rare breakthroughs | Persistent provenance and autonomous supernatural actors; bounded power escalation |
| M8 | Historical starts, snapshots, branches, Legends Mode, sharing | Branch isolation; historical selection; compatible replay and archive recovery |
| M9 | Declarative rules, mod manager, visual editors, total conversions | Validated package loading; compatibility and security tests; custom scenario playable |

## M0 task order
M0-01 inspect/create dedicated repository after director selects location; record baseline and dependency/license research. M0-02 establish TypeScript build, test and lint scripts. M0-03 implement IDs, clock, RNG and canonical state hashing. M0-04 implement typed command/query and atomic tick. M0-05 worker adapter and minimal diagnostic UI. M0-06 persistence, export/import and recovery. M0-07 CI, headless harness, independent review and playable handoff. Each task depends on prior contract where applicable; isolate parallel work.

## M5 vertical slice
Proposed 60–100 named NPCs, four clans, six settlements, four bloodlines, 15–20 techniques and four initial professions. Player trains, travels, accepts a contract, fights or avoids conflict, builds relationships, teaches knowledge, ages and succeeds to an eligible character. Repeat through three generations; compare distinct histories. Include a shortened test scenario without changing standard lifespan rules. Do not require village founding for MVP; clan leadership changes suffice.

## Deferred scope
Large wars, detailed manufacturing, immortality, advanced realms, cloud, AI prose, visual mod editors, advanced branching and multiplayer are not MVP. Multiplayer is outside approved scope. Preserve extension points only when needed; avoid speculative frameworks.
