# M3 design proposal: map, settlements and contracts

Status: **draft for director review. M3 implementation is not authorized by this document.** The director selected the work order “freeze shared contracts, develop independent subsystems in parallel, integrate at the end.”

## Goal and scope

M3 adds an eight-province map, settlements, clans, offices, economy, contracts and diplomacy. Its acceptance loop is travel and contract completion with conserved resources, role-gated orders and deterministic leadership changes. This proposal keeps the existing local-first TypeScript engine and reuses the M1 route solver, M2 command/event/persistence path and current DOM UI.

In scope: fixed geography and travel connections; dynamic settlement stocks and ownership; clan membership and offices; resource production, transfer and escrow; contract offer, acceptance, completion, expiry and cancellation; limited non-combat diplomacy; a map and settlement/contract/office inspector; M2-compatible persistence migration.

Out of scope: combat and war resolution (M4), automatic fertility (M5), historical branches (M8), cloud play, and a full population or prehistory generator. M2’s observer authority, focus behavior, relationship history, mortality and archive guarantees remain in force.

## Existing seams and current constraints

`src/simulation/core/registry.ts` owns immutable content packs, manifest hashes and the existing `locations`/`routeEdges`. `src/simulation/travel/pathfinding.ts` already selects a minimum-duration path with stable edge-ID tie-breaking. `src/simulation/core/types.ts`, `commands.ts`, `queries.ts` and `engine.ts` own the persisted world schema, accepted command protocol, read projections and transactional simulation entry point. `src/simulation/core/state.ts` creates initial state; `invariants.ts` validates it. `src/simulation/characters/monthly.ts` owns the M2 monthly activity and mortality order. `src/persistence/archive.ts`, `store.ts` and `migration.ts` own archive validation, durable writes and migration. `DiagnosticApp` submits commands and saves; it does not mutate `WorldState`.

Current `MAX_CHARACTERS` is 32, while `WORLD_GENERATION.md` lists 60–100 named NPCs as an MVP test target. `OPEN_QUESTIONS.md` says world-scale targets are not measured. M3 must resolve whether it retains the 32-character cap, raises it with evidence, or represents some population in aggregate records. Do not silently call 60–100 an approved runtime limit.

## Proposed map and ownership model

Keep the existing location/edge graph as the movement interface. In this draft, each of the eight provinces is one travel location; settlements are attached to exactly one province and do not add travel nodes. This reuses `findRoute` and makes arrival, ownership and settlement interaction unambiguous for the first map. A later settlement-level route model would require a separate approved contract.

Static province, terrain, settlement-template, route and clan/office definitions live in the versioned content manifest. They are immutable during a world run and their hashes participate in world identity. Dynamic province control, settlement population aggregates, stocks, clan memberships, office holders, contracts and diplomatic relations live in `WorldState` and are changed only by engine commands or the monthly reducer.

Each settlement has a stable ID, province ID, aggregate population count and integer stock records. Named Characters remain separate and are not included in aggregate population counts. A resource transfer names its source, destination, resource ID and positive integer quantity. A transaction either applies all debits and credits or changes nothing. Production and consumption are explicit ledger entries; the model may not create stock through cancellation, duplicate commands or escrow release.

These are proposed shapes, not frozen TypeScript definitions. Exact field names, limits, resource IDs, rates and arithmetic bounds must be approved in the shared-contract stage before tests encode them.

## Contracts, offices and diplomacy

The proposal gives a contract one issuer, one objective, one recipient after acceptance, a deadline, a reward, and an escrow source. Its lifecycle is `open → accepted → completed|failed|cancelled`. Only the accepted recipient may satisfy its objective. A completed or failed contract settles escrow once; cancellation releases it once. Repeated command IDs remain idempotent under the existing command log. Contract objectives must be finite and testable from world state, such as reaching a named province or transferring a named resource quantity. Combat objectives are deferred.

An office belongs to one clan or settlement authority and grants a named set of command permissions. The command envelope’s `actorId` remains the world controller for protocol authorization. M3 commands add a separate `actingCharacterId` where an in-world character’s office must authorize the action. A living character may not hold two mutually exclusive offices; a deceased or removed holder cannot issue new orders. A leadership vacancy is resolved by one deterministic eligibility/ranking rule and a stable-ID final tie-break. The eligible offices, ranking factors, vacancy timing and caretaker behavior remain approval items.

