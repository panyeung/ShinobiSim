# M1 test plan — Codex-authored cases before implementation

Status: **proposed contract; no M1 tests or implementation have been added**.

This matrix is the test-first gate for M1. Codex owns the cases and expected
red evidence. OpenCode2 may implement production code only after the design is
approved and Codex's tests have been added and shown red for the missing
behavior. OpenCode2 must not rewrite or weaken these tests to make its code
pass. Independent review and QA are separate from implementation.

## Test IDs and required automated assertions

| ID | Area | Test case and required result |
|---|---|---|
| M1-CORE-01 | Content/identity | Same seed + same content version produces identical character IDs, world ID and canonical hash; changing fixture version changes content hash and world ID, while changing engine or schema version changes world ID; M0 engine/schema 0.1.0/1 is classified incompatible before current-state parsing. |
| M1-CORE-02 | Identity | Different seeds produce distinct deterministic rosters/world identities; IDs are stable and unique. |
| M1-CORE-03 | Validation | Duplicate character/goal/activity/event IDs; unknown references; non-AI character controller; invalid observer controller identity; invalid reciprocal activity links/goal ownership; incorrect active-goal count; more than 32 retained completed goals per character; negative age/progress; birth month before -1200 or after current month; invalid durations; malformed score evidence; weight out of range or sum !=10000; invalid RNG names; malformed content hash; bad event order/month/sequence/payload; and overflow bounds reject. Adult age at month 0 and a year-boundary birthday derive correctly. |
| M1-CORE-04 | Determinism | Same seed, commands and version yield byte-for-byte equal canonical hashes and identical ordered events across repeated runs. |
| M1-CORE-05 | Numeric scoring | Assert the exact goal/action weights and formulas in M1_DESIGN.md, integer bounded intermediates, fixed term order, 500-point continuity deadband, lexicographic candidate sorting, `nextInt('character.ai', tied.length)` and persisted stream state; a unique maximum consumes no draw. |
| M1-CORE-06 | Query purity | Roster/inspector results are immutable objective debug projections; query calls do not mutate state, alter hashes or consume RNG; unknown character ID returns `CHARACTER_NOT_FOUND`. |
| M1-CORE-07 | Event accounting/order | New world creation emits ordered character initialization events at month 0 without advancing revision/clock. Validate legacy M0 `month_advanced` without M1 fields and post-migration M1 `month_advanced` with those fields. Assert exact subphase order for skill/travel progress, activity completion, goal-cycle completion and next-month decisions; on migration assert `world_migrated` then character initialization sorted by ID at the source month. A month can emit multiple domain events; IDs/sequences are unique/monotonic, months non-decreasing, `events.length + eventsDropped === eventSequence`, and `tickCount === clock.monthIndex`. Migration below cap preserves M0 objects; migration from a full 1000-event source drops the expected oldest entries and reconciles `eventsDropped`, while source archive remains unchanged. More than 128 events in one month aborts atomically. |
| M1-ENG-01 | Hierarchical choice | A character with at least two valid goals scores and selects a goal, then selects a valid activity for that goal; `lastDecision` persists candidates, scores, selected IDs and reason codes. |
| M1-ENG-02 | Meaningful choices | Across the fixed multi-character fixture, at least two distinct goal IDs and both training and travel actions are selected; each selected action produces positive declared goal progress within the bounded scenario horizon. |
| M1-ENG-03 | Goal/action rejection | Invalid target, active activity, unreachable destination and no valid goal/action each produce their specified stable reason code and no invalid state mutation. |
| M1-ENG-04 | Hysteresis | A valid multimonth activity is not rescored/replaced before completion. On idle decision, retain prior feasible goal unless alternative exceeds by 501 points; an infeasible goal releases immediately. Several consecutive one-month completions prove the decision boundary and no score oscillation inside the 500-point deadband. Completion or no-valid-action in month N is not re-decided until month N+1. |
| M1-ENG-05 | Starvation | With 8 continuously feasible goals and every activity at most 12 months, trigger the 120-month override while another activity is active. Assert every goal receives progress within 145 months after the last progress: at most 120 months to trigger, 12 remaining months on the current activity, one month boundary to the next decision, and 12 months for the selected activity to complete. Assert `GOAL_STARVATION_OVERRIDE`; report actual maximum wait. |
| M1-ENG-06 | Month order | A worked month asserts calendar/age update, pre-existing activity progress/completion, then decisions only for characters idle before activity progression at month start, event order and final revision. Completed activities and no-valid-action retries wait until next month; newly started activities do not progress in the start month. |
| M1-ENG-07 | Rejection atomicity | Invalid target, unreachable/current-location route, active-activity conflict and no-valid-action produce stable reason codes, no activity/skill/location mutation, and an `action_rejected` event where specified; only decision evidence and the event log change. A core-month invariant failure leaves the pre-month hash unchanged. |
| M1-ENG-08 | Goal lifecycle/no dead actors | Complete every initial goal for each character; assert completed status and a replacement open goal with incremented cycle and stable new ID. Run 10 simulated years; each character always has 2..8 open goals, at least one feasible action, and takes actions. Training cycles reset their XP baseline and require further XP; travel cycles rotate to a different reachable location. Completed goal history remains bounded at 32 records per character. |
| M1-TRAIN-01 | Training curve | Assert exact XP formula, XP goal unit/completion threshold, integer XP non-decrease, mastery formula monotonicity/diminishing marginal gain/asymptotic soft ceiling, and no hard cap; age/aptitude boundaries are covered. |
| M1-TRAIN-02 | Training save/replay | Training across save/resume equals uninterrupted training in hash, skill XP, events and decision evidence. |
| M1-TRAVEL-01 | Path selection | Select the least total-duration route; equal-duration choices resolve by lexicographically smallest edge-ID sequence independent of insertion order. |
| M1-TRAVEL-02 | Edge progression | Multi-edge activity total duration is sum of edges; remaining total and current-leg remaining update precisely; no re-decision between legs; location changes only on each arrival, next leg starts next month; current-location target returns `ALREADY_AT_TARGET`. |
| M1-TRAVEL-03 | Route failures | The pure path finder on a disconnected graph-only fixture returns `NO_ROUTE` and no route without state mutation; this is not a playable M1 content fixture. A serialized archive with a route activity referencing an unknown or discontinuous edge is rejected during import before a storage transaction; assert the active valid head and checkpoint set remain unchanged. Do not assert repair or a loaded character from invalid state. |
| M1-PER-01 | Version compatibility | M0 archives are incompatible before current-state parsing, list as incompatible, never enter corruption recovery or get quarantined/rewritten; current malformed M1 archives remain corrupt. |
| M1-PER-02 | Legacy export/import | Exported incompatible M0 archive validates in the frozen M0 validator and restores in an M0 build; importing that archive in M1 offers direct migrate flow and yields same result as stored-world migration. A corrupt stored archive permits only an explicitly labeled unverified raw export, disables migration, and leaves the source record unchanged. |
| M1-PER-03 | Migration fields/history | Assert exact schema/engine/content version, new derived world/controller IDs, revision 0, preserved month/ticks/seed/diagnostics/pulse RNG, replaced content manifest, source reference/checksum, reset command log, preserved M0 event objects below the queue cap and sequence continuation, seeded roster and migration events at the source month. `world_migrated` precedes `character_initialized` events sorted by character ID. Migration at same source month is deterministic. |
| M1-PER-04 | Migration atomicity/source preservation | M0→M1 database v1-to-v2 upgrade adds legacy store without changing old records. Successful migration leaves source head/checkpoints unchanged and exportable, verified by pre/post serialized archive text, checksum, checkpoint IDs and revisions. Bad checksum, invalid state, quota/transaction abort, blocked upgrade and target conflict leave source and prior backup unchanged; no partial M1 world is visible. |
| M1-PER-05 | Migration idempotency | Repeating same source ID/checksum returns same M1 world after reopen without duplicate events/backups; a distinct source checksum colliding on target ID reports conflict and never overwrites. |
| M1-PER-06 | Migration persistence | Close/reopen IndexedDB after migration; M0 source remains listable/exportable and M1 world loads with correct portable source lineage and checksums. |
| M1-PER-07 | Save/resume equivalence | Save midway through training and travel, reload, continue; resulting canonical hash and ordered events equal uninterrupted run for each scenario. |
| M1-PER-08 | Cancellation | Cancel a multimonth advance at a committed boundary during training and travel; progress equals durable revision, active activity resumes correctly, and save/reload preserves the same result. |
| M1-PER-09 | Store atomicity | Inject failure into a migration write and a normal M1 save; prior valid M0/M1 heads remain loadable and no half-migrated/listed target remains. |
| M1-NPC-01 | Stable replay | Fixed seed and command replay produces same goal/action selection, tie draws, event order and state hashes; inspector values equal persisted decision-time evidence even after that decision's event has been evicted. |
| M1-NPC-02 | Multi-seed distribution | Run fixed seed set and report goal/action frequencies, completion rates, maximum wait, travel arrivals, skill growth, event drops and invariant failures. Flag unexplained zero-frequency feasible goals; do not tune silently. |
| M1-UI-01 | Inspector and compatibility | Roster distinguishes current/incompatible/corrupt; debug inspector shows age/location/goals/activity and persisted decision evidence with debug/omniscient label; valid incompatible entries expose legacy export and migration controls; corrupt entries expose only unverified raw export; successful migration links to the new world. |
| M1-UI-02 | Accessibility smoke | Keyboard reaches roster, inspector and legacy export/migration controls with visible focus; disabled actions explain why; status is not color-only; reduced-motion preference is respected. Corrupt legacy data disables migration but enables visibly unverified raw export with the specified integrity explanation; assert source-lock and target-conflict messages; matching prior migration offers `Open migrated world`, and source-lock contention leaves export enabled. |
| M1-PERF-01 | Performance/storage baseline | On recorded device/browser, run the maximum 32-character, 16-location, 64-edge fixture; report tick p50/p95, memory, serialized M1 archive size, retained M0 archive size, and estimated total for three checkpoints plus legacy backup. Record commands and raw artifact; do not claim a target. |

