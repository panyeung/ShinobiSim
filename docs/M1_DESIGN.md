# M1 design: Character Simulation

Status: **M1 was accepted by the director on 2026-11-29 after independent QA and observer-mode play review**.
The design and Codex-authored tests were independently reviewed before
implementation. Current test, browser, performance and multi-seed evidence is
recorded in [`M1_TEST_PLAN.md`](M1_TEST_PLAN.md). The director accepted the
documented mobile, non-Chromium, offline-after-caching and screen-reader gaps.

This design translates the authorized M1 stage into an implementation contract.
The director selected a small explicit route graph and has chosen to defer full
temperament and belief models, while requiring an M0-to-M1 save migration in
this stage. All values, roster fixtures, graph contents, score weights, and
training rates below are provisional engineering/content proposals, not new
approved mechanics. Nothing here changes the 31 decisions in `DECISIONS.md`.

## Scope and authority

M1 adds seeded characters, hierarchical goal/action utility selection, bounded
decision memory, training, travel over a small explicit route graph, aging, a
debug inspector, and explicit migration of M0 saves. It retains the M0 local
browser engine, worker ownership, deterministic command/query boundary,
IndexedDB storage, and per-month atomicity.

M1 is an observer start with autonomous characters; it does not yet add a
player-controlled actor. This is a staged D01/D14 foundation, with the player
control model reserved for later playable campaign work. The inspector is an
explicit debug/omniscient sandbox view. Its objective facts and decision
evidence are not character knowledge under D16 and must not be reused as a
normal player-facing projection.

| System | M1 scope | Explicitly deferred |
|---|---|---|
| Psychology (D15/D16) | Goals, a small bounded decision memory, objective debug evidence | Temperament, learned values, beliefs, needs, asymmetric relationships, knowledge filtering |
| Character | Stable identity, AI control, birth month, age, location, attributes, skills, goals, one current activity, last decision | Family, health/injury effects, personality, roles, knowledge, multistep plans, death and succession |
| Progression (D06/D11/D20) | Classless skill training with a diminishing soft ceiling | Technique invention, qualifications, teachers, equipment and resource inputs |
| Time (D03) | Existing monthly advance command and cancellation at committed month boundaries | New year/five-year/until-event controls and important-event interruption policies |
| History (D22) | Bounded recent event queue and persistent per-character last-decision evidence; M0 month events preserved on migration | Full objective archive and living mythology |
| Travel (D04) | Versioned directed location/route fixture with integer durations | Province terrain, dynamic settlements, borders and map generation (M3) |
| Persistence (D27) | M0 archive preservation, explicit M0→M1 migration and export | Branching, cross-version replay and later migration paths |

The M1 roster and route fixture are versioned content shipped with the build,
not random content generated at runtime. Seeded character identities and
starting attributes/goals are derived deterministically from the world seed and
fixture version (`m1-character-fixture-v1`). The manifest hash includes the fixture version and contents;
changing them changes the content hash and world identity. M1 proposes
`ENGINE_VERSION = '0.2.0'` and `SCHEMA_VERSION = 2`. World identity includes
`engineVersion|schemaVersion|contentManifestHash|seed`, so a schema-only bump
also changes identity. Every schema change must bump both engine and schema
versions; a content change requires a content version/hash change. Existing
worlds are not silently reinterpreted.

## Decision and monthly simulation contract

Each autonomous character has two selector levels: choose one currently valid
goal, then choose one valid activity that advances it. A goal candidate is
scored from progress, urgency, feasibility and continuity factors. An action
candidate is scored from goal fit, expected progress, duration cost and
feasibility. Exact formulas appear under "Numerical and bounded contracts";
fixture weights remain provisional until playtest evidence supports tuning.
Only M1-present inputs may affect scores: age band, attributes, skill progress,
goal progress, current location, route durations and the previous selected goal
for continuity. The recent decision list is debug history; only `lastDecision`
participates in continuity scoring. Temperament, beliefs, relationships,
health, instruction and economic resources do not influence M1 decisions.

