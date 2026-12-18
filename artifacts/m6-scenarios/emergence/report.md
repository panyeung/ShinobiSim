# M6 scenario report — emergence (M6-T-19)

- Status: **PASSED**
- Evidence kind: `natural`
- Gate: M6-AC-01
- Protocol compliant: `true` (seeds frozen: `true`; months match: `true`)
- Seeds: m6-campaign-1, m6-campaign-2, m6-campaign-3; months: 120
- Invariant problems: 0

## Gate checks
- Gate `M6-AC-01`: **PASSED**
  - [x] `seeds-completed-without-invariant-violations` — 3/3 seeds completed cleanly
  - [x] `at-least-two-seeds-with-nation-change` — 3 seeds show a political change (need >=2)
  - [x] `nation-change-reasons-in-closed-enum` — 9/9 changes have an enum reason
  - [x] `nation-change-traceable-triggers` — 9/9 changes are traceable
  - [x] `all-seeds-show-emergence-institution` — 3/3 seeds founded an institution by emergence
  - [x] `canonical-hashes-distinct` — 3/3 distinct canonical hashes

## Per-seed results

### m6-campaign-1 (natural) — **completed**
- months: 120/120; hash: `sha256:25ca7b619191d66f51ef2bb25008e0386f562a04217e5c8322b59a0401220375`
- tick ms p50/p95/p99: 2581.1 / 3010.0 / 3054.4 (samples=120)
- currency 144; pop 6000 + casualties 0; settlements 10; offices 10
- first institution month: 2; first emergence institution month: 2
- institutions any/emergence: 23/23; villages player/NPC: 0/4; wars declared/shortages: 0/0
- knowledge invented: 05:research@10, 06:research@10, 07:research@11, 08:research@11, 09:research@16, 11:research@17, 10:research@19, 12:research@24; lost: none
- nation change timeline: 4:settlement_nation_changed:founding:shinobi-m6:settlement-v1+nation_000002 | 8:settlement_nation_changed:founding:shinobi-m6:settlement-v2+nation_000001 | 35:settlement_nation_changed:founding:shinobi-m6:settlement-v3+nation_000001 | 106:settlement_nation_changed:founding:shinobi-m6:settlement-v4+nation_000001

### m6-campaign-2 (natural) — **completed**
- months: 120/120; hash: `sha256:60585c75d730da9821c3bd05791ce0a5b762bcfa31928fb031690d256a821fc8`
- tick ms p50/p95/p99: 2931.4 / 3032.7 / 3093.1 (samples=120)
- currency 144; pop 6000 + casualties 0; settlements 8; offices 8
- first institution month: 5; first emergence institution month: 5
- institutions any/emergence: 17/17; villages player/NPC: 0/2; wars declared/shortages: 0/0
- knowledge invented: 07:research@16, 05:research@17, 06:research@17, 08:research@19, 09:research@19, 11:research@23, 10:research@24, 12:research@29; lost: none
- nation change timeline: 27:settlement_nation_changed:founding:shinobi-m6:settlement-v1+nation_000001 | 57:settlement_nation_changed:founding:shinobi-m6:settlement-v2+nation_000001

### m6-campaign-3 (natural) — **completed**
- months: 120/120; hash: `sha256:e2382ebd911d82aa624b14f3f41ffa9aaa6be4767586f79eb1944e0871124113`
- tick ms p50/p95/p99: 2660.4 / 3030.5 / 4344.3 (samples=120)
- currency 144; pop 6000 + casualties 0; settlements 9; offices 9
- first institution month: 1; first emergence institution month: 1
- institutions any/emergence: 22/22; villages player/NPC: 0/3; wars declared/shortages: 0/0
- knowledge invented: 06:research@8, 05:research@9, 07:research@10, 08:research@12, 09:research@12, 11:research@16, 10:research@18, 12:research@20; lost: none
- nation change timeline: 1:settlement_nation_changed:founding:shinobi-m6:settlement-v1+nation_000001 | 16:settlement_nation_changed:founding:shinobi-m6:settlement-v2+nation_000001 | 57:settlement_nation_changed:founding:shinobi-m6:settlement-v3+nation_000001
