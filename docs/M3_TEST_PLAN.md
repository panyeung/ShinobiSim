# M3 test contract proposal

Status: **draft for director review; no implementation tests or runtime behavior are claimed.** This plan implements the selected work order: one shared contract owner, parallel subsystem work on isolated branches after approval, then an integrated travel/contract loop.

## Gate and roles

The director must approve `docs/M3_DESIGN.md` and this test contract before implementation. The contract owner writes expected-red tests before coding. Implementers run self-checks only. An independent reviewer who wrote neither contract tests nor production code reviews the final diff and runs the scoped regression. M2 and earlier tests remain required except where an approved M3 version/schema or command-authorization amendment names a replacement assertion. `docs/M2_TEST_PLAN.md` stays the historical M2 contract; M3-specific teaching-command setup and replacement evidence are recorded here.

The same Shared Contract and Integration Owner is the only writer to shared schemas, event unions, command protocol, monthly phase order, registry schemas and migration mapping before, during and after subsystem work. Subsystem workers only touch their assigned slices, modules and tests on isolated branches/worktrees.

## Acceptance matrix

| ID | Contract assertion | Evidence |
|---|---|---|
| M3-BASE-01 | Reconcile the accepted M2 capacity contract with source before setting M3 bounds: current source is 32 characters/97 events per month, while M2 docs specify 256 total records/64 living/609 events. Record the chosen authoritative values, clean baseline commit, and migrated-month minimum `accepted M2 event cap + 1 world_migrated event`. | Source/docs audit + director decision; no M3 capacity contract freezes before this row passes |
| M3-CORE-01 | New content is strict, namespaced and canonically sorted; changing province/route/settlement definitions changes the manifest hash and world identity. | Unit + property |
| M3-CORE-02 | The eight-province fixture has unique stable IDs, valid route endpoints and the approved reachability rule; the three existing M1 location IDs and six edge IDs/endpoints/durations remain present, active travel legs stay valid, and new equal-duration ties use stable edge-ID order. | Property + focused migration/path examples |
| M3-CORE-03 | State references resolve: each settlement belongs to one province, each clan/office/contract reference exists, and named characters are not double-counted in aggregate population. | Property invariants |
| M3-CORE-04 | Every M3 role-gated character order, including M3 `start_teaching`, carries `actingCharacterId` in the fingerprinted payload and requires the approved focus/control binding plus any office permission applicable to that command. `start_teaching` requires the acting character to be the focused living teacher; M2 eligibility checks and reason codes run first and remain unchanged. Controller/observer commands (`advance`, `set_focus`, and M2 `create_birth`) are outside that role-gated set. Reusing a command ID with another actor or payload returns `COMMAND_ID_REUSED`; rejected commands preserve state, RNG and archive. | Generated identity-substitution property + role-gated and controller-command examples |
| M3-CORE-05 | Across generated deceased-character fixtures, mortality leaves no autonomous decision/activity for the deceased; the same-month death boundary is covered by a retained focused example. | Property + integration regression |
| M3-CORE-06 | M2 semantic outcomes remain unchanged except explicitly approved version/hash, reconciled capacity and M3 command-authorization amendments. If focus-bound teaching is approved, update only M2-EDU-01..03 request setup to provide `actingCharacterId` and focus the teacher; retain all education outcome assertions and existing precondition reason codes. Add an actor-mismatch rejection property under M3-CORE-04. | M0/M1/M2 regression + semantic compatibility examples + director-approved amendment list |
| M3-CORE-07 | Prove a monthly event upper bound from approved actor/entity caps and maximum subsystem emissions. Set the M3 cap no lower than `max(M3 monthly-emission bound, accepted M2 monthly cap + 1 world_migrated event)`. Include copied historical events and the migration marker in the source month; the bound must fit the schema or update it with exact boundary tests. | Generated maximum-population and maximum-history migration fixtures + at-bound and 1-over-bound rejection |
| M3-CORE-08 | M3 event schemas can name characters, provinces, settlements, clans, offices, contracts and resource accounts with typed participant references; legacy M0/M1/M2 event variants still validate and durable causal references resolve. | Event schema properties + archive integration |
| M3-MAP-01 | Create the approved map fixture from a fixed seed; all routes and displayed province connections match the pinned content manifest. | Unit + browser map check |
| M3-MAP-02 | A traveller follows the selected route one committed month at a time, changes location only at defined arrival boundaries and cannot arrive at an unknown province. | Integration + property |
| M3-ECON-01 | For every resource transfer, source debit equals destination credit; invalid quantity, missing source or insufficient stock leaves every stock unchanged. | fast-check property + counterexample regression |
| M3-ECON-02 | Production, consumption, loss and escrow entries reconcile to stock deltas in stable order; no command retry, cancel or duplicate event creates stock. | Property + multi-step integration |
| M3-POL-01 | Commands without the required office permission reject with the approved reason and leave state/archive unchanged; the world controller alone does not grant in-world office powers. | Property + command tests |
| M3-POL-02 | Every office has at most one holder; vacancy resolution selects only eligible living candidates and has a deterministic stable tie-break. | Generated candidate-set property + example |
| M3-POL-03 | D09 delegation grants only a subset of the grantor's active permissions, respects expiry/revocation, and cannot be used by an unfocused or deceased delegate. | Generated permission-set property + command tests |
| M3-CON-01 | The contract state machine rejects illegal transitions, records the accepted recipient, and settles reward/escrow at most once under retries. | fast-check state-machine property |
| M3-CON-02 | Travel arrival/resource production on the deadline month is evaluated before expiry; objective success wins that deadline boundary. If the focused actor dies later in the same month, an objective event already produced earlier in the order remains successful. | Exact arrival/deadline/death boundary integration cases |
| M3-CON-03 | Escrow is debited from the named issuer account at contract creation; completion transfers the reserved reward once to the accepted recipient; failure/cancellation returns remaining escrow once to issuer. | Ledger conservation property + counterexample retry/cancel examples |
| M3-DIP-01 | Non-combat agreement creation/expiry follows the approved permissions and duration; M3 does not create war/combat state. | Command/property + no-war invariant |
| M3-DET-01 | Same engine/schema/content/seed/commands yield the same canonical hash, event archive and distribution report across uninterrupted and save/resume runs. | Multi-seed headless report |
| M3-PER-01 | M2→M3 migration from both a stored world and a portable archive reads one consistent validated source, preserves the stored source head/archive byte-identically, copies the entire durable event history beyond the rolling window, sets target `archiveFloorSequence` and `legacyEventsUnavailable` from the validated source, maps deterministic target fields (including new world/controller IDs, revision 0 and empty command log), is idempotent after reopen and rolls back all target records on failure. The portable fixture must contain >1,000 events and remain below the 8 MiB import limit; stored-world migration must also cover a source whose archive exceeds that portable limit. | IndexedDB and portable-archive integration with >1,000 archived events |
| M3-PER-02 | M3 portable export/import validates content, references, checksums and archive events; size refusal remains explicit and source remains intact. | Archive/store integration |
| M3-UI-01 | Map, settlement, contract and office views use typed projections; every disabled role-gated action explains the required role; failed actions do not imply commit. | Component/app tests + production Chromium |
| M3-UI-02 | Browser advance cancellation stops at a committed month boundary, restores controls and durable balances, and resume does not repeat an already committed month. | Production Chromium smoke with a fresh storage partition |
| M3-INT-01 | From a fresh world, travel to a settlement, accept and complete the approved contract, verify resource balances and authority effects, save/reopen, then continue in the same world. | Three-seed integration + director browser playtest |
| M3-OPS-01 | Every parallel task has a named owner, isolated branch/worktree, writable path list, dependency IDs and acceptance evidence; integration diff contains no out-of-scope subsystem edits. | Task ledger + branch/worktree and diff audit |
| M3-PERF-01 | Recompute a clean M2 baseline from the accepted main commit and measure M3 with identical host/runtime/fixture sizes; record latency, memory, state/archive size and distributions. Do not use a dirty or mismatched baseline artifact. | Reproducible paired performance artifacts |
| M3-INT-02 | Run the M2 long-run harness on the approved M3 roster/content for 1,800 months across ten fixed seeds; report births/deaths/succession, contract outcomes, resource totals, archive growth and invariant failures. | Headless multi-seed artifact |

