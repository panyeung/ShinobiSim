# M6 scenario report — knowledge (M6-T-21)

- Status: **FAILED**
- Evidence kind: `mixed`
- Gate: M6-AC-10/11/12
- Protocol compliant: `true` (seeds frozen: `true`; months match: `true`)
- Seeds: m6-short-1, m6-short-2, m6-short-3, m6-know-1, m6-know-2, m6-know-3; months: 96
- Invariant problems: 2

## Gate checks
- Gate `M6-AC-10/11/12`: **FAILED**
  - [ ] `seeds-completed-without-invariant-violations` — 5/6 seeds completed cleanly
  - [x] `research-invention-with-traceable-chain` — 39 research inventions; 39/39 traceable to research_started + materials consumption
  - [x] `staged-knowledge-loss-with-reason` — 3 staged loss events (carriers_dead, archive_dissolved, carriers_dead)
  - [x] `loss-removes-ledger-bonus` — 3/3 staged bonus-drop checks ok
  - [x] `reinvention-after-loss` — 5 reinvention events; traceable=true
  - [x] `natural-loss-reported-not-required` — natural knowledge_lost events observed: 20 (distribution only; protocol does not require natural loss)

## Invariant failures (scenario FAILED — not a valid collapse)
- m6-short-1: advance rejected at month 59: INVARIANT_VIOLATION: [
  {
    "code": "custom",
    "path": [
      "civics",
      "institutions",
      1,
      "status"
    ],
    "message": "Active institution requires its blueprint knowledge unlock"
  }
]
- m6-short-1: run stopped early at month 58 of 96

## Per-seed results

### m6-short-1 (natural) — **failed**
- months: 58/96; hash: `sha256:2c325fabf9d3a04e185569337d0bf067d294923d81956a10eadfbaeba8ef8357`
- tick ms p50/p95/p99: 2636.0 / 3636.5 / 3919.1 (samples=58)
- currency 144; pop 6000 + casualties 0; settlements 6; offices 6
- first institution month: 1; first emergence institution month: 1
- institutions any/emergence: 7/7; villages player/NPC: 0/0; wars declared/shortages: 0/0
- knowledge invented: 05:research@8, 06:research@11, 08:research@12, 09:research@13, 10:research@16, 07:research@18, 11:research@21, 12:research@34; lost: none
- nation change timeline: none

### m6-short-2 (natural) — **completed**
- months: 96/96; hash: `sha256:5b6bfb28ac025c0d88c32887d14cb3cab98c0526429210299ee9e74d9fabcbea`
- tick ms p50/p95/p99: 3567.7 / 3777.5 / 4215.7 (samples=96)
- currency 144; pop 6000 + casualties 0; settlements 6; offices 6
- first institution month: 1; first emergence institution month: 1
- institutions any/emergence: 5/5; villages player/NPC: 0/0; wars declared/shortages: 0/0
- knowledge invented: 05:research@7, 06:research@12, 05:reinvention@17, 05:reinvention@31; lost: 04:carriers_dead@13, 05:carriers_dead@13, 02:carriers_dead@21, 06:carriers_dead@21, 03:carriers_dead@22, 05:carriers_dead@29, 01:carriers_dead@53, 05:carriers_dead@53
- nation change timeline: none

### m6-short-3 (natural) — **completed**
- months: 96/96; hash: `sha256:bf86eb1bd3d69286dd705d1086f47842f82c4f9336b4243f7108d6226d7da478`
- tick ms p50/p95/p99: 3544.0 / 3753.0 / 3997.5 (samples=96)
- currency 144; pop 6000 + casualties 0; settlements 6; offices 6
- first institution month: 1; first emergence institution month: 1
- institutions any/emergence: 6/6; villages player/NPC: 0/0; wars declared/shortages: 0/0
- knowledge invented: 05:research@8, 07:research@15, 06:research@20, 08:research@23, 09:research@26, 10:research@29, 11:research@33, 12:research@41; lost: 04:carriers_dead@32, 07:carriers_dead@32, 08:carriers_dead@32, 01:carriers_dead@94, 02:carriers_dead@94, 03:carriers_dead@94, 05:carriers_dead@94, 06:carriers_dead@94, 09:carriers_dead@94, 10:carriers_dead@94, 11:carriers_dead@94, 12:carriers_dead@94
- nation change timeline: none

### m6-know-1 (staged) — **completed**
- months: 36/36; hash: `sha256:5e562f51e643095974be88863e31e790993ddb5bf959eadce400abe8948e4ea2`
- tick ms p50/p95/p99: 3064.3 / 3583.6 / 3601.8 (samples=36)
- currency 144; pop 6000 + casualties 0; settlements 7; offices 7
- first institution month: 1; first emergence institution month: 1
- institutions any/emergence: 13/13; villages player/NPC: 0/1; wars declared/shortages: 0/0
- knowledge invented: 05:reinvention@4, 06:research@6, 08:research@8, 11:research@10, 09:research@11, 07:research@12, 10:research@16, 12:research@18; lost: 05:carriers_dead@1
- nation change timeline: 36:settlement_nation_changed:founding:shinobi-m6:settlement-v1+nation_000001

### m6-know-2 (staged) — **completed**
- months: 36/36; hash: `sha256:3a928f71803e6fcad4df576c85106f70be16b8ec405f11d8c3d40ab3f84057ec`
- tick ms p50/p95/p99: 3062.5 / 3521.7 / 3572.4 (samples=36)
- currency 144; pop 6000 + casualties 0; settlements 8; offices 8
- first institution month: 1; first emergence institution month: 1
- institutions any/emergence: 10/10; villages player/NPC: 0/2; wars declared/shortages: 0/0
- knowledge invented: 06:research@5, 05:reinvention@8, 07:research@11, 08:research@14, 09:research@20, 10:research@27, 11:research@30, 12:research@35; lost: 05:archive_dissolved@2
- nation change timeline: 32:settlement_nation_changed:founding:shinobi-m6:settlement-v1+nation_000001 | 35:settlement_nation_changed:founding:shinobi-m6:settlement-v2+nation_000001

### m6-know-3 (staged) — **completed**
- months: 36/36; hash: `sha256:288d0be9df5d99e98f5ad7cf47d34516432df2609664ab5362c907cc0b965dfa`
- tick ms p50/p95/p99: 3084.6 / 3632.1 / 3691.2 (samples=36)
- currency 144; pop 6000 + casualties 0; settlements 8; offices 8
- first institution month: 1; first emergence institution month: 1
- institutions any/emergence: 14/14; villages player/NPC: 0/2; wars declared/shortages: 0/0
- knowledge invented: 05:reinvention@5, 07:research@7, 06:research@10, 09:research@11, 11:research@11, 08:research@12, 10:research@14, 12:research@17; lost: 05:carriers_dead@1
- nation change timeline: 2:settlement_nation_changed:founding:shinobi-m6:settlement-v1+nation_000001 | 31:settlement_nation_changed:founding:shinobi-m6:settlement-v2+nation_000001
