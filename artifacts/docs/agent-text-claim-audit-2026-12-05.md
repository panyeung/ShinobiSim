# Agent-facing claim audit — 22 design/plan documents

Read-only audit. No file in the repository was modified, and no test, build, or lint command was run.

- Repository: `D:\WebProject\Shinobi Sim\Shinobi_Chronicles_v1.0`
- Branch / HEAD: `feature/m4-combat` / `6002b2c`
- Working tree at audit time: 6 modified files, 1 untracked directory (details in §2).

## 1. Classification key

Each row is one claim cluster (one sentence or one tight group of sentences / table block). Line ranges are 1-based and inclusive. Where a range covers a table, the whole table is the claim cluster; individual rows are not repeated because they share one normative purpose.

| Class | Meaning | Required action |
|---|---|---|
| 1 | Restates code, type, schema, test, CI, or historical run behavior that the repository already contains | Delete from agent-facing documents; keep at most a link to the authoritative file/artifact |
| 2 | Enforceable by code, compiler, lint, test, or CI | Name the exact check; remove the prose unless it records a decision the check cannot express |
| 3 | Irreducible judgment, authority, or process policy | Retain only if concise; one canonical location |
| 4 | Product / design / specification contract fact, not an agent instruction | Keep as specification, not as an instruction to agents; move gameplay rules out of execution docs |

Rule applied: a claim is class 2 when a named check in this repository already fails if the claim is violated. It is class 1 when the claim merely narrates that check or a past run. It is class 4 when the claim defines required game behavior that is not yet fully executable. It is class 3 when the claim allocates authority or records a judgment that no check can decide.

Claims that mix classes are split into sub-rows (e.g. a status sentence plus the rule sentence that follows it).

## 2. Current dirty edits (preserved, not modified by this audit)

`git diff --stat`: 6 files, 15 insertions, 15 deletions.

| File | Line | Uncommitted change |
|---|---:|---|
| `COMBAT_DESIGN.md` | 142 | Replaces "shared schema/command/event/permission/budget/migration contract still requires a freeze review" with "OpenCode2 independently reviewed and passed the shared contract on 2026-12-05"; also changes "independent QA" to "independent code QA" |
| `docs/M2_DESIGN.md` | 155 | "M3 awaits authorization" → "At this historical M2 handoff M3 awaited authorization; M3 was later authorized and accepted" |
| `docs/M2_TEST_PLAN.md` | 118 | Same historical-acceptance rewording |
| `docs/M3_DESIGN.md` | 356, 369 | "director acceptance remains separate / open" → "director acceptance is recorded in M3_TEST_PLAN; follow-up does not reopen acceptance" |
| `docs/M3_SOURCE_AUDIT.md` | 96 | "producer wiring/migration/app behavior still unverified" → "audit snapshot does not supersede the later M3 acceptance and integrated evidence" |
| `docs/M3_TEST_PLAN.md` | 3, 7, 17, 27, 87, 97, 117, 121, 146 | Status/acceptance wording from "director acceptance open" to "director acceptance recorded"; adds "pre-acceptance checkpoint" framing to evidence |

Untracked: `manual test/automated-rerun-chrome158/` containing `01-created.png`, `02-first-advance.png`, `03-settled.png`, `04-reopened.png`.

Consequence: the committed documents still say M3 acceptance is open and the M4 contract freeze review is pending; the working tree says both are complete. Any agent that reads the committed tree gets the stale status. The dirty edits themselves are internally consistent and should be committed or reverted as one decision, not merged piecemeal.

## 3. Cross-document findings

### 3.1 Byte-identical duplicate

`MASTER_DESIGN.md` and `Shinobi_Chronicles_Master_Design_v1.0.md` are byte-identical: MD5 `089359e7b23989e76554c4c5e7f2768f`, 425 lines, 44,289 bytes each. Both are audited below as one content unit; the duplicate file should be deleted or replaced by a pointer. No other full-file duplicate exists among the 22.

### 3.2 Verbatim duplication of agent instructions

`MASTER_DESIGN.md:348-364` (the "Standing development instructions — proposed for director activation" section, including Roles, Execution loop, Authority, Git and documentation, Handoff) is reproduced nearly verbatim in the repository-root `AGENTS.md` that the harness loads. The two copies will drift. One must be canonical; the master-design copy should become a one-line pointer, or the `AGENTS.md` copy should cite it. The section is class 3 either way.

### 3.3 Stale status claims (committed text)

| Claim | Contradicts |
|---|---|
| `OPEN_QUESTIONS.md:41`: combat contract "await shared-contract freeze review and implementation evidence" | `COMBAT_DESIGN.md:142` (dirty) and `OPEN_QUESTIONS.md:174`: frozen after OpenCode2 review on 2026-12-05 |
| `docs/M4_TEST_PLAN.md:66`: "当前没有 M4 实现或运行证据" ("currently no M4 implementation or run evidence") | `docs/M4_TEST_PLAN.md:3` (same file: "M4 events, schema-6 state, budget, health and pure combat resolver already have staged implementation and targeted tests"); repo has `src/simulation/{combat,health}`, `core/m4*.ts`, and 5 `m4*.test.ts` files |
| `artifacts/m3/map/WP-M3-MAP-01-report.md:6`: "Real browser/WebGL2 validation remains open" | `docs/M3_TEST_PLAN.md:119,125`: automated Chrome 158 WebGL2 run passed |
| `artifacts/m3/map/WP-M3-MAP-01-report.md:144`: "The app does not import `mapRenderer.ts` yet" | `docs/M3_TEST_PLAN.md:119`: M3 view mounts the Three.js map |
| `docs/M3_DESIGN.md:1,3` title/status "design proposal" and `DATA_SCHEMA.md:40` "M3 conceptual additions (draft)" | `docs/M3_TEST_PLAN.md:3`: M3 implementation integrated and director-accepted |
| `docs/M3_DESIGN.md:352` "Shared-contract freeze work remaining" table still phrased as pending | Contract frozen 2026-12-03 and accepted |
| `docs/M3_SOURCE_AUDIT.md:92,96`: emitter/archive integration "remain unverified", "still unverified" | `docs/M3_TEST_PLAN.md:119-127`: integrated engine/store/browser evidence recorded |
| `MASTER_DESIGN.md:417`: "No implementation, repository inspection, dependency verification or benchmark was performed for this documentation package" | Whole repository has M0–M3 implementations; the sentence is true only of the v1.0 package snapshot |
| `MASTER_DESIGN.md:408`: combat "implementation pending" | Consistent with M4 module-only state, but conflicts with the same file's global "no implementation" sentence |
| `docs/M1_TEST_PLAN.md:107`: 164 tests; `docs/M2_TEST_PLAN.md:198`: 33 files/274 tests; `docs/M3_TEST_PLAN.md:121`: 38 files/408 tests; `:123`: 50/518; `:125`: 56/626; `docs/M0_TEST_PLAN.md:171`: 63 cases; `artifacts/.../WP-M3-MAP-01-report.md:124`: 40 files/441 tests | Current tree has 64 `*.test.ts` files (`git ls-files`). Each figure was true at its named commit, but several are written in current tense; they must carry the commit explicitly or move to an artifact |
| `docs/DEPENDENCIES.md` (whole file) titled "M0 dependency baseline" | Current `package.json` includes `three@0.187.0`, `@types/three`, `fast-check@4.11.0`, `@types/node`; the table omits them (later sections discuss fast-check and Three.js but the baseline table is incomplete) |
| `docs/superpowers/plans/2026-11-28-m1-character-simulation.md`: every task checkbox `- [ ]` unchecked, while line 3 says "Completed" | Completed-and-accepted M1 |
| `docs/superpowers/plans/2026-12-03-m3-integration.md`: every task checkbox unchecked, while integration completed at `6956636` and accepted | M3 acceptance recorded in `M3_TEST_PLAN.md` |
| `docs/M1_TEST_PLAN.md:10`: "Codex owns the cases and expected cases and expected results" | Duplicated words; wording defect only |