All factors and weights are integers in basis points `[0, 10000]`. Weights for
each selector sum to 10000. For each candidate, compute each term as
`floor(factor * weight / 10000)` using non-negative safe integers, then sum in
the declared schema field order. Candidate IDs are sorted lexicographically by
UTF-16 code unit order using a locale-independent comparator before comparison.
Highest score wins. If multiple candidates have the same
highest score, make exactly one draw from the dedicated `character.ai` RNG
stream over that sorted tied set; do not draw for a unique maximum. The stream
is initialized from the world seed, its state is persisted, and no other
simulation system consumes it. New and migrated worlds use this same
named-stream derivation. Decision-time factor values, weights version,
candidate IDs/scores, selected goal/action IDs, tie outcome and stable reason
codes are written into the character's `lastDecision`, so the inspector shows
the evidence used at selection time rather than recomputing scores later.

### M1 month order

For each requested month, the engine validates the command and expected
revision, then evaluates one month in this fixed order:

1. Advance the integer calendar/tick and derive age from the stored birth month.
2. Visit characters in stable character-ID order. Progress activities that
   existed at the start of this month by one month; resolve training gains,
   route-edge arrivals and activity completion. Then update every open goal's
   wait counter: progress resets it; otherwise, a currently infeasible goal
   resets it and a feasible goal increments it. Feasibility is evaluated after
   arrivals and ignores the actor's active-activity lock, so a feasible goal
   continues waiting while another activity is underway.
3. Visit characters that were idle at the start of this month, before activity
   progression, in the same stable order. Select a goal and action, persist decision evidence, and
   start the selected activity. Activities completed in phase 2 wait until
   next month's decision phase; a character with no valid action is considered
   again at the next monthly decision phase. Newly started activities do not
   progress until the next month either.
4. The `month_advanced` event is inserted first in the pending event list at
   the start of phase 1. Assign event IDs/sequences to all pending records in
   their accumulated order after phases 1-3, validate all state invariants, and
   commit the month atomically. Only
   after commit may the worker report progress or persistence save the
   boundary.

An active activity is not rescored mid-activity. At an idle decision, the
previously selected goal is retained unless a feasible alternative scores more
than 500 points higher (a provisional hysteresis margin); an infeasible prior
goal is released. This deadband is applied before seeded tie-breaking. An
activity completed in a month cannot trigger another decision until the
following month. A no-valid-action result is retried only at the next month's
decision phase. M1 has no external interruption system. Invalid candidates
record stable reason codes and have no activity effect. Cancellation stops
after a committed month; an active activity remains in state and resumes on
the next advance. There is no partial-month rollback.

### Training and travel

Training uses a fixed base practice rate, aptitude and age band as provisional
inputs; instruction is deferred to M2 and resources to M3. Skill progress and
goal completion use integer XP, not displayed mastery. A training month grants
`max(1, floor(floor(practiceXPPerMonth * aptitudeBP / 10000) * ageFactorBP / 10000))` XP, where `practiceXPPerMonth = 100`.
`aptitudeBP` is 5000..15000. The provisional age factor is 5000 for ages
0..143 months, 7500 for 144..239, 10000 for 240..719, 7500 for 720..1199,
and 5000 for 1200 months or older. Displayed mastery is the exact integer
result `Number((10000n * BigInt(xp)) / (BigInt(xp) + 1000n))`: it increases
with diminishing marginal gain and approaches but never reaches 10000; there
is no gameplay skill cap. XP storage is limited to safe integers. If a training
step would make XP exceed `Number.MAX_SAFE_INTEGER`, the month aborts atomically
with `UNSAFE_SKILL_XP`; it never stores a rounded XP value. The bounded M1
calendar and practice rates cannot naturally reach this representation limit.
The pure arithmetic module exposes `calculateTrainingXp(aptitudeBP, ageMonths)`,
`calculateMasteryBP(xp)`, and `addSkillXp(currentXp, deltaXp)` so nested-floor
order, age bands including age zero, exact mastery and overflow can be tested
without manufacturing an impossible age-zero runtime activity.
A training goal completes when `skillXP - cycleStartXp >= targetXP`.
The 100 XP base, 1000 denominator, age bands, action weights and activity
durations are provisional versioned constants. Age changes training gain only;
it does not introduce health or mortality.

Each open `improve_skill` goal produces exactly one `train` candidate for its
target skill. Training is permitted at the character's current location and
needs no facility. `TRAIN_DURATION_MONTHS = 1`; an activity started in month N
first grants practice XP in month N+1, then completes after that one active
month. Each open `reach_location` goal produces exactly one `travel` candidate
when a path exists; the path selected by the route rule is that action's full
duration. Thus a character has at most eight action candidates, making their
enumeration complete and bounded. The content manifest supplies each
character's goal templates and the cyclic destination list for travel goals.

