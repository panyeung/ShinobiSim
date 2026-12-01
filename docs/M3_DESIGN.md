# M3 design proposal: map, settlements and contracts

Status: **draft for director review. M3 implementation is not authorized by this document.** The director selected the work order “freeze shared contracts, develop independent subsystems in parallel, integrate at the end.”

## Goal and scope

M3 adds an eight-province map, settlements, clans, offices, economy, contracts and diplomacy. Its acceptance loop is travel and contract completion with conserved resources, role-gated orders and deterministic leadership changes. This proposal keeps the existing local-first TypeScript engine and reuses the M1 route solver, M2 command/event/persistence path and current DOM UI.

In scope: fixed geography and travel connections; dynamic settlement stocks and ownership; clan membership and offices; resource production, transfer and escrow; contract offer, acceptance, completion, expiry and cancellation; limited non-combat diplomacy; a map and settlement/contract/office inspector; M2-compatible persistence migration.

Out of scope: combat and war resolution (M4), automatic fertility (M5), historical branches (M8), cloud play, and a full population or prehistory generator. M2’s observer authority, focus behavior, relationship history, mortality and archive guarantees remain in force.

## Existing seams and current constraints

`src/simulation/core/registry.ts` owns immutable content packs, manifest hashes and the existing `locations`/`routeEdges`. `src/simulation/travel/pathfinding.ts` already selects a minimum-duration path with stable edge-ID tie-breaking. `src/simulation/core/types.ts`, `commands.ts`, `queries.ts` and `engine.ts` own the persisted world schema, accepted command protocol, read projections and transactional simulation entry point. `src/simulation/core/state.ts` creates initial state; `invariants.ts` validates it. `src/simulation/characters/monthly.ts` owns the M2 monthly activity and mortality order. `src/persistence/archive.ts`, `store.ts` and `migration.ts` own archive validation, durable writes and migration. `DiagnosticApp` submits commands and saves; it does not mutate `WorldState`.

The current source sets `MAX_CHARACTERS=32` and `MAX_EVENTS_PER_MONTH=97`. `docs/M2_DESIGN.md` / `docs/M2_TEST_PLAN.md` describe an approved M2 structural baseline of 256 total character records, 64 living characters and 609 events per month. This source/document mismatch must be reconciled against the accepted M2 commit before M3 freezes character or event bounds; neither value set is silently treated as the effective runtime limit here. Separately, `WORLD_GENERATION.md` lists 60–100 named NPCs as an MVP target, and `OPEN_QUESTIONS.md` says world-scale targets are unmeasured. M3 must choose whether to keep the verified cap, implement the approved M2 cap, raise it with evidence, or represent population in aggregates.

## Proposed map and ownership model

Keep the existing location/edge graph as the movement interface. M1 currently has three location IDs and six directed edges. The proposal treats those three existing locations as three of the eight province nodes, preserves their location IDs and all six edge IDs/endpoints/durations, and adds five province locations plus the edges needed for the approved reachability rule. Settlements attach to exactly one province and do not add travel nodes. Existing active travel activities therefore retain valid locations and route legs through migration. This reuses `findRoute`; a later settlement-level route model would require a separate approved contract.

Static province, terrain, settlement-template, route and clan/office definitions live in the versioned content manifest. They are immutable during a world run and their hashes participate in world identity. Dynamic province control, settlement population aggregates, stocks, clan memberships, office holders, contracts and diplomatic relations live in `WorldState` and are changed only by engine commands or the monthly reducer.

Each settlement has a stable ID, province ID, aggregate population count and integer stock records. Named Characters remain separate and are not included in aggregate population counts. A resource transfer names its source, destination, resource ID and positive integer quantity. A transaction either applies all debits and credits or changes nothing. Production and consumption are explicit ledger entries; the model may not create stock through cancellation, duplicate commands or escrow release.

These are proposed shapes, not frozen TypeScript definitions. Exact field names, limits, resource IDs, rates and arithmetic bounds must be approved in the shared-contract stage before tests encode them.

## Contracts, offices and diplomacy