Diplomacy is limited to explicit bilateral relations and non-combat agreements. No M3 command may start a war or apply combat damage. Agreement terms, duration, termination and any relationship effects must be stated in the shared contract; they are not implied by an event name.

## Monthly ordering proposal

The current `progressM1Month` call is a single reducer with these ordered passes: all living actors' activity progress and travel arrivals; staged activity completion effects; goal wait counters; M2 mortality; then autonomous decisions for actors idle at month start. M3 cannot be inserted inside the first pass without changing M2 event order. The proposed integration seam is after the complete existing M2 activity/completion and goal-wait passes, and before mortality. The proposed full order is:

1. Preserve the existing actor-sorted M2 activity progress/arrival events, then its staged completion effects and goal-wait updates.
2. Apply M3 monthly settlement production and consumption in stable settlement/resource order.
3. Evaluate contract objectives, then deadlines, so this month's travel arrival and production can satisfy a contract before expiry.
4. Run the existing M2 mortality and death cleanup unchanged.
5. Resolve office vacancies and diplomacy expirations, so deaths in this month affect the vacancy result before NPC decisions.
6. Run the existing M2 idle-at-start decision pass unchanged.

This ordering is a proposal for director approval, not a frozen mechanic. The shared-contract owner must check each phase against `SIMULATION_RULES.md`, define which actors can complete contracts in a mortality month, and add same-month boundary tests before parallel subsystem work. Every event uses stable phase order, then stable entity ID order, then stable record ID order.

Month advances remain atomic and cancellation remains at committed month boundaries. M3 long commands continue to save/archive at the existing durable boundaries. The integration owner may split the current reducer into named internal passes to create the seam, but must demonstrate unchanged M2 hashes/events for M2-only worlds before introducing M3 events.

## Module ownership and interfaces

| Existing or proposed module | State ownership / mutation authority | Call entry point | Invariants to preserve |
|---|---|---|---|
| `core/registry.ts` | Immutable province, route, settlement, clan, office, resource and contract definitions; no `WorldState` writes | `ContentRegistry.m1Content()` or a versioned M3 content projection | Strict parsing, stable IDs, canonical sorted manifest, content hash changes when definitions change |
| `core/types.ts`, `commands.ts`, `queries.ts` | Shared M3 state/event/command/query shapes; one architect owns this contract before implementation | `executeCommand`, worker command/query protocol | Strict discriminated unions, stable event order, no partial command mutation |
| `core/state.ts` | Sole initial-world writer for M3 dynamic state | `createWorld` with the pinned registry | Same seed, engine, schema and content produce the same identity/hash; valid references and nonnegative stocks |
| `core/engine.ts` | Sole command/month transaction coordinator; applies subsystem reducers | Worker calls `executeCommand` and monthly advance | Expected revision, authorization, idempotency and rollback remain intact |
| `simulation/travel/pathfinding.ts` | Route result only; no world writes | Existing route lookup with M3 province locations | Stable minimum-duration path and no dangling edge endpoints |
| Proposed `simulation/economy/` | All stock, transfer, production, consumption and escrow mutations | A small ledger transaction interface called by commands/monthly reducer | Integer amounts, atomic debit/credit, no unauthorized negative stock, explicit source/sink |
| Proposed `simulation/politics/` | Clan membership/office/authority transitions | Permission check and vacancy reducer called by command/monthly phases | One valid holder per office, dead actors cannot act, stable succession |
| Proposed `simulation/contracts/` | Contract lifecycle and objective evaluation; calls economy ledger to settle escrow | Contract command reducer and monthly objective/deadline phase | Only accepted actor progresses; settlement occurs once; cancellation cannot mint resources |
| `core/invariants.ts` | Read-only cross-record validation | Called before and after command, import and migration | Valid province/settlement/clan/office/contract references, conservation and ownership invariants |
| `app/diagnosticApp.ts`, `app/view.ts` | UI state and immutable projections only | Typed worker commands and queries | No direct world writes; permission failures explain the required office; no success text before durable commit |
| `persistence/archive.ts`, `store.ts`, `migration.ts` | Archive format, durable event writes and M2→M3 migration | Existing `SaveStore` and portable import/export | Atomic head/archive writes, source M2 records unchanged, deterministic migration and export limits |

The economy, politics and contracts modules are proposed because each owns different mutations and can be tested through a small reducer interface. Keep map definitions in the existing registry and route search in `travel/pathfinding.ts`; do not add a map framework or rewrite the engine into a generic plugin system.

