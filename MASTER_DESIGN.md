# Shinobi Chronicles — Master Design & Development Plan v1.0

# Shinobi Chronicles — design package v1.0
Working title only. Original single-player browser ninja life simulator. This package specifies design, not implemented software.

## Reading order
Start with GAME_DESIGN.md and DECISIONS.md; then ARCHITECTURE.md, ROADMAP.md and TESTING.md. AGENTS.md and IMPLEMENTATION_PROMPTS.md govern execution. Specialized documents refine the master design. OPEN_QUESTIONS.md records unresolved decisions. No repository, provider, budget or deployment account is assumed.

## Authority
DECISIONS.md records approved directions. Other documents propose implementation details consistent with those directions. If specifications conflict, preserve approved decisions and escalate material design changes. Do not treat illustrative numbers as locked requirements.

## Success
A player can live three distinct generations in a small autonomous world, with consequential choices, believable NPC activity and recoverable history. No mandatory AI API or backend. No code is included.


---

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

Changes to these directions require director approval. Numerical examples that have not been explicitly approved remain proposals. Use the corresponding milestone contract for numerical values approved for that stage.


---

# Game design v1.0
## Vision
Live one life within a civilization that does not revolve around you. Continue through a legacy character when the current life ends. There is no mandatory final boss or scripted historical destination. Original setting, names, art and lore; inspiration is not permission to copy protected content.

## Core loop
Inspect personal situation and known world → choose goals, activities or orders → advance time → resolve actions and NPC decisions → inspect consequences → adapt. Training, travel, employment, missions, family, research and politics compete for time and resources. Routine activity can be delegated; critical decisions interrupt advancement. Manual, assisted and observer modes share the same rules.

## World and eras
Fixed geography supports dynamic settlements, territories, clans and states. Warring Clans is default; village founding, national consolidation, war, peace and collapse emerge from conditions rather than a fixed calendar. Civilians produce resources and hire ninja organizations; contracts arise from actual needs. Population outside named characters is aggregated. See WORLD_GENERATION and SIMULATION_RULES.

## Character life
Create a random birth, balanced custom character, unrestricted sandbox character, select a living NPC or observe. Childhood can be simulated or skipped using the same world rules. Aptitude, learned skills, health, knowledge, relationships and authority are distinct. Classless careers include warrior, healer, researcher, teacher, artisan and administrator. Institutions issue qualifications; competence alone does not grant rank. Practice, instruction, resources and age affect growth with diminishing returns.

## Power and knowledge
Combine hereditary, martial, elemental, spiritual, forbidden and scholarly paths. These are descriptive paths, not classes. Separate innate potential, current ability, mastery and social rank. Soft ceilings, costs, counters, aging and knowledge loss prevent automatic generational inflation. Rare breakthroughs may change possibilities, but later generations need not be stronger. Techniques consist of validated components and have provenance, prerequisites, costs and mastery. NPCs invent, teach, steal, forget and rediscover knowledge. Research requires time, materials and expertise; failed experiments have consequences.

## Family and legacy
Children inherit probabilistic traits, not complete skills or personalities. Education and social environment shape values. Preserve genetic, intellectual, material, political and historical legacies separately. Eligible successors include descendants, relatives, adopted heirs and disciples; they already exist and retain their own lives. Property and offices transfer according to institutional rules, not automatically with player control. Death is consequential. In M2, if no eligible heir exists, the world returns to observer mode. Voluntary retirement rules remain open.

## Society and authority
Players command only what their current role permits. A leader appoints officers, sets policy and issues orders; autonomous subordinates may refuse, fail or reinterpret orders. Clans and institutions possess membership, purpose, governance, doctrine, resources, offices and succession rules. They can reform, split, merge and dissolve. Civilian governments and ninja organizations may coexist, ally, integrate or compete. War has objectives and costs; peace is possible without annihilation.

## Combat and health
Duels, squads and eventually armies use shared underlying rules at different resolutions. Conditional orders, preparation, terrain, information and counters matter. Defeat may cause retreat, capture, injury or death. Persistent injuries affect abilities; treatment depends on knowledge and access. Aging, disease, psychological trauma, energy-network damage and spiritual conditions develop over time. NPCs and player share mortality rules. No hidden plot armor in default mode.

