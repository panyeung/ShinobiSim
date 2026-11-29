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
  mobile, non-Chromium, offline-after-caching and screen-reader gaps. M2 remains
  unstarted pending separate authorization.
