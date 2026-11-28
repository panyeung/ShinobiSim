# Shinobi Chronicles

Original single-player browser ninja life simulator. This repository currently
contains the **M0 deterministic foundation**, not the full game: a headless
TypeScript engine, a Web Worker boundary, IndexedDB saves and a minimal
diagnostic page. Gameplay begins at M1.

## Quick start

Requires Node 22.12 or newer.

```sh
npm ci
npm run dev        # diagnostic UI at the printed local URL
npm test           # unit and integration tests
npm run build      # typecheck + production build in dist/
npm run check      # typecheck, lint, test, build, headless smoke
```

Browser smoke builds the production bundle, serves it with `vite preview`, and
drives it in an installed Chrome or Edge:

```sh
npm run smoke:browser
# or set CHROME_PATH to a specific executable
```

## What M0 includes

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

Implementation status and evidence: `docs/M0.md`. Dependency and license
baseline: `docs/DEPENDENCIES.md`. Released changes: `CHANGELOG.md`.

## Authority

`DECISIONS.md` records approved directions. Design documents propose details;
where they conflict, approved decisions win and material changes are escalated.
M0 passed Codex independent QA and was accepted by the director on 2026-11-28.
The accepted foundation is merged into `main` at `cb68838`.