## Supernatural and equipment
Human society is the initial layer; ruins, artifacts, legendary creatures, spiritual societies and extraordinary transcendence expand later. Creatures have independent goals, memory and obligations. Contracts are relationships, not free powers. Significant artifacts retain maker, ownership and history; ordinary supplies stack. Equipment changes capabilities, not just power scores. Limited modular crafting and knowledge transmission; detailed supply chains deferred.

## Information and narrative
Separate objective facts from beliefs. Rumors, messages, espionage and institutional intelligence have sources, confidence and delays. Omniscience is a UI option, not knowledge granted to the character. Objective history, personal memory, institutional accounts and myths may disagree. Legends Mode links people, families, places, techniques, artifacts and events. Offline narrative templates are authoritative presentation; optional AI prose never changes simulation facts.

## Difficulty and interface
Default equal rules for NPCs and player. Global sandbox modifiers and explicit player-only cheats are separate; interventions are logged. Optional presets and restricted-save modes are later work. Personal dashboard, world map, settlement menus, relationships, role-dependent management, combat preparation and history views adapt to the current character. Desktop and mobile browser support; no 3D requirement.

## Product boundaries
Local-first single player; optional cloud backups, sharing and narration later. Data-driven modding evolves toward visual editors and total conversions. MVP prioritizes three-generation play over scope, visual spectacle or deadlines. See specialized specifications for proposed implementation.


---

# Technical architecture
## Proposed stack
TypeScript, React, Vite, Zustand for presentation state, Web Workers, IndexedDB/Dexie, Zod, Vitest, Playwright, SVG map initially, PWA after offline testing. Confirm versions, licenses and browser support in M0; no dependency is yet installed. Static hosting candidates are Cloudflare Pages or GitHub Pages.

## Boundaries
UI → typed commands/queries → worker adapter → headless engine → transactional persistence. UI never directly mutates authoritative entities. Engine has no DOM, network, wall-clock or LLM dependency. Content registry validates immutable definitions; runtime entities reference stable IDs. Narrative consumes events, never mutates state. Debug tools use explicit sandbox commands. Optional cloud adapter exchanges validated archives, not authoritative simulation decisions.

## Proposed modules
`src/simulation/{core,scheduler,ai,characters,genetics,health,combat,economy,politics,techniques,institutions,information,history,supernatural}`; `src/{app,ui,workers,persistence,worldgen,narrative,debug}`; `content/`, `tests/`, `tools/`, `docs/`. Avoid building empty abstractions for deferred features.

## Engine contract
Command envelope: commandId, actorId, expectedRevision, kind, payload. Validate authorization, resources and current state; reject without mutation. Accepted command produces ordered domain events and a new revision. Queries return immutable projections. Knowledge filtering is the D16 target contract; M2 debug observer queries are omniscient and do not implement that filtering. Advance request includes horizon and interruption policy. Worker emits progress, committed revision and pause reason; cancellation occurs at safe transaction boundaries. Duplicate command IDs are idempotent. Use one authoritative writer per world/timeline; other tabs read-only or acquire a lock.

## Determinism
Seeded PRNG with serialized state and stable subsystem streams; stable entity ordering and explicit tie-breakers; integer/fixed-point arithmetic for sensitive calculations where practical. No Math.random, Date.now or locale-dependent ordering in engine. Version engine, content and RNG algorithm. Compare canonical state hashes for identical inputs. Cross-browser equivalence must be tested, not assumed. Historical replay requires compatible engine and content versions.

## Performance
Use indexed relationships, spatial adjacency, sparse memories, scheduled decisions and bounded event queues. Avoid all-pairs NPC evaluation. Worker batches progress and supports safe cancellation. Archive inactive entities outside hot state. Proposed desktop target 400 active NPCs, monthly tick <=200 ms; 100-year prehistory <=30 s requires a faster historical mode. Benchmark mobile separately. These targets are unmeasured; do not sacrifice core causal rules for speed without documenting approximation.

