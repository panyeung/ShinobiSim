# M3 test contract proposal

Status: **draft for director review; no implementation tests or runtime behavior are claimed.** This plan implements the selected work order: one shared contract owner, parallel subsystem work on isolated branches after approval, then an integrated travel/contract loop.

## Gate and roles

The director must approve `docs/M3_DESIGN.md` and this test contract before implementation. The contract owner writes expected-red tests before coding. Implementers run self-checks only. An independent reviewer who wrote neither contract tests nor production code reviews the final diff and runs the scoped regression. M2 and earlier tests remain required except where an approved M3 version/schema amendment names a replacement assertion.

No agent may edit a shared schema, event union, command protocol, monthly phase order or migration mapping while subsystem tasks run in parallel. One integrator owns those files after the shared contract is frozen.

## Acceptance matrix

| ID | Contract assertion | Evidence |
|---|---|---|
| M3-CORE-01 | New content is strict, namespaced and canonically sorted; changing province/route/settlement definitions changes the manifest hash and world identity. | Unit + property |
| M3-CORE-02 | The eight-province fixture has unique stable IDs, valid route endpoints and the approved reachability rule; shortest-duration equal ties use the existing stable edge-ID order. | Property + focused path example |
| M3-CORE-03 | State references resolve: each settlement belongs to one province, each clan/office/contract reference exists, and named characters are not double-counted in aggregate population. | Property invariants |
| M3-CORE-04 | Each valid M3 command is revision-checked, authorized and atomic; invalid or stale commands preserve canonical state, RNG and archive bytes. | Property + rejection examples |
| M3-CORE-05 | Across generated deceased-character fixtures, mortality leaves no autonomous decision/activity for the deceased; the same-month death boundary is covered by a retained focused example. | Property + integration regression |
| M3-MAP-01 | Create the approved map fixture from a fixed seed; all routes and displayed province connections match the pinned content manifest. | Unit + browser map check |
| M3-MAP-02 | A traveller follows the selected route one committed month at a time, changes location only at defined arrival boundaries and cannot arrive at an unknown province. | Integration + property |
| M3-ECON-01 | For every resource transfer, source debit equals destination credit; invalid quantity, missing source or insufficient stock leaves every stock unchanged. | fast-check property + counterexample regression |
| M3-ECON-02 | Production, consumption, loss and escrow entries reconcile to stock deltas in stable order; no command retry, cancel or duplicate event creates stock. | Property + multi-step integration |
| M3-POL-01 | Commands without the required office permission reject with the approved reason and leave state/archive unchanged; the world controller alone does not grant in-world office powers. | Property + command tests |
| M3-POL-02 | Every office has at most one holder; vacancy resolution selects only eligible living candidates and has a deterministic stable tie-break. | Generated candidate-set property + example |
| M3-CON-01 | The contract state machine rejects illegal transitions, records the accepted recipient, and settles reward/escrow at most once under retries. | fast-check state-machine property |
| M3-CON-02 | Objective completion and deadline expiry on the boundary month follow the explicitly approved monthly order. | Exact boundary integration cases |
| M3-DIP-01 | Non-combat agreement creation/expiry follows the approved permissions and duration; M3 does not create war/combat state. | Command/property + no-war invariant |
| M3-DET-01 | Same engine/schema/content/seed/commands yield the same canonical hash, event archive and distribution report across uninterrupted and save/resume runs. | Multi-seed headless report |
| M3-PER-01 | M2→M3 migration preserves the source head/archive byte-identically, maps deterministic target fields, is idempotent after reopen and rolls back all target records on failure. | IndexedDB integration |
| M3-PER-02 | M3 portable export/import validates content, references, checksums and archive events; size refusal remains explicit and source remains intact. | Archive/store integration |
| M3-UI-01 | Map, settlement, contract and office views use typed projections; every disabled role-gated action explains the required role; failed actions do not imply commit. | Component/app tests + production Chromium |
| M3-INT-01 | From a fresh world, travel to a settlement, accept and complete the approved contract, verify resource balances and authority effects, save/reopen, then continue in the same world. | Three-seed integration + director browser playtest |
| M3-PERF-01 | Record baseline latency, memory, state/archive size and exact fixture counts on the declared host; compare with M2 baseline and report distributions. | Reproducible performance artifact |
| M3-INT-02 | Run the M2 long-run harness on the approved M3 roster/content for 1,800 months across ten fixed seeds; report births/deaths/succession, contract outcomes, resource totals, archive growth and invariant failures. | Headless multi-seed artifact |

The rows above describe required properties but do not yet define field bounds, rejection codes, event names, fixed starting balances or exact expected values. Do not author those assertions until the shared M3 contract resolves them.

## Property-test requirements

Each confirmed M3 bug fix adds a fast-check property that generates the violated input shape and demonstrates the expected-red case before the fix. Keep a focused regression example for a reported counterexample when it adds useful coverage. At minimum, generated properties cover route graph validity, resource conservation, permission denial without mutation, contract transition legality, escrow single-settlement, office uniqueness and migration idempotency. Tests run at fixed recorded seeds; a failing seed is retained as a regression.

