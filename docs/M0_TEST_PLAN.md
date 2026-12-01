# M0 test plan

**Owner:** Codex (test design and independent QA)

**Implementer:** OpenCode2
**Scope:** M0 Technical Foundation only. This plan is written after the first M0 implementation and correction passes; those earlier edits did not follow this tests-first sequence. It governs remaining M0 changes and regression coverage. Do not treat an already-green test as proof it was red before its implementation.

## Acceptance sources

- `DECISIONS.md`: D03 monthly ticks, D24 hybrid generation, D26 local-first browser architecture, D27 persistent worlds and portable archives, D29 small complete MVP, D30 stage-gated workflow, D31 independent QA.
- `ROADMAP.md`: M0 deliverables and three gates: deterministic same-seed hash, atomic save recovery, headless and browser smoke.
- `ARCHITECTURE.md`: typed command/query boundary, one authoritative writer, duplicate-command idempotency, deterministic engine, atomic tick, explicit failure handling.
- `PERSISTENCE.md`: validated atomic writes, recovery checkpoint, portable archives, storage eviction disclosure, save/export/import scope.
- `TESTING.md`: unit, integration, determinism, persistence and browser evidence; record environment, exact commands, seeds and limitations.
- `SIMULATION_RULES.md`: monthly tick, invariants, attributable state changes.

Approved design decisions remain authoritative. Numeric examples and proposed targets remain provisional. The M0 UI is diagnostic, not M1 gameplay.

## Test cases

The test names below are proposed identifiers. Keep tests focused, deterministic, and independent. For each newly implemented behavior, first add its tests, run them, and record the expected red failure before changing production code. Existing behavior may make a new test pass immediately; label that as existing coverage, not a red/green demonstration.

### A. Deterministic core

| ID | Proposed test | Setup and expected result | Source |
|---|---|---|---|
| CORE-01 | `same seed and same command sequence produce the same canonical hash` | Create two worlds from the same seed; apply the same command IDs, actors, revisions and payloads; final hashes match. | ROADMAP M0; ARCHITECTURE Determinism |
| CORE-02 | `fresh diagnostic sessions with different clocks produce the same hash` | Run the same seeded UI flow with different injected clocks; generated command IDs and final world hashes match. | ROADMAP M0; ARCHITECTURE Determinism |
| CORE-03 | `different seed changes the generated world identity` | Same engine/content version with two seeds; world and controller IDs differ. | DECISIONS D24; DATA_SCHEMA World |
| CORE-04 | `world and controller identity must match seed and content inputs` | Mutate either identity in an otherwise valid state/archive and recompute its checksum; invariant/import validation rejects it. | DECISIONS D24; DATA_SCHEMA; import validation boundary |
| CORE-05 | `seeded RNG matches versioned vectors` | Verify checked-in vectors for the named algorithm/version. | ARCHITECTURE Determinism |
| CORE-06 | `RNG snapshot and resume matches uninterrupted draws` | Snapshot after N draws; resumed stream produces the exact remaining sequence. | ARCHITECTURE Determinism; PERSISTENCE archive |
| CORE-07 | `RNG subsystem streams do not perturb each other` | Draw from stream A, then compare stream B with B-only baseline. | ARCHITECTURE Determinism |
| CORE-08 | `clock maps epoch and month boundaries correctly` | Check first month, year transition, maximum supported month and one step beyond. Overflow rejects without mutation. | ROADMAP M0 clock; ARCHITECTURE failure handling |
| CORE-09 | `canonical JSON sorts object keys but preserves array order` | Reordered object keys hash equally; reordered arrays hash differently. | ARCHITECTURE Determinism |
| CORE-10 | `canonical JSON rejects unsupported or non-finite state` | `undefined`, cycles, `NaN`, and infinities fail explicitly; no partial hash is returned. | ARCHITECTURE Determinism; TESTING invariants |
| CORE-11 | `stable IDs are deterministic and validate at boundaries` | Same identity inputs yield the same ID; invalid syntax/range is rejected; runtime IDs are not silently reused. | DATA_SCHEMA stable IDs; SIMULATION_RULES invariants |
| CORE-12 | `content registry rejects duplicate or malformed IDs and freezes definitions` | Duplicate/non-namespaced pack entries reject; valid definitions cannot be mutated after registration; registry hash is stable. | ARCHITECTURE content registry |
| CORE-13 `[judgment]` | `command history retention is bounded and recent retries stay idempotent` | Advance past the configured retention cap; retained command IDs dedupe; state size/history cap stays bounded; an evicted stale retry cannot mutate current state. The exact cap is provisional and the test must not lock it to 1000. | TESTING long-run/invariants; M0 implementation limit |