Before parallel work, the shared contract must define one small integration interface: reducers receive the engine-owned transaction draft, the immutable content projection and a typed command or phase input; they mutate only their owned state fields and emit only through the engine's typed event callback. Successful command and monthly reducers return `void`; events are returned by the coordinator from that callback, and reducers never commit revision or persist state. An expected command precondition failure throws the existing typed `CommandRejection` with a stable reason code; the coordinator converts it to the existing rejected result and returns the untouched original state. An invariant failure maps to `INVARIANT_VIOLATION`; an unexpected exception maps to `INTERNAL_ERROR`. In either case, the coordinator discards the draft, so partial state and emitted events are not committed. `executeCommand`/the monthly coordinator owns clone, invariant checks, revision commit and rollback. Economy exposes typed transfer/escrow operations to contracts; politics exposes permission checks to command reducers and vacancy resolution to the monthly coordinator. No subsystem writes IndexedDB or calls the app directly. Exact TypeScript signatures and event/reason-code sets are shared-contract deliverables and must be frozen before the subsystem tasks start.

## Shared-contract and task order

1. **Shared contract owner:** the M3 Architect owns `docs/M3_DESIGN.md`, `docs/M3_TEST_PLAN.md` and the shared `core/types.ts`, `core/commands.ts`, `core/queries.ts`, `core/registry.ts`, `core/invariants.ts`, `core/state.ts`, monthly ordering and `persistence/migration.ts` changes. The lead orchestrator accepts the deliverables only after an independent reviewer who authored neither contract tests nor code passes review; the director then approves the frozen contract. Deliver exact schemas/bounds/reason codes, reducer interfaces, monthly order, field-by-field migration mapping, and expected-red contract tests with property coverage. Acceptance: focused contract tests demonstrate expected reds before production code; M2-only deterministic hashes/events remain unchanged; typecheck/lint pass; independent contract review passes; director approves the frozen contract. No subsystem implementation starts before this gate.
2. **Parallel subsystem tasks after contract approval:**
   - Map and settlement topology: registry-owned content, connected eight-province graph, deterministic route projections. Writable paths limited to registry fixtures/content and travel-specific code after shared types freeze.
   - Economy ledger: stock/flow reducers and conservation properties. Writable paths limited to `src/simulation/economy/` and its unit tests.
   - Politics: clan/office permission and vacancy resolution. Writable paths limited to `src/simulation/politics/` and its unit tests.
3. **Dependent work:** contracts use the frozen command/event types, map objective interface, economy ledger and office permissions. UI queries use the frozen projection types. These tasks start only after their dependencies pass focused tests.
4. **Integration owner:** one engine/monthly coordinator wires reducers, migration, app queries and archive events. It alone edits shared integration points such as `engine.ts`, `monthly.ts`, `types.ts` and `commands.ts` during integration.
5. **Independent QA:** an agent that authored neither shared contract nor implementation reviews the diff, traces state writes/call paths and runs M3 plus M0/M1/M2 regression. Production Chromium and director playtest follow the approved test plan.

Each worker uses a separate branch/worktree and reports its exact paths, dependency IDs, acceptance tests and commit. No branch merges before its contract dependencies are met.

## Versioning and migration

Any M3 persisted state or event-shape change requires an engine/schema version bump and a deterministic M2→M3 migration. The contract owner must specify this mapping before coding; this proposal does not claim the mapping is already complete:

