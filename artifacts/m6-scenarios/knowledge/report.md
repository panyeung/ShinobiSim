# M6 scenario report — knowledge (M6-T-21)

- Status: **PASSED**
- Evidence kind: `mixed`
- Gate: M6-AC-10/11/12
- Protocol compliant: `true` (seeds frozen: `true`; months match: `true`)
- Seeds: m6-short-1, m6-short-2, m6-short-3, m6-know-1, m6-know-2, m6-know-3; months: 96
- Invariant problems: 0
- Disclosure: Natural short-lifespan seeds report distributions only; the protocol does not require natural knowledge loss. Staged loss fixtures guarantee the loss/reinvention evidence. traceKnowledgeInventions scope: every non-initial knowledge_invented is traced to a research_started project with the same knowledgeId; traceable requires at least one host-settlement materials consumption ledger entry between startMonthIndex and inventionMonthIndex; inventionMonthIndex is the knowledge_invented event month; reinvention-after-loss pairs each staged seed knowledge_lost with a traceable same-seed, same-knowledgeId reinvention at inventionMonthIndex >= loss monthIndex.

## Gate checks
- Gate `M6-AC-10/11/12`: **PASSED**
  - [x] `seeds-completed-without-invariant-violations` — 6/6 seeds completed cleanly
  - [x] `research-invention-with-traceable-chain` — 39 research inventions; 39/39 traceable to research_started + materials consumption
  - [x] `staged-knowledge-loss-with-reason` — 3 staged loss events (carriers_dead, archive_dissolved, carriers_dead)
  - [x] `loss-removes-ledger-bonus` — 3/3 staged bonus-drop checks ok
  - [x] `reinvention-after-loss` — 3/3 staged losses paired with a traceable same-seed same-knowledge reinvention at or after the loss month
  - [x] `natural-loss-reported-not-required` — natural knowledge_lost events observed: 32 (distribution only; protocol does not require natural loss)

## Per-seed results

### m6-short-1 (natural) — **completed**
- months: 96/96; hash: `sha256:075a156c1091f1e7e64f33c2e9c7d4314ede2f2223e7fa09dca734a6e7c207ac`
- tick ms p50/p95/p99: 1096.4 / 1118.6 / 1127.2 (samples=96)
- currency 144; pop 6000 + casualties 0; settlements 6; offices 6
- first institution month: 1; first emergence institution month: 1
- institutions any/emergence: 7/7; villages player/NPC: 0/0; wars declared/shortages: 0/0
- knowledge invented: 05:research@8, 06:research@11, 08:research@12, 09:research@13, 10:research@16, 07:research@18, 11:research@21, 12:research@34; lost: 10:carriers_dead@59, 11:carriers_dead@59, 12:carriers_dead@59, 09:archive_dissolved@60, 01:carriers_dead@67, 02:carriers_dead@67, 05:carriers_dead@67, 08:carriers_dead@67, 06:carriers_dead@67, 03:archive_dissolved@70, 04:archive_dissolved@70, 07:archive_dissolved@70
- nation change timeline: none

### m6-short-2 (natural) — **completed**
- months: 96/96; hash: `sha256:5b6bfb28ac025c0d88c32887d14cb3cab98c0526429210299ee9e74d9fabcbea`
- tick ms p50/p95/p99: 1200.6 / 1980.5 / 2238.7 (samples=96)
- currency 144; pop 6000 + casualties 0; settlements 6; offices 6
- first institution month: 1; first emergence institution month: 1
- institutions any/emergence: 5/5; villages player/NPC: 0/0; wars declared/shortages: 0/0
- knowledge invented: 05:research@7, 06:research@12, 05:reinvention@17, 05:reinvention@31; lost: 04:carriers_dead@13, 05:carriers_dead@13, 02:carriers_dead@21, 06:carriers_dead@21, 03:carriers_dead@22, 05:carriers_dead@29, 01:carriers_dead@53, 05:carriers_dead@53
- nation change timeline: none