### B. Command, query, and tick contracts

| ID | Proposed test | Setup and expected result | Source |
|---|---|---|---|
| ENG-01 | `one accepted month commits one revision and one ordered event` | Valid command advances clock/tick/revision/event sequence exactly once; input state remains unchanged. | ROADMAP M0; ARCHITECTURE Engine contract |
| ENG-02 | `invalid command is rejected without mutation` | Malformed envelope, month count at 0/above maximum, invalid actor or policy; original state hash and reference remain unchanged. | ARCHITECTURE command validation |
| ENG-03 | `stale revision and unauthorized actor are rejected without mutation` | Submit stale expected revision and non-controller actor separately; both reject and preserve state. | ARCHITECTURE Engine contract |
| ENG-04 | `duplicate command ID with identical fingerprint is idempotent` | Retry accepted command; revision/hash/events do not change. | ARCHITECTURE Engine contract |
| ENG-05 | `reusing a command ID with a different payload is rejected` | Same ID, changed months/payload; reject without state mutation. | ARCHITECTURE Engine contract |
| ENG-06 | `failed multi-month core command rolls back atomically` | Force calendar overflow partway through a core transaction; returned state/hash remain the pre-command state. | ARCHITECTURE failure handling; TESTING atomicity |
| ENG-07 | `event retention cap and dropped counter remain consistent` | Advance beyond event cap; retained events stay ordered, count stays capped, dropped/sequence counters are exact. | SIMULATION_RULES invariants |
| ENG-08 | `queries return immutable projections and snapshots` | Query summary/events/snapshot; results match source state and nested returned values cannot mutate authoritative state. | ARCHITECTURE queries |
| ENG-09 | `world invariants reject inconsistent counters and references` | Break tick/revision/event accounting, duplicate IDs, invalid references and content hash; invariant checker identifies the violation. | SIMULATION_RULES invariants; TESTING property tests |

### C. Worker protocol and cancellation

| ID | Proposed test | Setup and expected result | Source |
|---|---|---|---|
| WRK-01 | `worker initializes a new world and reports calendar and revision` | Send valid new-world message; receive one ready response with deterministic identity and initial values. | ROADMAP M0 worker; ARCHITECTURE worker contract |
| WRK-02 | `worker rejects malformed messages, queries, and loaded states` | Invalid protocol shape, query, or state yields a correlated explicit fault/result; no world mutation. | ARCHITECTURE failure handling |
| WRK-03 | `worker rejects a second concurrent command as busy` | Start a multi-month command, submit a second command during yield; second settles BUSY and first continues unchanged. | ARCHITECTURE one writer |
| WRK-04 | `worker rejects world initialization during an active advance` | Interleave init after progress; receive BUSY fault; original world remains authoritative and finishes/cancels normally. | ARCHITECTURE one authoritative writer |
| WRK-05 | `worker progress is monotonic and matches committed revisions` | Advance N months; progress is ordered 1..N, each is one committed month/revision, final result agrees. | ROADMAP M0 worker; ARCHITECTURE worker contract |
| WRK-06 | `cancellation preserves exactly the completed month prefix` | Cancel after a selected progress count; final status reports exact completed/requested months and state contains no later tick. | ARCHITECTURE safe cancellation; TESTING browser time cancellation |
| WRK-07 | `cancel before first boundary commits no month` | Queue cancellation before the first month starts; result reports 0 completed and unchanged state. Cancellation is effective at the next safe boundary, so no month is committed if cancellation is already pending before the first tick. | ARCHITECTURE cancellation; safe transaction boundaries |
| WRK-08 | `mid-advance failure settles the outer command promise` | Set clock near maximum and request enough months to fail after committed months; result uses the outer ID, reports completed/requested counts, settles once, and UI is no longer busy. | ARCHITECTURE worker contract; failure handling |
| WRK-09 | `retry after partial failure never reapplies committed months` | Retry the failed outer command; state hash/tick count do not advance again; response is deterministic and non-hanging. | ARCHITECTURE idempotency |
| WRK-10 | `loading another world clears world-scoped dedupe and cancellation state` | Reuse an outer command ID on a second loaded world; command applies to the second world, with no stale cancel/dedupe residue. | ARCHITECTURE one writer; DATA_SCHEMA World |
| WRK-11 | `worker error rejects every pending init, command, and query` | Trigger `error` and `messageerror` separately while each request kind is pending; every promise rejects, maps clear, active ID clears. | ARCHITECTURE explicit errors |

