# M6 scenario report — war (M6-T-20)

- Status: **PASSED**
- Evidence kind: `staged`
- Gate: M6-AC-07/08/09
- Protocol compliant: `true` (seeds frozen: `true`; months match: `true`)
- Seeds: m6-war-1, m6-war-2, m6-war-3; months: 48
- Invariant problems: 0

## Gate checks
- Gate `M6-AC-07/08/09`: **PASSED**
  - [x] `seeds-completed-without-invariant-violations` — 3/3 seeds completed cleanly
  - [x] `all-seeds-declare-war` — 3/3 seeds declared a war
  - [x] `all-wars-end-in-allowed-outcomes` — 3 war endings: victory, victory, white_peace
  - [x] `war-duration-at-most-24-months` — max durations: m6-war-1=17, m6-war-2=2, m6-war-3=1
  - [x] `war-supply-and-casualty-reconciliation` — 44/44 side-month rows reconcile
  - [x] `population-casualty-reconciliation` — 48/48 month checks reconcile
  - [x] `currency-144-and-population-6000` — currency 144,144,144; pop+casualties 6000,6000,6000
  - [x] `truce-blocks-redeclaration` — war_000001:recorded=true:redeclare=WAR_TRUCE_ACTIVE, war_000001:recorded=true:redeclare=WAR_TRUCE_ACTIVE, war_000001:recorded=true:redeclare=WAR_TRUCE_ACTIVE

## Seed roles
- m6-war-1: staging=`player_declares`, role=`player_declares` (staged)
- m6-war-2: staging=`npc_declares`, role=`npc_declares` (staged)
- m6-war-3: staging=`npc_declares_then_propose_peace`, role=`npc_declares_then_player_propose_peace` (staged)

## Per-seed results

### m6-war-1 (staged) — **completed**
- months: 17/48; hash: `sha256:287ad570bc5240214519c2f591840bfa0b2ddc33a733c4976fbf7985d507e502`
- tick ms p50/p95/p99: 804.8 / 1091.4 / 1091.4 (samples=17)
- currency 144; pop 5371 + casualties 629; settlements 7; offices 7
- first institution month: 1; first emergence institution month: 1
- institutions any/emergence: 12/12; villages player/NPC: 0/1; wars declared/shortages: 1/24
- knowledge invented: 06:research@9, 05:research@11, 07:research@11, 08:research@15, 09:research@16; lost: none
- nation change timeline: 12:settlement_nation_changed:founding:shinobi-m6:settlement-v1+nation_000001 | 17:settlement_nation_changed:conquest:shinobi-m3:settlement-s2+nation_000001+nation_000002

### m6-war-2 (staged) — **completed**
- months: 17/48; hash: `sha256:bfa19447072aba239c18fc93c1483d9edd4ef9d9b43aa1342558469df0d02dc4`
- tick ms p50/p95/p99: 811.4 / 1089.5 / 1089.5 (samples=17)
- currency 144; pop 5881 + casualties 119; settlements 7; offices 7
- first institution month: 1; first emergence institution month: 1
- institutions any/emergence: 14/14; villages player/NPC: 0/1; wars declared/shortages: 1/0
- knowledge invented: 05:research@10, 06:research@12, 07:research@14, 08:research@16, 09:research@16; lost: none
- nation change timeline: 7:settlement_nation_changed:founding:shinobi-m6:settlement-v1+nation_000002 | 17:settlement_nation_changed:conquest:shinobi-m3:settlement-s5+nation_000002+nation_000001

### m6-war-3 (staged) — **completed**
- months: 14/48; hash: `sha256:5229ea6a7d2e7539c8b62ea30457906f08e271cc12969811c446ebeecb02b272`
- tick ms p50/p95/p99: 638.1 / 1077.0 / 1077.0 (samples=14)
- currency 144; pop 5920 + casualties 80; settlements 7; offices 7
- first institution month: 1; first emergence institution month: 1
- institutions any/emergence: 17/17; villages player/NPC: 0/1; wars declared/shortages: 1/0
- knowledge invented: 06:research@9, 07:research@13; lost: none
- nation change timeline: 7:settlement_nation_changed:founding:shinobi-m6:settlement-v1+nation_000001