## Failure handling
Atomic commits, previous checkpoint, validation and explicit errors. A failed tick rolls back; no partial mutation. Log seed, revision, command and subsystem on failure. No silent repair of authoritative history. Dependency failures or unavailable independent QA block acceptance, not just reporting.


---

# Autonomous NPC architecture
Each NPC has temperament, learned values, needs, goals, beliefs, relationships, current plan and activity. Hierarchical utility selection chooses goals and actions; FSM executes multi-month activities. Faction policy supplies incentives and orders, not direct mind control.

## Decision cycle
Gather perceived facts → enumerate actions available to role/location/health/knowledge → reject invalid actions → score remaining candidates → select deterministically with seeded tie-break → reserve resources → execute activity → evaluate outcomes and memory. Proposed score = weighted goal progress + need relief + value alignment + social benefit - risk - cost - switching penalty. Normalize factors, expose weights and cap extremes. Do not score unavailable actions. Re-evaluate on completion, scheduled tick or significant interruption; hysteresis prevents oscillation.

## Activities and plans
Activity fields: actor, kind, target, start, remaining duration, reserved resources, interruption policy, progress and outcome. Plans contain bounded steps with prerequisites; failure releases reservations and triggers replan. Examples: train to qualify, travel to teacher, seek employment, recover from injury, protect family, research technique. NPC may abandon an order if infeasible or conflicting with survival or values; record reason and consequences.

## Psychology and knowledge
Temperament changes slowly; values evolve through education and experiences; emotional states decay. Relationships are directed and multidimensional (trust, affection, fear, obligation, rivalry proposed). Memory records perceived event, participants, salience, confidence and time; consolidate low-salience memories without deleting significant facts from objective archive. Beliefs can be wrong. No omniscient NPC targeting.

## Scheduling
Critical NPCs monthly/event-driven; active NPCs scheduled; distant minor characters quarterly/annual aggregate where valid; deceased never act. Promote relevant NPCs on proximity, kinship, leadership or major events. Tier changes preserve health, commitments, resources and history. Player automation invokes same engine with explicit preferences.

## Inspector
Show goals, plan, activity, next evaluation, candidate scores, rejected actions and reasons, beliefs used, interruption and last decision. Debug-only access to objective state. Tests: unavailable actions never chosen; injury interrupts travel; two NPCs with different beliefs make different choices; no starvation of valid goals; stable replay; NPCs independently marry, learn, migrate and seek office.


---

# Simulation rules and invariants
## Calendar and phases
Monthly authoritative tick with scheduled subevents for combat and travel. Proposed phase order: calendar/due events; health and demographics; information delivery; decisions; activity/movement; economy/institutions; conflicts; history and interruption. Specify precedence for simultaneous death, birth, arrival and combat. Collect intents against phase snapshots, resolve conflicts with stable priority, commit atomically. Pause before unresolved player choices; resume exactly once. Fast-forward month/year/five years/until event with cancellation and progress.

## Resources and economy
Settlements produce food, materials and currency through abstract population and professions. Track stocks, production, consumption, transfers and losses. Contracts reserve funding, specify objective, deadline, risk and reward; completion or failure settles escrow once. Scarcity affects prices, migration and political incentives. Avoid creating resources through repeated cancellation. Named characters and aggregate population must not be double counted.

## Family and progression
Use stable parent IDs, acyclic ancestry, probabilistic inheritance with explicit allele/polygenic rules and bounded mutation. Social parenthood separate from biological. Education requires teacher knowledge, access and time; learned mastery is not inherited directly. Skill gains depend on practice, aptitude, instruction and diminishing returns. Health and age modify available activities. Birth/death update membership and ownership consistently. Succession validates eligibility and preserves successor state.

## Institutions and politics
Institution template defines offices, membership, authority, resources, doctrine and succession. Commands require role permission. Leadership vacancy triggers defined succession procedure. Diplomacy uses relationships, interests, perceived strength and obligations. War declares objectives, participants, costs and termination conditions. Settlement founding requires resources, population and political conditions. Era labels derive from world indicators, not fixed scripted dates.

