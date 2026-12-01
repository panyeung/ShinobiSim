# Shinobi Chronicles

Original single-player browser ninja life simulator. This checkout is on
`feature/m2-subsystems`. M1 was accepted on 2026-11-29. M2 implementation now
covers relationships, inheritance, teaching, mortality, personal succession
and portable objective history; independent review and director playtest are
still pending. This is not a product release, and later campaign milestones
are not implemented.

## Quick start

Requires Node 22.12 or newer.

```sh
npm ci
npm run dev        # diagnostic UI at the printed local URL
npm test           # unit and integration tests
npm run build      # typecheck + production build in dist/
npm run check      # typecheck, lint, test, build, headless smoke
npm run smoke:browser
npm run report:m1:npc -- --seeds m1-npc-seed-01,m1-npc-seed-02 --months 360 --output artifacts/m1/npc-distribution.json
npm run baseline:m1 -- --seed m1-perf-fixed --output artifacts/m1/performance-baseline.json
npm run baseline:m2 -- --seed m2-perf-fixed --months 1800 --output artifacts/m2/performance-baseline.json
npx tsx tools/m2-long-run-report.ts --seeds m2-long-run-01,m2-long-run-02,m2-long-run-03,m2-long-run-04,m2-long-run-05,m2-long-run-06,m2-long-run-07,m2-long-run-08,m2-long-run-09,m2-long-run-10 --months 1800 --output artifacts/m2/long-run-report.json
```

Browser smoke builds the production bundle, serves it with `vite preview`, and
drives it in an installed Chrome or Edge:

```sh
npm run smoke:browser
# or set CHROME_PATH to a specific executable
```

## Current prototype

- Observer start with a deterministic roster, age/location/skill state, goals
  and one current training/travel activity per character.
- Explainable fixed-point goal/action selection, seeded tie-breaks, starvation
  bound, save/replay and travel path determinism.
- Explicit M0-to-M1 migration that retains and exports the validated M0 source.
- Keyboard-operable roster/inspector and compatibility-aware save controls.
- M2 explicit births, inherited traits, directed relationships, teaching,
  age-based death, focus succession and a durable objective-event archive.
- M2 portable exports include the complete retained event stream. Import into
  a conflicting saved world is refused; use a fresh storage partition to restore
  a different snapshot with the same world identity.

## M0 foundation

- Strict TypeScript, Vite build, Vitest suite and ESLint gate.
- Seeded SplitMix64 streams, integer month clock, stable IDs and canonical
  SHA-256 state hashes.
- Typed command/query envelope with revision preconditions, idempotent command
  IDs and atomic per-month commits with incremental worker progress.
- UI command IDs derived from the world, revision, requested months and month
  index, so the same seed and actions produce the same hash in any session.
- Web Worker service and promise client with progress and safe cancellation at
  month boundaries.
- IndexedDB saves with previous-head checkpoints, quarantine of damaged heads,
  checkpoint reinstall, per-month autosave before progress, persistent-storage
  requests and a guarded save that rejects stale writes from another tab.
- Exclusive per-world Web Locks ownership across same-origin tabs. A second tab
  loads the timeline read-only, and ownership is released on world switch or
  app disposal; browsers without Web Locks stay read-only rather than risk two
  writers.
- Validated JSON export/import, including derived `worldId`/`controllerId`
  checks, and a bounded command log.
- A diagnostic UI to create a world, advance or cancel time, save, load, export
  and import.
- Headless and browser smoke harnesses plus GitHub Actions CI.

## Documentation

Design and governance: `GAME_DESIGN.md`, `DECISIONS.md`, `ARCHITECTURE.md`,
`ROADMAP.md`, `TESTING.md`, `AGENTS.md`.

Implementation status and evidence: `docs/M0.md` and `docs/M1_TEST_PLAN.md`.
M1 design contract: `docs/M1_DESIGN.md`. Dependency and license baseline:
`docs/DEPENDENCIES.md`. Changes and acceptance state: `CHANGELOG.md`.

## Authority

`DECISIONS.md` records approved directions. Design documents propose details;
where they conflict, approved decisions win and material changes are escalated.
M0 passed independent QA and was accepted by the director on 2026-11-28. M1
passed independent QA and was accepted by the director on 2026-11-29 after an
observer-mode play review. The director accepted the documented mobile,
non-Chromium, offline-after-caching and screen-reader coverage gaps. M2 has not
started and requires separate director authorization.
