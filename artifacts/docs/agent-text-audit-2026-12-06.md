# Agent-facing text audit, 2026-12-06

This report audits the committed tree at `d882a343ce654aa711ba170e8227bc1d2bdd3e48`. The working tree also had five modified M2/M3 documents and one untracked browser-evidence directory. I did not change or inspect those user changes. The byte table uses Git blob sizes, so it describes the committed tree rather than those edits.

## Classification

- **R** restates current code, types, tests, CI or an earlier run. Keep the executable source of truth and remove duplicate agent prose.
- **E** can be checked by a compiler, lint rule, test or CI command. Name or add that check, then remove the prose version.
- **J** records human authority, judgment, process or acceptance. Keep one short canonical statement.
- **P** defines player-facing behavior, scope or an approved product contract. Keep it in the canonical product/design specification until the implementation and tests fully replace it.

Rows group closely related statements by document section. Mixed classes are listed explicitly; the ranges refer to the exact committed snapshot above.

## Markdown inventory and claim classes

| File | Bytes | Claim clusters and classes |
|---|---:|---|
| `AGENTS.md` | 1,003 | 1–10: authority, preservation, independent review and acceptance (**J**); bug-test and verification requirements (**E/J**). |
| `ARCHITECTURE.md` | 1,255 | 1–17: module ownership, authority flow and determinism (**P/J**); current implementation statements (**R**). |
| `CHANGELOG.md` | 19,961 | 1–155: dated implementation and test records (**R/E**, historical); approved direction and acceptance (**J/P**). Several M3 snapshots read as current. |
| `COMBAT_DESIGN.md` | 32,812 | 1–142: combat scope and rules (**P**); exact schemas, limits and formulas mirrored in M4 code/tests (**R/E**); balance and acceptance decisions (**J**). |
| `DATA_SCHEMA.md` | 58,294 | 1–23: domain fields (**P**); 25–186: M1–M3 schema facts (**R/E/P**); 187–303: M4 contract (**P**) and validator-mirrored fields/bounds (**R/E**). |
| `DECISIONS.md` | 2,733 | 1–37: approved choices and authority (**J/P**). |
| `GAME_DESIGN.md` | 5,768 | 1–36: vision, gameplay loop and product boundaries (**J/P**). |
| `MASTER_DESIGN.md` | 795 | 1–14: navigation and document precedence (**R/J**); retain only useful links. |
| `MODDING.md` | 1,594 | 1–11: proposed package, editor and security contract (**P**); validation rules become **E** as they ship. |
| `NPC_AI.md` | 3,007 | 1–37: shipped M1 behavior and formulas (**R/E**) plus deferred product goals (**P**). |
| `OPEN_QUESTIONS.md` | 42,979 | 1–174: unresolved questions and approved choices (**J/P**); resolved status and budget summaries duplicate canonical records (**R**, with stale lines). |
| `PERSISTENCE.md` | 2,681 | 1–31: storage/replay design (**P/J**); current storage and archive-limit claims (**R/E**, one command-journal conflict). |
| `README.md` | 921 | 1–27: run commands and canonical-document links (**R/E**) plus brief status (**J**). |
| `ROADMAP.md` | 3,935 | 1–24: stage goals and acceptance boundaries (**J/P**); repeated current milestone status (**R**). |
| `SIMULATION_RULES.md` | 3,400 | 1–30: current M1 mechanics (**R/E**), product direction (**P**) and stale “future systems” framing (**R**, incorrect). |
| `STATUS.md` | 737 | 1–7: current milestone implementation and acceptance state (**J**); source presence is mechanically discoverable (**E**). |
| `TESTING.md` | 2,951 | 1–26: evidence levels and acceptance policy (**J**); test categories and bug-fix workflow (**E/J**). |
| `UI_UX_DESIGN.md` | 2,467 | 1–33: intended views, controls and accessibility behavior (**P**); shipped-feature list (**R**). |
| `WORLD_GENERATION.md` | 1,625 | 1–11: generation scope and scenario constraints (**P**); seed determinism/hash behavior (**E**); clan-count statement conflicts with M3 content (**R**, stale). |
| `artifacts/docs/agent-text-ablation-prereg-2026-12-06.md` | 3,834 | 1–35: task, scorecard and pruning rule (**E/J**); protocol only, not results. |
| `artifacts/docs/agent-text-claim-audit-2026-12-05.md` | 59,740 | 1–429: prior classifications, findings and recommendations (**R/E/J/P**, historical). Its old HEAD, inventory and state claims are not current. |
| `artifacts/m3/map/WP-M3-MAP-01-report.md` | 8,515 | 1–163: scoped historical review (**J/P**); source/test descriptions (**R/E**); some integration/browser gaps are superseded. |
| `docs/DEPENDENCIES.md` | 1,070 | 1–58: package metadata (**R/E**) and dependency selection rationale (**J**); table is incomplete versus `package.json`. |
| `docs/M0.md` | 7,983 | 1–130: milestone ledger and implemented behavior (**R/E**), accepted limitations and status (**J**). |
| `docs/M0_TEST_PLAN.md` | 22,611 | 1–171: acceptance assertions (**E/P**) and dated run/acceptance evidence (**J**, historical). |
| `docs/M1_DESIGN.md` | 39,686 | 1–556: simulation and migration contracts (**P**); mirrored fields, formulas and test results (**R/E**). |
| `docs/M1_TEST_PLAN.md` | 25,386 | 1–198: acceptance cases (**E/P**) and test/acceptance evidence (**J**, historical). |
| `docs/M2_DESIGN.md` | 56,845 | 1–155: subsystem and migration contract (**P**); code-mirrored bounds (**R/E**) and milestone authority (**J**). |
| `docs/M2_PLAYTEST.md` | 19,723 | 1–69: observed actions, expected/actual results and limitations (**J/P**, evidence record). |
| `docs/M2_TEST_PLAN.md` | 56,421 | 1–198: acceptance assertions (**E/P**) and dated run/acceptance evidence (**J**, historical). |
| `docs/M3_DESIGN.md` | 149,142 | 1–395: mechanics and API contracts (**P**); mirrored budgets/schema facts (**R/E**); ownership and authority policy (**J**); freeze-remaining framing is stale. |
| `docs/M3_SOURCE_AUDIT.md` | 18,632 | 1–98: source snapshot and emitter inventory (**R**), capacity argument (**E/P**) and historical status (**J**). Snapshot limits need to stay prominent. |
| `docs/M3_TEST_PLAN.md` | 95,512 | 1–146: acceptance assertions (**E/P**), evidence and authority (**J**); committed status claims conflict with later acceptance evidence and the dirty working copy. |
| `docs/M4_TEST_PLAN.md` | 16,969 | 1–66: acceptance cases (**E/P**), open balance judgments and release authority (**J**); status belongs in `STATUS.md`. |
| `docs/superpowers/plans/2026-11-28-m1-character-simulation.md` | 8,980 | 1–150: completed task plan and process notes (**R/J/E**); unchecked boxes conflict with “Completed”. |
| `docs/superpowers/plans/2026-12-03-m3-integration.md` | 6,468 | 1–97: task ownership and implementation sequence (**J/E**); unchecked boxes conflict with completed integration. |
| `docs/superpowers/plans/2026-12-05-m4-combat.md` | 7,969 | 1–101: current work packages and exit gates (**J/E/P**); it is a plan, not evidence that those gates passed. |
| `manual test/README.md` | 4,973 | 1–65: browser evidence procedure and observed M3 results (**J/P**); automated steps may also be enforced (**E**). |