### 3.4 Unverified assertions (no executable backing found)

- All M4 archive/portable/migration claims (`COMBAT_DESIGN.md:84-109`, `DATA_SCHEMA.md:253-303`, `docs/M4_TEST_PLAN.md:29-31`): `src/persistence/` contains no `m4Archive.ts`, `m4Migration.ts`, or `m4Store.ts`; `src/simulation/core/engine.ts` contains zero `m4`/`M4` references; `src/workers/` and `src/app/` contain no M4 code. The M4 plan's own module table (`docs/superpowers/plans/2026-12-05-m4-combat.md:33-43`) names these files as future work.
- M4 UI claims (`docs/M4_TEST_PLAN.md:32`): no combat UI exists in `src/app/`.
- M4 budget claims are arithmetic-only: `tests/unit/m4Budget.test.ts` exists, but the docs' own caveat (`COMBAT_DESIGN.md:127,138`) says actual producer combinations are unproven. Treat `1169`, `1174`, `1152`, and `1200` as guard arithmetic, never as a demonstrated reachable state.
- `docs/M3_TEST_PLAN.md:17-27` embeds session IDs, task IDs and commit SHAs for each work package. These are historical provenance, not enforceable acceptance; they rot and are not reproducible from the doc alone.
- `docs/M4_TEST_PLAN.md:29` says "冻结前先在 DATA_SCHEMA.md 定义..." ("before freezing, first define..."), but the same document's line 3 says the contract is already frozen. The task ordering inside the acceptance item is stale relative to the status.
- `manual test/README.md:15,17,65` states the browser runs were automated, with no human/director GUI session; `docs/M3_TEST_PLAN.md:3` says the director accepted M3 "after integration and Chrome playtest". Both can be true (director accepted the automated evidence), but the acceptance record does not name which evidence the director reviewed. This is a provenance gap, not a proven contradiction.

### 3.5 Duplication that should collapse

- Status/acceptance paragraphs: `COMBAT_DESIGN.md:3,142`, `OPEN_QUESTIONS.md:170-174`, `docs/M4_TEST_PLAN.md:3`, `CHANGELOG.md` M4 entry all restate the same authorization/freeze state.
- M3 budget numbers (960/1000/322/77/240/315/64/48) appear in `OPEN_QUESTIONS.md:92-115`, `docs/M3_DESIGN.md:153-272`, `docs/M3_TEST_PLAN.md:34,43,52`, `DATA_SCHEMA.md` (M3 sections), and `docs/M3_SOURCE_AUDIT.md:63-76`. The test is the enforcement; the prose multiply restates it.
- M2 rules and caps appear in `docs/M2_DESIGN.md`, `DATA_SCHEMA.md:82-132`, `docs/M2_TEST_PLAN.md:35-80`, `OPEN_QUESTIONS.md:20-50`.
- The bug-fix property-test rule appears in `AGENTS.md`, `docs/M3_TEST_PLAN.md:89-91`, `docs/M4_TEST_PLAN.md:13-28`, and both superpowers plans. It is one class 3 rule and needs one home.
- `MASTER_DESIGN.md`'s design sections are a lossy copy of `GAME_DESIGN.md`/`ARCHITECTURE.md`/`DATA_SCHEMA.md`; the file itself says specialized documents refine it (`:7`).

### 3.6 Verified facts used below

- `src/simulation/core/types.ts`: `SCHEMA_VERSION = 4`, `ENGINE_VERSION = '0.4.0'`, `M3_SCHEMA_VERSION = 5`, `M3_ENGINE_VERSION = '0.5.0'`.
- `src/simulation/core/m4Types.ts`: `M4_ENGINE_VERSION = '0.6.0'`, `M4_SCHEMA_VERSION = 6`, `M4_MAX_EVENTS = 1_200`, `M4_MONTH_EVENT_CAP = 1_200`.
- `src/simulation/core/m4Commands.ts`: `M4_MAX_TEAM_SIZE = 3`, `M4_MAX_COMBAT_ORDERS = 8`, M4-only rejection `INVALID_STATE`.
- Present M4 code: `src/simulation/combat/{index,resolver,types}.ts`, `src/simulation/health/health.ts`, `src/simulation/core/m4{Budget,Commands,Content,State,Types}.ts`, and `tests/unit/{combat,health,m4*}`.
- Absent M4 code: engine dispatch, worker, persistence, app UI, and end-to-end browser evidence.

## 4. Per-document classification

### 4.1 `COMBAT_DESIGN.md` (142 lines, dirty at 142)

