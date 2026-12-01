# Unresolved implementation decisions
These are not contradictions of the approved design. Resolve during the relevant stage, or obtain director approval when they affect creative direction.

## Director selections recorded for M1 (2026-11-28)

These stage choices do not amend the 31 binding decisions in `DECISIONS.md`:

| Topic | Selected direction | Status |
|---|---|---|
| Travel foundation | Small explicit route graph in M1 | Selected; exact graph and durations remain provisional fixtures |
| M1 psychology | Defer full temperament and belief systems | Selected; goal/action utility and bounded decision memory remain in M1 |
| M0 saves | Build explicit M0-to-M1 migration in M1; retain and export the M0 source | Implemented and accepted in M1 on 2026-11-29 |

The director accepted the M1 design and test contract on 2026-11-29 after an
observer-mode play review. Formula and balance values remain provisional
prototype values and do not amend the 31 binding decisions. The director also
accepted the documented mobile, non-Chromium, offline-after-caching and
screen-reader coverage gaps.

## M2 selections recorded (2026-11-29)

M2 and its design/test contract are approved. Execution is subsystem-first
with final integration. Codex writes and records expected-red tests before
OpenCode2 implements. These approvals do not amend the 31 binding decisions:

| Topic | Selected direction | Status |
|---|---|---|
| Births | Explicit deterministic birth commands; defer fertility/pregnancy to M5 | Selected |
| Observer focus | Focus any living NPC; succession transfers focus; no eligible heir returns to observer mode | Selected |
| Oversized archive export | Refuse above 8,388,608 UTF-8 bytes; no compression format | Selected |
| Numeric M2 rules and caps | Approved baseline in `docs/M2_DESIGN.md`; evidence-based tuning updates the contract and tests | Approved 2026-11-29 |
| Property-test dependency | fast-check 4.11.0, MIT, dev-only; keep deterministic example tests | Approved 2026-11-29; installed |

| Topic | Current proposal or uncertainty | Resolve |
|---|---|---|
| Title and original lore | Shinobi Chronicles / 忍界物语 is a working title; names and art not finalized | Before public branding |
| Repository and agents | Dedicated project; actual location, orchestrator, workers and subscriptions unselected | Before M0 |
| Genetics | M2 inheritance and mutation baseline approved 2026-11-29; special bloodlines and awakening rules remain open | Later design stage |
| Succession | M2 succession order and no-heir observer fallback approved 2026-11-29; voluntary retirement remains open | Later design stage |
| Balance | Non-M2 population, lifespan, power-rank, training and resource rates remain provisional | M1–M5 |
| Combat | Round mechanics, energy costs, morale and tactical thresholds provisional | M4 |
| World scale | MVP and full-world counts are targets, not measured capacity | M3–M5 |
| Performance | 200 ms monthly tick and 30 s prehistory targets unbenchmarked | M0–M5 |
| Historical fast mode | Approximation policy and replay compatibility need validation | M5–M8 |
| Supernatural | Exact immortality/transcendence limits and creature playability open | M7 |
| Archives | M2 proposes a durable objective-event archive and direct M0/M1 migrations; retention and timeline branches remain later-stage questions | M2–M8 |
| Mods | DSL operations, schema and total-conversion boundaries open | M0–M9 |
| Cloud | Provider, privacy, sync conflicts and cost not selected | Optional later |

M2 numeric and dependency approvals are recorded above; later-stage questions remain open.

## M3 work-order selection (2026-12-01)

The director selected **freeze shared contracts first, then develop independent subsystems in parallel, and integrate afterward**. This records the development sequence only; it does not approve the M3 design, numerical rules, renderer, capacity changes, or implementation. The shared contract must name one owner and freeze state, content, command, event, query, monthly-order and migration boundaries before dependent subsystem tasks begin. Parallel tasks must use isolated branches/worktrees and explicit paths, dependencies and acceptance evidence. See `docs/M3_DESIGN.md` and `docs/M3_TEST_PLAN.md`.
