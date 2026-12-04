# M3 source and module-boundary audit

Status: source-backed preparation for `M3-BASE-01`. Director selections are recorded in `OPEN_QUESTIONS.md`; this audit records source facts and does not choose any additional capacity, command policy or gameplay rule.

## Snapshot and method

The audited production baseline is accepted M2 commit `4641804b3bfde7a531215956d6f84a810164f54c`. The initial M3 document snapshot is commit `6669470b15455031b6dc0a34727559a2c9be69a1`; the current M3 documents have uncommitted revisions beyond that snapshot. `git diff --exit-code 4641804 HEAD -- src` passed at the audit snapshot, so production source there matched accepted M2. The audit traced `createWorld`, `executeCommand`, `progressM1Month`, `applyM2Command`, `EngineService`, IndexedDB archive reads and the frozen M0/M1 migration paths. The OpenCode2 audits were read-only; no tests or runtime claims are included.

## Current source limits

| Constant | Current implementation | Source |
|---|---:|---|
| `MAX_CHARACTERS` | 32 records | `src/simulation/core/types.ts:12,381` |
| `MAX_EVENTS_PER_MONTH` | 97 retained events | `src/simulation/core/types.ts:16`; checked in `src/simulation/core/invariants.ts:318-324` |
| `MAX_EVENTS` | 1,000 rolling events | `src/simulation/core/types.ts:9,378`; eviction in `src/simulation/core/engine.ts:73-86` |
| `MAX_BIRTHS_PER_MONTH` | 32 birth commands | `src/simulation/core/types.ts:17`; checked in `src/simulation/characters/m2Lifecycle.ts:110-112` |
| `MAX_MONTHS_PER_COMMAND` | 600 | `src/simulation/core/types.ts:10`; `src/simulation/core/commands.ts:21-36` |

Additional schema comparison: the source has 1,280 total goal records, 32 activities and 992 completedTeachings; the approved M2 design has 8,704 goal slots, derived as `64 × (8 open + 32 retained completed) + 192 deceased × 32 terminal`, and 64 activities, while ordered-pair `completedTeachings` derives to `256 * 255 = 65,280`. `MAX_CHARACTER_RECORDS=256` currently derives only a memory-array bound; the effective character schema cap is 32.

The accepted M2 design separately approves 256 total character records, 64 living characters and a 609-event monthly hard cap (`docs/M2_DESIGN.md:80`). The audited source does not implement those limits: `MAX_CHARACTER_RECORDS=256` is only used to derive the memory-array bound; the effective character cap is 32. The M2 design explicitly says 609 is a conservative, not tight, cap and that paired teaching can give one participant more than eight events while using fewer events overall for its partner. The source has three production character templates, three locations and six directed route edges (`src/simulation/core/registry.ts:415-486`).

## Event emission inventory in M2 source

### Fresh world and monthly reducer

`createWorld` creates one `character_initialized` event per character template at month 0 (`src/simulation/core/state.ts:98-111`); current production content creates three. The registry allows 3–32 templates, matching the 32-character schema limit (`src/simulation/core/registry.ts:330`). A core-only registry creates no characters and no initialization events.

One monthly worker transaction runs `tickOneMonth` then `progressM1Month` (`src/simulation/core/engine.ts:200-225`). The reducer is actor-sorted; it stages all progress/arrival events before completion effects, then updates waits, applies mortality, and finally makes decisions for characters idle at month start (`src/simulation/characters/monthly.ts:50-120`). Current event variants and source-derived per-actor maxima:

| Operation | Event variants and order | Maximum for the affected actor |
|---|---|---:|
| Every tick | `month_advanced` | 1 per world-month |
| Training progress | `skill_progressed` | 1 |
| Teaching learner progress | `skill_progressed`, `education_progressed` | 2 |
| Travel leg arrival | `travel_edge_arrived` when a leg ends | 0–1 per month |
| Training/travel completion | `activity_completed`, then `goal_cycle_completed` when the goal completes | 0–2 |
| Teaching completion, including progress at the current 32-record source cap | `skill_progressed`, `education_progressed`, `activity_completed`, optional `goal_cycle_completed`, `education_completed`, then up to two `relationship_changed` events (or same-count `relationship_effect_skipped`) | 7; mentor-link skip is unreachable at 32 records |
| Interrupted teaching at death | `activity_interrupted`, then survivor `relationship_changed` | up to 2, in addition to prior progress |
| Death cleanup | `character_died`; focused death may also emit `legacy_focus_changed` | 1 per death, with at most 1 focus event per world-month |
| Idle-at-start decision | `goal_selected`, `activity_started` | 2 |