The explicit graph has stable location and directed-edge IDs. Edges have
positive integer month durations. Content validation requires the shortest path from every allowed initial location and every cyclic destination to each travel-goal target to total at most 1200 months, matching the activity duration bound; otherwise that goal template is invalid. Travel
chooses the minimum-total-duration
path; equal-duration paths use lexicographically sorted edge-ID sequences by
UTF-16 code unit order as
the tie-break. Activity `durationMonths` is the sum of edge durations,
`remainingMonths` is total remaining time, and `currentLegRemaining` is time on
the current edge. The activity persists across legs; there is no decision
between legs. Each edge arrival changes location and emits an arrival event;
the next leg begins the following month. Travel to the current location is
ineligible with `ALREADY_AT_TARGET`; an unreachable destination is ineligible
with `NO_ROUTE`. The graph cannot change during M1; a broken route is invalid
state rejected by invariants, not a runtime failure. No fractional months or
hidden movement are used. The pure `findRoute(edges, fromLocationId,
toLocationId)` helper returns `{ status: 'unreachable', reason: 'NO_ROUTE' }`
when no path exists and never mutates the edge collection.

## State, events, queries and bounds

M1 extends the closed, versioned `WorldState` schema. The limits and formulas
below are the proposed test contract; the implementation plan must translate
them into exact TypeScript/Zod shapes before any production code is written.
The state adds required `characters`, `goals`, and `activities` arrays, all
empty only in no-character diagnostic fixtures; playable M1 fixtures initialize
at least three characters. Locations and route edges are versioned content
pack data included in the content manifest, not mutable state. Required record
shapes are:

| Record | Required fields and rules |
|---|---|
| `Character` | `characterId` = stable ID from world ID + template ID; `controller: 'ai'`; `birthMonthIndex` in `[-1200, MAX_MONTH_INDEX]`; derived `ageMonths = clock.monthIndex - birthMonthIndex`; `locationId`; attributes integer 0..10000; skill XP safe integer 0..`Number.MAX_SAFE_INTEGER`; `goalIds` lists 2..8 currently open goals; `activeActivityId` nullable (initially null); `recentDecisionIds` initially empty, max 32; `lastDecision` initially null. M1 has 3..32 characters and at most 16 skills each. |
| `Goal` | `goalId` stable from actor + template goal ID + monotonic cycle index; `templateGoalId`; `actorId`; kind (`improve_skill` or `reach_location`); target skill/location ID; status `open` or `completed`; cycle index initially 0; travel `cycleOffset` in `[0, targetLocationIds.length)`; training `cycleStartXp`; integer progress initially 0 and positive target XP (max 1,000,000,000) or arrival count 1; training progress is `min(skillXP - cycleStartXp, targetXP)`, travel progress is 0/1; `createdMonthIndex`; `waitMonths` initially 0, max 1,000,000. Each character has 2..8 open goals and at most 32 retained completed goal records. |
| `Activity` | `activityId` stable from actor + command month + action ID; `actorId`; kind (`train` or `travel`); `targetId`; `startMonthIndex`; positive total `durationMonths` <=1200; `remainingMonths`; progress initially 0; status `active` initially; outcome null until completion; interruption policy `none`; travel adds 1..64 `edgeIds`, `currentLegIndex` initially 0 and `currentLegRemaining` initialized from first edge. Resource reservations are `[]`. At most one active activity per character. |
| `CharacterTemplate` | Stable `templateId`, allowed `initialLocationIds` (1..16), `birthMonthOffset` (-1200..0), aptitude range 5000..15000, attribute ranges 0..10000, and 2..8 `goalTemplateIds`, including at least one `improve_skill` template. Up to 32 templates. Seeded `character.roster` selection chooses values within those declared ranges. |
| `GoalTemplate` | Stable `templateGoalId`; kind `improve_skill` with `skillId` and fixed per-cycle `targetXP` 1..1,000,000,000, or `reach_location` with 2..16 ordered unique `targetLocationIds`. Every travel target list is strongly connected in the directed route graph. |
| `Location` | Stable content ID, display key and fixture version; at most 16 locations. |
| `RouteEdge` | Stable content ID, source/destination location IDs, positive integer duration <=1200 months and fixture version; at most 64 directed edges. |
| `DecisionEvidence` | `monthIndex`, `weightsVersion: 'm1-selector-v1'`, up to 8 goal and 8 action candidates, each with stable ID, bounded integer factors and score; action candidates also store kind, target ID, duration, `progressDelta`, and `remainingGoal` so their score can be independently reconstructed. It stores selected goal/action IDs and cycle indices, optional tie index, RNG state-after-tie when used, and reason codes. Candidate IDs are at most 64 characters. |
| `WorldEvent` | Discriminated union. The legacy M0 `month_advanced` object keeps its exact old envelope and payload and has no `eventFormatVersion`. Every M1 event has `eventFormatVersion: 1`, `id = formatSequenceId('evt', sequence)`, month index, sequence, typed name and payload, plus envelope fields `participants` (0..32 character IDs), `causalRefs` (0..64 earlier event IDs), and `visibility: 'objective'`. The format field distinguishes legacy and current variants even when both have type `month_advanced`. |