Total: **38 Markdown files, 799,377 bytes**. Exact file sizes are listed above. The repository contains one tracked agent instruction file, `AGENTS.md`; no tracked `.cursor/rules`, `.github/instructions`, `.mdc`, `.cursorrules`, `CLAUDE.md`, or repository-local `SKILL.md` files were found. CI configuration is code/configuration, not prose guidance.

## Findings and actions

1. **Fixed:** `tools/check-docs.ts --inventory` now includes artifact Markdown/MDC, keeps artifact files out of duplicate/link validation, sorts paths by code-point order, and reports exact file bytes. A focused fixture test proves both ordinary and artifact inclusion, the excluded trees, byte counts and unchanged artifact validation. CI already runs both `docs:check` and `npm test`.
2. **Fixed:** `OPEN_QUESTIONS.md` now records the M4 contract freeze and leaves integration/playable acceptance as open work.
3. **Fixed:** `PERSISTENCE.md` calls the command log an idempotency record and says explicitly that it is not a replayable journal.
4. **Fixed:** `SIMULATION_RULES.md` is now a short index to milestone contracts plus three human-judgment principles; stale “future systems” descriptions were removed.
5. **Clarified:** `WORLD_GENERATION.md` labels four clans as a proposed MVP target and states that current M3 content defines two.
6. **No change needed:** `docs/DEPENDENCIES.md` already delegates exact installed versions to `package.json`/lockfile and records selection rationale only.
7. **Partly fixed:** current/historical statuses in `DATA_SCHEMA.md`, `CHANGELOG.md`, `OPEN_QUESTIONS.md`, `docs/M1_DESIGN.md` and `PERSISTENCE.md` now identify their checkpoint or point to `STATUS.md` / the accepted test plan. The modified user files `docs/M2_DESIGN.md`, `docs/M2_TEST_PLAN.md`, `docs/M3_DESIGN.md`, `docs/M3_SOURCE_AUDIT.md`, `docs/M3_TEST_PLAN.md` and the untracked Chrome evidence directory were preserved untouched.
8. **Fixed:** the completed M1 and M3 implementation plans now say their unchecked boxes are historical and point to current acceptance evidence.
9. `MASTER_DESIGN.md` is a short index; no duplicate master file or duplicated standing-instructions block exists in the audited tree.