## Health
Proposed regions: head, torso, left/right arms, left/right legs plus energy network and spiritual state. Injuries carry severity, functional effects, recovery and treatment requirements. Disease and aging update mortality risk; avoid detailed organ simulation initially. Medical actions consume resources and time. Psychological effects modify behavior, not arbitrary punishment.

## Invariants
Unique IDs; no deceased actors; no negative stocks unless explicit debt; no duplicate ownership; no ancestry cycles; valid membership/office references; no action without prerequisites; no duplicate event application; all state changes attributable to rules or logged sandbox interventions. Legitimate extinction, defeat and collapse are not automatically bugs.

## Balance approach
Track distributions of lifespan, births, deaths, wealth, skill, power, clan survival and mobility across seeds. Investigate runaway feedback loops. Global modifiers apply equally by default. No hidden protagonist bonuses. Numeric rates remain provisional.


---

# Data schema — conceptual contract
All IDs are stable opaque strings; content IDs namespaced. Runtime IDs never reused. All records carry schema version where needed. Time is integer world month plus ordered subevent sequence. Validate at import and command boundaries. Proposed fields below are not final TypeScript definitions.

| Entity | Essential fields |
|---|---|
| World | id, seed, calendar, ruleset, engineVersion, contentManifest, revision, rngState |
| Character | id, birth/death, location, family, attributes, health, personality, goals, activity, knowledge, roles |
| Parentage | childId, biologicalParentIds, socialParentIds |
| Relationship | fromId, toId, dimensions, updatedAt |
| Memory/Belief | ownerId, subjectId, perceivedEventId, confidence, source, timestamp, salience |
| Technique definition | contentId, components, prerequisites, costs, effects, restrictions |
| Technique instance | id, definitionId, inventorId, provenance, discoveryDate |
| Mastery | characterId, techniqueId, knowledgeLevel, masteryLevel |
| Bloodline | id, inheritanceRule, expressionRule, traits, origin |
| Province | id, terrain, adjacency, resources, controllerId |
| Settlement | id, provinceId, population, stocks, institutions |
| Institution | id, templateId, members, offices, policies, treasury, status |
| Contract | id, issuer, recipient, objective, escrow, deadline, status |
| Artifact | id, definitionId, makerId, ownerId, location, condition, provenance |
| Conflict | id, participants, objectives, status, orders, outcome |
| Event | id, month, sequence, type, participants, causalRefs, visibility, payload |
| Timeline | id, worldId, parentId, forkRevision, headRevision |
| Snapshot | id, timelineId, revision, checksum, schemaVersion, contentManifest |

## Storage and references
Separate hot state, sparse relationship edges, content definitions and historical records. Index character location, family, membership, event date and participants. Preserve tombstones for extinct entities. Ownership uses a single authoritative relation. Derived indexes rebuild from validated data. Use discriminated unions for activities, commands and effects. Explicitly distinguish missing, unknown and false. Save migration maps old fields and IDs without rewriting objective events silently.


---

# Combat design
## Resolution
MVP duels and small squads; armies later. Combat is a bounded tactical simulation independent of UI. Inputs: participants, terrain, known information, equipment, health, techniques, objectives and conditional orders. Resolve rounds with explicit initiative, targeting, movement/range, action costs, effects, morale and retreat. Use stable ordering and seeded randomness. Output injuries, resource use, captures, retreat, deaths and event trace; commit once to world state.

## Conditional orders
Ordered rules evaluated against actor knowledge. Example: if energy below 25% then conserve; if ally incapacitated and rescue feasible then protect; if enemy vulnerable to restraint then use known restraint; if morale low and exit available then retreat; otherwise default action. Thresholds illustrative. Validate action availability and fallback; limit evaluation and rounds. Manual intervention optional at safe decision boundaries, not required for routine battles.

## Techniques
Components: nature, category, delivery, effect, modifiers, restrictions. Registry defines allowed combinations and cost bounds. Research creates candidate, validates compatibility, consumes resources and may fail. Separate knowing from mastery. Effects have duration, stacking rules, counters and target filters. No arbitrary executable mod code. Power rank is descriptive, not automatic victory.