At the audited 32-record cap, at most 16 paired teaching activities can exist, and relationship/mentor skip events are unreachable because the 8,192 edge caps exceed the 992 possible directed character pairs. A deliberately loose entity-product bound is `1 + 9 × 32 = 289` events before public commands. A pairing-aware source branch bound is `1 + 16 × 7 + 32 + 1 = 146`: one marker, 16 completed teaching learners, up to 32 deaths and one focused-death event. This is the exact source-branch supremum under the audited 32-record cap if all 16 learners complete a goal in that month and all 32 characters die, with one focused death. These are source arithmetic, not approved caps. The current 97-event invariant rejects a final state above 97, so the 146/289 values do not claim those event sets can commit through the normal one-month worker path. Increasing records/living characters changes eligible entities and can make the relationship/mentor skip branches reachable; those M3 paths must be included in the new event inventory.

The accepted M2 formula `1 + 8 × 64 + 3 × 32 = 609` is a conservative aggregate sizing rule, not a sum claiming every individual emits at most eight events. The source's nine-event focused-death learner branch therefore does not by itself contradict the aggregate design cap. This audit's 146 source-branch bound is for the implemented 32-record cap only; a 256-record/64-living world can reach relationship and mentor cap skips.

At the selected 256-record/64-living design capacity, the bounded inherited advance-pipeline projection is 322: `1` month marker + `64` progress events + `32 × 6 = 192` completion events + `64` deaths + `1` focused-death event. The six completion events per teaching pair are `activity_completed`, optional `goal_cycle_completed`, `education_completed`, two relationship-effect events (`relationship_changed` or `relationship_effect_skipped`), and one `mentor_link_skipped`. The latter is reachable when the 8,192-entry mentor table is full: the 256-record universe permits 65,280 ordered pairs, and each new completed pair then emits one skip event. This 322 branch assumes all 64 actors start the month alive and active in 32 teaching pairs, all 32 pairs complete a goal, and all 64 then die; it is a capacity projection, not behavior currently accepted by the 32-record/97-event source implementation.

M3 producers are not implemented in the audited source, so neither the old 97 source invariant nor the M2 609 design cap proves the selected M3 envelope. The director selected 1,000 events/month and the 960-event category sum. Generated catalog/schema checks and budget arithmetic passed the scoped regression; production emitter-to-bundle and archive integration remain unverified post-freeze work.

### Event-producing public commands

All commands require the world `controllerId`; this does not bind an in-world character (`src/simulation/core/engine.ts:161-176`). The three non-month commands emit:

| Command | Events, in order | Maximum per command | Current guard |
|---|---|---:|---|
| `create_birth` | `character_born`, `parentage_established`, `character_initialized` | 3 | 32 total records and 32 `character_born` markers/month; the birth-limit check scans retained `state.events` (`m2Lifecycle.ts:110-112,155-183`), while each successful command emits 3 events |
| `start_teaching` | `education_started` | 1 | Character eligibility, activity and co-location checks (`m2Lifecycle.ts:269-315`) |
| `set_focus` | `legacy_focus_changed` | 1 | Living target and changed focus (`m2Lifecycle.ts:345-372`) |

There is no aggregate same-month public-command allowance. Event overflow is detected by the post-reducer invariant and returns `INVARIANT_VIOLATION`; there is no dedicated event-budget rejection code (`src/simulation/core/engine.ts:234-244`).

### Counting and migration limits