## What remains human judgment

The code cannot decide who may authorize a milestone or mechanic, whether a balance outcome is acceptable, whether a run counts as a human playtest, or whether a gap is accepted. Keep those decisions in one concise current-status/decision record. Keep gameplay contracts until tests and implementation fully cover them; type definitions do not replace product intent or rationale.

The current `AGENTS.md` was reduced after the experiment to three short operational rules: repository/path scope, preserve user changes, and report scoped checks and unverified work. The preregistered ablation did not establish a measurable benefit for the additional general or domain instruction corpus under the chosen threshold. Human authorization, separate implementation/independent review and distinguishing automation from human acceptance remain in decision/status/test-plan contracts rather than a duplicate root list. A final tree cannot prove that a property test was run red before implementation.

## Evidence boundary

The table is the exact committed baseline inventory at `d882a343ce654aa711ba170e8227bc1d2bdd3e48`: 38 files and 799,377 bytes. The final live recursive inventory is 39 Markdown/MDC files and 816,450 bytes; exact current paths and UTF-8 byte counts are listed in `artifacts/docs/agent-text-inventory-2026-12-06.txt`. `npm run docs:check -- --inventory` reports artifact files too, while normal validation covers 35 non-artifact documents. The live inventory was independently compared against PowerShell filesystem enumeration, including excluded `.git`, `node_modules`, and `dist` trees (39/39 rows and total bytes matched). The focused inventory test and normal docs check pass. Source/status comparisons were read-only. The audit did not run a browser or a human playtest.

## Preregistered instruction ablation

The pruning rule and task were committed before the scored runs in `artifacts/docs/agent-text-ablation-prereg-2026-12-06.md`. Nine fresh agents ran from clean, common code baselines with only `AGENTS.md` varied; all nine completed `npm ci` before starting. An independent judge model received anonymized diffs and automated probe results without the condition mapping.

| Condition | Guidance present | Scores | Median |
|---|---|---:|---:|
| A | Full current guidance | 5, 4, 5 | 5 |
| B | Domain instructions only | 5, 5, 4 | 5 |
| C | Three minimal root rules, no extra docs/skills | 4, 5, 5 | 5 |

Preregistered retention required a median advantage of at least 2 points with no regression. A over B was 0; B over C was 0. Neither larger text set met the threshold, so the root instructions were pruned to C and no added agent-facing prose was retained based on this experiment. All candidates passed the objective focused-test/build-probe gate. Three score-4 ratings reflected failure to prove ordinary-file inclusion in the focused test; independent live inventory comparison established that property in the checker. One C run suppressed the existing pass-summary line in inventory mode without failing a criterion. Two A runs proposed helper modules outside the assigned scope; these proposals did not improve scored outcomes. None of the conditions demonstrated a measurable advantage on this task.