### D. Persistence and archive boundaries

| ID | Proposed test | Setup and expected result | Source |
|---|---|---|---|
| PER-01 | `valid archive round-trips state and checksum` | Serialize/import a valid state; schema, version, content hash, identity, invariants and canonical checksum match. | ROADMAP M0 persistence; PERSISTENCE archive |
| PER-02 | `archive rejects malformed JSON, format, version, engine, content, and checksum` | Mutate one envelope or state property at a time; each fails with the corresponding explicit import error. | PERSISTENCE import validation |
| PER-03 | `archive size boundary is measured in encoded bytes` | Exact configured byte maximum is accepted if otherwise valid; one byte over rejects; multibyte text proves byte count, not code-unit count. | PERSISTENCE size/decompression limits |
| PER-04 | `oversized browser file is rejected before reading` | Supply file size over max whose `text()` spy would fail if called; return bounded error and never read the body. | PERSISTENCE import limits |
| PER-05 | `invalid import leaves active world and stored head unchanged` | Try invalid/corrupt archive while another world is active and saved; hash and saved head remain unchanged. | PERSISTENCE import isolation |
| PER-06 | `save and load preserve canonical state` | Save, close/reopen store, load; world ID, revision and hash match. | ROADMAP M0 save/load |
| PER-07 | `identical save is idempotent` | Save same state twice; no duplicate checkpoint/world records. | PERSISTENCE commit protocol |
| PER-08 | `failed write leaves previous head intact` | Abort/fail transaction during checkpoint/head update; reopen store and verify previous valid head and checkpoint state remain recoverable. | ROADMAP M0 atomic save recovery; PERSISTENCE commit protocol |
| PER-09 | `corrupt head recovery quarantines and reinstalls the checkpoint as head` | Corrupt current head; load recovers expected checkpoint, stores corrupt record in quarantine, restores a valid head atomically, and `listWorlds` plus next load show recovered world. | PERSISTENCE recovery without overwriting damaged source |
| PER-10 | `corrupt head without checkpoint remains available for diagnosis` | Corrupt only head; result is corrupt, record is not silently deleted/replaced. | PERSISTENCE explicit recovery |
| PER-11 | `stale concurrent save is rejected instead of overwriting a newer head` | Two store clients read same revision; first saves; second attempts based on old expected revision and gets SAVE_CONFLICT; first state remains head. | ARCHITECTURE one writer; PERSISTENCE commit protocol |
| PER-12 | `persistent storage request is best-effort and failure-safe` | Exercise API unavailable, resolves true, resolves false, and rejects; save result is unaffected and status reports only what is known. | PERSISTENCE browser eviction guidance |
| PER-13 | `worker persists each month before reporting progress` | Inject a save store and start a multi-month advance. For every progress message, the durable head already has that revision/hash. Stop the worker after progress N and reopen storage; revision N is loadable. If persistence fails, no later month is processed and the last successfully persisted state remains recoverable. | PERSISTENCE autosave at committed boundaries; ARCHITECTURE atomic commits |
| PER-14 | `portable import does not overwrite unrelated world IDs` | Import archive for another world; existing worlds remain unchanged and both can be listed/loaded. | D27 portable archives; PERSISTENCE isolated import |

### E. Diagnostic app and production-browser smoke