The world-level `controllerId` remains the observer/command authority required
by M0 commands; it is not a `Character` and does not imply player control.
M1 characters all carry `controller: 'ai'`.

M1 has no multistep plan record. The FSM is one active activity per character;
goal selection occurs at idle decision points only.

Each character's 2..8 goal templates are recurring and every character
template must include at least one `improve_skill` goal. Training is always a
valid local activity, so this content constraint guarantees a character can
act even when its current travel goals are temporarily infeasible. A travel
goal whose target is already the current location is excluded with
`ALREADY_AT_TARGET`; it is not a runtime failure. When progress reaches a
goal's target, mark the current goal `completed`, emit
`goal_cycle_completed`, and create a new `open` goal from the same template
with `cycleIndex + 1` and a new stable ID. For training, the next goal's
`cycleStartXp` is current skill XP and its target XP is the template's fixed
per-cycle target. Training progress is `min(skillXP - cycleStartXp, targetXP)`;
the cycle completes only when `skillXP - cycleStartXp >= targetXP`, so each
cycle requires additional practice while mastery continues toward its soft
ceiling. For travel, each template supplies at least
two unique, strongly connected destination IDs. Seed `cycleOffset` for the
initial goal from the roster stream among destinations other than the
character's current location; retain it in later cycles. Cycle N targets
`targetLocationIds[(cycleOffset + cycleIndex) % targetLocationIds.length]`.
The next cycle therefore chooses a different destination from the location
just reached. Replace the completed ID in `Character.goalIds` atomically. Retain at
most 32 completed Goal records per character, pruning oldest completed records
only; the bounded event queue carries recent cycle events. This guarantees
goal records stay bounded while every character continues to have open goals.

The route content validator requires every M1 travel-goal destination to be
reachable from every location in its cycle list. An individual travel goal can
be temporarily infeasible when its target equals the actor's current location;
the selector excludes that goal and records `ALREADY_AT_TARGET` in decision
evidence. Every valid character still has at least one feasible action because
its template contains a training goal. A starvation bound applies only while a
goal is continuously feasible; when a goal becomes feasible after waiting at
least 120 months, the override selects it at the next idle decision. Test-only
disconnected graphs may exercise `NO_ROUTE` in the pure path finder, but are
not valid playable M1 content. Broken saved route activities are rejected by
archive validation before a persistence write.

The M1 world state adds optional `migrationSource: { worldId, archiveChecksum,
engineVersion, schemaVersion, contentManifestHash }`. It is present only on a
migrated world, is covered by that world's canonical hash/archive, and is used
for migration idempotency. A newly created M1 world omits it.

### Numerical and bounded contracts

Factors and weights are integers 0..10000. Goal selector weights, in schema
order `progress, urgency, feasibility, continuity`, are
`4500, 1500, 2500, 1500`. For goal progress `p` and target `t`, progress is
`min(10000, floor(10000 * p / t))`. Urgency is
`min(10000, floor(10000 * waitMonths / 24))`. Feasibility is 10000 if at
least one valid action advances the goal, else 0; infeasible goals are removed
before scoring. Continuity is 10000 when the goal ID matches the prior
`lastDecision.selectedGoalId`, else 0. If any feasible open goal has waited at
least 120 months without progress, choose among those goals with highest
waitMonths before applying the normal selector; ties then use score and the
seeded tie rule. Otherwise, if the previous goal is still feasible, retain it
unless another goal scores at least 501 points higher. This starvation override
and 500-point deadband are applied before ordinary ties are randomly resolved.