The proposal gives a contract one issuer, one objective, one recipient after acceptance, a deadline, a reward, and an escrow source. Its lifecycle is `open → accepted → completed|failed|cancelled`. Only the accepted recipient may satisfy its objective. A completed or failed contract settles escrow once; cancellation releases it once. Repeated command IDs remain idempotent under the existing command log. Contract objectives must be finite and testable from world state, such as reaching a named province or transferring a named resource quantity. Combat objectives are deferred.

An office belongs to one clan or settlement authority and grants a named set of command permissions. The command envelope’s `actorId` remains the world controller for protocol authorization. M3 commands add a separate `actingCharacterId` where an in-world character’s office must authorize the action. A living character may not hold two mutually exclusive offices; a deceased or removed holder cannot issue new orders. A leadership vacancy is resolved by one deterministic eligibility/ranking rule and a stable-ID final tie-break. The eligible offices, ranking factors, vacancy timing and caretaker behavior remain approval items.

Diplomacy is limited to explicit bilateral relations and non-combat agreements. No M3 command may start a war or apply combat damage. Agreement terms, duration, termination and any relationship effects must be stated in the shared contract; they are not implied by an event name.

### Actor control and M3 command surface (proposal)

M2 `controllerId` authorizes the command envelope, while `focusCharacterId` is currently inspection focus only. M3 role-gated player orders need a separate binding; the proposed rule is that every character-action command carries `actingCharacterId` inside its fingerprinted payload and requires it to equal the living `focusCharacterId`. Office permission is then checked for that character. This would make focus an action-control selection in M3, not merely inspection. It is a director decision because M2 did not approve player-character control.

| Command kind | Required payload (proposal) | Authority / effect |
|---|---|---|
| Existing `advance`, `create_birth`, `set_focus`; `start_teaching` under M3 | Keep the existing M2 payloads for the first three; add required `actingCharacterId` to the M3 `start_teaching` payload and require it to equal `teacherId` | Preserve M2 behavior for controller/observer commands; teaching is issued by the focused living teacher and `set_focus` remains available to observer |
| `start_travel` | `actingCharacterId`, `destinationProvinceId` | Focused living character with no conflicting activity; starts a deterministic route activity |
| `create_contract` | `actingCharacterId`, `issuerAccountId`, objective, deadline, `rewardResourceId`, `rewardQuantity` | Requires the approved issuer office permission; atomically moves the reward from issuer available balance into a contract-owned escrow account |
| `accept_contract` | `actingCharacterId`, `contractId` | Focused eligible recipient; records one recipient and cannot accept an already terminal contract |
| `transfer_resources` | `actingCharacterId`, source/destination account, resource ID, positive quantity, optional `contractId` | Debits and credits atomically; a matching delivery advances the named contract objective in the same command |
| `cancel_contract` | `actingCharacterId`, `contractId` | Authorized issuer/recipient per the approved rule; terminalizes once and releases escrow once |
| `set_delegation` | `actingCharacterId`, `officeId`, `delegateId` or null, permission set, optional expiry | Implements D09 delegation; a delegate cannot receive permissions the grantor does not hold |
| `create_diplomatic_agreement`, `accept_diplomatic_agreement`, `end_diplomatic_agreement` | `actingCharacterId`, counterparty/agreement ID, agreement terms | Both required authorities consent; records a non-combat agreement only |

Travel arrival completes a reach-province objective automatically. A deadline-month objective success wins because objective evaluation precedes expiry in the proposed month order. Contract creation debits the issuer's available balance and credits a distinct contract-owned escrow account; the funds are no longer part of the issuer's available balance. Completion debits escrow and credits the accepted recipient. Failure or cancellation debits escrow and refunds the issuer. The ledger uses a unique `(contractId, settlementOutcome)` key so retries cannot settle twice. These rules are proposals and require approval. `commandFingerprint` must include `actingCharacterId` and every field that can change authority, objective or settlement; a same-command-ID retry that changes any such field returns `COMMAND_ID_REUSED`.