| ID | Proposed test | Setup and expected result | Source |
|---|---|---|---|
| UI-01 | `empty seed and invalid month counts are rejected accessibly` | Empty/whitespace seed and months below/above/non-integer range show readable status; no worker mutation. Test the configured boundary, not a locked balance rule; numeric limits remain provisional. | GAME_DESIGN core loop; UI_UX adaptive interface; input validation |
| UI-02 | `advance requires a created or loaded world` | Advance before initialization; explanatory status and no command sent. | Diagnostic surface contract |
| UI-03 `[backstop]` | `keyboard can create and advance without pointer input` | Tab through controls, activate buttons with keyboard, verify Ctrl+Enter behavior; focus remains visible. Automated coverage is a backstop; it does not replace manual keyboard acceptance. | TESTING browser keyboard; UI accessibility |
| UI-04 | `busy state disables conflicting controls and cancellation is available` | Start long advance; verify disabled actions, progress/status, cancel enabled, cancellation result clears busy state. | ARCHITECTURE cancellation; TESTING browser |
| UI-05 | `manual save, export, import, reload and load preserve the same hash` | Use production `dist/` in installed browser; perform complete flow and verify hash after each restoration. | ROADMAP M0 browser smoke; PERSISTENCE portable archives |
| UI-06 | `production preview has no uncaught page or console errors` | Run `vite preview` against built `dist`; create/advance/import flow; zero page and console errors. | ROADMAP M0 runnable browser build |
| UI-07 | `browser smoke does not download a browser or depend on network access` | Use only configured installed Chrome/Edge executable and localhost; absent browser produces clear nonzero failure. | AGENTS no services; local-first D26 |
| UI-08 | `malformed and oversized import reports an error without replacing world` | Test invalid JSON, wrong version, bad checksum, and over-limit File; active hash unchanged. | PERSISTENCE import isolation |
| UI-09 | `second tab cannot write while the first tab owns the timeline` | Keep the first tab open on a saved world; load that same world in a second tab; the second tab must be visibly read-only or locked and must not advance or save. | ARCHITECTURE one authoritative writer |
| UI-10 | `persistent-storage status does not promise immunity from eviction` | When the browser grants persistent storage, report the grant but disclose that eviction remains possible. | PERSISTENCE browser storage |
| UI-11 | `releasing a world lock allows another tab to acquire it` | Two lock clients contend for one world; the first acquires, the second is denied, then after release or world switch the second acquires. | ARCHITECTURE one authoritative writer |
| UI-12 | `missing Web Locks support leaves the production tab read-only` | Remove `navigator.locks` before page startup; load a saved timeline and verify a clear unavailable-lock notice and disabled writes. | ARCHITECTURE one authoritative writer; TESTING browser |

### F. Headless, package, and CI gates

| ID | Proposed test | Setup and expected result | Source |
|---|---|---|---|
| CI-01 | `clean npm ci reproduces locked dependency tree` | From clean package cache state supported by CI, `npm ci` succeeds from lockfile without lockfile mutation. | AGENTS reproducible commands |
| CI-02 | `typecheck lint test build headless smoke all fail closed` | Each exact CI command exits nonzero on an injected failing fixture; no piped/truncated output masks failure. | TESTING release gate |
| CI-03 | `headless smoke reports seed hash and recovery outcome` | Fixed seed emits stable hash plus archive/save/load/recovery results; corruption/invariant fault produces nonzero. | ROADMAP M0 gate; TESTING evidence |
| CI-04 | `production browser smoke runs the built artifact` | CI builds first, then serves `dist/` with Vite preview; verify production URLs/assets, not Vite dev server. | TESTING browser; OpenCode2 review finding |

## Explicit M0 gaps and exclusions

These are not passing tests or hidden requirements. Keep them disclosed in `docs/M0.md` and `TESTING.md` until implemented in an authorized stage:

- There is no replayable command journal or migration; timeline branching is outside M0. Expected-revision save conflict checks must prevent silent head overwrite.
- Browser storage persistence is requested best-effort only; browser eviction remains possible.
- Keyboard smoke covers named controls; offline/PWA, mobile, cross-browser equivalence, long-run simulation distributions, and performance benchmarks are outside the verified M0 gate.
- Command-log retention is bounded; idempotent lookup is only guaranteed for retained IDs. Stale revisions must still never mutate state.