Action weights, in schema order `goalFit, expectedProgress, durationCost,
feasibility`, are `5000, 2500, 1000, 1500`. Goal fit is 10000 for an action
advancing the selected goal and 0 otherwise; unrelated actions are excluded.
Expected progress is `min(10000, floor(10000 * progressDelta / remainingGoal))`.
For training, `progressDelta` is the XP gain for this month and `remainingGoal`
is `targetXP - min(skillXP - cycleStartXp, targetXP)` (equivalently,
`targetXP - goal.progress`); absolute lifetime XP is never used for a recurring
cycle. For travel, `progressDelta` is one arrival and `remainingGoal` is
one until the destination is reached. `waitMonths` counts consecutive months
in which an open goal remains feasible without progress. It increments once
per month after activity progress and arrival resolution; progress or loss of
feasibility resets it to zero. A travel goal whose target is the character's
current location is infeasible and does not accumulate starvation time.
Feasibility ignores the active-activity lock.
Duration cost is `10000 - min(10000, floor(10000 * durationMonths / 12))`.
Feasibility is 10000 for a valid action; invalid actions are excluded and
expose a reason code. For each factor, the weighted term is
`floor(factor * weight / 10000)` and total score is the sum in the listed
order. All intermediates are non-negative safe integers and bounded by the
record limits above.

Roster content consists of 3..32 stable character templates. New M1 world
creation initializes each roster character and emits one
`character_initialized` event per character at month index 0, ordered by
character ID; these initial events do not advance the clock or revision. The
versioned `character.roster` stream is initialized with
`RngStreams.fromSeed(seed, ['world.pulse', 'character.roster', 'character.ai'])`
and deterministically chooses
template attributes and initial goals. Character IDs derive from
`worldId|templateId`; different seeds therefore produce different IDs even
though the same template pack is used. All three streams use the same named
derivation for new roster/AI streams in newly created and migrated worlds.
Migration preserves the existing `world.pulse` state instead of resetting its
history. Only `character.ai` is used for score ties.

Decision memory stores the latest full `lastDecision` plus the last 32 selected
goal/action ID pairs; older entries are discarded. A continuously feasible
goal waiting 120 months triggers the starvation override at the next idle
decision, so it is not indefinitely displaced by a recently progressing goal.
At an override, select the eligible goal with the largest `waitMonths`; among
equal waits, select the highest ordinary goal score, then use the seeded tie
rule. After a goal receives progress its wait resets, so other continuously
feasible goals with larger waits are serviced first. With at most eight goals
and every activity duration at most 12 months, the conservative progress bound
is 229 months: 120 to the threshold, at most 12 remaining in the active
activity, one month boundary to the next decision, at most seven other goals
serviced first at 12 months each, and 12 months for the goal's own action.
Tests track the same character/goal's continuous-feasibility interval and its
progress month; they must not combine a threshold observation from one goal
with an override from another. A goal that becomes feasible only later is
measured from the first month it remains continuously feasible. The event queue retains at most 1000 events.
At most 97 events can occur in one monthly tick: one `month_advanced` event
plus at most three progress/completion/cycle events for each of 32 active-at-
month-start characters. An idle-at-month-start character instead emits at
most a goal-selection and activity-start pair; it cannot emit both groups in
the same tick. This structural bound is checked in multi-character runs; a
`>128` event failure case is unreachable for valid M1 content. New M1 event payloads are limited to 4096
serialized UTF-8 bytes each; candidate arrays and IDs are bounded above. The
estimated serialized M1 state for 32 characters, 8 open + 32 retained completed
goals each and maximum candidate evidence is under 1 MiB; this is a planning estimate, not a measured
result. Three checkpoints plus a retained M0 backup are measured in the
performance/storage run, and each portable archive remains subject to M0's
8 MiB import/export limit.