`M3-BASE-01` is a hard prerequisite: resolve the current-source versus accepted-M2 capacity mismatch before the shared M3 contract or event budget is frozen. The director must also approve or reject the M3 focus-bound command change before replacing the M2 teaching command setup. The other rows describe required properties but do not yet define field bounds, rejection codes, event names, fixed starting balances or exact expected values. Do not author those assertions until the shared M3 contract resolves them.

## Property-test requirements

Each confirmed M3 bug fix adds a fast-check property that generates the violated input shape and demonstrates the expected-red case before the fix. Keep a focused regression example for a reported counterexample when it adds useful coverage. At minimum, generated properties cover route graph validity, resource conservation, permission denial without mutation, contract transition legality, escrow single-settlement, office uniqueness and migration idempotency. Tests run at fixed recorded seeds; a failing seed is retained as a regression.

## Regression and browser gate

Required automated gates after implementation: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, `npm run smoke:headless`, and `npm run smoke:browser`. The scoped test table must map every `TESTING.md` row to passed, not applicable with reason, or unverified. Engine/schema/content changes necessarily change world identity and canonical hashes; M3 retains M2 semantic outcomes and updates only version-pinned identity/hash, capacity, and explicitly approved command-authorization expectations. Other M0/M1/M2 assertions are not weakened.