`actingCharacterId` is required for every M3 role-gated character order, including `start_teaching`; for teaching it must equal the focused living teacher, and the teacher must have the required office permission if the approved rule gates teaching by office. `create_birth`, `set_focus` and `advance` remain world-controller/observer commands from M2 and do not claim character office authority. They retain their M2 payloads and fingerprint behavior unless the shared contract explicitly versions them. No M3 role-gated action may rely on an un-fingerprinted actor field.

M3 events use a new versioned envelope with a discriminated `EntityRef` participant list for character, province, settlement, clan, office, contract and resource-account IDs. Existing M0/M1/M2 event variants retain their current payloads and participant encoding. `causalRefs` remain event IDs and must resolve through the complete durable archive. The shared contract defines exact schema/version fields and compatibility tests before event-writing tasks begin.

## Monthly ordering proposal

The current `progressM1Month` call is a single reducer with these ordered passes: all living actors' activity progress and travel arrivals; staged activity completion effects; goal wait counters; M2 mortality; then autonomous decisions for actors idle at month start. M3 cannot be inserted inside the first pass without changing M2 event order. The proposed M3 order is:

1. Preserve the existing actor-sorted M2 activity progress/arrival events, then its staged completion effects and goal-wait updates.
2. Apply M3 monthly settlement production and consumption in stable settlement/resource order.
3. Evaluate contract objectives, then deadlines. This month's travel arrival and production may satisfy a contract before expiry; objective success on the deadline month wins. A focused character who dies later in the same month may still complete an objective whose event was produced earlier in this order.
4. Run the existing M2 mortality and death cleanup unchanged.
5. Resolve office vacancies and diplomacy expirations, so deaths in this month affect the vacancy result before NPC decisions.
6. Run the existing M2 idle-at-start decision pass unchanged.

This ordering is a proposal for director approval, not a frozen mechanic. The shared-contract owner must check each phase against `SIMULATION_RULES.md` and add same-month arrival/deadline/death boundary tests before parallel subsystem work. Every event uses stable phase order, then stable entity ID order, then stable record ID order. M3 monthly reducers add no random draws; if an approved rule needs randomness, its named stream and draw order must be added before implementation.

Month advances remain atomic and cancellation remains at committed month boundaries. M3 long commands continue to save/archive at the existing durable boundaries. The integration owner may split the current reducer into named internal passes to create the seam. M2 semantic behavior regressions remain required; version-pinned world IDs and canonical hashes necessarily change with an engine/schema/content bump, and the M2 capacity source/document discrepancy must be resolved under `M3-BASE-01`. Only those explicitly recorded and approved amendments may change; unrelated M2 assertions remain intact.

## Module ownership and interfaces