The event union retains the exact legacy M0 `month_advanced` variant and adds
`character_initialized`, `goal_selected`, `activity_started`,
`skill_progressed`, `travel_edge_arrived`, `activity_completed`,
`goal_cycle_completed`, and `world_migrated`. New worlds
emit one M1 `character_initialized` event per character at month 0. M1
events include `eventFormatVersion: 1`; legacy M0 events do not. M1
`month_advanced` events include the M1 envelope metadata fields and are emitted first
for the new month; preserved M0 `month_advanced` records keep their old shape.
Within a month, order is: `month_advanced`; then for each character ID in
order, activity progress (`skill_progressed` or `travel_edge_arrived`),
`activity_completed`, then `goal_cycle_completed`; then decisions for eligible
characters in character-ID order (`goal_selected` followed by
`activity_started`). New-world
initialization order is `character_initialized` by character ID. Migration
order is one `world_migrated` followed by `character_initialized` by character
ID, all at the source month. Valid M1 content always provides a feasible
training action, so a no-valid-action event is unreachable and is not part of
the event union. Excluded travel-candidate reasons are kept in `lastDecision`.
Malformed targets and duplicate active activities fail content or state
validation before a month runs. Because M1 content is immutable, a valid
started activity has no runtime failure path. New M1 event payloads include typed fields for their
event: character/goal/activity IDs, skill ID and XP delta, route edge and
from/to location IDs, outcome/reason code, and for migration source world ID,
checksum and old/new version tuple. New events also include `participants`,
`causalRefs` (earlier event IDs, empty when none), and `visibility: 'objective'`.
Legacy M0 `month_advanced` records are the legacy variant; all events created
after migration use M1 variants. Migration does not rewrite objective history.

| Event type | Required typed payload |
|---|---|
| legacy M0 `month_advanced` | Exact M0 object; no `eventFormatVersion`; payload `{ year, month, pulse }` |
| M1 `month_advanced` | `eventFormatVersion: 1`; payload `{ year, month, pulse }`, plus the M1 envelope metadata fields |
| `character_initialized` | `{ characterId, templateId }` |
| `goal_selected` | `{ characterId, goalId, score, reasonCodes }` |
| `activity_started` | `{ characterId, goalId, activityId, kind, targetId }` |
| `skill_progressed` | `{ characterId, activityId, skillId, xpDelta, xpTotal }` |
| `travel_edge_arrived` | `{ characterId, activityId, edgeId, fromLocationId, toLocationId }` |
| `activity_completed` | `{ characterId, activityId, goalId, outcome: 'completed' }` |
| `goal_cycle_completed` | `{ characterId, templateGoalId, completedGoalId, nextGoalId, cycleIndex }` |
| `world_migrated` | `{ sourceWorldId, sourceChecksum, sourceEngineVersion, sourceSchemaVersion, targetEngineVersion, targetSchemaVersion }` |

Each emitted event increments `eventSequence`; `eventId` is
`formatSequenceId('evt', sequence)`, matching the M0 ID rule. Sequences are
strictly increasing, retained event months are non-decreasing, and each
payload validates against its discriminated
variant. `eventSequence` is total emitted events and equals
`events.length + eventsDropped`. `tickCount` remains elapsed months and equals
the calendar month index, but is no longer equated with event count. Oldest
events are dropped when the 1000-entry queue overflows and increment
`eventsDropped` one per dropped event. `lastDecision` remains authoritative
for the latest explanation. The queue is not the D22 objective archive.

The query contract adds `character_roster` and `character_inspector` typed
queries. The roster returns stable IDs and safe summary fields. The inspector
returns one selected character's objective debug projection, current activity,
goals, stored last-decision factors/scores and recent decision memory. Both
queries are debug-only in M1. They are immutable projections and do not mutate
state or consume RNG.

`character_roster` returns `{ revision, characters }`, sorted by
`characterId`; each row contains `characterId`, `ageMonths`, `locationId`,
`openGoalCount`, nullable `activeActivityKind`, and nullable
`lastDecisionMonth`. `character_inspector` takes `{ characterId }` and returns
`{ revision, character, goals, activity, lastDecision, recentDecisions }`;
unknown IDs return `CHARACTER_NOT_FOUND`. The projection copies data and
preserves the stored decision evidence; it does not expose a character-belief
claim because beliefs are deferred.

Stable reason codes include `GOAL_PROGRESS`, `GOAL_URGENCY`,
`GOAL_FEASIBILITY`, `GOAL_CONTINUITY`, `ACTION_GOAL_FIT`,
`ACTION_EXPECTED_PROGRESS`, `ACTION_DURATION_COST`, `ACTION_FEASIBILITY`,
`TIE_SEEDED`, `GOAL_STARVATION_OVERRIDE`, `NO_VALID_GOAL`, `NO_VALID_ACTION`, `NO_ROUTE`,
`ALREADY_AT_TARGET`, `INVALID_TARGET`, and `ACTIVITY_ALREADY_ACTIVE`. There is
no runtime `ACTIVITY_FAILED` in M1 because the content graph is immutable and
valid activities have no failure branch. UI text may evolve independently;
tests assert codes and payloads, not copy-edited prose.

