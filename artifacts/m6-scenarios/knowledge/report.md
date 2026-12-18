# M6 scenario report — knowledge (M6-T-21)

- Status: **FAILED**
- Evidence kind: `mixed`
- Gate: M6-AC-10/11/12
- Protocol compliant: `true` (seeds frozen: `true`; months match: `true`)
- Seeds: m6-short-1, m6-short-2, m6-short-3, m6-know-1, m6-know-2, m6-know-3; months: 96
- Invariant problems: 8

## Gate checks
- Gate `M6-AC-10/11/12`: **FAILED**
  - [ ] `seeds-completed-without-invariant-violations` — 2/6 seeds completed cleanly
  - [x] `research-invention-with-traceable-chain` — 14 research inventions; 14/14 traceable to research_started + materials consumption
  - [x] `staged-knowledge-loss-with-reason` — 3 staged loss events (carriers_dead, archive_dissolved, carriers_dead)
  - [x] `loss-removes-ledger-bonus` — 3/3 staged bonus-drop checks ok
  - [x] `reinvention-after-loss` — 5 reinvention events; traceable=true
  - [x] `natural-loss-reported-not-required` — natural knowledge_lost events observed: 8 (distribution only; protocol does not require natural loss)

## Invariant failures (scenario FAILED — not a valid collapse)
- m6-short-1: advance rejected at month 5: INVARIANT_VIOLATION: [
  {
    "code": "custom",
    "path": [
      "civics",
      "research",
      1,
      "institutionId"
    ],
    "message": "Research host must be an active academy"
  }
]
- m6-short-1: run stopped early at month 4 of 96
- m6-short-3: advance rejected at month 18: INVARIANT_VIOLATION: [
  {
    "code": "custom",
    "path": [
      "civics",
      "research",
      1,
      "institutionId"
    ],
    "message": "Research host must be an active academy"
  }
]
- m6-short-3: run stopped early at month 17 of 96
- m6-know-1: advance rejected at month 6: INVARIANT_VIOLATION: [
  {
    "code": "custom",
    "path": [
      "civics",
      "research",
      2,
      "institutionId"
    ],
    "message": "Research host must be an active academy"
  }
]
- m6-know-1: run stopped early at month 5 of 36
- m6-know-3: advance rejected at month 7: INVARIANT_VIOLATION: M6 civics economy rejected: INSUFFICIENT_RESOURCES
- m6-know-3: run stopped early at month 6 of 36

## Per-seed results

### m6-short-1 (natural) — **failed**
- months: 4/96; hash: `sha256:188a7381b0fe1f2646451b21b618739d8d3c67b7f5de4059689d9b9ab34c73bf`
- tick ms p50/p95/p99: 310.4 / 610.2 / 610.2 (samples=4)
- currency 144; pop 6000 + casualties 0; settlements 6; offices 6
- first institution month: 1; first emergence institution month: 1
- institutions any/emergence: 2/2; villages player/NPC: 0/0; wars declared/shortages: 0/0
- knowledge invented: none; lost: none
- nation change timeline: none

### m6-short-2 (natural) — **completed**
- months: 96/96; hash: `sha256:8735ca51ce65be5acadd19b9f270c8de5895f97580e58427f06172ce83e3f799`
- tick ms p50/p95/p99: 1988.5 / 2084.9 / 2146.5 (samples=96)
- currency 144; pop 6000 + casualties 0; settlements 6; offices 6
- first institution month: 1; first emergence institution month: 1
- institutions any/emergence: 5/5; villages player/NPC: 0/0; wars declared/shortages: 0/0
- knowledge invented: 05:research@7, 06:research@12, 05:reinvention@17, 05:reinvention@31; lost: 04:carriers_dead@13, 05:carriers_dead@13, 02:carriers_dead@21, 06:carriers_dead@21, 03:carriers_dead@22, 05:carriers_dead@29, 01:carriers_dead@53, 05:carriers_dead@53
- nation change timeline: none

### m6-short-3 (natural) — **failed**
- months: 17/96; hash: `sha256:8b68a5739479d60ed510f5d88d13b00bfbb44dc4c37d3936bfdec40937263c05`
- tick ms p50/p95/p99: 1176.1 / 1909.3 / 1909.3 (samples=17)
- currency 144; pop 6000 + casualties 0; settlements 6; offices 6
- first institution month: 1; first emergence institution month: 1
- institutions any/emergence: 7/7; villages player/NPC: 0/0; wars declared/shortages: 0/0
- knowledge invented: 05:research@8, 07:research@12, 06:research@13, 09:research@15, 08:research@17; lost: none
- nation change timeline: none

### m6-know-1 (staged) — **failed**
- months: 5/36; hash: `sha256:7be3e738030622b819a64749c4dc4a31e92c74b65f8e1781fa8d18fcfe5e8fa8`
- tick ms p50/p95/p99: 442.8 / 788.2 / 788.2 (samples=5)
- currency 144; pop 6000 + casualties 0; settlements 6; offices 6
- first institution month: 1; first emergence institution month: 1
- institutions any/emergence: 6/6; villages player/NPC: 0/0; wars declared/shortages: 0/0
- knowledge invented: 05:reinvention@4; lost: 05:carriers_dead@1
- nation change timeline: none

### m6-know-2 (staged) — **completed**
- months: 36/36; hash: `sha256:3a928f71803e6fcad4df576c85106f70be16b8ec405f11d8c3d40ab3f84057ec`
- tick ms p50/p95/p99: 1986.8 / 2060.5 / 2061.6 (samples=36)
- currency 144; pop 6000 + casualties 0; settlements 8; offices 8
- first institution month: 1; first emergence institution month: 1
- institutions any/emergence: 10/10; villages player/NPC: 0/2; wars declared/shortages: 0/0
- knowledge invented: 06:research@5, 05:reinvention@8, 07:research@11, 08:research@14, 09:research@20, 10:research@27, 11:research@30, 12:research@35; lost: 05:archive_dissolved@2
- nation change timeline: 32:settlement_nation_changed:founding:shinobi-m6:settlement-v1+nation_000001 | 35:settlement_nation_changed:founding:shinobi-m6:settlement-v2+nation_000001

### m6-know-3 (staged) — **failed**
- months: 6/36; hash: `sha256:8e695b77ed1627c4a4131e055056d853adfa43cba31f675258bbf85fc8f4a6d5`
- tick ms p50/p95/p99: 459.0 / 958.4 / 958.4 (samples=6)
- currency 144; pop 6000 + casualties 0; settlements 7; offices 7
- first institution month: 1; first emergence institution month: 1
- institutions any/emergence: 5/5; villages player/NPC: 0/1; wars declared/shortages: 0/0
- knowledge invented: 05:reinvention@5; lost: 05:carriers_dead@1
- nation change timeline: 2:settlement_nation_changed:founding:shinobi-m6:settlement-v1+nation_000001