### m6-short-3 (natural) — **completed**
- months: 96/96; hash: `sha256:bf86eb1bd3d69286dd705d1086f47842f82c4f9336b4243f7108d6226d7da478`
- tick ms p50/p95/p99: 1343.4 / 1763.5 / 2072.3 (samples=96)
- currency 144; pop 6000 + casualties 0; settlements 6; offices 6
- first institution month: 1; first emergence institution month: 1
- institutions any/emergence: 6/6; villages player/NPC: 0/0; wars declared/shortages: 0/0
- knowledge invented: 05:research@8, 07:research@15, 06:research@20, 08:research@23, 09:research@26, 10:research@29, 11:research@33, 12:research@41; lost: 04:carriers_dead@32, 07:carriers_dead@32, 08:carriers_dead@32, 01:carriers_dead@94, 02:carriers_dead@94, 03:carriers_dead@94, 05:carriers_dead@94, 06:carriers_dead@94, 09:carriers_dead@94, 10:carriers_dead@94, 11:carriers_dead@94, 12:carriers_dead@94
- nation change timeline: none

### m6-know-1 (staged) — **completed**
- months: 36/36; hash: `sha256:5e562f51e643095974be88863e31e790993ddb5bf959eadce400abe8948e4ea2`
- tick ms p50/p95/p99: 1151.2 / 1330.6 / 1365.2 (samples=36)
- currency 144; pop 6000 + casualties 0; settlements 7; offices 7
- first institution month: 1; first emergence institution month: 1
- institutions any/emergence: 13/13; villages player/NPC: 0/1; wars declared/shortages: 0/0
- knowledge invented: 05:reinvention@4, 06:research@6, 08:research@8, 11:research@10, 09:research@11, 07:research@12, 10:research@16, 12:research@18; lost: 05:carriers_dead@1
- nation change timeline: 36:settlement_nation_changed:founding:shinobi-m6:settlement-v1+nation_000001

### m6-know-2 (staged) — **completed**
- months: 36/36; hash: `sha256:3a928f71803e6fcad4df576c85106f70be16b8ec405f11d8c3d40ab3f84057ec`
- tick ms p50/p95/p99: 1306.8 / 1358.0 / 1399.9 (samples=36)
- currency 144; pop 6000 + casualties 0; settlements 8; offices 8
- first institution month: 1; first emergence institution month: 1
- institutions any/emergence: 10/10; villages player/NPC: 0/2; wars declared/shortages: 0/0
- knowledge invented: 06:research@5, 05:reinvention@8, 07:research@11, 08:research@14, 09:research@20, 10:research@27, 11:research@30, 12:research@35; lost: 05:archive_dissolved@2
- nation change timeline: 32:settlement_nation_changed:founding:shinobi-m6:settlement-v1+nation_000001 | 35:settlement_nation_changed:founding:shinobi-m6:settlement-v2+nation_000001

### m6-know-3 (staged) — **completed**
- months: 36/36; hash: `sha256:288d0be9df5d99e98f5ad7cf47d34516432df2609664ab5362c907cc0b965dfa`
- tick ms p50/p95/p99: 1302.6 / 1352.4 / 1357.4 (samples=36)
- currency 144; pop 6000 + casualties 0; settlements 8; offices 8
- first institution month: 1; first emergence institution month: 1
- institutions any/emergence: 14/14; villages player/NPC: 0/2; wars declared/shortages: 0/0
- knowledge invented: 05:reinvention@5, 07:research@7, 06:research@10, 09:research@11, 11:research@11, 08:research@12, 10:research@14, 12:research@17; lost: 05:carriers_dead@1
- nation change timeline: 2:settlement_nation_changed:founding:shinobi-m6:settlement-v1+nation_000001 | 31:settlement_nation_changed:founding:shinobi-m6:settlement-v2+nation_000001