| Existing or proposed module | State ownership / mutation authority | Call entry point | Invariants to preserve |
|---|---|---|---|
| `core/registry.ts` | Shared contract owner owns immutable province, route, settlement, clan, office, resource and contract definitions; no `WorldState` writes | `ContentRegistry.m1Content()` or a versioned M3 content projection | Strict parsing, stable IDs, canonical sorted manifest, content hash changes when definitions change |
| `core/types.ts`, `commands.ts`, `queries.ts` | One Shared Contract and Integration Owner defines the M3 state/event/command/query shapes; no subsystem worker edits these shared files | `executeCommand`, worker command/query protocol | Strict discriminated unions, stable event order, fingerprint covers all command intent, no partial command mutation |
| `core/state.ts` | Sole initial-world writer; initializes each nested subsystem slice from pinned content | `createWorld` with the pinned registry | Same seed/version/schema/content yields same M3 identity/hash; valid references and nonnegative stocks |
| `core/engine.ts` | Sole command/month transaction coordinator; applies subsystem reducers | Worker calls `executeCommand` and monthly advance | Expected revision, authorization, idempotency and rollback remain intact |
| `simulation/travel/pathfinding.ts` | Route result only; no world writes | Existing route lookup with M3 province locations | Stable minimum-duration path and no dangling edge endpoints |
| Proposed `simulation/economy/` | Owns `WorldState.economy`: settlement population aggregates, stocks, resource accounts, ledger and contract escrow; returns only the economy slice and ledger events | Engine invokes its pure slice reducer for transfers, production and settlement operations | Integer amounts, atomic debit/credit, conservation, no unauthorized negative available balance |
| Proposed `simulation/politics/` | Owns `WorldState.politics`: province control, settlement authority/ownership, clans, offices, delegation and diplomatic agreements; returns only the politics slice and events | Engine invokes permission queries, command reducer, vacancy and agreement-expiry reducers | One valid holder per office, valid ownership references, dead actors cannot act, delegation cannot exceed grantor permissions, stable succession |
| Proposed `simulation/contracts/` | Owns only `WorldState.contracts`; returns the contract slice plus typed economy-operation requests, never an economy slice | Engine invokes contract command/monthly reducer, then applies its economy requests through `simulation/economy/` | Only focused eligible actor progresses; settlement occurs once; cancellation cannot mint resources |
| `core/invariants.ts` | Read-only cross-record validation | Called before and after command, import and migration | Valid province/settlement/clan/office/contract references, conservation and ownership invariants |
| `app/diagnosticApp.ts`, `app/view.ts` | UI state and immutable projections only | Typed worker commands and queries | No direct world writes; permission failures explain the required office; no success text before durable commit |
| `persistence/archive.ts`, `store.ts`, `migration.ts` | Persistence module owns archive envelopes, batch/header writes, portable validation/export, and M2→M3 conversion; the Shared Contract and Integration Owner is the sole writer to these shared paths | Existing `SaveStore`, migration entry point and portable import/export | Atomic head/archive writes, complete validated history, source M2 records unchanged, deterministic migration and export size policy |

The economy, politics and contracts modules are proposed because each owns different mutations and can be tested through a small reducer interface. Keep map definitions in the existing registry and route search in `travel/pathfinding.ts`; do not add a map framework or rewrite the engine into a generic plugin system.

Before parallel work, the shared contract must define a slice-in/slice-out interface. A reducer receives only its own `Readonly<SubsystemState>` slice, a narrowly typed read-only world context, immutable pinned content and a typed command/phase input. It cannot receive or return the whole mutable `WorldState`. A contracts reducer returns `{contractsState, economyOperations, events, result?}`; the engine applies each operation by calling the economy-owned reducer with the current read-only economy slice. The economy reducer returns `{economyState, ledgerEvents}` or a typed rejection. The engine stages the contract and economy outputs together and commits neither unless both succeed. Other reducers return `{state:<owned slice>, events, result?}` or a typed rejection. The engine-owned coordinator validates the command envelope, clones the authoritative state, installs only returned owned slices, appends returned event drafts, increments revision, checks cross-slice invariants and commits the draft. A rejection discards every slice and event; an unexpected exception becomes the existing `INTERNAL_ERROR`, an invariant failure becomes `INVARIANT_VIOLATION`, and both discard the draft. No subsystem writes IndexedDB or calls the app. The shared contract owner remains the sole writer of shared files through integration; this boundary is enforced by path assignments, diff review and tests that reject cross-slice writes. Exact TypeScript signatures, event/reason-code sets and event ordering must be frozen before subsystem tasks start.

## Shared-contract and task order