If any item above is considered an M0 release blocker by `PERSISTENCE.md` or the director, stop and resolve its acceptance scope before implementation. Do not silently claim deferred behavior as implemented. `[judgment]` marks a provisional engineering limit that must not be presented as a binding design choice; `[backstop]` marks a test that still needs human acceptance evidence.

## Required execution order

1. Codex reviews this plan against the source documents and approves the test inventory.
2. OpenCode2 adds only missing tests/fixtures, without production edits.
3. OpenCode2 runs focused tests and records expected red failures for each absent behavior. Existing green cases are labeled pre-existing coverage.
4. After the red evidence is reviewed, OpenCode2 implements the smallest code changes, one behavior at a time.
5. OpenCode2 runs full local checks and production browser smoke.
6. Codex independently reviews the resulting diff and reruns all acceptance commands.
7. Report residual gaps and obtain director M0 acceptance before beginning M1.

## Final disposition

The director accepted M0 on 2026-11-28. The accepted implementation is merged
into `main` at `cb68838`; the evidence and remaining limitations are recorded in
`docs/M0.md`.

## Retrospective bug-regression properties

These properties were added after the historical fixes, so their current green
results are regression coverage, not a claim that each property was observed
red before the original implementation. The focused example tests remain as
readable counterexamples. Every M0 correction-pass behavior with meaningful
generated inputs is mapped here:

| Historical correction | Property regression |
|---|---|
| UI command IDs included wall-clock time and broke same-actions determinism | `tests/app/diagnosticApp.test.ts` — `M0-PROP-01`, generated seeds, month counts and distinct clocks produce identical IDs and hashes |
| Progress could be reported before durable save; later save failure could leave the worker ahead of storage | `tests/app/diagnosticApp.test.ts` — `M0-PROP-02`, generated failing month stops progress and restores the matching durable revision |
| Stale tab could overwrite a newer save | `tests/persistence/store.test.ts` — `M0-PROP-03`, generated revision advances preserve the newest head and reject stale writes |
| Checkpoint recovery could leave the world unlisted or unloadable | `tests/persistence/store.test.ts` — `M0-PROP-04`, generated damaged-head revisions reinstall and reload the prior checkpoint |
| Checksum-valid archives could claim unrelated world/controller IDs | `tests/persistence/archive.test.ts` — `M0-PROP-05`, generated syntactically valid identity substitutions are rejected |
| Fractional month inputs were truncated and accepted as whole months | `tests/app/diagnosticApp.test.ts` — `M0-PROP-11`, generated fractional values are rejected without command dispatch or revision change |
| Oversized imports could be read before the byte limit was enforced | `tests/app/diagnosticApp.test.ts` — `M0-PROP-12`, generated sizes above the maximum never invoke `text()` |
| Cancellation could commit/report the wrong month prefix or honor a queued cancel late | `tests/workers/service.test.ts` — `M0-PROP-06` generated safe prefixes and `M0-PROP-10` generated pre-first-boundary cancellation |
| Command history could grow without bound or allow an evicted stale retry to mutate state | `tests/integration/engine.test.ts` — `M0-PROP-07` generated seeds and overflow lengths preserve only the configured suffix; recent duplicates remain idempotent |
| Worker retries could reapply months; world-scoped dedupe/cancel state could leak across load | `tests/workers/service.test.ts` — `M0-PROP-08` and `M0-PROP-09` cover generated repeated IDs and world switches |

The production-preview/browser-smoke correction and Windows npm-spawn/timeout
test-harness corrections are not simulation properties: they are validated by
the executable smoke and platform-aware harness tests in `tools/` and
`tests/performance/` respectively.

## Coverage inventory

The plan contains **63 cases**: 13 deterministic core, 9 command/query/tick, 11 worker, 14 persistence/archive, 12 UI/browser, and 4 headless/CI. The plan is designed from cited requirements; numeric performance limits and offline guarantees remain unresolved/deferred rather than invented.
