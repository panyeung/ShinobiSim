# Approved decisions v1.0

| ID | Topic | Choice | Binding direction |
|---|---|---|---|
| D01 | Core | C | Living world; one protagonist at a time; generational continuity |
| D02 | Universe | C+D | Original ninja fantasy; Warring Clans default; emergent eras |
| D03 | Time | D | Monthly ticks, variable advance, important-event interruptions |
| D04 | Geography | C | Fixed terrain, dynamic settlements and borders |
| D05 | NPC AI | C | Hierarchical autonomous utility AI, FSM, goals and memory |
| D06 | Power | D | Multiple combinable progression paths |
| D07 | Combat | C+D | Tactical simulation and conditional orders |
| D08 | Techniques | C | Authored foundations and modular invention |
| D09 | Authority | C | Role-based political authority and delegation |
| D10 | Inheritance | D | Dynasty and legacy succession |
| D11 | Power ceiling | C+limited D | Soft ceiling, rare breakthroughs, limited historical escalation |
| D12 | Narrative | C+optional D | Emergent stories, sandbox and optional assisted play |
| D13 | Economy | C+D | Character-centered strategy and mercenary economy |
| D14 | Creation | D | Random, balanced, unrestricted, existing NPC and observer starts |
| D15 | Psychology | D | Adaptive personality, asymmetric relationships and memories |
| D16 | Information | D | Belief simulation and optional omniscience |
| D17 | Supernatural | D | Layered creatures, artifacts, realms and transcendence |
| D18 | Equipment | C+limited D | Functional gear, persistent artifacts, limited modular crafting |
| D19 | Institutions | C | Modular institutions with controlled emergence |
| D20 | Careers | D | Classless progression and institutional qualifications |
| D21 | Health | D | Adaptive injuries, aging and supernatural medicine |
| D22 | History | D | Objective archive and living mythology |
| D23 | Interface | D | Adaptive personal, map, location and authority views |
| D24 | World generation | D | Hybrid procedural civilization, prehistory and historical starts |
| D25 | Difficulty | D | Equal rules by default, configurable sandbox |
| D26 | Architecture | D | Local-first modular browser engine, optional cloud |
| D27 | Persistence | D | Persistent worlds, branches and portable archives |
| D28 | Modding | D | Data and rules, visual editors, total conversions |
| D29 | MVP | D | Small complete living world; three-generation validation |
| D30 | Workflow | D | Autonomous stage-gated development |
| D31 | Team | D | Dedicated platform-independent team, independent QA |
| D32 | Capacity and M5 versioning | A | M5 capacity option A: max 128 living characters / max 512 total character records (was 64 / 256); ROADMAP 60–100 named NPCs are living named characters. M5 engine/schema/content-pack version bump and M4→M5 migration are approved as routine, following the M3→M4 precedent. M0–M4 frozen contracts and D01–D31 otherwise unchanged. |
| D33 | Performance baseline | C | Re-baseline: the provisional 200 ms month-tick target is superseded by the measured M5 baseline — 72-NPC month tick p50 1007.22 ms / p95 1697.71 ms / p99 1700.27 ms, 128-living high-load p50 1279.39 ms, generation p50 58.27 ms. Month-tick optimization is deferred to the next milestone and recorded as residual risk in the M5 PR evidence. D01–D32 and all other targets otherwise unchanged. |
| D34 | M6 versioning, capacity and settlement cap | A | M6 engine `0.8.0`, schema `8`, event format `6`, content pack `shinobi-m6@1.0.0`, durable/portable history format `5`, outer envelope `1`; M5→M6 and the M0–M5→M6 chain are routine upgrades following the M3→M4→M5 precedent. D32 capacity (512 records / 128 living) unchanged. Settlements may grow from the frozen S1–S6 to at most 10 through village founding (at most 4 new villages, at most 2 settlements per province); the S1–S6/P1–P8 IDs, initial economy and the 144 currency baseline are unchanged. Settlement population becomes mutable only through village founding (conserved transfer) and war casualties (tracked in `casualtiesTotal`, invariant sum population + casualties = 6,000). D01–D33 otherwise unchanged. |
| D35 | M6 war scope and conservation | A | War is an abstract settlement-scale monthly campaign between nations: no tactical combat, no use of the M4 resolver, no named-character war casualties, no persistent occupation. War costs are food/materials consumption, aggregate population casualties and currency transfers (indemnity) only; currency is never created or destroyed. Large wars, alliances and diplomacy stay deferred scope. D07 tactical combat and D09 role-based authority are unchanged; only the ruling-clan leader may declare war or propose peace. D01–D34 otherwise unchanged. |

Changes to these directions require director approval. Numerical examples that have not been explicitly approved remain proposals. Use the corresponding milestone contract for numerical values approved for that stage.

## Process decisions

- **2026-12-16 — PR playtest review acceptance (director decision).** A PASS verdict from the scheduled PR playtest review is the director's acceptance of that pull request's evidence at the reviewed head SHA. It is recorded in the review report with that SHA. The review is evidence-based: the reviewer runs no tests or playtests and judges UI from the committed screenshots. Merging is not part of the review; the director merges manually. A later push to the PR requires a new review. Human playtest items that the PR marks as pending remain listed as gaps in the report. This entry sits outside the decision table because `tools/check-docs.ts` validates exactly 35 table rows.