1. **Shared contract and integration owner:** one named M3 Architect owns `docs/M3_DESIGN.md`, `docs/M3_TEST_PLAN.md`, `ARCHITECTURE.md`, `DATA_SCHEMA.md`, `ROADMAP.md`, `OPEN_QUESTIONS.md`, `CHANGELOG.md` and the shared code paths `core/types.ts`, `core/commands.ts`, `core/queries.ts`, `core/registry.ts`, `core/invariants.ts`, `core/state.ts`, `engine.ts`, `monthly.ts`, `persistence/archive.ts`, `persistence/store.ts` and `persistence/migration.ts` for the entire milestone, including integration. Other workers never edit these paths. The lead orchestrator accepts the frozen contract only after an independent reviewer who authored neither tests nor code passes review; the director then approves before implementation. Deliver exact schemas/bounds/reason codes, slice reducer signatures, monthly order, field-by-field migration mapping, event capacity proof, documentation plan, and expected-red contract tests with property coverage. Acceptance: focused contract tests demonstrate expected reds before subsystem code; M2 semantic behavior regressions pass after the explicitly approved M2 capacity reconciliation and version-pinned identity/hash amendments; unrelated assertions remain intact; typecheck/lint pass; independent contract review passes; director approves. No subsystem implementation starts before this gate.
2. **Parallel subsystem tasks after contract approval:**
   - Map/topology verification: reuse `core/registry.ts` and `travel/pathfinding.ts`; the shared owner alone writes the registry content/schema. A map worker owns only `tests/unit/map/**` and `artifacts/m3/map/**` after the schema is frozen; add a runtime module only if the contract identifies independent map state ownership.
   - Economy: owns only `WorldState.economy`; writable paths `src/simulation/economy/**`, `tests/unit/economy/**` and its assigned integration fixtures.
   - Politics: owns only `WorldState.politics`; writable paths `src/simulation/politics/**`, `tests/unit/politics/**` and its assigned integration fixtures.
   No parallel worker writes `WorldState` slices owned by another subsystem or any shared contract/persistence path.
3. **Dependent work:** contracts own only `WorldState.contracts`; writable paths `src/simulation/contracts/**` and `tests/unit/contracts/**`. Contracts depend on frozen types plus the map objective interface, economy operation result and politics permission query. Their reducer returns economy-operation requests through the contract defined above. A UI worker owns `src/app/view.ts`, `src/app/styles.css` and assigned UI tests only after the shared owner freezes projections; it does not edit `diagnosticApp.ts` or worker protocols. Integration fixtures have one named owner and exact paths recorded in the task ledger before work starts. These tasks start only after their dependencies pass focused tests.
4. **Integration:** the same Shared Contract and Integration Owner alone writes `src/simulation/core/types.ts`, `commands.ts`, `queries.ts`, `registry.ts`, `invariants.ts`, `state.ts`, `engine.ts`, `src/simulation/characters/monthly.ts`, `src/persistence/archive.ts`, `store.ts`, `migration.ts`, `src/app/diagnosticApp.ts` and worker protocol/client glue; that owner wires reducers, migration, app commands/queries and archive events. There is no second writer for any listed shared path.
5. **Independent QA:** an agent that authored neither shared contract nor implementation reviews the diff, traces state writes/call paths and runs M3 plus M0/M1/M2 regression. Production Chromium and director playtest follow the approved test plan.

Each worker uses a separate branch/worktree and reports its exact paths, dependency IDs, acceptance tests and commit. A task-scope audit checks that each diff stays within its assigned writable paths. No branch merges before its contract dependencies are met.

## Versioning and migration

Any M3 persisted state or event-shape change requires an engine/schema version bump and a deterministic M2→M3 migration. A stored world is read from one consistent IndexedDB snapshot containing its validated head, archive header and every durable event batch. An exported M2 portable archive uses its validated objective history as the same converter input. Neither path may reconstruct history from the 1,000-event `WorldState.events` window. The contract owner must specify this mapping before coding; this proposal does not claim the mapping is already complete:

