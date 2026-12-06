# Architecture boundaries

The repository tree and exported APIs describe the implementation. This document records boundaries and design choices that code alone cannot explain.

## Authority flow

Presentation sends typed commands and queries through the worker boundary. The engine owns authoritative state transitions; persistence commits validated snapshots and history. UI code does not mutate simulation state directly. The simulation remains independent of DOM, network, wall clock, and language-model services.

## Determinism

Version engine rules, content, and RNG algorithms. Preserve deterministic replay by keeping random streams explicit and iteration/tie-breaking stable. Runtime behavior and compatibility are enforced by tests; do not treat this paragraph as a substitute for them.

## Change boundary

Keep state ownership with the module that defines its transitions. Add a module only when it gives a distinct owner or change boundary. Cross-module commits belong at the engine boundary. A task that changes an approved game rule requires a decision update before implementation.

Current milestone and integration status: [STATUS.md](STATUS.md). Implemented directories are listed by the checked-out `src/` tree, not duplicated here.