| Lines | Claim cluster | Class | Action / enforcement |
|---|---:|---|---|
| 3 | M4 authorized; contract frozen; the rules are an implementation contract, not implemented behavior; acceptance still requires producer, persistence, performance, balance, browser playtest | 3 | Keep one status line. The "not implemented" clause is a class 3 status caveat, not a rule. |
| 7-9 | M4 scope: 1v1–3v3, ≤8 rounds, conditional orders, injuries, recovery, capture, death; no armies/wars/auto-diplomacy/terrain grid/player scripts/supernatural; encounters start only by explicit command; M3 rules continue | 4 | Product scope. Keep in the design doc; do not repeat in plans. |
| 7 | "No new runtime dependency" | 2 | `package.json` + `package-lock.json` diff gate (or CI dependency check). Remove from prose. |
| 13 | `start_combat`; caller must be controlled and alive and in its own team; 1–3 per side; same province, alive, not captured, vitality > 0, no active activity; disjoint lists; every invalid shape rejects atomically without state/RNG/archive/revision/budget/result change | 2 | `src/simulation/core/m4Commands.ts` schema + `tests/unit/m4Commands.test.ts`; engine-level atomicity is not yet implemented, so the "no state change" half is unverified |
| 15 | At most one committed encounter per world month; `currentMonthCombatEncounterCount` rebuilt from the complete archive; atomic increment; same-`commandId` retry reuses the idempotent result; concurrent different commands allow exactly one commit; ≤8 rounds; no half battle saved; calendar never advances | 2 | `m4State.ts` counter schema + `tests/unit/m4State.test.ts`; engine transaction unverified |
| 17 | Modes, objective union, defeat/escape/capture/protect success and failure, terminal-check precedence, `outcome` union, round-8 stalemate, retreat only for `escape`, `sparring` cannot capture or kill, `hostile` may wound/capture/kill | 4 | Specification contract. The enumerations are mirrored in `m4Commands.ts`/`m4State.ts` (class 1 there); the semantic success/failure rules belong in the spec and in `M4-OUTCOME-01`, which has no test file yet |
| 19 | Player commands the controlled character; teammates use registry NPC policy; overriding a teammate requires `combat.command:<provinceId>`; province authority derived from office `settlementId` through versioned content; P1–P6 map to S1–S6; P7/P8 have no office mapping; delegation is a subset, ≤2 permissions; office may hold three permissions; M2/M3 schemas stay frozen | 2 (mapping) / 4 (authority policy) | `src/simulation/core/m4Content.ts` + `tests/unit/m4Content.test.ts` verify the P1–P8 arena mapping; the delegation and runtime authorization halves have no engine implementation. Split the row: keep the permission policy in the spec, delete the mapping prose once the content test owns it. |
| 21 | Required `interruptionPolicy` and M3 pause semantics | 2 | `m4Commands.ts` schema; runtime unverified |
| 25-27 | Arena `initialDistance`; per-pair distance; `advance` moves one step for the acting pair only; attack reachability; initiative by agility then stable ID; one action per actor per round; captured actors leave permanently; eight base actions and their exact preconditions/effects; technique data is closed schema, never executable code | 2 | `src/simulation/combat/resolver.ts` + `tests/unit/combat/resolver.test.ts` and `resolver.properties.test.ts`; the prose can be reduced to the rationale and the rejected alternatives |
| 29 | Vitality and energy are integers 0–1000 in `HealthState`; monthly recovery +50/+100 capped at 1000; no refill at encounter start; 0 vitality is incapacitated, not dead | 2 | `src/simulation/health/health.ts` + `tests/unit/health/health.test.ts`; monthly stage integration unverified |
| 33-35 | ≤8 ordered rules ending in unconditional `guard`; first satisfied available rule; skip unavailable; condition set; BP mapping `floor(value×10)`; strict `<`; feint exposure window; closed data, not scripts; NPC policy deterministic; no ad-hoc actions | 2 | `m4Commands.ts` constants/schemas + `tests/unit/m4Commands.test.ts`; resolver loop in `combat/resolver.ts` |
| 39-54 | Hit/damage formulas, BP ranges, `calculateMasteryBP` reuse, 75 guard reduction, `combat.actions` and `captivity.escape` stream consumption order, determinism, default target selection, round-8 draw with no automatic kill/capture | 2 | `tests/unit/combat/resolver.properties.test.ts` (determinism, permutation invariance, stream consumption); exact constants should live in code + tests, not prose |
| 58-60 | `HealthState` fields and bounds; injury uniqueness; captivity references; captor alive/not captured/different; same-province capture fact; captor may hold several captives; death releases all; death cleanup zeroes vitality/energy and clears injuries; death only by M2 age or legal `finish`; combat death cascades through the M3 death transaction once per batch, with at most one focus and one control-change event | 2 (state schema) / 4 (cascade) | `m4State.ts` validates the state; `src/simulation/health/health.ts` validates escape/release rules; the batched death cascade is spec-only (engine absent) |
| 62 | Death during `start_combat` and `important-events` returns interruption after the whole command commits; `none` continues; controlled-death precedence over focused-death; unrelated NPC death does not pause; monthly death keeps M3 behavior | 4 | Specification; no M4 engine test exists |
| 64-68 | Injury thresholds 250/500/750 → levels 1/2/3; area from the largest single hit; merge by max level and max recovery; recovery 2/4/8 months; health-stage recovery event rules; sparring injury cap level 1; captive restrictions; `attempt_escape`/`release_captive` payloads and authorization; escape chance formula and clamp; zero-guard auto-success; escape/captor-death release paths; one attempt and one exit per month | 2 (health) / 4 (command/authority semantics) | `health.test.ts` covers recovery/escape/release state; public command authorization and monthly ordering are unimplemented |
| 72-78 | Ownership table: combat slice, health slice, content registry, engine as sole committer, UI through typed worker commands | 3 | Team/architecture policy. Keep once, in `ARCHITECTURE.md`; remove from the combat spec. |
| 80 | Monthly order: M3 order, health recovery after contracts and before age death, then NPC escape, age death, M3 death/office cleanup, M2 decisions; health stage only living-at-start; controlled captive does not act; ordinary months never auto-start NPC combat | 4 | Product behavior contract; class 2 once `advanceM4Month`/engine exists |
| 84-86 | Engine 0.6.0, schema 6, event format 4, portable outer 1, durable header/history 3; M2/M3 validators frozen; v4 catalog; mixed v3/v4 history; permission union; envelope bounds; 4096-byte event cap; `encounterId` derivation | 2 (constants in `m4Types.ts`) / 4 (catalog and archive rules) | `m4Types.ts` pins the constants; the event catalog is schema-only until `m4Archive` exists |
| 88-103 | `world_upgraded` marker rules; per-event payload tables; participants and budget classes; cross-event target equality; `capturedCharacterIds`/`deadCharacterIds` semantics; month-index equality; imported M3 prefix rules | 4 | Frozen contract; no archive implementation to enforce it. The payload tables duplicate `DATA_SCHEMA.md:235-252`; keep one copy. |
| 105-109 | World-state additions; M4 caps; archive header/history 3 contents; `sourceHistoryDigest` definition; producer attribution; `createM4World`; M2→M3→M4 migration; health initialization; 8 MiB refusal | 4 | Unverified contract. No `m4Archive`/`m4Migration`/`m4Store`; no engine entry |
| 113-131 | 1200 monthly hard cap; 64 execution slots; one `start_combat` slot; class table 322/6/240/77/315/22/128/64; 1174 independent sum; 1169 encounter envelope; 1152 no-encounter envelope; 266 whole-command bound; class-remaining rules; no double counting; 1200/1201 as guard-only boundary | 2 (arithmetic) / 4 (policy) | `tests/unit/m4Budget.test.ts` verifies arithmetic and one-over rejection. Keep the "guard ceiling, not reachable state" caveat; delete the repeated derivations. |
| 135-141 | Prohibitions (no auto-war, no hidden opponents/allies, no permission bypass, no scripts, no hidden protagonist advantage, captive restrictions, 0 vitality ≠ death); three `judgment` assumptions; balance tuning only with evidence | 3 | Judgment/authority. Keep the three assumptions and the prohibition list short. Duplicates `docs/M4_TEST_PLAN.md:62-64` and `:66`. |
| 142 | M4 authorized; OpenCode2 review passed 2026-12-05; implementation proceeds by plan; acceptance still needs independent code QA, full regression, real browser playtest, director acceptance before M5 | 3 | Status/authority. Dirty edit; commit it with the matching status changes. |

### 4.2 `DATA_SCHEMA.md` (303 lines, clean)

| Lines | Claim cluster | Class | Action / enforcement |
|---|---:|---|---|
| 2 | All IDs stable/opaque; content IDs namespaced; runtime IDs never reused; schema version where needed; integer month + ordered subevent; validate at import and command boundaries | 4 | Contract statement; boundary validation is class 2 in code |
| 4-23 | Entity/field inventory (World, Character, Parentage, Relationship, Memory, Technique, Mastery, Bloodline, Province, Settlement, Institution, Contract, Artifact, Conflict, Event, Timeline, Snapshot) | 4 | Conceptual schema. It is a design fact, not an instruction; keep as reference table. |
| 25-35 | "Authoritative TypeScript/Zod schema is `src/simulation/core/types.ts`"; M1 engine 0.2.0/schema 2; 3–32 characters; specific caps | 1 | Pure restatement of code and historical M1 versions. Delete the numeric copy; keep the pointer to `types.ts`. |
| 37-38 | Hot state / sparse edges / content / history split; indexes; tombstones; single authoritative ownership | 4 | Storage design |
| 40-44 | M3 conceptual additions; migration-created settlements; versioned province content, economy accounts, politics, contracts, exclusive budget class | 4 | Design contract; header still says "draft" while M3 is accepted (stale label) |
| 46-49 | M3 schema 5 is "the frozen field contract"; TypeScript implements it | 1 (implementation fact) / 4 (contract) | Point to `types.ts`; keep one frozen-contract statement |
| 50-71 | Stable content identifiers and partial content rows | 2 | `src/simulation/core/registry.ts` + `tests/unit/m3MapContent.test.ts`/`m3WorldState.test.ts` |
| 72-81 | Versioned content record shapes | 2 | Zod schemas in `registry.ts` |
| 82-132 | World state and event envelope shapes/bounds | 2 | `types.ts` schemas + `m3WorldState.test.ts` |
| 133-176 | Economy and politics slices | 2 | `economy/`, `politics/` schemas + tests |
| 177-186 | Active contract and command shapes | 2 | `contracts/` + `commands.ts` |
| 187-219 | M4 schema 6 frozen 2026-12-05; 0.6.0/6/format 4/header-history 3; health fields and invariants; permission union; counters; `deathCause` | 4 (frozen contract) / 1 (mirrors `m4State.ts`) | The Zod mirror exists in `m4State.ts`; this section should point at it and keep only the frozen decisions |
| 221-233 | M4 command envelope; `start_combat`/`attempt_escape`/`release_captive` payloads; condition set; result union | 1 | Already encoded in `m4Commands.ts`; the prose duplicates schema details exactly |
| 235-252 | M4 event envelope and payload registry | 1 / 4 | Mirrors `m4Types.ts` (`m4ArchiveEventSchema`); the not-yet-built archive rules are class 4 |
| 253-269 | M4 class matrix and ceiling arithmetic | 2 | `m4Budget.test.ts`; keep the caveat, drop the derivation prose |
| 271-303 | Format-3 durable header / portable history record shapes; content pack; OpenCode2 review record | 4 | No `m4Archive`/`m4Store` exists, so these records are aspirational; review record is class 3 provenance |

