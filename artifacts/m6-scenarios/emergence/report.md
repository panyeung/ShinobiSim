# M6 scenario report — emergence (M6-T-19)

- Status: **FAILED**
- Evidence kind: `natural`
- Gate: M6-AC-01
- Protocol compliant: `true` (seeds frozen: `true`; months match: `true`)
- Seeds: m6-campaign-1, m6-campaign-2, m6-campaign-3; months: 120
- Invariant problems: 6

## Gate checks
- Gate `M6-AC-01`: **FAILED**
  - [ ] `seeds-completed-without-invariant-violations` — 0/3 seeds completed cleanly
  - [x] `at-least-two-seeds-with-nation-change` — 2 seeds show a political change (need >=2)
  - [x] `nation-change-reasons-in-closed-enum` — 3/3 changes have an enum reason
  - [x] `nation-change-traceable-triggers` — 3/3 changes are traceable
  - [x] `all-seeds-show-emergence-institution` — 3/3 seeds founded an institution by emergence
  - [x] `canonical-hashes-distinct` — 3/3 distinct canonical hashes

## Invariant failures (scenario FAILED — not a valid collapse)
- m6-campaign-1: advance rejected at month 11: INVARIANT_VIOLATION: M6 civics economy rejected: INSUFFICIENT_RESOURCES
- m6-campaign-1: run stopped early at month 10 of 120
- m6-campaign-2: advance rejected at month 18: INVARIANT_VIOLATION: M6 civics economy rejected: INSUFFICIENT_RESOURCES
- m6-campaign-2: run stopped early at month 17 of 120
- m6-campaign-3: advance rejected at month 11: INVARIANT_VIOLATION: M6 civics economy rejected: INSUFFICIENT_RESOURCES
- m6-campaign-3: run stopped early at month 10 of 120

## Per-seed results

### m6-campaign-1 (natural) — **failed**
- months: 10/120; hash: `sha256:2c22fdafa061370acd55d829516458cd3e0288535d216bbb0f015f22d6be8acf`
- tick ms p50/p95/p99: 794.7 / 1548.5 / 1548.5 (samples=10)
- currency 144; pop 6000 + casualties 0; settlements 8; offices 8
- first institution month: 2; first emergence institution month: 2
- institutions any/emergence: 10/10; villages player/NPC: 0/2; wars declared/shortages: 0/0
- knowledge invented: 06:research@10, 07:research@10; lost: none
- nation change timeline: 4:settlement_nation_changed:founding:shinobi-m6:settlement-v1+nation_000002 | 8:settlement_nation_changed:founding:shinobi-m6:settlement-v2+nation_000001

### m6-campaign-2 (natural) — **failed**
- months: 17/120; hash: `sha256:cd29e5dbcd9493b2a577c2b096b0a6930740ac14bd32e191c141a8ab618dacf5`
- tick ms p50/p95/p99: 1361.8 / 2059.3 / 2059.3 (samples=17)
- currency 144; pop 6000 + casualties 0; settlements 6; offices 6
- first institution month: 5; first emergence institution month: 5
- institutions any/emergence: 11/11; villages player/NPC: 0/0; wars declared/shortages: 0/0
- knowledge invented: 07:research@16, 05:research@17, 06:research@17; lost: none
- nation change timeline: none

### m6-campaign-3 (natural) — **failed**
- months: 10/120; hash: `sha256:9f77a6871d3fc98d83aed0613e12a230b18187ca4fb48e14df9c953ea5549714`
- tick ms p50/p95/p99: 804.6 / 1586.2 / 1586.2 (samples=10)
- currency 144; pop 6000 + casualties 0; settlements 7; offices 7
- first institution month: 1; first emergence institution month: 1
- institutions any/emergence: 13/13; villages player/NPC: 0/1; wars declared/shortages: 0/0
- knowledge invented: 06:research@8, 05:research@9, 07:research@10; lost: none
- nation change timeline: 1:settlement_nation_changed:founding:shinobi-m6:settlement-v1+nation_000001
