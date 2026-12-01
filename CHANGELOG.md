# Changelog

## M0 foundation (accepted 2026-11-28; unreleased)

- Added strict TypeScript/Vite project, Vitest suite and ESLint gate.
- Added seeded RNG streams, integer clock, stable IDs, canonical state hashing,
  typed commands/queries and atomic ticks.
- Added Web Worker service/client with progress and safe cancellation.
- Added IndexedDB saves with checkpoints, quarantine recovery and portable
  checksum-bound export/import.
- Added diagnostic browser UI, headless smoke, browser smoke and CI.
- Added `docs/M0.md` task ledger and `docs/DEPENDENCIES.md` baseline.

### M0 correction pass

- UI command IDs are deterministic per world, revision, requested months and
  month index, so the same seed and actions produce the same state hash in a
  fresh session with a different wall clock.
- Recovery reinstalls a validated checkpoint as the head in the same transaction
  as quarantine, so the recovered world stays listed and loadable.
- Saves accept an expected previous revision and reject a stale write with
  `SAVE_CONFLICT`, preventing silent cross-tab overwrites.
- Each committed month is autosaved before its progress is published; the
  diagnostic page requests `navigator.storage.persist()` and logs the outcome.
- The command log is bounded at 1000 entries while recent IDs remain idempotent.
- Imports also verify that `worldId` and `controllerId` derive from the engine
  version, content hash and seed.
- Browser smoke now serves the production `dist/` bundle through `vite preview`.
- A second same-origin tab opens a timeline read-only using exclusive Web Locks
  ownership; ownership is released on world switch and app disposal. The
  persistent-storage grant notice now says eviction remains possible.
- Documented deferred PERSISTENCE.md items (replayable command journal) and the
  keyboard/offline coverage gap.
- Director accepted M0 on 2026-11-28. The accepted foundation was merged into
  `main` at `cb68838`.

## v1.0 — design baseline

Consolidated 31 approved interview decisions, proposed technical contracts, M0–M9 roadmap, QA gates and agent prompts. No code implementation or measured test results.

## M1 character simulation — accepted 2026-11-29

- Added deterministic M1 roster/content, versioned character/goal/activity
  schemas, named RNG streams, goal/action evidence, aging, training and travel.
- Added saved-world roster/inspector UI and event-level M1 month history.
- Added frozen M0 validation, IndexedDB v1→v2 backup store, atomic M0→M1
  migration, source export, target-collision handling and compatibility UI.
- Added M1 simulation, migration, browser, performance and multi-seed QA
  harnesses. Codex and OpenCode2 QA passed; the director completed observer-mode
  play review and accepted M1 on 2026-11-29. The director accepted the documented
  mobile, non-Chromium, offline-after-caching and screen-reader gaps.

## M2 delivery and acceptance (2026-11-29 onward)

- Director authorized M2 with subsystem-first work and integration at the end.
- Director selected explicit deterministic birth commands, deferred
  fertility/pregnancy to M5, observer focus of any living NPC with succession
  and observer-mode fallback, and export refusal above 8 MiB without compression.
- Director approved the numeric rules/caps baseline and the fast-check 4.11.0
  MIT dev dependency. Installed fast-check for property tests.
- OpenCode2 read-only design reviews passed. Codex authors tests before each
  OpenCode2 production slice; M2 remains unaccepted.
- Orders 0–3 now include versioned rules content, M0/M1 migration and durable
  objective archive, parentage/genetics, relationship/memory state, and teaching.
- Teaching applies the approved XP and goal-cycle rules, relationship effects,
  mentor-link cap behavior and event-linked memory retention. Progress events
  retain a causal reference to the teaching start event after rolling-window
  eviction. The monthly reducer stages progress for all active characters
  before it emits completion and relationship effects.
- Codex reran `npm run check` (27 files / 218 tests, production build and
  headless smoke) and production Chromium `npm run smoke:browser`; all passed.
  At that checkpoint, the independent review and full M2 acceptance remained
  pending; later evidence is recorded below.
- Added full portable objective history, atomic import, UTF-8 size-boundary
  checks and conflict-safe idempotent restore. Import reconstructs a local
  bootstrap batch; later month commits append normally.
- Added reproducible 1,800-month save/resume determinism and 10-seed reports,
  plus production Chromium dual-context clock-independence coverage.
- Added an M2 1,800-month performance harness with monthly p50/p95, generation
  time, heap/RSS, event-stream size and exact portable-export size; linked
  objective projections are now checked against durable history on import/load.
- Persistence failures now publish a typed `PERSISTENCE_FAILED` result with the
  last durable revision, while `SaveStore.save` validates state projections
  against the complete durable event history before any write or identical-save
  return. Fast-check properties cover monthly and non-month failures plus
  dangling references on new and idempotent saves.
- A failure to refresh the saved-world list after a successful save is a
  warning; it no longer hides already committed progress or reports a false
  persistence failure. Its fast-check property caught the mismatch before the
  fix.
- Only a rejected `SaveStore.save` transaction now reports `PERSISTENCE_FAILED`.
- Portable imports acquire the target world's writer lock before installing the
  head and objective archive. A locked target is refused without writing, and
  the previously active world lock is restored when possible; a fast-check
  property covers generated import archives.
- Import refusal status now distinguishes the imported timeline from the
  restored active world, so it does not claim the current tab is read-only when
  its prior writer lock was reacquired. Fast-check properties cover both
  previous-world branches and both restore-failure states.
- Snapshot-query errors remain operation errors, and manual-save failures
  publish the structured result with a null command ID. Fast-check properties
  cover both paths.
- Failed durable-head verification now blocks the active world and reports
  `RECOVERY_FAILED`; it never replaces an unreadable, corrupt or incompatible
  save with a fresh in-memory world. A fast-check property covers all three
  load-failure outcomes.
- Checkpoint recovery now refuses a current M2 head when its required archive
  header is missing. A generated property covers missing-header, missing-batch
  and fully missing archive shapes and verifies the damaged head/checkpoints
  remain untouched with no quarantine record.
- Current full regression passes 33 test files / 274 tests. Production
  Chromium and headless smoke pass; the keyboard-focus smoke uses real Tab
  navigation with a seeded property check instead of programmatic focus. The
  independent source re-review passed. The production-browser Playtest is
  recorded in `manual test/M2-playtest.md`, including final same-world and
  cross-world import-lock checks with direct screenshots. `npm run check`
  passed on the tested source, and `npm run smoke:browser` passed including
  dual-context determinism. The director accepted M2 on 2026-12-01; PR #1 was
  merged to `main` as `4641804`. The
  1,800-month performance report
  records a 13,173,755-byte portable envelope, refused under the approved
  8 MiB limit.
