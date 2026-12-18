# M6 scenario report — war (M6-T-20)

- Status: **FAILED**
- Evidence kind: `staged`
- Gate: M6-AC-07/08/09
- Protocol compliant: `true` (seeds frozen: `true`; months match: `true`)
- Seeds: m6-war-1, m6-war-2, m6-war-3; months: 48
- Invariant problems: 2

## Gate checks
- Gate `M6-AC-07/08/09`: **FAILED**
  - [ ] `seeds-completed-without-invariant-violations` — 1/3 seeds completed cleanly
  - [ ] `all-seeds-declare-war` — 2/3 seeds declared a war
  - [x] `all-wars-end-in-allowed-outcomes` — 1 war endings: white_peace
  - [ ] `war-duration-at-most-24-months` — max durations: m6-war-1=none, m6-war-2=none, m6-war-3=1
  - [x] `war-supply-and-casualty-reconciliation` — 12/12 side-month rows reconcile
  - [x] `population-casualty-reconciliation` — 10/10 month checks reconcile
  - [x] `currency-144-and-population-6000` — currency 144,144,144; pop+casualties 6000,6000,6000
  - [x] `truce-blocks-redeclaration` — war_000001:recorded=true:redeclare=WAR_TRUCE_ACTIVE

## Invariant failures (scenario FAILED — not a valid collapse)
- m6-war-1: advance rejected at month 6: INVARIANT_VIOLATION: [
  {
    "code": "custom",
    "path": [
      "civics",
      "research",
      0,
      "institutionId"
    ],
    "message": "Research host must be an active academy"
  }
]
- m6-war-2: advance rejected at month 5: INVARIANT_VIOLATION: [
  {
    "code": "custom",
    "path": [
      "civics",
      "research",
      0,
      "institutionId"
    ],
    "message": "Research host must be an active academy"
  }
]

## Per-seed results

### m6-war-1 (staged) — **failed**
- months: 5/48; hash: `sha256:54aef52a1fe16924f427d5407f90f3304969d3132a977e93d13168357cb32ce2`
- tick ms p50/p95/p99: 451.9 / 799.0 / 799.0 (samples=5)
- currency 144; pop 5804 + casualties 196; settlements 6; offices 6
- first institution month: 1; first emergence institution month: 1
- institutions any/emergence: 4/4; villages player/NPC: 0/0; wars declared/shortages: 1/2
- knowledge invented: none; lost: none
- nation change timeline: none

### m6-war-2 (staged) — **failed**
- months: 4/48; hash: `sha256:10b0e2abaab03bcd9db31e2d0a0dbd8621bd9057de87bbf0b9ea5e683f930ebd`
- tick ms p50/p95/p99: 311.9 / 641.0 / 641.0 (samples=4)
- currency 144; pop 6000 + casualties 0; settlements 6; offices 6
- first institution month: 1; first emergence institution month: 1
- institutions any/emergence: 6/6; villages player/NPC: 0/0; wars declared/shortages: 0/0
- knowledge invented: none; lost: none
- nation change timeline: none

### m6-war-3 (staged) — **completed**
- months: 1/48; hash: `sha256:1441581632592c12a890b9a484e1edd383d70fac6d7c11c640989a7f3ca726b2`
- tick ms p50/p95/p99: 158.6 / 158.6 / 158.6 (samples=1)
- currency 144; pop 5960 + casualties 40; settlements 6; offices 6
- first institution month: 1; first emergence institution month: 1
- institutions any/emergence: 2/2; villages player/NPC: 0/0; wars declared/shortages: 1/0
- knowledge invented: none; lost: none
- nation change timeline: none