The monthly invariant counts `state.events`, a rolling 1,000-event window, rather than the durable archive (`src/simulation/core/invariants.ts:318-324`; eviction `src/simulation/core/engine.ts:73-86`). `create_birth` likewise counts retained birth events. `WorldState` has no durable monthly counter. The `executeCommand` direct multi-month path can process up to 600 months and checks the final draft once; enough later events can evict an earlier over-limit month's events before that check. The production worker instead sends and saves each month separately (`src/workers/engineService.ts:308-329`; app save at each committed month in `src/app/diagnosticApp.ts:460-469`). This difference must be covered by a future M3 archive-budget contract.

M0→M2 appends `world_migrated` plus three target-roster initialization events at the current production template count (`src/persistence/migration.ts:20-80`). Under the current 97-event invariant, a retained source month with 94 or more events fails after those four events are added. M1→M2 copies source events, appends the marker, then re-emits initialization events absent from the retained M1 window (`src/persistence/legacyM1.ts:339-446`); the same invariant applies, with up to 32 re-emitted initialization events. The current migration validator has no grandfather rule for a source month already near its limit. These paths cannot establish a full-history monthly count from the M1 rolling state alone.

The durable archive does provide complete retained history through `SaveStore.readArchivedObjectiveEvents` (`src/persistence/store.ts:1110`), with floor/head validation. Events before `archiveFloorSequence` may be unavailable. Portable import/export remains capped at 8,388,608 UTF-8 bytes (`src/persistence/archive.ts:18,461`).

## M2-only projection at the selected 256/64 capacity

The read-only phase-level event-inventory report establishes a conditional inherited capacity projection of 418 at 256 total records/64 living, reachable only when month-start records are at most 224: 322 advance-pipeline events plus 96 birth events from 32 birth commands. The 322 branch requires 32 completed teaching pairs to emit one `mentor_link_skipped` each after the 8,192-entry mentor table is saturated; without those reachable skip events, that branch is 290. The 96 birth events require 32 parentless `create_birth` commands after the 64 deaths and at most 224 character records at month start, because deaths retain records and each birth needs a free slot; zero biological and social parents are accepted by the M2 command schema and reducer, although the current 32-record guard prevents this capacity branch. The projection assumes M3 implements the selected 256-record capacity and replaces the 97-event invariant. Those 96 events count once in the total, while their 32 commands consume 32 public-command allowance units. A raw M2-only calculation could add 16 teaching starts if `teacherMinXp=0`, but this is not an M3-reachable branch: the 322-event maximum leaves no living controlled character if there is no eligible heir, so the world returns to observer mode. With a surviving controlled heir, that actor can start at most one teaching activity and the death subtotal decreases. The M3 inherited projection is therefore 418 before `set_focus` and all M3 producers. At the audited 32-record source cap, the pairing-aware pipeline bound is 146 and the loose entity-product bound is 289; these are not the selected-capacity projection. Repeated `set_focus` has no separate M2 frequency counter, but its events consume the 97-event monthly invariant; M3 must also charge each event to its finite public-command allowance. Against the M2 design cap of 609, the 418 inherited projection leaves 191 events before focus and M3 emissions. Therefore 609 is a conservative M2 design cap, not a proved M3 total maximum.

The accepted M2 source is capped at 32 character records. Under the selected M2-to-M3 mapping, migration adds one `world_migrated` marker and only initialization events proven missing by complete history (`archiveFloorSequence===1` and `legacyEventsUnavailable===0`), so the maximum is 33 additions. If the source history has a gap, migration adds no inferred initialization event and preserves the gap fields. The migrated month uses `effectiveTotal=max(nominalM3Cap, copiedSourceMonthCount + migrationEventCount)`; M3 total and birth counters must reconcile to the durable archive.

## Module ownership and M3 dependencies