### 4.3 `OPEN_QUESTIONS.md` (174 lines, clean)

| Lines | Claim cluster | Class | Action / enforcement |
|---|---:|---|---|
| 1-2 | These are not contradictions; resolve at the relevant stage or ask the director | 3 | Keep; concise authority rule |
| 4-18 | M1 selections: route graph, deferred psychology, explicit M0→M1 migration; M1 accepted; gaps accepted | 3 | Historical decision record. Compress to a table of binding decisions. |
| 20-33 | M2 selections: explicit births, observer focus, 8 MiB refusal, numeric baseline, fast-check | 3 | Decision record; duplicates `docs/M2_DESIGN.md` and `DECISIONS.md` |
| 34-50 | Open-question table (title, repository, genetics, succession, balance, combat, scale, performance, fast mode, supernatural, archives, mods, cloud) | 3 | Judgment/status. Line 41's combat row is stale: it says freeze review is still awaited. |
| 50 | "M2 numeric and dependency approvals are recorded above" | 1 | Narration; delete |
| 52-54 | M3 work order: freeze contract, parallel subsystems, integrate; isolated branches/worktrees; explicit paths/dependencies/evidence | 3 | Process policy; duplicates `docs/M3_DESIGN.md:309-321` and `AGENTS.md` |
| 56-83 | M3 director decisions table: capacity, control, NPC counterparty, diplomacy, same-province access, shortages, autonomy, travel, connectivity, office invalidation, migration identity/office map/bootstrap, map renderer, scale/economy, population, accounts, vacancy ranking, birth membership/clan, contract terminal settlement, controlled-death pause, abstract map | 3 (authority) / 4 (mechanics) | One of the largest duplicate blocks in the repo. Move mechanics to `docs/M3_DESIGN.md`, keep only "selected" with a date and a pointer. |
| 84-86 | Prose restating the same selections (economy, office succession, budgets, map order) | 3 / 4 | Delete; superseded by the table and M3 design |
| 88-90 | Ledger retention: current + previous complete month, 468/month, 936 suffix, month-0 256; checkpoint fields; 8 MiB refusal | 2 / 4 | `m3Rules.ts`/`m3Budget.test.ts` enforce the pure bounds; keep the policy sentence only |
| 92-115 | Event/command budgets: 1000 cap, 64 executions, 322 inherited, 48 contracts, 960 sum, 40 margin; counting rules; migration `effectiveTotal`; 129/129 and 408-test evidence | 2 (bounds) / 1 (test counts) / 4 (policy) | The test counts are historical and stale; the arithmetic is enforced by `m3Budget`/`m3SharedContract`; the selected-cap policy belongs in one place |
| 117-135 | Six-settlement economy fixture, starting stocks, 144 currency, production/consumption order, S6 shortage, no spoilage/currency production | 2 / 4 | `tests/unit/m3MapContent.test.ts` pins the table; keep the director-selection sentence, delete the rest |
| 136-145 | Bootstrap/authority mapping: six offices/holders, S1 controlled, month-0 initialization, M2 migration office mapping, 576 month-0 ceiling, 33-event migration bound | 4 | Contract; partly tested by `m3WorldState`/`m3Migration`; duplicated in `M3_DESIGN.md` and `M3_TEST_PLAN.md` |
| 146-151 | Office vacancy ranking and event rules | 4 | Contract; tested by politics properties |
| 152-157 | Contract terminal settlement: active-only state, archive facts unique by `contractId`, delivery receipts by `(contractId, deliveryId)`, head-revision read, deadline/issuer-death/recipient-death rules | 4 | Contract; tested by `M3-CON-*` |
| 158-161 | Controlled/focused death pause and precedence | 4 | Contract; tested by `M3-CORE-12` |
| 162-165 | Contract-freeze gate: pre-freeze evidence, 129/129, 408 tests, 8 MiB, Three.js research | 1 / 3 | Historical evidence; stale in current tense |
| 166-169 | Persistence format versions; M2 validators pinned to `4641804`; stored/portable migration rules | 4 | Contract; tested by `M3-PER-05` |
| 170-174 | M4 combat decisions: 0.6.0/6/4; 1169/1200/1174/1152; permissions; three judgments; remaining acceptance evidence | 4 / 3 | Duplicates `COMBAT_DESIGN.md`. Keep one paragraph and a pointer; line 41 must be fixed to match. |

### 4.4 `MASTER_DESIGN.md` and `Shinobi_Chronicles_Master_Design_v1.0.md` (425 lines each, byte-identical)

| Lines | Claim cluster | Class | Action / enforcement |
|---|---:|---|---|
| 3-14 | Working-title package description; reading order; authority; success statement | 3 | Keep the authority rule ("DECISIONS.md wins; escalate conflicts") in one file. The rest is package front matter. |
| 18-57 | 31 approved decisions table (D01–D31) | 3 / 4 | Binding decisions. This is a copy; `DECISIONS.md` is the authoritative table. Delete the copy. |
| 59-96 | Game design: vision, core loop, world/eras, character life, power, family, society, combat/health, supernatural, information, difficulty, product boundaries | 4 | Product design. It duplicates `GAME_DESIGN.md`; keep the latter. |
| 99-143 | Technical architecture: stack, boundaries, modules, engine contract, determinism, performance, failure handling | 4 | Design; duplicates `ARCHITECTURE.md` |
| 145-166 | Simulation rules and invariants; calendar, resources, family, institutions, health, invariant list, balance approach | 4 / 2 | Invariants are enforceable by `invariants.ts`; keep the design statement only |
| 170-198 | Conceptual data schema (entities, storage) | 4 | Duplicates `DATA_SCHEMA.md`; delete |
| 200-215 | Combat design: resolution, conditional orders, techniques, outcomes and tests | 4 | Pre-M4 sketch, superseded by `COMBAT_DESIGN.md`; keep a pointer |
| 216-230 | World generation pipeline/scenarios/tests | 4 | Design |
| 231-256 | Interface specification, interaction rules, MVP acceptance | 4 / 3 | MVP acceptance is a milestone policy |
| 257-274 | Persistence commit protocol, archive, history/branching, staging | 4 | Design |
| 275-289 | Modding platform | 4 | Deferred design |
| 290-317 | M0–M9 stage-gated roadmap | 3 | Milestone authority. Stale: no status reflects M0–M4 progress. |
| 318-344 | QA/milestone acceptance matrix, long-run harness, release gate, defect workflow | 3 | Process policy. Duplicates `TESTING.md`; keep one home |
| 348-364 | Standing development instructions (roles, loop, authority, git/docs, handoff) | 3 | Verbatim duplicate of `AGENTS.md`; must not have two copies |
| 369-394 | Initial implementation prompts for each role | 3 | Obsolete once the project started; delete or archive |
| 396-415 | Unresolved decisions table | 3 | Judgment/status; keep only items still open |
| 417 | "No implementation, repository inspection, dependency verification or benchmark was performed" | 1 | Stale package disclaimer; delete or date it |
| 422-425 | v1.0 changelog | 1 / 4 | Historical package note |

### 4.5 `docs/M0.md` (130 lines, clean)