Saved-world controls have explicit states. A frozen-M0-valid incompatible
record enables `Export legacy backup` and `Migrate to M1`. A record that fails
the frozen-M0 integrity check disables migration but allows
`Export raw backup (unverified)` if its stored object is serializable; the UI
shows `M0 archive failed integrity validation; raw export is unverified and migration is unavailable.` A
stored source owned by another tab disables migration with
`Another tab owns this timeline; close or switch it before migration.` A
different target world with the derived M1 ID disables migration with
`A different M1 world already uses this identity; the M0 source is preserved.`
An identical target whose `migrationSource` matches offers `Open migrated
world` instead of another migration. Export remains available when only the
source lock is held elsewhere. Every disabled action has a visible reason
element with a stable test ID and is associated with its control through
`aria-describedby`; its disabled state is never communicated by color alone.

M1 invariants include unique character/goal/activity/event IDs; all actor,
goal, target, location and route references resolve; one active activity at
most per character and reciprocal actor/activity references; valid route
continuity; non-negative age/progress/duration; valid skill and score bounds;
weights sum to 10000; RNG stream names/states validate; event IDs match their
sequence; event sequence is strictly increasing; event months are
non-decreasing; `events.length + eventsDropped === eventSequence`; and
`tickCount === clock.monthIndex`. Save revision is independent of elapsed
month count. Recent decision memory, event queues, event payloads and candidate
arrays obey the bounds above; last decision remains separately persisted. No
separate objective archive is added in M1.

## M0 save migration contract

Migration is explicit and user-triggered from the saved-world list or from an
imported M0 archive. Ordinary load of an M0 archive in an M1 build reports
`incompatible`; it never enters corruption recovery and never rewrites or
quarantines the source. `WorldListItem` includes
`compatibility: 'current' | 'incompatible' | 'corrupt'`; `LoadResult` adds an
`incompatible` variant with stored and current engine/schema versions. The UI
offers `Export legacy backup` and `Migrate to M1` for a
valid incompatible world. Export writes the stored M0 archive envelope and
payload in the existing portable format. An imported M0 file can be validated,
backed up and migrated directly without first loading it as a current world.

Keep a frozen M0 validator (envelope, state schema, invariant rules and
checksum) in a legacy persistence module; expose `validateM0Archive(value)` and
do not make it depend on M1 schemas. It returns a validated legacy object
without rewriting it.
The IndexedDB upgrade from version 1 to 2 adds a `legacyBackups` object store
without rewriting or deleting existing `worlds`, `checkpoints` or `quarantine`
records. The `SaveStore` port adds legacy archive read/export and migration
operations, plus import-and-migrate for a validated M0 archive. Stored envelope
inspection reads only archive format, engine version, and the unparsed state's
own `schemaVersion` first; the archive envelope has no separate schema-version
field. If the tuple identifies a supported M0 format, the frozen M0 validator
runs in full. A structurally valid but unsupported tuple returns
`incompatible` without parsing current state; a malformed envelope or
missing/non-integer schema version returns `corrupt`. Current-version
corruption recovery is attempted only after compatibility is confirmed.

After frozen-M0 validation, migration derives the M1 world ID from M1 engine,
schema, M1 manifest hash and source seed. `controllerId` is re-derived from
that new world ID and seed; it remains the observer/command authority, not a
character. `revision` starts at 0 because migration creates a new timeline
identity. `tickCount`, `clock.monthIndex`, seed, `diagnostics.lastPulse` and
compatible `world.pulse` RNG state are preserved. `eventSequence`, retained
M0 `month_advanced` events and `diagnostics.eventsDropped` are carried forward;
those original event objects are not rewritten. M1 migration and
character-initialization events continue the sequence at the source month.
If appending them exceeds the 1000-event queue, oldest entries are dropped and
counted by the M1 event rule; the complete M0 source remains intact/exportable.
The M0 command log is reset. M1 content replaces the M0 manifest. A portable
`migrationSource` state record stores source world ID, source archive checksum,
source engine/schema versions and source content hash, so the lineage survives
export of the M1 archive. New `character.roster` and `character.ai` stream
states use the same named-seed derivation as all new M1 worlds. The compatible
`world.pulse` state is preserved from M0. Character IDs
and initial choices derive deterministically from source seed, M1 world ID and
the same versioned template fixture used for new M1 worlds.

