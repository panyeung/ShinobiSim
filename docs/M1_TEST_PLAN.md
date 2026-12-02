# M1 test plan — contract, implementation and evidence

Status: **M1 passed Codex and OpenCode2 QA and was accepted by the director on 2026-11-29 after observer-mode play review**.
The initial red-test baseline is historical: at starting commit
`0080be64e32f40871c269200f90c598080d70d2b`, the M1-only filter reported 30
failed, 4 passed and 106 skipped; after contract amendments it reported 43
failed, 5 passed and 106 skipped against M0. The test-first contract commit is
`4e34aa7`. Current green evidence is recorded below after the full QA pass.

This matrix is the test-first gate for M1. Codex owns the cases and expected
cases and expected results. The cloud Codex implemented the production code at
the user's direction; it did not act as an OpenCode2/Orca card. Tests were not
weakened to obtain green. Independent GPT-6 Luna implementation QA is recorded
below; the reviewer is separate from the implementation agent.

## Test IDs and required automated assertions

| ID | Area | Test case and required result |
|---|---|---|
| M1-CORE-01 | Content/identity | Same seed + same content version produces identical character IDs, world ID and canonical hash; changing fixture version changes content hash and world ID, and independently changing engine or schema version changes world ID; M0 engine/schema 0.1.0/1 is classified incompatible before current-state parsing. |
| M1-CORE-02 | Identity | Different seeds produce distinct deterministic rosters/world identities; IDs are stable and unique. |
| M1-CORE-03 | Validation | Table-driven mutation cases reject duplicate character/goal/activity/event IDs; unknown references; non-AI character controller; invalid observer controller identity; invalid reciprocal activity links/goal ownership; incorrect active-goal count; more than 32 retained completed goals per character; negative age/progress; birth month before -1200 or after current month; invalid durations; malformed score factors; invalid RNG names; malformed content hash; bad event discriminator/order/month/sequence/payload; and unsafe XP overflow. Selector weights are immutable versioned constants, so tests assert the named version and exact terms instead of mutating nonexistent serialized weights. Adult age at month 0 and a year-boundary birthday derive correctly. |
| M1-CORE-04 | Determinism | Same seed, commands and version yield byte-for-byte equal canonical hashes and identical ordered events across repeated runs. |
| M1-CORE-05 | Numeric scoring | Assert exact factors, weights, floors, term order, deadband boundary (500 retains prior; 501 switches), starvation precedence, lexicographic candidate sorting, `nextInt('character.ai', tied.length)`, persisted stream state, and that a unique maximum consumes no draw. Include maximum-safe XP mastery arithmetic. |
| M1-CORE-06 | Query purity | Roster/inspector results are immutable objective debug projections; query calls do not mutate state, alter hashes or consume RNG; unknown character ID returns `CHARACTER_NOT_FOUND`. |
| M1-CORE-07 | Event accounting/order | New world creation emits ordered character initialization events at month 0 without advancing revision/clock. Validate legacy M0 `month_advanced` with no `eventFormatVersion` and M1 `month_advanced` with `eventFormatVersion: 1`. Assert exact subphase order for skill/travel progress, activity completion, goal-cycle completion and next-month decisions; migration emits `world_migrated` then initialization sorted by ID at the source month. IDs/sequences are unique/monotonic, months non-decreasing, `events.length + eventsDropped === eventSequence`, and `tickCount === clock.monthIndex`. Migration below cap preserves M0 objects; migration from 1000 events drops the expected oldest entries and reconciles `eventsDropped`, while source archive remains unchanged. M1-only evidence: multi-character runs assert the then-current structural maximum of 97 emitted events per monthly tick; a `>128` event failure is unreachable for valid M1 state. M2 supersedes this capacity with 609 and tests the 610 boundary in its own contract; the historical M1 evidence remains unchanged. |
| M1-CORE-08 | Failure context | A rejected or thrown simulation command leaves authoritative state unchanged; simulation and monthly persistence failures log seed, requested revision, command ID and subsystem alongside the error. |
| M1-ENG-01 | Hierarchical choice | A character with at least two valid goals scores and selects a goal, then selects a valid activity for that goal; `lastDecision` persists candidates, scores, selected IDs and reason codes. |
| M1-ENG-02 | Meaningful choices | Across the fixed multi-character fixture, at least two distinct goal IDs and both training and travel actions are selected; each selected action produces positive declared goal progress within the bounded scenario horizon. |
| M1-ENG-03 | Goal/action rejection | Missing/invalid targets and unreachable content are rejected by content validation before world creation; a pure path finder on a disconnected graph returns `NO_ROUTE`; a travel goal already at its target is excluded with `ALREADY_AT_TARGET`. Duplicate activity links fail state invariants. Do not expect an `action_rejected` event from a valid world or invent a player command that M1 does not expose. |
| M1-ENG-04 | Hysteresis | A valid multimonth activity is not rescored/replaced before completion. Pure selector boundary tests prove 500-point difference retains prior and 501 switches; an infeasible prior releases immediately. A worked month proves completion cannot trigger another decision until month N+1. |
| M1-ENG-05 | Starvation | With 8 continuously feasible goals and every activity at most 12 months, use a deterministic seed where a goal crosses the 120-month threshold while its character has an active activity. Associate threshold, activity, later override selection and progress with that same actor/goal ID. Track every continuously-feasible interval; maximum no-progress wait is 229 months (threshold + remaining activity + decision boundary + at most seven older goals serviced first + this goal's action). A travel goal at the actor's current location is infeasible; its wait counter resets and does not advance until it becomes feasible again. |
| M1-ENG-06 | Month order | A worked month asserts calendar/age update, pre-existing activity progress/completion, then decisions only for characters idle before activity progression at month start, event order and final revision. Completed activities wait until next month; newly started activities do not progress in the start month. |
| M1-ENG-07 | Rejection atomicity | Invalid content and broken activity references fail before advancing; invalid month invariants reject with unchanged input hash. No runtime rejection event is expected from a validated M1 world. |
| M1-ENG-08 | Goal lifecycle/no dead actors | Over a bounded 30-year fixture run, each actor completes at least two training cycles using `skillXP - cycleStartXp`; the next cycle baseline equals XP at prior cycle completion. Retain bounded goal history. Prove each completed travel cycle's next target differs from its last reached location. At 10 years inspect the actual end state: each character has 2..8 open goals including a feasible training goal and has selected/started actions. Do not require a temporarily infeasible travel goal to progress before it becomes feasible. |
| M1-TRAIN-01 | Training curve | Test the pure training calculator at aptitude 5000/10000/15000 and age boundaries (0, 143, 144, 239, 240, 719, 720, 1199, 1200), including nested-floor order; runtime integration asserts feasible ages and XP goal baseline/completion. Also assert monotone integer XP, mastery monotonicity/diminishing gain/asymptotic soft ceiling, exact `MAX_SAFE_INTEGER` mastery, and atomic rejection if XP addition would exceed the safe-integer range. |
| M1-TRAIN-02 | Training save/replay | Training across save/resume equals uninterrupted training in hash, skill XP, events and decision evidence. |
| M1-TRAVEL-01 | Path selection | Select the least total-duration route; equal-duration choices resolve by the lexicographically smallest edge-ID sequence in locale-independent UTF-16 code-unit order, independent of insertion order. A regression test distinguishes `A-edge` from `a-edge`. |
| M1-TRAVEL-02 | Edge progression | Multi-edge activity total duration is sum of edges; remaining total and current-leg remaining update precisely; no re-decision between legs; location changes only on each arrival, next leg starts next month; current-location target returns `ALREADY_AT_TARGET`. |
| M1-TRAVEL-03 | Route failures | The pure path finder on a disconnected graph-only fixture returns `NO_ROUTE` and no route without state mutation; this is not a playable M1 content fixture. A serialized archive with an unknown/discontinuous route activity is rejected before a storage transaction; assert the current head and checkpoint set remain byte-identical. Do not assert a simulated travel failure, repair, or loaded character from invalid state. |
| M1-PER-01 | Version compatibility | M0 archives are incompatible before current-state parsing, list as incompatible, never enter corruption recovery or get quarantined/rewritten; current malformed M1 archives remain corrupt. |
| M1-PER-02 | Legacy export/import | Exported incompatible M0 archive validates in the frozen M0 validator and restores in an M0 build; importing that archive in M1 offers direct migrate flow and yields same result as stored-world migration. Imported legacy archives obey the same 8 MiB limit. A corrupt stored archive permits only an explicitly labeled unverified raw export, exposes no migration action, and leaves the source record unchanged. Structurally valid unsupported version tuples remain incompatible but do not receive M0 migration controls. |
| M1-PER-03 | Migration fields/history | Assert exact schema/engine/content version, new derived world/controller IDs, revision 0, preserved month/ticks/seed/diagnostics/pulse RNG, replaced content manifest, source reference/checksum, reset command log, preserved M0 event objects below the queue cap and sequence continuation, seeded roster and migration events at the source month. `world_migrated` precedes `character_initialized` events sorted by character ID. Migration at same source month is deterministic. |
| M1-PER-04 | Migration atomicity/source preservation | M0→M1 database v1-to-v2 upgrade adds only `legacyBackups` and changes no old records. Successful migration leaves source head/checkpoints unchanged and exportable, verified by pre/post serialized archive bytes/checksum, checkpoint IDs and revisions. Bad checksum/state, quota/transaction abort, blocked upgrade followed by retry, target conflict, or a corrupt prior backup leave source/checkpoints/prior backup unchanged; no partial M1 world is visible. |
| M1-PER-05 | Migration idempotency | Repeating same source ID/checksum returns same M1 world after reopen without duplicate events/backups; a distinct source checksum colliding on target ID reports conflict and never overwrites. |
| M1-PER-06 | Migration persistence | Close/reopen IndexedDB after migration; M0 source remains listable/exportable and M1 world loads with correct portable source lineage and checksums. |
| M1-PER-07 | Save/resume equivalence | Save midway through training and travel, reload, continue; resulting canonical hash and ordered events equal uninterrupted run for each scenario. |
| M1-PER-08 | Cancellation | Cancel multimonth advance at committed boundaries while a training or travel activity is active; progress equals durable revision, active activity resumes correctly, and IndexedDB close/reopen preserves the same result for both activity types. |
| M1-PER-09 | Store atomicity | Inject failure into backup, migration-head, and normal M1-save writes; prior valid M0/M1 heads and checkpoints remain loadable, no half-migrated/listed target appears, and retries succeed after removing the injected failure. |
| M1-NPC-01 | Stable replay | Fixed seed and command replay produces same goal/action selection, tie draws, event order and state hashes; inspector values equal persisted decision-time evidence even after that decision's event has been evicted. |
| M1-NPC-02 | Multi-seed distribution | `npm run report:m1:npc -- --seeds m1-npc-seed-01,m1-npc-seed-02,m1-npc-seed-03,m1-npc-seed-04,m1-npc-seed-05 --months 360 --output artifacts/m1/npc-distribution.json` reports per-template goal selections/completions, train/travel starts, travel arrivals, skill XP growth, maximum observed continuously feasible wait, event drops, invariant failures and final hashes. Raw JSON is committed as evidence. Flag unexplained zero-frequency feasible goals; do not tune silently. |
| M1-UI-01 | Inspector and compatibility | Roster distinguishes current/incompatible/corrupt; debug inspector shows age/location/goals/activity and persisted decision evidence with debug/omniscient label; valid incompatible entries expose legacy export and migration controls; corrupt entries expose only unverified raw export; successful migration links to the new world. |
| M1-UI-02 | Accessibility smoke | Keyboard reaches roster, inspector, export and migration controls with visible focus; disabled actions expose exact reasons; status is not color-only; reduced-motion preference is respected. Corrupt legacy data shows `M0 archive failed integrity validation; raw export is unverified and migration is unavailable.` Source lock shows `Another tab owns this timeline; close or switch it before migration.` Target conflict shows `A different M1 world already uses this identity; the M0 source is preserved.` Matching lineage offers `Open migrated world`; export stays available under source lock. |
| M1-PERF-01 | Performance/storage baseline | Run `npm run baseline:m1 -- --seed m1-perf-fixed --output artifacts/m1/performance-baseline.json` on the recorded Node host with 32 characters, 16 locations, 64 edges, 20 warm-up ticks and 200 measured one-month ticks. The harness uses `performance.now()` around each tick and samples `process.memoryUsage()` before warm-up and after every tick. JSON includes commit, Node/OS/CPU/host/memory metadata, fixture dimensions/seed, raw tick durations, p50/p95, heap/RSS samples, serialized M1 archive bytes, M0 backup bytes, three-checkpoint-plus-backup estimate and exact command. `tests/performance/m1Baseline.test.ts` validates that the command and documented procedure are executable; do not claim a performance result until the harness runs against M1 production. Do not claim a target. |

## Project testing-standard coverage

### Retrospective QA bug-regression properties

The properties below extend the focused examples for the M1 QA correction
commit and the final-review locale-ordering fix. They were added after those
fixes, so passing them is regression coverage and not red-first evidence for
the original implementation.

| Historical QA finding | Property regression |
|---|---|
| Infeasible goals accumulated starvation wait, and progress failed to reset a consecutive no-progress interval | `tests/integration/m1Simulation.test.ts` — `M1-PROP-02` generates wait counters for travel goals already at target; `M1-PROP-03` generates counters for active training goals that progress |
| Worker outer-command dedupe retained unbounded history and evicted retries needed a safe stale result | `tests/workers/service.test.ts` — `M1-PROP-04`, generated seeds drive the cache past its configured cap and prove an evicted retry cannot reapply a month |
| Version literals in persistence classification could drift from the engine/schema constants | `tests/persistence/store.test.ts` — `M1-PROP-01`, generated current worlds save, list as current, and reload under the active constants |
| Failure logs used the result revision instead of the requested revision, and omitted reproducible context | `tests/app/diagnosticApp.test.ts` — `M1-PROP-05` varies simulation-failure seeds; `M1-PROP-06` varies stale-result revision offsets; M0-PROP-02 varies monthly persistence failure boundaries |
| Equal-duration routes could resolve by runtime locale collation instead of UTF-16 code-unit order, so the selected edge ID depended on the host locale | `tests/unit/m1Pathfinding.test.ts` — `M1-PROP-07` generates equal-cost case-variant edge-ID alternatives plus insertion permutations and compares them against an independent UTF-16 code-unit oracle; `M1-PROP-08` reruns the same generated pair with a scoped `localeCompare` stub that forces lowercase-first collation, so the check is independent of the host locale; the focused `A-edge`/`a-edge` example is retained |

The Windows `npm.cmd` spawn correction and explicit long-test timeout are test
harness portability/runtime fixes, not simulation properties. Their existing
platform-aware spawn and bounded test timeout remain the appropriate checks.

| `TESTING.md` requirement | Required M1 evidence |
|---|---|
| Unit/integration | `M1-CORE-*`, `M1-ENG-*`, `M1-TRAIN-*`, `M1-TRAVEL-*`; exact commands/results in handoff |
| Determinism and save/resume | `M1-CORE-04`, `M1-TRAIN-02`, `M1-PER-07`, `M1-NPC-01`; same-version seed/command hashes and uninterrupted-vs-resumed equality |
| Property invariants | `M1-CORE-03`; multi-seed invariant run with reproducible failing seed/trace |
| NPC behavior | `M1-ENG-01..05`, `M1-ENG-08`, `M1-NPC-01..02`; report meaningful-choice definition, wait bounds, oscillation, goal cycles and goal/action distributions |
| Persistence/migration | `M1-PER-01..09`; old source preservation/export, recovery distinction, interrupted writes, idempotency, collision and reopen evidence |
| Browser/keyboard/cancel | Production `dist/` smoke in installed Chromium plus `M1-UI-02`; cancellation automation `M1-PER-08`. Mobile, non-Chromium and offline-after-caching remain untested M0 gaps and require explicit director acceptance if not executed; do not report them as passed. |
| Performance | `M1-PERF-01` records runtime host, 32-character/16-location/64-edge fixture size, tick latency p50/p95, process heap/RSS, current M1 archive bytes, legacy backup bytes and three-checkpoint storage estimate. Baseline only; no unsupported target claim. |
| Playability | Director performs a short observer simulation and inspects decisions, travel arrivals and training progression. Automated success is not director play acceptance. |
| Independent QA/release | Separate Luna reviewer (not the cloud implementation agent), full regression, exact commit/environment/commands/seeds/artifacts, known limits and next-stage proposal. |

## Current execution evidence — M1 branch, 2026-11-28

Final evidence is collected against the implementation commit recorded at
acceptance handoff. The contract/test-first commit is `4e34aa7`; it contains
Codex-authored contract tests, fixtures and procedures, but no production M1
implementation. The initial contract review received an independent Luna
PASS before implementation. The final implementation review also passed after
the locale-dependent ordering finding was fixed.

The required reproducible commands are:

```sh
npm run check
npm run smoke:browser
npm run report:m1:npc -- --seeds m1-npc-seed-01,m1-npc-seed-02,m1-npc-seed-03,m1-npc-seed-04,m1-npc-seed-05 --months 360 --output artifacts/m1/npc-distribution.json
npm run baseline:m1 -- --seed m1-perf-fixed --output artifacts/m1/performance-baseline.json
```

The latest whole-suite run reported **20 test files / 164 tests passed**;
`npm run check` also completed typecheck, lint, production build and the M0
headless determinism/archive/save-recovery smoke. The production Chromium
browser smoke passed create, 12-month advance, save/export/import/load,
month-boundary cancellation, second-tab read-only ownership, unsupported-lock
read-only behavior, corrupt/incompatible M0 controls, backup export, source
lock/target conflict reasons, migration, inspector keyboard focus and reduced
motion. These automated checks supported but did not replace the director's
observer-mode playability review, completed on 2026-11-29.
The 180-month ENG-02 distribution test uses a 30-second timeout; its assertions
are unchanged. The new path tie-break regression passed independently under the
Luna reviewer, who also independently confirmed there are no `localeCompare`
uses left under `src/`.

The fixed NPC report used five declared seeds and 360 months per seed. Every
seed selected all three goal templates and both action types, produced training
XP and travel arrivals, and finished with zero invariant failures. The maximum
observed continuously feasible wait was 15 months; 7,973 events were dropped
across the five bounded queues. Per-seed counts, hashes, runtime metadata and
failure traces are in [`artifacts/m1/npc-distribution.json`](../artifacts/m1/npc-distribution.json).
No target is inferred from this run.

The original Linux run is retained as [`artifacts/m1/performance-baseline-93e0db9.json`](../artifacts/m1/performance-baseline-93e0db9.json). Its simulation hash and archive size predate the feasible-goal wait-counter correction, so it is historical evidence rather than the current state baseline.

The corrected source was measured by the documented command on code commit
`9d8eb5bdaea760f86005a17dda67420ae5651b5c` at `2026-11-29T21:25:33.467Z`,
using Node v22.23.2, Windows 10.0.22631, Intel Core i9-14900HX, 32 logical
CPUs, and the same 32-character, 16-location, 64-edge fixture. After 20
warm-up and 200 measured ticks,
latency was **p50 105.21 ms / p95 133.73 ms**; process heap peak was
**106,261,968 bytes**, RSS peak was **176,459,776 bytes**, serialized M1
archive was **909,348 bytes**, M0 backup was **1,467 bytes**, and the
three-checkpoint-plus-backup estimate was **2,729,511 bytes**. Final state
hash was
`sha256:76b6eea2250c4ac9b0b5956ff629418d1ebf6c1dad9118a59b12f999df099993`.
The artifact records the exact repository command and code commit. Its
LF-normalized SHA-256 is
`af79936a20096e42154c13f990543b486936e25d4de9e700b6243e79558bb1c6`.
These timings describe this host and fixture only. Do not compare
the Windows timing directly with the historical Linux timing or treat either
as a performance target. The current raw results are in
[`artifacts/m1/performance-baseline.json`](../artifacts/m1/performance-baseline.json).
The NPC distribution artifact SHA-256 is
`633750114fdbd5c960e0e1bb4888ae2d7b6f9f22f740f209f946d12bf5f52feb`.

The director accepted the M1 observer-mode milestone and authorized M2. Mobile,
non-Chromium, offline-after-caching and screen-reader testing remain recorded
gaps; this historical M1 plan does not claim those surfaces were verified.

## Proposed fixture and evidence protocol

The test fixture is versioned content with at least three AI characters, at
least two valid goals per character, a skill goal for a known skill, and a
directed graph containing a multi-edge path plus an equal-duration alternative.
Training is available at the character's current location and needs no
facility.
For starvation tests, use eight continuously feasible goals and cap all
activity durations at 12 months. Run the fixed deterministic starvation
fixture long enough to observe a goal cross the 120-month threshold while its
actor has an activity active. Associate that same actor/goal with the later
override selection and action progress. Track every continuously feasible
goal's progress month through the full run to prove the 229-month bound. Do not count
months when a goal is infeasible because its travel target is the current
location; start a new bound interval when it becomes continuously feasible.
Exact IDs, attributes, weights, skill values, durations and seeds are recorded
in test fixtures; they remain tuning proposals. Fixed deterministic seeds are
used for assertions. A separate declared seed set is used for distribution
reports; record the complete seed list and do not cherry-pick failures.

Every automated failure records test ID, engine/schema/content versions, seed,
command sequence, expected/actual result and state/event hashes. Migration
tests capture pre-operation archive/checkpoint hashes and prove they are
unchanged on failure. Browser smoke must serve production `dist/` through
`vite preview` and use only an already-installed browser. No paid service or
downloaded browser is permitted.

Mobile layout, non-Chromium compatibility, offline reload after caching and
manual screen-reader review remain **unverified gaps**, not passed coverage.
The director explicitly accepted these gaps with M1 on 2026-11-29. M1 also
passed the green scoped regression, independent QA and observer-mode play
review gates. The director later authorized M2; this historical M1 plan does
not claim that M2's implementation or acceptance gates are complete.

## Director acceptance record

On 2026-11-29, the director confirmed completion of the observer-mode play
review, accepted the M1 scope, and accepted the unverified mobile,
non-Chromium, offline-after-caching and screen-reader gaps. The accepted scope
includes the all-AI observer prototype, M0-to-M1 migration with source
preservation, and the provisional M1 contracts recorded in `M1_DESIGN.md`.
Those numeric and balance values remain prototype proposals, not permanent
changes to the 31 approved decisions.