| Lines | Claim cluster | Class | Action / enforcement |
|---|---:|---|---|
| 3-7 | M0 delivers a deterministic headless engine + diagnostic UI; Codex review and automated QA passed; director accepted 2026-11-28; merged at `cb68838` | 3 | Milestone status/authority |
| 9-18 | M0 task ledger: tasks, status, evidence paths | 1 | Historical record; evidence paths are checkable, the table is not an instruction |
| 20-48 | Required commands (`typecheck`, `lint`, `test`, `build`, `smoke:headless`, `smoke:browser`) and the behavior each gate covers | 1 | Duplicates `package.json` scripts and `TESTING.md`; delete from the ledger |
| 50-61 | Latest local evidence: 13 files/106 tests, hash values, module count | 1 | Historical artifact; stale as a current claim |
| 63-84 | Persistence items and M0 status table; autosave/one-writer behavior; deferred replayable journal | 1 / 3 | Status narration; the deferred-journal decision is class 3 |
| 86-111 | Known limitations: manual keyboard acceptance backstop, empty core pack, three checkpoints, no schema migration, bounded command log, no branch merge, desktop-Chromium only, no performance target | 3 / 4 | Keep the limitations; they are the record of accepted gaps |

### 4.6 `docs/M0_TEST_PLAN.md` (171 lines, clean)

| Lines | Claim cluster | Class | Action / enforcement |
|---|---:|---|---|
| 3-6 | Owner Codex, implementer OpenCode2, M0-only scope, tests-first sequence, no retroactive red claim | 3 | Process policy; historical |
| 8-17 | Acceptance sources (`DECISIONS`, `ROADMAP`, `ARCHITECTURE`, `PERSISTENCE`, `TESTING`, `SIMULATION_RULES`); provisional numbers; UI is diagnostic | 3 | Citation/authority |
| 19-21 | Test IDs are proposed; tests deterministic; record expected red before production code; a test that passes immediately is existing coverage, not red evidence | 3 | Process policy; this is the one M0-specific rule worth keeping |
| 23-114 | 63 test cases across deterministic core, command/query/tick, worker, persistence, UI/browser, headless/CI | 1 | All are implemented or superseded; the file restates test names. Keep as historical coverage index or delete |
| 116-125 | Explicit gaps: no replayable journal, best-effort storage, keyboard-only smoke, bounded command log; `[judgment]`/`[backstop]` markers | 3 / 4 | Accepted-gap record; keep |
| 127-136 | Required execution order (Codex reviews, OpenCode2 red tests, implement, full checks, independent review, director acceptance) | 3 | Process policy; duplicates `AGENTS.md` execution loop |
| 137-141 | Final disposition: accepted 2026-11-28, merged at `cb68838` | 3 | Status |
| 143-167 | Retrospective bug-regression properties mapped to fixes | 1 | Duplicates test names in `tests/`; the mapping is useful history, not an instruction |
| 169-171 | "63 cases: 13 core, 9 command, 11 worker, 14 persistence, 12 UI, 4 CI" | 1 | Count is historical and brittle; delete the arithmetic |

### 4.7 `docs/M1_DESIGN.md` (556 lines, clean)

| Lines | Claim cluster | Class | Action / enforcement |
|---|---:|---|---|
| 3-7 | M1 accepted 2026-11-29 after independent QA and observer play review; current evidence in `M1_TEST_PLAN`; gaps accepted | 3 | Status |
| 9-14 | Design is an implementation contract for the authorized stage; values are provisional, not approved mechanics; 31 decisions unchanged | 3 | Authority rule; keep |
| 16-50 | Scope: seeded characters, utility selection, memory, training, travel, aging, inspector, M0 migration; deferred table; versioned content; 0.2.0/schema 2; identity inputs | 4 | Contract; the version constants are class 1 against `types.ts` at that time |
| 52-80 | Decision/monthly simulation contract | 4 | Product behavior |
| 81-117 | Fixed month order; activity progress; goal wait counters; idle-at-start decisions; `month_advanced` first; atomic commit; hysteresis 500; no mid-activity rescore; completed activity waits a month; cancellation at committed boundary; no partial-month rollback | 4 / 2 | Contract enforced by M1 integration tests; keep the order and the hysteresis rationale, delete the restated event mechanics |
| 118-168 | Training and travel formulas/rules | 4 / 2 | Formulas pinned by unit tests; spec prose duplicates them |
| 169-239 | State, events, queries and bounds | 2 / 4 | Zod schema + M1 tests |
| 240-423 | Numerical and bounded contracts (attribute ranges, XP, caps, goal/activity/memory bounds, event limits) | 2 | Exactly restated by `M1_TEST_PLAN` and schema tests; keep a table in one place |
| 424-501 | M0→M1 migration contract | 4 / 2 | Migration tests enforce it |
| 502-513 | Reuse screen: XState/Robot3/Emergent rejected; no additional dependency or paid service | 3 | Research decision; keep short rationale per `AGENTS.md` |
| 514-532 | M1 quality gates and accepted gaps; no performance target claimed; multi-seed distributions | 3 | Process policy; duplicates `TESTING.md` |
| 533-556 | Acceptance points 1–7 and final acceptance record | 3 | Authority; historical |

### 4.8 `docs/M1_TEST_PLAN.md` (198 lines, clean)

| Lines | Claim cluster | Class | Action / enforcement |
|---|---:|---|---|
| 1-14 | M1 passed QA and was accepted 2026-11-29; historical red baseline; Codex owns tests; separate reviewer | 3 / 1 | Status; the red counts are historical |
| 16-55 | Test ID matrix with required assertions | 1 / 2 | Each ID maps to a test; the matrix is the contract, but the tests are the enforcement |
| 56-87 | `TESTING.md` coverage mapping; retrospective properties | 1 | Restates tests |
| 89-120 | Execution evidence: commands, 20 files/164 tests, browser smoke, locale fix | 1 | Historical; numbers stale if read as current |
| 121-155 | NPC distribution report, performance baseline, hash values, host details | 1 / 4 | Raw evidence; belongs in `artifacts/`, not a plan |
| 156-189 | Fixture/evidence protocol; no paid service or downloaded browser; unverified gaps; director accepted gaps | 3 | Process policy; keep the browser-evidence constraint |
| 190-198 | Director acceptance record | 3 | Authority |

### 4.9 `docs/M2_DESIGN.md` (155 lines, dirty at 155)

| Lines | Claim cluster | Class | Action / enforcement |
|---|---:|---|---|
| 3-5 | Director approved 2026-11-29; subsystems-first; M1 accepted; work isolated on `feature/m2-subsystems`; 31 decisions binding; approved formulas/caps; explicit births; observer focus; 8 MiB refusal | 3 | Status/authority; the branch name is historical |
| 7-11 | Goal/scope: relationships, parentage, inheritance, teaching, mortality, legacy succession, durable archive; observer mode; `controllerId` authority; one focus | 4 | Contract |
| 12-74 | M2 rules: birth, genetics, relationships, memories, teaching, mortality, succession, event ordering | 4 / 2 | Contract; enforced by `M2-*` tests; duplicated in `DATA_SCHEMA` and `M2_TEST_PLAN` |
| 76-141 | Memory rules; state/content bounds (64 living/256 records/32 births/64 activities/8192 edges/8192 mentor links/64 memories/8 goals); parentage/genetics; relationships; education; three-generation fixture; archive/migration; inspector | 4 / 2 | `M2-CORE/FAM/GEN/REL/MEM/EDU/ARCH` tests; bounds are class 2 |
| 142-147 | Director selections (explicit births, focus, 8 MiB, numeric baseline) | 3 | Decision record; duplicates `OPEN_QUESTIONS.md` |
| 149-151 | Reuse screen: no runtime library; fast-check dev-only; compressed archive rejected | 3 | Research decision |
| 153-155 | Acceptance boundary: satisfied, accepted 2026-12-01, merged `4641804`, disclosed gaps | 3 | Status. Dirty edit only updates the trailing M3 sentence. |