Before migration from a stored world, the app must acquire its existing
per-world Web Lock; if another tab owns it, migration is unavailable until the
owner closes or switches worlds. Imported archives have no stored source lock.
The source lock remains held through the migration transaction. After commit,
the app switches ownership to the new target ID; guarded target creation
prevents overwrite if another tab has already created it. If the target lock is
owned by another tab after commit, this tab displays the migrated world
read-only. A failed source-lock claim performs no store writes.

The original archive is retained in `legacyBackups` as a structured archive
record and remains exportable. In one read-write transaction spanning
`worlds`, `checkpoints` and `legacyBackups`, migration writes the M1 head,
its source metadata and legacy backup. Since the target M1 world has no prior
head, migration creates no prior-head checkpoint. Success leaves the M0 head
and checkpoint records unchanged, verified by pre/post serialized archive
payloads, checksums, checkpoint IDs and revisions. If an M0-era connection blocks the
IndexedDB v1-to-v2 upgrade, migration fails with a close-other-tabs message;
the source remains unchanged and the user can retry after closing that tab.
Any validation, quota, transaction or target-ID conflict failure leaves the
M0 head/checkpoints and prior backup unchanged; an existing M1 target is never
overwritten. Repeating migration after success is idempotent only when the
target's `migrationSource` ID and checksum match. Otherwise it reports a
conflict. Migration never deletes or quarantines the source. There is no
automatic downgrade.

Recovery remains reserved for records that claim current compatibility but
fail integrity validation. This explicitly closes the M0 limitation recorded
in `docs/M0.md` for the M1 format.

## Reuse and engineering approach

No additional runtime dependency is proposed. The existing TypeScript core,
Zod validation, seeded RNG streams, canonical hashing, worker boundary,
IndexedDB and browser Web Locks are sufficient. XState v5 (MIT) supplies
persistable actor snapshots but would add an external lifecycle model to a
worker-owned authoritative state. Robot3 (BSD-2-Clause) supplies small FSMs
but not hierarchical utility selection. Emergent is Rust-oriented and does not
fit the browser TypeScript core. The deterministic selectors and activity FSM
are small domain rules; keep them explicit and testable in the existing core.
No subscription or paid service is needed.

## M1 quality gates

The authoritative test inventory and manual evidence steps are in
[`M1_TEST_PLAN.md`](M1_TEST_PLAN.md). M1 cannot pass until the matrix is
implemented and green, Codex-authored tests are committed before cloud Codex
production implementation, a separate Codex implementation review and QA
pass, full regression passes, and the director completes the playable
acceptance and accepts M1. Test evidence records commit, environment,
commands, seeds, results, artifacts, independent QA verdict, limitations and
next-stage proposal as required by `TESTING.md`.

The matrix carries forward explicit M0 gaps where M1 does not close them:
mobile and non-Chromium browser coverage, offline reload after caching (no
service worker exists), and manual accessibility acceptance. Performance
measurements establish a baseline at the M1 roster/graph load; no target is
claimed until measured. Multiple fixed seeds report distributions, not just
one successful run. At the M1 acceptance checkpoint, M1 had passed and M2
had not started; M2 was later approved on 2026-11-29. Current stage status is
recorded in `STATUS.md`.

## M1 acceptance points

The director's requested scope choices are recorded: full temperament/belief
models are deferred; M0→M1 migration is included. The following numerical and
boundary choices are provisional contract decisions for the authorized M1
implementation; the director accepted this M1 prototype scope on 2026-11-29:

1. Confirm this all-AI observer foundation, with observer `controllerId` but no
   player-controlled Character.
2. Confirm explicit migration, preservation/export of the M0 source, imported
   archive migration, and atomic failure on target collision.
3. Confirm the event sequence extension and retention behavior for M0 events.
4. Confirm proposed fixed-point formulas, starvation override, 500-point goal
   hysteresis and seeded tie stream contract.
5. Confirm multi-edge travel timing and the provisional training formulas.
6. Confirm that important-event interruption and the full D22 objective
   archive remain deferred, and that mobile/non-Chromium/offline validation
   gaps must be accepted explicitly if unavailable for M1.
7. Exact roster/fixture values and numeric balance remain provisional, not
   approved mechanics.

The director completed the observer-mode play review, accepted M1, and accepted
the documented browser/accessibility gaps on 2026-11-29. This acceptance does
not turn provisional balance values into permanent game mechanics.