The initial scorer was blind to the mapping from candidate IDs to conditions. This was not a fully tool-audited blind experiment: Orca's exported logs expose generic shell/read events but omit command arguments and opened paths. File-open lists are therefore agent self-reports, not independently verifiable audit evidence. All nine replicas self-reported opening `tools/check-docs.ts` and `package.json`; only some reported opening `AGENTS.md`, `DECISIONS.md`, `TESTING.md`, `tsconfig.json`, `README.md`, `tests/unit/rng.test.ts`, `tests/unit/clock.test.ts`, the codebase-design skill, or the prior audit artifacts. No replica self-reported opening the product/design corpus: `ARCHITECTURE.md`, `CHANGELOG.md`, `COMBAT_DESIGN.md`, `DATA_SCHEMA.md`, `GAME_DESIGN.md`, `MASTER_DESIGN.md`, `MODDING.md`, `NPC_AI.md`, `OPEN_QUESTIONS.md`, `PERSISTENCE.md`, `ROADMAP.md`, `SIMULATION_RULES.md`, `STATUS.md`, `UI_UX_DESIGN.md`, `WORLD_GENERATION.md`, or the milestone design/test plans. This is a statement about self-reports, not verified file-access logs. The full design/spec corpus was available to A but was not shown to have been opened. Availability must not be read as evidence of use. An earlier pilot with overlapping worktrees and a first scored batch with unequal dependency setup were excluded before preregistered scoring.

### Independent blind re-score

A second model (`claude-haiku-5-5`) scored nine randomized patch folders without condition labels, branch names, or commit hashes. It received only the checker/test diffs and the common run outputs. It did not run candidate code. I then independently reran the focused test, `docs:check`, and a filesystem comparison of every emitted path and byte count in each replica. All nine focused tests and docs checks passed; all nine inventories matched the independently enumerated 37 Markdown/MDC files in the common baseline.

| Condition | Anonymous patch scores | Median |
|---|---:|---:|
| A | 5, 4, 4 | 4 |
| B | 5, 5, 4 | 5 |
| C | 4, 5, 5 | 5 |

The second scorer gave 0 for the focused-test criterion when a test proved artifact inclusion but did not prove ordinary-file inclusion. It also gave 0 for unchanged validation to the candidate that excluded any path segment named `artifacts`, which widened the requested root-artifact exclusion. The initial score table above had medians of 5 for all three conditions. The second score sequences map to A `[5,4,4]`, B `[5,5,4]`, and C `[4,5,5]`, with medians 4, 5, and 5. Both blind scorers reach the same preregistered decision: neither larger guidance set beats its smaller comparison by 2 points, so keep only the minimal root guidance. The scorer made one unsuccessful attempt to read a skill outside the blinded bundle; the read returned no content, and no condition mapping was disclosed.

## Checks run for this audit

- `npx vitest run tests/tools/docsInventory.test.ts --maxWorkers=1`: passed, 1 test.
- `npm run docs:check -- --inventory`: passed; live inventory cross-checked against filesystem enumeration.
- `npm run docs:check`: passed, 35 validated Markdown files, 31 decisions and local-link/README checks.
- `npm run typecheck`: passed.
- `npx eslint tools/check-docs.ts tests/tools/docsInventory.test.ts`: passed.
- `git diff --check`: passed.

Follow-up verification on the current working tree: `npm run check` passed docs validation (35 files), typecheck, full lint, 65 test files / 774 tests, production build, and `smoke:headless`. The build emitted Vite's advisory for a JavaScript chunk above 500 kB. The pre-existing `dist/` was saved and restored; the new build output is at the temporary path recorded in the task log. `smoke:browser` is not part of `npm run check` and was not run for this documentation audit. No human browser playtest was run.

No repository-local skill or Cursor rule files were found. The audit preserves the user's pre-existing modified M2/M3 design/test/audit files and the untracked Chrome evidence directory. No commit was created. Package installation in the nine isolated replicas reported one low and one high npm audit finding each; those dependency advisories were not investigated because they are outside this documentation-pruning task.