### 4.10 `docs/M2_TEST_PLAN.md` (198 lines, dirty at 118)

| Lines | Claim cluster | Class | Action / enforcement |
|---|---:|---|---|
| 1-3 | Director-approved 2026-11-29; tests-first authorized | 3 | Status |
| 5-31 | Expected-red evidence for schema/commands, migration, archive, genetics, causal refs; test counts and commits | 1 | Historical evidence; each claim names a test run at a commit |
| 33-80 | Named automated tests M2-CORE/FOCUS/FAM/GEN/REL/MEM/EDU/LIFE/SUCC/ARCH/PER/DET/INTEG/PERF/UI with exact assertions | 2 | The tests are the enforcement; the table duplicates them. Keep only IDs, one-line intent, and the design link |
| 82-97 | `TESTING.md` coverage mapping; combat/beliefs N/A; device gaps | 1 / 3 | Mapping is derived; gaps are policy |
| 99-114 | Spec-probe ledger: resolved/dismissed/unresolved | 3 | Judgment record |
| 116-195 | Evidence packet; dated expected-red/green evidence; performance; retro properties; checkpoint recovery | 1 | Historical; test counts and seeds are artifacts |
| 196-198 | Current integrated verification: 33 files/274 tests; browser smoke; manual Chrome playtest; director accepted 2026-12-01 | 1 / 3 | Stale count in current tense; demarcate as of 2026-12-01 |

### 4.11 `docs/M2_PLAYTEST.md` (69 lines, clean)

| Lines | Claim cluster | Class | Action / enforcement |
|---|---:|---|---|
| 1-11 | Date, evidence update, source baseline/commit, build, browser, seed, world ID; hands-on vs automated distinction | 4 | Evidence metadata; keep as artifact provenance |
| 13-36 | 19-step action/expected/actual/result table, all PASS | 4 / 1 | Human-run evidence. It records observed behavior, not an instruction; the commit is the verifiable anchor |
| 37-59 | Screenshot/archive links; original mismatched import capture retained as invalid; supplementary captures identified | 4 | Evidence provenance; the explicit invalidation is good practice |
| 61-69 | Final integrated verification, harness correction, independent QA, director acceptance, gaps | 1 / 3 | Historical evidence and acceptance |

### 4.12 `docs/M3_DESIGN.md` (395 lines, dirty at 356 and 369)

| Lines | Claim cluster | Class | Action / enforcement |
|---|---:|---|---|
| 1-3 | Title still "proposal"; M3 authorized 2026-12-01; contract frozen 2026-12-03; 256/64 selected | 3 | Status; stale title |
| 5-12 | Scope: map, settlements, clans, offices, economy, contracts; diplomacy deferred; combat deferred to M4; out-of-scope list | 4 | Product scope |
| 13-18 | Existing seams: registry, pathfinding, accepted M2 source 32/97, M2 design 256/64/609 | 1 | Restates source constants; will rot; cite files instead |
| 19-41 | Map/ownership model, province/settlement content, economy table, starting stocks, 144 currency, production order | 4 | Contract; table duplicated in `OPEN_QUESTIONS.md` |
| 42-49 | Contract shape, office authority, no diplomacy/war | 4 | Contract |
| 50-135 | Command surface, rejection codes, authority matrix, contract transitions/settlement | 4 / 2 | Contract; enforced by command/politics/contract tests |
| 136-152 | Monthly ordering (M2 progress, economy, contracts, mortality, office cleanup, NPC decisions); same-province, shortages | 4 | Contract; `M3-CORE-14` |
| 153-272 | Monthly event budget: 1000 cap, 960 sum, producer table, five-event bundles, ledger 468/936, month-0 256, 129-test evidence | 2 / 1 | `m3Budget`/`m3SharedContract`/`m3Rules`; the prose repeats the tables |
| 273-308 | Module ownership/interfaces; proposed economy/politics/contracts modules; cross-module failure order | 3 / 4 | Ownership is policy; effect order is contract. Keep the table in `ARCHITECTURE.md`. |
| 309-321 | Shared-contract/task order: one owner, parallel subsystem tasks, writable paths, independent QA, isolated branches | 3 | Process policy; duplicated in `M3_TEST_PLAN.md:11-29` and `M3 plan` |
| 323-350 | Versioning/migration: format mapping, M2 field treatment table, map baseline, stable IDs | 4 | Contract; enforced by `M3-PER-*` |
| 352-376 | "Shared-contract freeze work remaining" table: capacity, birth inheritance, ledger, control, NPC response, IDs, population, settlement scale, resources, contract loop, office authority, co-location, terminal settlement, budget, effects, diplomacy, map, rules | 3 / 4 | Mostly director selections duplicated from `OPEN_QUESTIONS.md`. Rename the section (freeze is done) and delete duplicates. |
| 377-395 | Spec probes: connectedness, degenerate maps, settlements, quantity limits, office assignment, duplicate terminal commands, deadlines, focus/authority, co-location, effect failure, event ceiling, save/migration replay, 3D/knowledge filtering | 3 / 4 | Probe ledger; keep unresolved items only. `:395` "No test may assert an unresolved outcome" is a process rule. |

### 4.13 `docs/M3_TEST_PLAN.md` (146 lines, dirty at 3, 7, 17, 27, 87, 97, 117, 121, 146)

| Lines | Claim cluster | Class | Action / enforcement |
|---|---:|---|---|
| 1-3 | M3 contract frozen 2026-12-03; integration complete; director accepted; remaining gaps are limitations | 3 | Status. Dirty edit changes "acceptance open" to "recorded". |
| 5-9 | Gate/roles: contract owner writes red tests; implementers self-check only; independent reviewer separate; M2 tests remain except named amendments | 3 | Process policy; duplicates `AGENTS.md`/M1 plan |
| 11-29 | Work-package table with writable paths, state owners, entry points, invariants, acceptance; session/task IDs and commits | 3 / 1 | Ownership is policy; session IDs and SHAs are historical and not reproducible. Strip provenance into an artifact. |
| 30-87 | Acceptance matrix M3-BASE/CORE/MAP/ECON/POL/CON/DIP/DET/PER/UI/INT/OPS/PERF with exact assertions | 2 / 4 | Each ID is enforced by a named test; the matrix duplicates the test bodies. Keep IDs + intent + link. |
| 87 | Long prose summary of selected rules and 129-test evidence | 1 / 4 | Duplicates `M3_DESIGN.md`; delete |
| 89-91 | Each confirmed bug fix adds a fast-check property; generated coverage list; fixed seeds; retain counterexamples | 3 | Process policy; duplicated in `AGENTS.md` and M4 plan |
| 93-98 | Required automated gates; M3 retains M2 semantics; browser playtest protocol and what it records | 3 | Process policy |
| 99-117 | `TESTING.md` evidence mapping; unverified gap is not a pass | 3 / 1 | Mapping derived from tests; keep the "no pass without evidence" rule |
| 119-131 | Integrated evidence (626 tests, browser run, permission tamper, worker leak fix, performance open) | 1 | Historical; counts stale in current tense |
| 133-146 | Coverage notes/unresolved edges; no unresolved edge silently passes; post-acceptance follow-up | 3 / 4 | Judgment; keep the open items (1,800-month run, performance, device coverage) |

### 4.14 `docs/M3_SOURCE_AUDIT.md` (98 lines, dirty at 96)