## Regression and browser gate

Required automated gates after implementation: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, `npm run smoke:headless`, and `npm run smoke:browser`. The scoped test table must map every `TESTING.md` row to passed, not applicable with reason, or unverified. M3 test additions must not weaken M0/M1/M2 assertions unless an approved M3 contract explicitly amends them.

Production-browser playtest begins from the normal app entry point and a fresh storage partition. It records browser/version, tested commit SHA, content/seed, exact actions, expected and actual status text, month/revision changes, resource balances, office holder and screenshots. Independent QA replays the path; director acceptance remains separate from both.

## `TESTING.md` evidence mapping

The M3 gate records every general evidence class separately. An inherited M2 test may satisfy a row only when the M3 changes do not alter that behavior and the M3 regression run is recorded.

| `TESTING.md` class | M3 test-plan mapping | Required status reporting |
|---|---|---|
| Unit | `M3-CORE`, `M3-MAP`, `M3-ECON`, `M3-POL`, `M3-CON`, `M3-DIP` | Pass/fail per named test |
| Integration | `M3-INT-01..02`, `M3-CON-02`, `M3-PER-01..02` | Include month/revision and before/after state evidence |
| Determinism | `M3-DET-01`, M2 deterministic regression | Same hashes and archive event sequences across fixed seeds/save-resume |
| Property tests | `M3-CORE-02..04`, `M3-ECON-01..02`, `M3-POL-01..02`, `M3-CON-01`, `M3-PER-01` | fast-check generated inputs, recorded seeds, and retained useful counterexamples |
| NPC | `M1-ENG-02` (distinct goal/action choices), `M1-ENG-04` (`ALREADY_AT_TARGET`), `M1-TRAVEL-03` (`NO_ROUTE`), `M1-ENG-05..06` (starvation and decision boundaries), new `M3-CORE-05` (deceased-actor exclusion property), and `M3-POL-01` (office-gated order rejection) | Preserve meaningful M1 choices, named reason codes and starvation behavior; add generated M2 death-boundary coverage; assert the approved M3 office-denial reason. No new belief model is claimed. |
| Combat | Not applicable; combat and war resolution remain M4 | Record N/A with this scope reason; no combat pass claim |
| Persistence | `M3-PER-01..02` plus M2 archive recovery regression | Migration/import/export/recovery and source preservation evidence |
| Browser | `M3-UI-01`, `M3-INT-01` | Desktop Chromium + keyboard and failure-state checks; mobile, non-Chromium, offline-after-caching and screen-reader support are unverified unless separately tested and accepted by the director |
| Performance | `M3-PERF-01` | Host/runtime, fixture sizes, p50/p95, memory and archive size |
| Playability | `M3-INT-01` | Director's manual travel-contract playtest, screenshots and feedback; automated tests do not substitute |
| Long run | `M3-INT-02` | Ten fixed seeds at 1,800 months; report per-seed outcomes and distinguish valid collapse from invariant failure |

An unverified browser gap is not a pass. Any carried gap requires an explicit director acceptance at the M3 boundary.

## Performance and long-run evidence

The report records province, settlement, clan, office, contract and named-character counts; p50/p95 month latency; memory; canonical state size; archive bytes; invariant failures; contract completions/failures; stock totals; leadership changes; and per-seed final hashes. Run multiple fixed seeds. Initial M3 world-size numbers remain unresolved until the director chooses whether to retain the current 32-character bound or approve an evidence-backed increase.

## Coverage notes and unresolved edges

| Shape | Status | Required resolution |
|---|---|---|
| Empty map, one province, no route, one settlement | Unresolved beyond the fixed eight-province authored fixture | Define whether these are valid runtime worlds or invalid content, then write corresponding tests. |
| Equal routes, equal office candidates, simultaneous contract events | Partly resolved | Route tie-break is inherited; office and contract event ordering need explicit stable rules. |
| Zero, minimum, maximum and over-limit resources; overflow | Unresolved | Approve integer bounds and rejection/overflow behavior first. |
| Duplicate, retry, cancel and stale revision | Resolved by M2 command/persistence contract | Assert unchanged state for rejected commands and exactly-once settlement for accepted ones. |
| Deadline month and travel arrival on same month | Unresolved | The M3 monthly phase order must select whether arrival satisfies before expiry. |
| Imported M2 saves and changed M3 content | Resolved proposal | Test direct versioned migration, stable source and conflict behavior; exact target bootstrap remains unresolved. |
| Desktop/mobile, keyboard, reduced motion and 2D/3D map | Unresolved | Keep the existing keyboard baseline; director chooses renderer and any accepted device gaps before the browser matrix is frozen. |

No unresolved edge is silently treated as passed or not applicable. The final M3 test plan replaces this proposal with approved values and exact assertion sources before implementation starts.