| M2 field group | Proposed M3 treatment | Required migration assertion |
|---|---|---|
| `seed`, `clock.monthIndex`, `tickCount` | Preserve | Values match the validated M2 source |
| `controllerId` | Re-derive from the new M3 world identity and source seed, following the existing M1→M2 migration rule | Matches the controller invariant; source controller remains unchanged in source backup |
| `characters`, `goals`, `activities`, `focusCharacterId`, `parentage` | Preserve IDs and records; validate every retained location/activity reference against the M3 content contract | Character, activity, focus and parentage invariants pass; no silent deletion |
| `relationships`, `memories`, `mentorLinks`, `completedTeachings` | Preserve exactly | Canonical records remain equal, with valid references |
| `rng`, `diagnostics.lastPulse`, `diagnostics.eventsDropped`, `archiveFloorSequence`, `legacyEventsUnavailable` | Preserve the M2 snapshot/floor; migration uses a dedicated deterministic stream and does not consume existing streams | Existing stream snapshots are unchanged; floor and unavailable-history count reconcile with the target archive |
| `eventSequence`, `events`, objective archive header/batches | Copy source history into the M3 target, then append deterministic migration/initialization events to both the target rolling window and durable archive; retain the archive floor | Source checksum is unchanged; target event IDs/sequences and causal references reconcile; source remains exportable |
| `migrationSource` | Set the target's immediate source reference to the validated M2 world/checksum; preserve prior lineage in the untouched source record/archive | Target references the M2 source checksum; source lineage remains recoverable from the source |
| `worldId`, engine/schema versions, content manifest | Recompute for M3 using the approved content/version identity rule | New identity is deterministic and cannot overwrite the source |
| M3 province/settlement/clan/office/resource/contract state | Initialize from the pinned versioned M3 content and approved bootstrap rules | Same source and content produce the same target state |
| `revision`, `commandLog` | Proposed: set target revision to 0 and clear the target command log, matching the existing versioned migration pattern; retain source revision/log in the untouched M2 source | Target begins at revision 0; retries of the migration are idempotent; source command history is unchanged |

The M2 source head/archive remain byte-identical and exportable. Re-running migration on the same source is idempotent; a different source targeting the same M3 world identity conflicts without writes. Exact version numbers, resource bootstrap values and event backfill policy remain unapproved.

## Director decisions needed before implementation

| Decision | Current evidence / proposal | Draft recommendation |
|---|---|---|
| Named population | Existing state cap is 32; world-generation target is 60–100 | Keep 32 for the first M3 fixture and use aggregate population for the rest, unless measured performance supports raising the cap |
| Settlement scale | World-generation target is six settlements across eight provinces | Use six fixed settlement records in the initial content fixture; treat counts as stage content, not a universal cap |
| Resources | `SIMULATION_RULES.md` names food, materials and currency | Start with those three typed resources; use safe integers and no implicit debt |
| First contract loop | M3 requires travel and contracts; combat is deferred | Begin with one travel objective and one resource-delivery objective; no combat requirement |
| Office authority | D09 requires role-based authority and delegation | Separate world controller authorization from the acting character’s office permission |
| Diplomacy | M3 includes diplomacy; war is M4 | Limit M3 to bilateral non-combat agreements with explicit terms and deterministic expiration |
| Map rendering | Current app is DOM and no map-rendering dependency is installed; the director has considered Blender MCP/Three.js | Keep the renderer open. Research 2D SVG/DOM and Three.js only after the director selects whether M3 needs a 3D view; do not add Blender assets or packages yet |
| Rules and capacity values | Most M3 rates/caps remain provisional in `OPEN_QUESTIONS.md` | Approve exact values in this stage contract after a small deterministic fixture and performance baseline are ready |

These recommendations are proposals, not director decisions. M3 code, dependency installation and version bumps wait for approval of the resulting design and test contract.

## Spec probes

| Probe | State | Contract response |
|---|---|---|
| Eight provinces, connectedness and equal-duration route ties | Resolved proposal | Exactly eight stable province IDs; every province reachable; reuse stable route solver tie-break. Boundary test covers one province and disconnected graph rejection only if the content contract requires connectedness. |
| Empty/single settlement lists and zero resource stock | Unresolved | Decide minimum settlement count and whether zero stock is a valid starting state before writing rejection expectations. |
| Quantity limits, production rates, negative balances and maximum totals | Unresolved | Use integer quantities; exact ranges, overflow handling and debt policy need director approval. |
| Equal office candidates and simultaneous vacancies | Unresolved | Require stable candidate ordering, but ranking inputs and same-month event order need approval. |
| Duplicate accept/complete/cancel commands | Resolved by existing command contract | Same command ID/fingerprint is idempotent; different payload is rejected; escrow settles once. |
| Contract deadlines and completion in the deadline month | Unresolved | Define whether objective evaluation precedes expiry and test the boundary month. |
| Save, migration and import replay | Resolved proposal | Deterministic M2→M3 mapping, source preservation, idempotency and atomic target write are required. Exact initialized ledger values remain unresolved. |
| 2D/3D representation and knowledge filtering | Unresolved | Renderer is not selected; M2 remains DEBUG / OMNISCIENT and M3 must not claim D16 filtering until explicitly implemented. |

No test may assert an unresolved outcome. The shared-contract phase resolves or explicitly carries every unresolved item before expected-red tests are authored.