| Lines | Claim cluster | Class | Action / enforcement |
|---|---:|---|---|
| 3 | Status: source-backed preparation; records facts, chooses no new capacity/policy | 3 | Authority; this is the right scope statement for an audit |
| 5-7 | Baseline commit `4641804`; document snapshot `6669470`; "documents have uncommitted revisions"; `git diff` pass; traced call paths; read-only | 1 | Historical method record; the "uncommitted revisions" note is now stale |
| 9-21 | Source limits table with `types.ts:12,381` etc.; 1,280 goals/32 activities/992 teachings; 256 record constant is only a memory bound | 1 | Restates code with line numbers; will rot on every edit. Enforcement should be a test that reads constants, not prose |
| 23-70 | Event emission inventory: fresh world/month reducer, public commands, counting/migration limits | 1 | Line-level source narration; belongs in a generated report, not a maintained doc |
| 71-76 | 256/64 projection: 418, 322+96, 146/289, 33 migration additions, `effectiveTotal` | 4 | Arithmetic analysis; partly encoded in `m3Budget` |
| 77-89 | Module ownership/dependency table; no economy/politics/contracts implementation at snapshot | 3 / 1 | Ownership policy + historical source fact |
| 90-97 | Director decisions recorded; remaining contract work; universal settlement cap open; audit does not supersede later acceptance | 3 | Decision summary; duplicated in `OPEN_QUESTIONS.md`. Dirty edit fixes the stale "unverified" claim. |
| 98 | "No tests, build, browser playtest or M3 implementation were performed for this audit" | 3 | Scope disclaimer; keep |

### 4.15 `docs/M4_TEST_PLAN.md` (66 lines, clean)

| Lines | Claim cluster | Class | Action / enforcement |
|---|---:|---|---|
| 3 | M4 authorized; contract frozen after OpenCode2 review; events/schema-6/budget/health/pure resolver staged with targeted tests; engine/persistence/worker/UI/E2E not connected; M3 accepted | 3 | Status. This sentence is accurate and contradicts line 66. |
| 5-7 | M4 must run all M0–M3 unit/integration/persistence/app regressions; M2/M3 schema 4/5 stay frozen; M2→M3→M4 preserves source bytes; M3 pause/permissions/conservation/idempotency/browser evidence/8 MiB stay valid; M3 format rejects v4/combat death | 2 / 3 | `npm test` regression + version-gate tests; the "must run all" is process policy |
| 9-32 | Acceptance matrix M4-COMBAT/ORDER/OUTCOME/HEALTH/POL/CORE/BUDGET/PER/INT/UI with exact assertions | 2 / 4 | Most IDs have no test file yet; the matrix is the contract to implement. M4-COMBAT/ORDER/HEALTH map to `tests/unit/{combat,health}`; PER/INT/UI do not exist. |
| 34-38 | Fixed scenarios; ≥10 seeds × 1000 1v1 + 1000 3v3; report win/round/retreat/injury/capture/escape/death rates; no single-seed balance claim | 3 / 4 | Balance policy; not yet executable |
| 40-42 | Release gate: freeze state/commands/events/permissions/migration/budget, independent review, `npm test`/typecheck/lint/build/browser smoke/migrations, real duel+squad playtest, separate reporting, director acceptance before M5 | 3 | Process/authority |
| 44-58 | Spec probes: 9 resolved, 2 dismissed, 1 unresolved (balance) with named coverage | 3 | Judgment ledger; the counts are stated at line 66 |
| 60-64 | Three `[assumption][judgment]` items: no auto NPC combat, same stats for player/NPC, closed data only | 3 | Judgment; duplicates `COMBAT_DESIGN.md:140` |
| 66 | Balance unresolved; 9/2/1 counts; 3 judgment, 0 backstop; "currently no M4 implementation or run evidence" | 3 / 1 | Contradicts line 3 and the repository. Replace with "no engine/persistence/UI/E2E evidence; unit-level modules exist." |

### 4.16 `docs/DEPENDENCIES.md` (58 lines, clean)

| Lines | Claim cluster | Class | Action / enforcement |
|---|---:|---|---|
| 3-5 | Checked from installed metadata 2026-11-28; all permissive; versions pinned by lockfile | 1 | Verifiable from `package-lock.json`; stale date |
| 7-21 | Package/version/license/purpose table (`@noble/hashes`, `zod`, `vite`, `vitest`, `typescript`, `eslint`, `typescript-eslint`, `@eslint/js`, `fake-indexeddb`, `playwright-core`, `tsx`) | 1 | Duplicates `package.json`/lockfile; omits `three`, `@types/three`, `fast-check`, `@types/node`. Generate from the lockfile instead. |
| 22-32 | Why custom core code; rejected React/Zustand/full Playwright/network/LLM/cloud | 3 | Research/architecture decision; keep the rejection rationale |
| 34-48 | fast-check 4.11.0 MIT dev-only; metadata; not in browser bundle if test-only | 3 / 2 | Decision + a bundle check could enforce the "test-only" claim |
| 50-58 | Three.js 0.187.0 and `@types/three` MIT; installed; verify bundle/WebGL2 | 3 / 4 | Research decision; bundle/WebGL2 verification is now historical (browser run passed) |

### 4.17 `docs/superpowers/plans/2026-11-28-m1-character-simulation.md` (150 lines, clean)

| Lines | Claim cluster | Class | Action / enforcement |
|---|---:|---|---|
| 1-13 | Status completed/accepted; goal; architecture; stack; spec | 3 | Status and plan metadata |
| 15-23 | Global constraints: keep 31 decisions, do not touch unrelated projects, freeze/export M0 archives, preserve determinism/ordering/cancellation, tests before implementation, do not weaken tests, record evidence | 3 | Process policy; duplicates `AGENTS.md` |
| 25-31 | Review focus (training baseline, fixed-point arithmetic, travel-at-target, legacy events, migration failure) | 3 | Review guidance; historical |
| 35-150 | Tasks 1–6 with `- [ ]` steps and expected commits | 3 | Task ledger. Stale: every box is unchecked while the plan says completed. Either archive it or mark all boxes done; do not leave a false checklist. |

### 4.18 `docs/superpowers/plans/2026-12-03-m3-integration.md` (97 lines, clean)

| Lines | Claim cluster | Class | Action / enforcement |
|---|---:|---|---|
| 1-11 | Goal; architecture (schema-4 M2 intact, schema-5 M3 through typed reducers); stack; spec | 3 | Plan metadata |
| 13-21 | Global constraints: preserve M2; use only selected rules; engine sole committer; authorize before mutation; count from durable history; path ownership; property per behavior change | 3 | Process policy; duplicates `AGENTS.md` and `M3_DESIGN.md` |
| 23-31 | Review focus | 3 | Review guidance |
| 33-97 | Tasks 1–4: engine transaction, worker/app wiring, accessible UI, full regression/browser playtest, with `- [ ]` checkboxes | 3 | Task ledger. Stale: all boxes unchecked while integration is complete and accepted. |

### 4.19 `docs/superpowers/plans/2026-12-05-m4-combat.md` (101 lines, clean)

| Lines | Claim cluster | Class | Action / enforcement |
|---|---:|---|---|
| 3-11 | For agentic workers: implement under the frozen M4 contract; goal; architecture; stack; spec list | 3 | Process directive and metadata |
| 13-19 | Global constraints: frozen M2/M3; versions; 1200/1169 caps; 266 cascade; typed slices; batched death; test-first; preserve dirty docs and untracked dir; separate automated vs human evidence | 3 | Process policy. The "preserve uncommitted M2/M3 documents" instruction is correct and should stay until they are committed. |
| 21-43 | Module ownership table: `m4Types`, health, combat, engine, `persistence/m4Archive|m4Migration|m4Store`, `workers/m4*`, app projections | 3 / 4 | Ownership policy plus planned files. Several paths do not exist; the table is a target, not a description. |
| 45-101 | Tasks 1–7: contract (complete), health, resolver, engine/budgets, archive/migration, worker/app, independent review/playtest; files, interfaces, checks, exit gate | 3 | Task ledger. Unlike M1/M3, it uses prose tasks rather than checkboxes, so it does not falsely imply completion; Task 1 alone says "complete". |

### 4.20 `artifacts/m3/map/WP-M3-MAP-01-report.md` (163 lines, clean)