## Outcomes and tests
Objectives may be escape, protection, capture or victory. Terrain, information, teamwork and counters matter. Test equal seed reproducibility, invalid orders, depleted energy, simultaneous effects, retreat, injury persistence, no duplicate rewards, bounded rounds and plausible weaker-side wins. Aggregate army resolution later must conserve casualties/resources and be compared against smaller tactical simulations.


---

# World generation
Fixed original geography and supernatural laws; procedural founding families, clans, resources, relationships and knowledge. Seed and settings determine initial state within a compatible engine version. Proposed full scale: 5 regions, 40–60 provinces, 12–16 founding clans plus minor clans, 300–500 active NPCs initially; MVP 1 region, 8 provinces, 4 clans, 6 settlements, 60–100 NPCs. These are test targets.

## Pipeline
Validate map adjacency and terrain → seed population and families → allocate resources and institutions → initialize knowledge and beliefs → simulate configurable prehistory using shared rules → validate invariants and viable starting opportunities → save checkpoint → choose protagonist. Proposed default 100 years prehistory after MVP; begin with shorter histories. Generation can be cancelled without corrupting existing saves.

## Scenarios
Warring Clans default; Founding, Golden Age and Collapse as alternative initial conditions or recoverable historical snapshots. Era transitions are emergent. Configurable seed, prehistory, hostility, knowledge and supernatural prevalence. No requirement that all factions be equally powerful. Reject invalid maps or impossible initialization, not legitimate asymmetric hardship.

## Tests
Same seed/settings/version yields same canonical hash; different seeds yield diversity; no dangling references, isolated mandatory travel routes or impossible starting resources. Record generator version and settings. Historical fast mode must disclose approximations and preserve core inheritance, ownership and causal rules.


---

# Interface specification
Responsive desktop/mobile browser. Proposed visual direction: restrained ink-wash historical fantasy, readable typography, muted palette, original assets. No 3D or animated battles required.

| View | Essential behavior |
|---|---|
| Personal dashboard | Health, energy, age, current activity, goals, resources, actionable choices |
| Time controls | Month/year/five years/until event, progress, cancel, pause reasons |
| Map | Provinces, settlements, travel routes, known political overlays, selectable destinations |
| Settlement | Available services, people, contracts, training and travel |
| Family | Directed relationships, genealogy, heirs and succession |
| Techniques | Known versus mastered, prerequisites, research and teaching |
| Combat | Preparation, conditional orders, outcome and injury report |
| Organization | Role-gated policies, officers, treasury and orders |
| Chronicles | Searchable events, biographies, artifacts, objective versus perceived history |
| Campaign manager | Saves, import/export, later checkpoints and branches |
| Debug | NPC inspector, world inspector, simulation metrics; clearly marked sandbox |

## Interaction rules
Every action displays cost, duration, prerequisites and known risks; unknown facts remain unknown. Disabled actions explain why. Important events interrupt with clear choices; routine events summarize. Mobile uses stacked panels and touch targets; desktop uses map/detail layout. Keyboard navigation, visible focus, contrast, reduced motion and non-color status cues. Loading and failure states never imply committed actions before worker acknowledgement.

## MVP acceptance
Create/select character, train, travel, take contract, fight, recover, inspect family, advance time, succeed to heir and export/import without developer console. Test narrow mobile and desktop layouts. Exact art direction and title require director review.


---

# Persistence and alternate timelines
Local IndexedDB primary. Store world metadata, active state, historical archive, snapshots, command journal, content manifest and branch metadata. Browser storage may be evicted; request persistent storage where supported and provide portable backups. No guarantee of permanent browser storage.

## Commit protocol
Validate command and expected revision; write state/events/journal/checksum in one transaction; update head only on success. Keep previous valid recovery checkpoint. On startup validate schema, checksum and references; offer recovery without overwriting damaged source. One writer per timeline. Autosave at committed boundaries; manual export available.

## Archive
Proposed compressed archive with manifest, versioned records, checksums, seed, RNG state, content hashes and timeline graph. Validate size, paths, decompression limits, schemas and references before import. Import into isolated temporary world, then commit. Missing mods produce explicit compatibility error; no silent deletion. Migration is versioned, tested and preserves original backup.