| Existing module | State ownership and entry point | M3 boundary |
|---|---|---|
| `core/registry.ts`, `travel/pathfinding.ts` | Registry owns immutable content; `findRoute` is pure and writes no state | Reuse for map definitions and route queries. Shared owner must freeze province/route schema before a map implementer edits registry content. |
| `core/types.ts`, `commands.ts`, `queries.ts`, `invariants.ts` | Shared world schema, command/event/query unions and cross-record validation | One shared-contract owner only; no subsystem may change these paths independently. |
| `core/state.ts`, `core/engine.ts` | World creation and the copy-on-write command/month transaction | Engine remains the sole world-state committer and command authorization point. |
| `characters/m2Lifecycle.ts`, `characters/monthly.ts`, `core/engine.ts` | M2 birth/teaching/focus writes; character goals, activities, autonomous decisions and death in the character reducers; age increment in `tickOneMonth` (`engine.ts:96`) | Contract-owned activity/goal requests must pass through the existing character owner. Monthly order changes require shared-contract approval. |
| `workers/engineService.ts`, `workers/engineClient.ts`, `app/diagnosticApp.ts` | Worker command dedupe/progress; UI issues typed commands and saves committed state | Actor authority and per-month event budgets affect shared protocol/app call paths; do not parallelize these edits before contract freeze. |
| `persistence/archive.ts`, `store.ts`, `migration.ts`, `legacyM1.ts` | Archive validation, atomic durable writes, portable export and frozen M0/M1 conversion | Reuse the validated full-archive read/transaction path. M3 needs a new frozen M2 converter and full-history identity contract; no current M3 converter exists. |

The audits found no `economy/`, `politics/` or `contracts/` implementation in this source snapshot. Their M3 state slices and reducer interfaces remain proposals; create those modules only after the shared schema, owner/write rules, effect order and failure semantics are approved.

## Director decisions now recorded; remaining contract work

- Capacity: selected 256 total records/64 living. Source remains 32/97; approved M2 design is 256/64/609. Inherited capacity projection can reach 418 only when the month starts with at most 224 records, before `set_focus` and M3 emissions; it exceeds the source's 97-event invariant and assumes M3 replaces that cap. The director selected a 1,000-event cap, 64 event-producing executions, 48 active contracts, five events per public command and per active contract, and a 64-delegation bound on 2026-12-02. The M2 source audit does not prove these M3 limits. The catalog/schema proofs and budget arithmetic passed the scoped regression and independent static review; production emitter-to-bundle and archive integration remain unverified post-freeze work.
- Control: new worlds use a content-designated controller; M2 imports start observer-only. Focus is unrestricted and non-authoritative. First eligible M2 heir receives control after death; no heir means observer mode. Controlled character skips autonomous NPC goal/action decisions. Death/removal clears holders and affected delegations before vacancy resolution; Death-created office vacancies use the M2 succession order; simultaneous vacancies fill in ascending office ID with eligibility recomputed after each fill. M2 migration fills offices in its transaction by stable character ID to office ID order, creating the matching authority memberships; unmatched offices remain permissionless.
- NPC contracts: first feasible living, noncontrolled NPC by stable character ID accepts. Travel requires idle status after M2 progress/completion, no competing active reach-province contract, a goal slot and an inclusive-deadline route; the route starts through the character reducer before mortality and ordinary idle-at-start decisions. Delivery requires full stock in a settlement account the NPC may debit but does not require idle status or a travel-goal slot; it completes in the acceptance month. Source selection is stable-ID order; reward goes to the lowest-ID settlement account the recipient may debit, and a candidate without one is skipped. NPC-originated offers and diplomacy are absent.
- Scope: all M3 diplomacy is deferred; only in-flight M2 travel activities may finish under their preserved route state, while old `reach_location` goals do not start new unbound routes in M3; all eight provinces are mutually reachable; same-province characters are co-located regardless of settlement and territorial control does not block access; monthly consumption and contract-linked delivery may partially execute with recorded shortfall while generic transfers remain atomic.
- M3 contract status: the event and command envelope, per-operation/entity bounds for the pinned six-settlement scenario, versioned map/office/holder content, and persisted schema fields are recorded in the design and DATA_SCHEMA. Generated catalog/schema and budget checks passed the scoped regression, and independent static review found no blocker in its reviewed scope. The universal settlement-count cap remains open for a later stage. Producer-to-budget/archive wiring, durable counter reconciliation, M2-to-M3 migration execution and normal app/runtime behavior are still unverified; this accepted-M2 source audit does not claim those requirements are implemented.

No tests, build, browser playtest or M3 implementation were performed for this audit.
