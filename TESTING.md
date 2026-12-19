# QA and milestone acceptance
Independent reviewer must not be the implementing agent. If independent review cannot run, report blocked; do not substitute a self-review verdict. Record exact commit, environment, commands, seed, results, artifacts and known limitations.

This matrix lists evidence used across the project. The approved test plan for each milestone defines which rows apply. Record each row as passed, not applicable with a reason, or unverified. Record any director-accepted gap separately; an accepted gap is not a passing test.

| Test | Required evidence |
|---|---|
| Unit | RNG, clock, costs, permissions, inheritance, effects |
| Integration | Activity completion, resource reservations, death cleanup, succession |
| Determinism | Same version/seed/commands canonical hash; save/resume equals uninterrupted run |
| Property tests | Unique IDs, acyclic ancestry, ownership, resource conservation, valid references |
| NPC | Different beliefs/goals produce meaningful choices; rejected actions explained |
| Combat | Bounded rounds, counters, retreat, no duplicate rewards |
| Persistence | Interrupted writes, corrupt import, migration, missing mods, branch isolation |
| Browser | Desktop/mobile, keyboard, offline after caching, time advance cancellation |
| Performance | Tick latency percentiles, generation time, memory, storage and device details |
| Playability | Manual campaign evidence and director feedback, not just passing tests |

## Long-run harness
Proposed tiers: 10 years smoke, 150 years generational, 500 years civilization, 1000 years endurance when relevant systems exist. Run multiple fixed seeds and report distributions, not only averages. Record births/deaths, clan survival, wealth, skill, activity diversity, power, history growth and errors. Distinguish valid collapse from invariant violation. Investigate outliers with reproducible seed and trace. Do not claim stability from one seed.

## Release gate
All scoped acceptance criteria met; independent review passed; critical/high defects resolved or explicitly accepted by director; regression tests pass; save recovery verified; docs updated; runnable build and test instructions supplied. Performance targets are provisional until baseline measurements. Report skipped tests and reasons. Director approves milestone before next begins. M4 releases also require `npm run smoke:m4`, which builds production assets and exercises fresh travel/duel, reload/reopen, and imported duel/squad flows in a headless browser.

## Mechanical merge gate (v2)

`npm run evidence:manifest -- <milestone>` runs every check in the milestone's required set and writes `artifacts/<milestone>/manifest.json` plus `manifest.md`; a manifest is only ever produced by this script, never hand-written. Required check ids come from one shared table in `tools/v2-gate.ts` (`requiredCheckIds`): `m5.5` requires the seven base checks, `m6` requires those seven plus `smoke:m5`, `smoke:m6` and `smoke:browser` (ten), and `m7` requires those seven plus `smoke:m5`, `smoke:m6`, `smoke:m7` and `smoke:browser` (eleven). Later milestones must register an explicit row (an unknown milestone is an error, never a fallback). The producer refuses to run when any required id is missing from `package.json` as a valid script, and `--include` only appends extra unique scripts.

`npm run gate:merge -- <milestone> <pr>` evaluates with the v2 contract from `origin/main`, not from the PR worktree: it runs `git archive origin/main tools` into a temporary directory and executes that copy's `tools/` (producer/evaluator share the same `v2-gate.ts` table). If `origin/main`'s `tools/v2-gate.ts` has no v2 contract (it does not export `requiredCheckIds`, i.e. pre-v2 `main`), the gate prints `bootstrap: main tools pre-v2 → evaluating with PR-head tools`, evaluates with the PR-head `tools/`, prints the `tools/**` diff stat, and forces the dual-comment approval check below even when no protected path changed. Bootstrap is only available under that condition; once `main` has a v2 contract the gate never falls back to PR-head tools (and a missing `origin/main` tools archive is red).

The protected whitelist is: `tools/**`, `package.json`, `tsconfig.json`, `vitest.config.*` (root), `tests/**` (including golden baselines `tests/fixtures/golden-run-*.json` and `tests/tools/docsInventory.test.ts`), `eslint.rules.js`, `.github/workflows/**`, `.gitignore`, and `tools/check-docs.ts` (already under `tools/**`). If the PR diff touches any of them (or during bootstrap), the gate requires two distinct PR comments whose bodies each contain its exact line, case-sensitive and untrimmed: `architect: change-approved` and `manager: gate-change-approved`. Comments are read from `gh pr view <N> --json comments` (the `body` field of each comment); a single comment holding both lines is not enough. With one GitHub account the gate cannot verify who posted a comment, so it checks only that the two exact-line comments exist — process honesty, not identity. Missing lines and touched paths are printed and the gate is red.

Test integrity is checked by parsing the PR unified diff from `gh pr diff <N>`. In test files (`*.test.*` / `*.spec.*`) and other code files under `tests/`, adding `.skip` or `.only` is red; the net count of skip markers (`.skip`, `.skipIf`, `skip: true`, `xit`/`xtest`/`xdescribe`) across the diff increasing is red; and lowering `numRuns` is red (per hunk, a removed value higher than the lowest added value, or removing a `numRuns` above fast-check's default 100 when the line is replaced). Deleting or renaming a test file out of the test pattern requires a decision record line (`D<number>`) in the PR description or comments, otherwise red. These checks are static diff checks — they do not inspect a runtime skipped-test report — and the `numRuns` comparison is conservative per hunk.

The gate also checks the PAUSE switch `~/.hermes/PAUSE`, that `manifest.milestone` equals the target milestone, that `manifest.checks` is a non-empty array of unique entries with every required id present (order irrelevant; extra ids are allowed only when unique and passing, and never substitute for a required id), that each entry has a non-empty `command`, finite non-negative `durationMs`, finite integer `exitCode` and `status` `pass`/`fail` with `status === 'pass'` iff `exitCode === 0`, that `manifest.head` equals the PR head, that no check failed, and that PR CI is green (pending is not green). It prints `GATE GREEN` only when every condition holds; any printed reason forbids merging.

## Defect workflow
Record reproduction, expected/actual, severity, seed/revision, owner and regression test. Every confirmed bug fix must add a fast-check property test for the violated invariant across generated inputs. Write and run that property before implementation to demonstrate the failure, then keep a focused counterexample regression when it adds useful coverage; an example-only regression is insufficient. Implement the fix in an isolated branch, rerun relevant and full regression suites, obtain independent review, and integrate a verified commit. Never suppress tests to obtain green status.

## Artifacts policy

`artifacts/<milestone>-playtest-<date>/` commits evidence only: PNG, JSON, MD, logs and sha256 manifests.
Driver and scratch scripts (`.ts` / `.mts`, or anything under a `scratch/` directory) are never committed — `.gitignore` blocks them; reviewer QA drivers stay in a scratch directory or are deleted before the evidence commit.
`artifacts/**` does not participate in eslint (`eslint.config.js` ignores); lint covers source, tests and tools only.
Exception: reproduction scripts referenced by approved M3/M5 docs stay tracked untouched — `artifacts/m3/map/measure-bundle.mjs`, and the five `.mts` files under `artifacts/m5-playtest-2026-12-15/`, `artifacts/m5-playtest-2026-12-16/` and `artifacts/m5-manual-playtest-2026-12-16/`.