| M2 field group | Proposed M3 treatment | Required migration assertion |
|---|---|---|
| `seed`, `clock.monthIndex`, `tickCount` | Preserve | Values match the validated M2 source |
| `controllerId` | Re-derive from the new M3 world identity and source seed, following the existing M1→M2 migration rule | Matches the controller invariant; source controller remains unchanged in source backup |
| `characters`, `goals`, `activities`, `focusCharacterId`, `parentage` | Preserve IDs and records; validate every retained location/activity reference against the M3 content contract | Character, activity, focus and parentage invariants pass; no silent deletion |
| `relationships`, `memories`, `mentorLinks`, `completedTeachings` | Preserve exactly | Canonical records remain equal, with valid references |
| `rng`, `diagnostics.lastPulse` | Preserve exactly; M3 bootstrap and migration draw no random values | Existing stream snapshots are unchanged |
| `archiveFloorSequence`, `legacyEventsUnavailable` and archive header | Copy both source values exactly into the target state and header; the target head is the last copied or appended event sequence. For portable input, use the same fields from validated `objectiveHistory`. | Target state/header floors and unavailable-history counts agree; the full retained source range is contiguous from the floor to the target head |
| `diagnostics.eventsDropped` | Recompute from target `eventSequence - target.events.length` after appending migration events and capping the rolling projection | `events.length + eventsDropped === eventSequence` and source diagnostics remain unchanged |
| `eventSequence`, `events`, objective archive header/batches | Read every durable M2 event object, preserve its ID/sequence, append exactly one deterministic `world_migrated` event at the source month with sequence `source.eventSequence + 1`, and put the complete ordered stream in one target `migration` batch with revision range 0→0; set the rolling window to the newest 1,000 events | Source checksum is unchanged; target has no history gap, causal refs resolve, IDs/sequences reconcile, the migration marker fits the monthly event bound, and source remains exportable |
| `migrationSource` | Set the target's immediate source reference to the validated M2 world/checksum; preserve prior lineage in the untouched source record/archive | Target references the M2 source checksum; source lineage remains recoverable from the source |
| `worldId`, engine/schema versions, content manifest | Recompute for M3 using the approved content/version identity rule | New identity is deterministic and cannot overwrite the source |
| M3 province/settlement/clan/office/resource/contract state | Initialize from the pinned versioned M3 content and approved bootstrap rules | Same source and content produce the same target state |
| `revision`, `commandLog` | Proposed: set target revision to 0 and clear the target command log, matching the existing versioned migration pattern; retain source revision/log in the untouched M2 source. Store all copied events plus migration events in a deterministic target migration batch with revision range 0→0 | Target begins at revision 0; next save is contiguous; retries are idempotent; source command history/archive is unchanged |

The M2 stored source head/archive remain byte-identical. A stored archive may migrate directly even when its complete history would exceed the 8 MiB portable export limit; an exported portable M2 archive is a migration source only if it passes that existing size limit and its complete `objectiveHistory` validates. An M3 world whose portable archive exceeds 8 MiB remains loadable in its local store but export returns the defined size-refusal result. Re-running migration on the same source is idempotent; a different source targeting the same M3 world identity conflicts without writes. Exact version numbers and resource bootstrap values remain unapproved.

## Director decisions needed before implementation

| Decision | Current evidence / proposal | Draft recommendation |
|---|---|---|
| Named population and event capacity | Current source says 32 characters / 97 events per month; accepted M2 docs say 256 total records / 64 living / 609 events; world-generation target says 60–100 NPCs | Reconcile M2 source against its accepted contract first. Then choose the M3 named/aggregate split and derive an event bound from the approved cap; do not freeze either number from this draft |
| Settlement scale | World-generation target is six settlements across eight provinces | Use six fixed settlement records in the initial content fixture; treat counts as stage content, not a universal cap |
| Resources | `SIMULATION_RULES.md` names food, materials and currency | Start with those three typed resources; use safe integers and no implicit debt |
| First contract loop | M3 requires travel and contracts; combat is deferred | Begin with one travel objective and one resource-delivery objective; no combat requirement |
| Office authority and delegation | D09 requires role-based political authority and delegation | Keep controller protocol authorization separate from the focused actor's office permission; delegations are a subset of grantor rights and have explicit scope/revocation |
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
| Contract deadlines and completion in the deadline month | Resolved proposal | Travel arrival and production precede objective checks; success on the due month wins before expiry. The test matrix covers arrival/deadline/death in one month. |
| Save, migration and import replay | Resolved proposal | Read the full validated durable M2 archive, preserve source events/IDs/sequences, build a deterministic target migration batch, keep the source byte-identical, and set target revision 0 / empty command log. Exact bootstrap stocks remain unresolved. |
| 2D/3D representation and knowledge filtering | Unresolved | Renderer is not selected; M2 remains DEBUG / OMNISCIENT and M3 must not claim D16 filtering until explicitly implemented. |

No test may assert an unresolved outcome. The shared-contract phase resolves or explicitly carries every unresolved item before expected-red tests are authored.