Production-browser playtest begins from the normal app entry point and a fresh storage partition. It records browser/version, tested commit SHA, content/seed, exact actions, expected and actual status text, month/revision changes, resource balances, office holder and screenshots. Independent QA replays the path; director acceptance remains separate from both.

## `TESTING.md` evidence mapping

The M3 gate records every general evidence class separately. An inherited M2 test may satisfy a row only when the M3 changes do not alter that behavior and the M3 regression run is recorded.

| `TESTING.md` class | M3 test-plan mapping | Required status reporting |
|---|---|---|
| Unit | `M3-CORE`, `M3-MAP`, `M3-ECON`, `M3-POL`, `M3-CON`, `M3-DIP` | Pass/fail per named test |
| Integration | `M3-INT-01..02`, `M3-CON-02`, `M3-PER-01..02` | Include month/revision and before/after state evidence |
| Determinism | `M3-DET-01`, M2 deterministic regression | Same hashes and archive event sequences across fixed seeds/save-resume |
| Property tests | `M3-CORE-02..08`, `M3-ECON-01..02`, `M3-POL-01..03`, `M3-CON-01..03`, `M3-PER-01` | fast-check generated inputs, recorded seeds, and retained useful counterexamples; migration properties cover durable-history continuity and idempotency |
| NPC | `M1-ENG-02` (distinct goal/action choices), `M1-ENG-04` (`ALREADY_AT_TARGET`), `M1-TRAVEL-03` (`NO_ROUTE`), `M1-ENG-05..06` (starvation and decision boundaries), new `M3-CORE-05` (deceased-actor exclusion property), and `M3-POL-01` (office-gated order rejection) | Preserve meaningful M1 choices, named reason codes and starvation behavior; add generated M2 death-boundary coverage; assert the approved M3 office-denial reason. No new belief model is claimed. |
| Combat | Not applicable; combat and war resolution remain M4 | Record N/A with this scope reason; no combat pass claim |
| Persistence | `M3-PER-01..02` plus M2 archive recovery regression | Migration/import/export/recovery and source preservation evidence |
| Browser | `M3-UI-01..02`, `M3-INT-01` | Desktop Chromium + keyboard, role-denial, failure-state and time-advance cancellation checks; mobile, non-Chromium, offline-after-caching and screen-reader support are unverified unless separately tested and accepted by the director |
| Performance | `M3-PERF-01` | Host/runtime, fixture sizes, p50/p95, memory and archive size |
| Playability | `M3-INT-01` | Director's manual travel-contract playtest, screenshots and feedback; automated tests do not substitute |
| Long run | `M3-INT-02` | Ten fixed seeds at 1,800 months; report per-seed outcomes and distinguish valid collapse from invariant failure |

An unverified browser gap is not a pass. Any carried gap requires an explicit director acceptance at the M3 boundary.

## Performance and long-run evidence

The report records province, settlement, clan, office, contract and named-character counts; p50/p95 month latency; memory; canonical state size; archive bytes; invariant failures; contract completions/failures; stock totals; leadership changes; and per-seed final hashes. Run multiple fixed seeds. Initial M3 world-size numbers remain unresolved until the director chooses whether to retain the current 32-character bound or approve an evidence-backed increase.

## Coverage notes and unresolved edges

| Shape | Status | Required resolution |
|---|---|---|
| Empty map, one province, no route, one settlement | Invalid M3 content under this proposal | Require exactly eight province nodes and the approved connectedness rule; malformed maps reject before world creation. |
| Equal routes, equal office candidates, simultaneous contract events | Partly resolved | Route tie-break is inherited; office and contract event ordering need explicit stable rules. |
| Zero, minimum, maximum and over-limit resources; overflow | Unresolved | Approve integer bounds and rejection/overflow behavior first. |
| Duplicate, retry, cancel and stale revision | Resolved by M2 command/persistence contract | Assert unchanged state for rejected commands and exactly-once settlement for accepted ones. |
| Deadline month and travel arrival on same month | Resolved proposal | Arrival/production, objective evaluation, then expiry; success wins on the deadline month. |
| Imported M2 saves and changed M3 content | Resolved proposal | Read all validated durable history, including events beyond the state window; preserve source, create deterministic M3 migration batch and conflict on a different source identity. |
| Desktop/mobile, keyboard, reduced motion and 2D/3D map | Unresolved | Keep the existing keyboard baseline; director chooses renderer and any accepted device gaps before the browser matrix is frozen. |

No unresolved edge is silently treated as passed or not applicable. The final M3 test plan replaces this proposal with approved values and exact assertion sources before implementation starts.