## History and branching
Periodic snapshots (proposed every ten years) plus major generational/era checkpoints. Snapshot retention configurable. Branch from recoverable revision, share immutable ancestor records and copy-on-write subsequent state. Original branch never changes. Replay between snapshots only with compatible rules and complete command journal. Historical encyclopedia alone is insufficient for playable reconstruction. Store lineage and fork revision. Export full world, single branch or scenario with required dependencies.

## Staging
M0 saves/export/import; M1 explicit M0-to-M1 migration; M2 history; M5 later migration/recovery validation; M8 checkpoints/branches and historical selection. Optional cloud later with explicit conflict resolution, not silent last-writer wins. Tests include interrupted transaction, corrupted archive, duplicate import, missing mod, old schema, branch isolation and replay hashes.


---

# Modding platform
Start with validated data-driven content; progress to declarative rules, visual editors and total conversions. No arbitrary JavaScript execution in imported mods.

## Package contract
Manifest: id, version, compatibleEngineRange, dependencies, conflicts, content paths and hashes. Namespaced IDs; deterministic dependency order; explicit override rules; reject cycles and unresolved references. Campaign pins content manifest. Removing active definitions requires migration or rejection. Assets and text sanitized; bounded archive size and rule execution.

## Content and rules
Bloodlines, techniques, characters, geography, institutions, equipment, events, resources, careers and supernatural entities use validated schemas. Rule DSL supports whitelisted predicates and effects, bounded evaluation, deterministic arithmetic and explicit permissions. Event trigger → conditions → choices → effects; NPC evaluates choices using same AI. No network, filesystem or unrestricted eval. Example: spiritual breakthrough + bloodline present + not awakened → choose awaken (consume energy, set trait, record event) or defer. Validate cost and eligibility at execution.

## Editors
Reuse developer inspectors for character, bloodline, technique, event, institution and world editors. Preview, validate, test in isolated sandbox, export package. Total conversion replaces content and supported rules, not necessarily all engine mechanics. Community sharing optional later. Test dependency conflicts, malicious inputs, deterministic loading, missing mods and save compatibility.


---

# Stage-gated roadmap
No fixed deadlines. Each stage requires independent QA and director acceptance before next stage. Every stage delivers a runnable browser build or, for M0, a minimal diagnostic interface. Numerical proposals remain provisional until explicitly approved for their stage.

| Stage | Deliverables | Acceptance gate |
|---|---|---|
| M0 | Repository, engine command contract, seeded RNG, calendar, registry, worker, save/import/export, CI | Same seed hash; atomic save recovery; headless and browser smoke tests |
| M1 | Character attributes, goals, utility/FSM, training, travel, aging, inspector | NPCs independently choose and finish activities; explain decisions; no dead actors |
| M2 | Relationships, parentage, genetics, education, mortality, succession, archive | **Current status:** Accepted by the director on 2026-12-01 and merged to `main` as `4641804`. **Acceptance conditions:** Satisfied, including M0/M1 regression and migrations, independent QA, production Chromium smoke, three-generation headless report, archive recovery/export checks, and director review. Explicit birth commands defer fertility to M5; no eligible heir returns to observer mode. See `docs/M2_DESIGN.md#acceptance-boundary` and `docs/M2_TEST_PLAN.md`. M3 has since been accepted; M4 design is under review. |
| M3 | Eight-province map, settlements, clans, offices, economy, contracts, diplomacy | Accepted by the director after integration and browser playtest; see `ROADMAP.md` and `docs/M3_TEST_PLAN.md`. |
| M4 | Combat basics, duels/squads, conditional orders, injuries and recovery | Development authorized; shared-contract freeze review and implementation evidence pending. See [COMBAT_DESIGN.md](COMBAT_DESIGN.md) and [M4_TEST_PLAN.md](docs/M4_TEST_PLAN.md). |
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


---