## Project testing-standard coverage

| `TESTING.md` requirement | Required M1 evidence |
|---|---|
| Unit/integration | `M1-CORE-*`, `M1-ENG-*`, `M1-TRAIN-*`, `M1-TRAVEL-*`; exact commands/results in handoff |
| Determinism and save/resume | `M1-CORE-04`, `M1-TRAIN-02`, `M1-PER-07`, `M1-NPC-01`; same-version seed/command hashes and uninterrupted-vs-resumed equality |
| Property invariants | `M1-CORE-03`; multi-seed invariant run with reproducible failing seed/trace |
| NPC behavior | `M1-ENG-01..05`, `M1-ENG-08`, `M1-NPC-01..02`; report meaningful-choice definition, wait bounds, oscillation, goal cycles and goal/action distributions |
| Persistence/migration | `M1-PER-01..09`; old source preservation/export, recovery distinction, interrupted writes, idempotency, collision and reopen evidence |
| Browser/keyboard/cancel | Production `dist/` smoke in installed Chromium plus `M1-UI-02`; cancellation automation `M1-PER-08`. Mobile, non-Chromium and offline-after-caching remain untested M0 gaps and require explicit director acceptance if not executed; do not report them as passed. |
| Performance | `M1-PERF-01` records environment/device/browser, 32-character/16-location/64-edge fixture size, tick latency p50/p95, memory, current M1 archive bytes, legacy backup bytes and three-checkpoint storage estimate. Baseline only; no unsupported target claim. |
| Playability | Director performs a short observer simulation and inspects decisions, travel arrivals and training progression. Automated success is not director play acceptance. |
| Independent QA/release | Separate OpenCode2 review and Codex review, full regression, exact commit/environment/commands/seeds/artifacts, known limits and next-stage proposal. |

## Proposed fixture and evidence protocol

The test fixture is versioned content with at least three AI characters, at
least two valid goals per character, a skill goal for a known skill, and a
directed graph containing a multi-edge path plus an equal-duration alternative.
Training is available at the character's current location and needs no
facility.
For starvation tests, use eight open goals per character and cap all activity
durations at 12 months so the 145-month bound is reproducible; include a fixed
seed where the 120-month override occurs while an activity is live.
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
manual screen-reader review are not claimed by the current M0 environment.
Carry these as **unverified gaps**, not passed coverage. The director must
explicitly accept any remaining gap at M1 acceptance or require evidence from
another verified environment. M1 acceptance still requires no critical/high defect, green scoped
regression, independent QA verdict, playable director review and explicit
director acceptance; only then may M2 begin.
