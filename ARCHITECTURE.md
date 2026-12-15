# Architecture boundaries

The repository tree and exported APIs describe the implementation. This document records boundaries and design choices that code alone cannot explain.

## Authority flow

Presentation sends typed commands and queries through the worker boundary. The engine owns authoritative state transitions; persistence commits validated snapshots and history. UI code does not mutate simulation state directly. The simulation remains independent of DOM, network, wall clock, and language-model services.

## Determinism

Version engine rules, content, and RNG algorithms. Preserve deterministic replay by keeping random streams explicit and iteration/tie-breaking stable. Runtime behavior and compatibility are enforced by tests; do not treat this paragraph as a substitute for them.

## Change boundary

Keep state ownership with the module that defines its transitions. Add a module only when it gives a distinct owner or change boundary. Cross-module commits belong at the engine boundary. A task that changes an approved game rule requires a decision update before implementation.

Current milestone and integration status: [STATUS.md](STATUS.md). Implemented directories are listed by the checked-out `src/` tree, not duplicated here.

## M5 module ownership and call entries

M5 keeps the existing authority flow: presentation sends typed commands/queries through the worker boundary, the engine owns every state transition, and persistence commits only validated snapshots and complete archives. Frozen M0–M4 modules remain unchanged and keep their old validators, budgets and stores. The frozen M5 shared contract is `src/simulation/core/m5Types.ts` + `m5Commands.ts` + `m5Budget.ts`; these files hold all constants, strict schemas, command/rejection/result unions and the pure budget guard, and no other module copies their literals.

| Planned M5 path | Owner / call entry |
|---|---|
| `src/simulation/core/m5Types.ts` | M5-11 shared contract: versions/formats/IDs/capacity/content constants, strict Zod schemas for schema-7 state additions, v1–v5 archive event union and dedicated v5 variants, content records, sandbox settings, clan leadership and the scaled mortality/bloodline pure helpers |
| `src/simulation/core/m5Commands.ts` | M5-11 shared contract: strict closed M5 command union (M2 + M3/M4 inherited commands + `start_training`, `start_free_travel`, `avoid_conflict`, `set_sandbox_settings`), closed rejection-code union, command result schema, per-command event caps and `m5CommandFingerprint` |
| `src/simulation/core/m5Budget.ts` | M5-11 shared contract: pure `checkM5EventBudget` guard and frozen monthly class/envelope constants |
| `src/simulation/core/m5Content.ts` | M5-12 production content pack `shinobi-m5@1.0.0` binding from the strict `m5Types` content-record schemas; reads frozen M1/M3/M4 registries and never edits `registry.ts` or `m4Content.ts` |
| `src/simulation/sandbox/**` | M5-13 sandbox settings domain: validates `set_sandbox_settings` changes and exposes scaled lifespan threshold/hazard logic using the `m5Types` helpers; no edits to frozen M2/M3/M4 monthly code |
| `src/simulation/politics/clanLeadership.ts` | M5-14 clan leadership domain: deterministic successor ranking, vacancy appointment and `clan_leader_changed` event drafts; hands transitions to the engine for commit |
| `src/simulation/actions/m5Actions.ts` | M5-15 player actions: validates and drafts `training_started`, `free_travel_started` and `conflict_avoided` operations using M1 activity/travel rules and the M3 same-province rule; no direct persistence or cross-slice mutation |
| `src/simulation/core/m5State.ts` + `m5Engine.ts` | M5-16 sole cross-slice coordinator/committer: composes schema-7 state validation, dispatches every M5 command/monthly phase, owns atomic budget checks, event append, revision/command-log and cross-slice commits |
| `src/persistence/m5Archive.ts`, `m5Migration.ts`, `m5Store.ts` | M5-17 format-4 durable header/nested portable history, M3→M5/M4→M5 migration chains, and IndexedDB `shinobi-chronicles-m5` version 1 object store `m5Worlds`; frozen M3/M4 stores remain untouched |
| `src/workers/m5Protocol.ts`, `m5EngineService.ts`, `m5EngineClient.ts`, `m5Worker.ts` | M5-18 worker boundary: typed M5 command/query/result protocol, archive-budget context assembly, IndexedDB lifecycle and single-writer lock wiring |
| `src/app/**` | M5-19/M5-20 presentation: responsive player loop, history view, sandbox settings UI and `zh-CN` localization; never mutates simulation state directly |
| `tools/m5-*.ts*` | M5-21/M5-22 verification tooling: M5 long-run distribution reporting, performance baseline and browser smoke scripts; no claim of M5 scripts before they exist |