# QA and milestone acceptance
Independent reviewer must not be the implementing agent. If independent review cannot run, report blocked; do not substitute a self-review verdict. Record exact commit, environment, commands, seed, results, artifacts and known limitations.

This project-wide matrix does not make every row a gate for every milestone. The approved test plan for each milestone defines applicable rows. Record each row as passed, not applicable with a reason, or unverified; list director-accepted gaps separately and never count them as passed.

| Test | Required evidence |
|---|---|
| Unit | RNG, clock, costs, permissions, inheritance, effects |
| Integration | Activity completion, resource reservations, death cleanup, succession |
| Determinism | Same version/seed/commands canonical hash; save/resume equals uninterrupted run |
| Property tests | Unique IDs, acyclic ancestry, ownership, resource conservation, valid references |
| NPC | Different beliefs/goals produce meaningful choices; rejected actions explained |
| Combat | Bounded rounds, counters, retreat, no duplicate rewards |
| Persistence | Interrupted writes, corrupt import, migration, missing mods, branch isolation |
| Browser | Desktop/mobile, keyboard, offline after caching, time advance cancellation |
| Performance | Tick latency percentiles, generation time, memory, storage and device details |
| Playability | Manual campaign evidence and director feedback, not just passing tests |

## Long-run harness
Proposed tiers: 10 years smoke, 150 years generational, 500 years civilization, 1000 years endurance when relevant systems exist. Run multiple fixed seeds and report distributions, not only averages. Record births/deaths, clan survival, wealth, skill, activity diversity, power, history growth and errors. Distinguish valid collapse from invariant violation. Investigate outliers with reproducible seed and trace. Do not claim stability from one seed.

## Release gate
All scoped acceptance criteria met; independent review passed; critical/high defects resolved or explicitly accepted by director; regression tests pass; save recovery verified; docs updated; runnable build and test instructions supplied. Performance targets are provisional until baseline measurements. Report skipped tests and reasons. Director approves milestone before next begins.

## Defect workflow
Record reproduction, expected/actual, severity, seed/revision, owner and regression test. Implement fix in isolated branch, rerun relevant and full regression suites, obtain independent review, integrate verified commit. Never suppress tests to obtain green status.


---

# Standing development instructions — proposed for director activation
You are the dedicated project team for this browser game. Do not alter unrelated Unity projects or existing agent configurations. Read DECISIONS.md, GAME_DESIGN.md, ARCHITECTURE.md, ROADMAP.md and TESTING.md before work. The 31 decisions are binding; numerical proposals may be tuned with evidence.

## Roles
Lead orchestrator owns task state, dependencies, integration and milestone report. Architect defines contracts; coding worker implements; researcher checks existing open-source solutions and licenses before major systems; UI role handles usability; analyst evaluates simulation distributions; independent QA reviews and tests. Roles may share workers except implementation and independent review of the same change. Actual products/models remain unselected.

## Execution loop
Inspect repository and current milestone → research reuse → create tasks with acceptance criteria → assign isolated work → implement and test → independent review → fix and re-review → integrate → run milestone regression and playable validation → present director handoff. Automatically continue routine tasks within authorized stage. Maintain task IDs, status, dependencies, commit and evidence. Do not mark done on agent assertion alone.

## Authority
After director authorizes a milestone, routine algorithms, refactoring, bug fixes, tests, task creation, provisional balance tuning and verified local commits are allowed. Ask before changing approved mechanics, removing features, paid usage, destructive migrations, public release or next milestone. Do not assume remote push, credentials or paid API authorization. Use subscription-eligible workers only after verification. Do not expose secrets. Stop for genuine blockers or unavailable independent QA; continue unrelated safe tasks if possible.

## Git and documentation
Inspect existing state before edits; do not overwrite user changes. Isolate overlapping tasks via branches/worktrees. Small traceable commits; no destructive reset or force push. Keep architecture, decisions, schemas and changelog current. Record why reused libraries fit or were rejected. Preserve reproducible test commands and evidence.

## Handoff
Provide build location, commit, feature summary, beginner-friendly test steps, QA verdict, simulation statistics, known limitations, unresolved blockers and next-stage proposal. Wait for explicit milestone acceptance. No claim of completed implementation without evidence.


