# M6 scenario report — village (M6-T-22)

- Status: **PASSED**
- Evidence kind: `mixed`
- Gate: M6-AC-04
- Protocol compliant: `true` (seeds frozen: `true`; months match: `true`)
- Seeds: m6-campaign-1, m6-found-1; months: 24
- Invariant problems: 0

## Gate checks
- Gate `M6-AC-04`: **PASSED**
  - [x] `seeds-completed-without-invariant-violations` — 2/2 seeds completed cleanly
  - [x] `player-village-command-path` — 1 player village foundings
  - [x] `npc-staged-village-path` — 1 NPC village foundings
  - [x] `governor-is-not-office-holder` — 2/2 governors held no office before founding
  - [x] `seven-settlements-and-seven-offices` — m6-campaign-1:7/7, m6-found-1:7/7
  - [x] `currency-and-population-conserved` — m6-campaign-1:currency=144:pop=6000, m6-found-1:currency=144:pop=6000

## Per-seed results

### m6-campaign-1 (natural) — **completed**
- months: 2/24; hash: `sha256:6ea4bdf95ae35c7ee5e55da3114a75dd76029a845800476031dee3cce09220ba`
- tick ms p50/p95/p99: 182.9 / 255.2 / 255.2 (samples=2)
- currency 144; pop 6000 + casualties 0; settlements 7; offices 7
- first institution month: 2; first emergence institution month: 2
- institutions any/emergence: 1/1; villages player/NPC: 1/0; wars declared/shortages: 0/0
- knowledge invented: none; lost: none
- nation change timeline: none

### m6-found-1 (staged) — **completed**
- months: 19/24; hash: `sha256:a55d04c92a188c5d43bd2391f4268c0ce464aa1830e75c48392d8d2b72b13ee8`
- tick ms p50/p95/p99: 1087.1 / 1384.4 / 1384.4 (samples=19)
- currency 144; pop 6000 + casualties 0; settlements 7; offices 7
- first institution month: 2; first emergence institution month: 2
- institutions any/emergence: 8/8; villages player/NPC: 0/1; wars declared/shortages: 0/0
- knowledge invented: 05:research@7, 06:research@10, 07:research@12, 08:research@14, 09:research@15, 11:research@19; lost: none
- nation change timeline: 19:settlement_nation_changed:founding:shinobi-m6:settlement-v1+nation_000001
