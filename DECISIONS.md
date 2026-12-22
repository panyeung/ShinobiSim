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
| D36 | M7 versioning, capacity and supernatural slice | A | M7 engine `0.9.0`, schema `9`, event format `7`, content pack `shinobi-m7@1.0.0`, durable/portable history format `6`, outer envelope `1`; M6→M7 and the M0–M6→M7 chain are routine upgrades following the M5→M6 precedent. D32 character capacity (512 records / 128 living) is unchanged. The supernatural layer lives in one strict `supernatural` state slice with fixed content caps (4 ruins, 4 creatures, at most 8 unique artifact instances, at most 8 active pacts, 4 realms, at most 6 awakened records per world lifetime); these are not character records. Currency conservation (144) and the population invariant (sum population + casualtiesTotal = 6,000) are unchanged. M7 supernatural pacts are named `pact`/`pactId` and never reuse the M3 economic-contract identifiers. D01–D35 otherwise unchanged. |
| D37 | M7 supernatural scope, provenance and conservation | A | Ruins, artifacts, legendary creatures, supernatural pacts and spiritual realms are added as bounded data-driven actors over the unchanged M0–M6 world: ruins are four seeded sites whose relics are the only artifact sources; every artifact instance is unique per blueprint, is never copied, and retains maker, holder and an append-only provenance chain across save, migration and export; creatures are AI-only autonomous actors (not playable characters, no reproduction, at most four, death is permanent); supernatural pacts are relationships that always carry a recurring food/materials tithe and breach consequence and never create or destroy currency; spiritual realms are four gated locations isolated from the eight-province world, advance only with the ordinary world month and hold at most one visitor. Immortality, advanced realms, tactical creature combat (no M4 resolver change), supernatural medicine beyond existing health, and creature reproduction stay deferred or unmodelled. D01–D36 otherwise unchanged. |
| D38 | M7 bounded power escalation and rare breakthroughs | A | Rare breakthroughs are three content paths (spirit awakening, beast bond, forbidden insight) that only change capabilities and bounded escalation, never unbounded attributes: at most one breakthrough per world month, at most six awakened records over a world's entire lifetime, at most one per character, never inherited, and each awakened bonus decays to zero after 60 wear months and ends after 120 or at death. Every character's derived escalation total (awakened bonus + intact held artifact bands + operative pact grant) is capped at 2,800 BP for awakened and 2,200 BP otherwise, with at most three artifacts and one active pact per character; new randomness uses dedicated M7 streams that do not disturb M0–M6 streams. Later generations are therefore not automatically stronger. D11 is implemented by these bounds rather than replaced; D17 and D18 are scoped by D37. D01–D37 otherwise unchanged. |
| D39 | M7 natural creature-goal reachability | A | At existing goal-reselection points, creatures retain ruin guard/hoard priority, then seek a pact when an eligible creature-patron partner exists, then hunt when not cooling down, otherwise wander. Pact-opportunity eligibility reuses the ordinary NPC pact eligibility rules, including partner, patron and world caps, while ignoring only the goal prerequisite in a read-only hypothetical query; actual formation revalidates at M7-3. Existing goals, expiry, encounter resolution and month-start/month-end goal-change semantics are unchanged. Natural acceptance gates retain their frozen seeds and thresholds; staged coverage cannot substitute for natural evidence. D01–D38 otherwise unchanged. |
| D40 | M7 generational command surface | A | M7 exposes the frozen M5/M6 create_birth command as its only added public command (advance + seven M7 commands + create_birth); all birth eligibility, parentage, inheritance, caps, events, rejection codes and budget classes stay exactly the frozen M5/M6 rules (no new event type, budget class, invariant or cap; monthly hard cap 2,119 unchanged). This lets the controlled character produce a biological descendant so the frozen M5 succession (selectM5SuccessionHeir) yields successive controlled generations in the same world. Other legacy M5/M6 commands remain INVALID_COMMAND; no travel, sandbox, teaching, focus, combat or other controls are opened. |

Changes to these directions require director approval. Numerical examples that have not been explicitly approved remain proposals. Use the corresponding milestone contract for numerical values approved for that stage.

## Process decisions

- **2026-12-16 — PR playtest review acceptance (director decision).** A PASS verdict from the scheduled PR playtest review is the director's acceptance of that pull request's evidence at the reviewed head SHA. It is recorded in the review report with that SHA. The review is evidence-based: the reviewer runs no tests or playtests and judges UI from the committed screenshots. Merging is not part of the review; the director merges manually. A later push to the PR requires a new review. Human playtest items that the PR marks as pending remain listed as gaps in the report. This entry sits outside the decision table because `tools/check-docs.ts` validates exactly 40 table rows.