---

# Initial implementation prompts
These prompts are ready to adapt once the director selects a repository and authorizes M0. They do not grant access or initiate work.

## Lead orchestrator kickoff
Read the entire v1.0 package. Inspect the dedicated repository, installed tools, available subscriptions and existing code without changing unrelated projects. Produce an M0 task board with dependencies, acceptance criteria and owners. Identify compatible open-source libraries and licenses. Verify independent QA availability and cost boundaries. Ask only for missing authorization or genuine blockers. Once M0 is authorized, execute tasks autonomously through review and correction; stop at milestone gate. Do not implement M1 yet.

## Architect — M0 contract
Specify deterministic headless engine, command/query envelopes, phase ordering, stable IDs, seeded RNG, canonical hashing and atomic persistence. Provide minimal interfaces and tests, not speculative full-game frameworks. Explain trade-offs and versioning. Hand off to coding worker and independent reviewer.

## Coding worker — first vertical foundation
Implement only assigned M0 task against approved contracts. Add tests and document commands. Keep UI separate from engine; no network or LLM dependency. Preserve existing user changes. Report exact files, commit, test results and limitations. Do not self-approve.

## Research worker
Find existing maintained open-source solutions for the assigned technical problem. Compare license, compatibility, size, determinism, maintenance and integration cost. Recommend reuse or explain why custom implementation is justified. Do not install dependencies without authorized task scope.

## Independent QA
Review exact diff and acceptance criteria independently. Run relevant tests, deterministic replay and failure cases. Verify no hidden state mutation, unsupported claims or scope drift. Return PASS, FAIL or BLOCKED with evidence and reproducible defects. Re-review fixes before integration.

## Simulation analyst
Build reproducible headless scenarios using fixed seeds. Report distributions, outliers, invariant failures and plausible historical catastrophes separately. Recommend provisional tuning with evidence; never silently change approved mechanics.

## Milestone report template
Stage / commit / build / completed criteria / test commands and results / independent verdict / known defects / performance measurements / director playtest steps / next-stage proposal / required approvals.


---

# Unresolved implementation decisions
These are not contradictions of the approved design. Resolve during the relevant stage, or obtain director approval when they affect creative direction.

| Topic | Current proposal or uncertainty | Resolve |
|---|---|---|
| Title and original lore | Shinobi Chronicles / 忍界物语 is a working title; names and art not finalized | Before public branding |
| Repository and agents | Dedicated project; actual location, orchestrator, workers and subscriptions unselected | Before M0 |
| Dependencies | Proposed TypeScript/React/Vite stack; versions and licenses unverified | M0 |
| Simulation ordering | Proposed monthly phases; simultaneous-event precedence requires tests | M0–M2 |
| Genetics | Polygenic plus special bloodlines; exact probabilities and awakening rules open | M2 |
| Succession | Eligible legacy characters approved; voluntary retirement and no-heir fallback proposed | M2 |
| Balance | Population, lifespan, power ranks, training and resource rates provisional | M1–M5 |
| Combat | M4 round, energy, command, injury and budget contract in [COMBAT_DESIGN.md](COMBAT_DESIGN.md) | Development authorized; shared contract frozen 2026-12-05; implementation pending |
| World scale | MVP and full-world counts are targets, not measured capacity | M3–M5 |
| Performance | 200 ms monthly tick and 30 s prehistory targets unbenchmarked | M0–M5 |
| Historical fast mode | Approximation policy and replay compatibility need validation | M5–M8 |
| Supernatural | Exact immortality/transcendence limits and creature playability open | M7 |
| Archives | Compression, retention and migration policy not finalized | M0–M8 |
| Mods | DSL operations, schema and total-conversion boundaries open | M0–M9 |
| Cloud | Provider, privacy, sync conflicts and cost not selected | Optional later |

No implementation, repository inspection, dependency verification or benchmark was performed for this documentation package.


---

# Changelog

## v1.0 — design baseline
Consolidated 31 approved interview decisions, proposed technical contracts, M0–M9 roadmap, QA gates and agent prompts. No code implementation or measured test results.