| Lines | Claim cluster | Class | Action / enforcement |
|---|---:|---|---|
| 1-8 | Branch, base/repair commits, status "review fixes F1–F6 green; independent review passed; real browser/WebGL2 validation remains open"; only four path groups changed | 3 / 1 | Work-package provenance. The "browser validation open" claim is stale against `M3_TEST_PLAN.md:119,125`. |
| 10-45 | `MapSelection`/`MapRendererOptions` entry API | 1 | Restates `src/app/mapRenderer.ts` signatures; delete, keep a link |
| 46-105 | Review findings F1–F5 (camera fit, context release, selection callback, visual semantics, production branches) | 1 | Restates fixed code and tests |
| 106-117 | Determinism/lifecycle rules (stable order, reconcile by key, dispose once, mount ownership) | 2 / 1 | `tests/app/m3MapRenderer.test.ts` enforces these; keep only the invariants a reader needs |
| 118-136 | Verification table: 2 files/32–33 tests, 40 files/441 tests, typecheck/lint/build, bundle size, fast-check seeds | 1 | Historical evidence; counts stale |
| 137-148 | Bundle impact: 669,091 B / 147,894 B gzip; app does not import renderer yet; dist 279,296 B | 4 / 1 | Measured facts. The "does not import yet" claim is stale (M3 view mounts it). |
| 149-163 | Limitations: no real GPU/DPR/context-loss/touch/mobile/cross-browser verification; renderer listener caveat; UI-01 chunk decision; ResizeObserver; docs untouched | 3 / 4 | Residual-risk record; keep, but reconcile with the later passing WebGL2 run |

### 4.21 `manual test/README.md` (65 lines, clean)

| Lines | Claim cluster | Class | Action / enforcement |
|---|---:|---|---|
| 1-17 | Recorded run: entry, commit `6956636`, Chrome 158, seed, world/character IDs, revision/balances, travel/delivery, reopen; automated not human acceptance | 4 | Evidence metadata. This is the accurate provenance statement for M3 browser evidence. |
| 17 | Supplemental authority probe: world/actor IDs, S1-only selectors, injected S2 account rejected, revision/balances unchanged | 4 | Evidence |
| 19-32 | Tamper-check reproduction steps (create world, set target P8/deadline 12/reward 1, DevTools injection, expect `OFFICE_PERMISSION_DENIED`) | 3 / 4 | Reproduction procedure; a scripted version would be class 2 (`tests/app` or Playwright) |
| 34-43 | Screenshot list and UI layout note | 4 | Evidence index; ensure files exist |
| 45-64 | Reproduce commands and numbered UI steps; automated rerun instructions; explicitly untested keyboard/mobile/other browsers/human session | 3 | Procedure/manual script; duplicates `M3_TEST_PLAN.md` browser gate |

## 5. What is genuinely class 3 (keep, one copy each)

1. Director authority and milestone gate: ask before changing approved mechanics, removing features, paid usage, destructive migration, public release, or the next milestone; stop for genuine blockers or unavailable independent QA (`AGENTS.md`; `MASTER_DESIGN.md:357-358`).
2. Independent review cannot be the implementer; "no claim of completed work without evidence"; do not mark done on agent assertion (`AGENTS.md`, `MASTER_DESIGN.md:319,355,364`).
3. Stage-gated roadmap and stage acceptance (`MASTER_DESIGN.md:290-317`, `docs/M0.md`, milestone status lines).
4. Module ownership and one-writer boundaries (`M3_DESIGN.md:309-321`, `M4 plan:21-31`). This is policy, but it is also partly enforceable by a path-ownership lint; convert it when the lint exists.
5. Balance is evidence-driven and provisional; no hidden protagonist bonus; distributions over single seeds (`COMBAT_DESIGN.md:140`, `M4_TEST_PLAN.md:36-38`, `MASTER_DESIGN.md:164-165`).
6. Bug fixes require a fast-check property with an observed pre-fix failure (`AGENTS.md`; repeated five times elsewhere).
7. Accepted gaps must be named, not counted as passes (`M0_TEST_PLAN.md:116-125`, `M1_TEST_PLAN.md:183-188`, `M2_TEST_PLAN.md:94`, `M3_TEST_PLAN.md:117`, `M4_TEST_PLAN.md:42`).
8. No browser download, no paid service, no network/LLM/cloud dependency (`DEPENDENCIES.md:22-32`, `M1_TEST_PLAN.md:179-181`).

## 6. Recommended deletions, in order of payoff

1. Delete `Shinobi_Chronicles_Master_Design_v1.0.md` (byte-identical) and reduce `MASTER_DESIGN.md` to a reading-order/authority page that points at `DECISIONS.md`, `GAME_DESIGN.md`, `ARCHITECTURE.md`, `DATA_SCHEMA.md`, `ROADMAP.md`, `TESTING.md`. Remove the duplicated `AGENTS.md` section.
2. Delete test-name and test-count narration from `M0_TEST_PLAN.md`, `M1_TEST_PLAN.md`, `M2_TEST_PLAN.md`, `M3_TEST_PLAN.md`, and `WP-M3-MAP-01-report.md`; keep the current gate command in `TESTING.md` and artifacts for the numbers.
3. Collapse the M3 budget/economy/decision tables to one design table plus the tests; remove the copies in `OPEN_QUESTIONS.md` and `M3_SOURCE_AUDIT.md`.
4. Remove M4 payload/schema tables from `COMBAT_DESIGN.md` and `DATA_SCHEMA.md` where `m4Types.ts`/`m4Commands.ts` already define them; keep only rules the schema cannot express (priority, success/failure, budget policy).
5. Fix the stale status lines listed in §3.3, then commit the six dirty files as one status-update commit.
6. Mark or archive the M1/M3 superpowers task checklists; leaving unchecked boxes next to "Completed" is a false signal to agents.

## 7. Bottom line

Of the 22 documents, only four contain substantial irreducible class 3 material (`AGENTS.md`-duplicated `MASTER_DESIGN.md` instructions, `OPEN_QUESTIONS.md` decisions, the acceptance/status blocks, and the M4 judgment assumptions). The bulk is class 1/2: restated tests, schemas, historical counts, and formulas already enforced by `src/` and `tests/`. The most dangerous current problems are not missing rules but false status: the committed tree says M3 acceptance is open and the M4 contract is unfrozen, `M4_TEST_PLAN.md` denies the M4 implementation that exists, `OPEN_QUESTIONS.md` still awaits a freeze that happened, and two plans claim completion while showing unchecked boxes. The M4 archive/persistence/worker/UI contract is genuinely unverified: no engine, worker, persistence, or UI code references M4 yet.

## Applied changes and evidence (2026-12-05)

This report is the read-only claim inventory snapshot from HEAD 6002b2c before the pruning changes below. The current Markdown file-size inventory is regenerated by `npm run docs:check -- --inventory`; it excludes `node_modules`, generated `dist`, and historical `artifacts` reports. Repository-authored skill files and Cursor rule files were not found; Playwright's bundled `node_modules/**/SKILL.md` files are vendor content, not project instructions.

Applied: condensed `AGENTS.md` to authority and judgment policies; added `STATUS.md` as the current-state source; made README, ROADMAP and M4 test plan point to it; replaced the duplicated master-design copy with an index; removed the obsolete M0 implementation prompts; removed dependency/version tables that duplicate package metadata; shortened architecture to non-mechanical boundaries; added `docs:check` to CI and `npm run check` for local links, unique Markdown content, decision IDs, and README scripts.

Remaining design and milestone documents retain product contracts, decisions, historical evidence, or human acceptance criteria. Their mechanics should migrate into code only when the corresponding feature is implemented; deleting those specifications now would remove requirements rather than remove instruction duplication.

The requested blinded 3-condition × 3-replica ablation was not run in this audit snapshot. No scorecard or pruning decision is inferred from the static inventory. It requires separately isolated prompt contexts, run-log disclosure, and a distinct judge; run that before deleting the remaining irreducible guidance based on measured effect.