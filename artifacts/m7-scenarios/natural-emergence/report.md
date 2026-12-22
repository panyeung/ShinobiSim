# M7 scenario report — natural-emergence

- Report id: `M7-T-19`
- Evidence kind: `natural`
- Status: `passed`
- Protocol compliant: `true` (seedsFrozen=`true`, months=`120/120`)
- Protocol seeds: `m7-campaign-1`, `m7-campaign-2`, `m7-campaign-3`, `m7-campaign-4`, `m7-campaign-5`
- Measured head: `40e75482a90eba0223107aa5ef6a8ee7f7aaf407` (dirty=`false`)
- Wall runtime: 1469154 ms
- Host/runtime: node=`v26.12.1` platform=`darwin` arch=`arm64` os=`27.2.0` host=`Mac.lan` cpu=`Apple M4` x10 totalMemoryBytes=25769803776
- Memory (heapUsedBytes): peak=189104664 end=86309192; rss peak=407617536
- CI: no (`CI` env unset; local run)

## Gate M7-AC-05 — passed

| Check | OK | Detail |
| --- | --- | --- |
| `seeds-completed-without-invariant-violations` | yes | 5/5 seeds completed with zero invariant problems |
| `gate-seeds-two-with-goal-change-and-encounter` | yes | 3/3 gate seeds show creature_goal_changed and creature_encounter_resolved |
| `gate-seeds-every-goal-change` | yes | 3/3 gate seeds show at least one creature_goal_changed |
| `gate-seeds-npc-pact` | yes | 3/3 gate seeds show at least one NPC pact_formed |
| `creatures-always-four` | yes | m7-campaign-1:4-4, m7-campaign-2:4-4, m7-campaign-3:4-4, m7-campaign-4:4-4, m7-campaign-5:4-4 |
| `escalation-within-bounds` | yes | max escalationTotalBP 1000 (cap 2800), max non-awakened 400 (cap 2200) |
| `awakened-lifetime-at-most-six` | yes | awakened counts m7-campaign-1:6, m7-campaign-2:6, m7-campaign-3:6, m7-campaign-4:6, m7-campaign-5:6 (cap 6) |
| `conservation-currency-144-and-population-6000` | yes | m7-campaign-1:currency=144,pop+cas=6000, m7-campaign-2:currency=144,pop+cas=6000, m7-campaign-3:currency=144,pop+cas=6000, m7-campaign-4:currency=144,pop+cas=6000, m7-campaign-5:currency=144,pop+cas=6000 |
| `month-event-and-ledger-caps` | yes | m7-campaign-1:events=207,ledger=43, m7-campaign-2:events=204,ledger=43, m7-campaign-3:events=207,ledger=38, m7-campaign-4:events=209,ledger=52, m7-campaign-5:events=207,ledger=35 |
| `canonical-hashes-distinct` | yes | 5/5 distinct final state hashes |
| `awakened-generation-increases-explained` | yes | 0 unexplained generation awakened-count increases |

## Invariant problems

None recorded (strict schema + I-01..I-16 + conservation/caps checked each month/step).

## Seeds

- `m7-campaign-1` — natural / completed
- `m7-campaign-2` — natural / completed
- `m7-campaign-3` — natural / completed
- `m7-campaign-4` — natural / completed
- `m7-campaign-5` — natural / completed

## Seed selection log

```json
{
  "evidenceKind": "natural",
  "seedsFrozen": true,
  "months": 120,
  "gateSeeds": [
    "m7-campaign-1",
    "m7-campaign-2",
    "m7-campaign-3"
  ],
  "distributionSeeds": [
    "m7-campaign-1",
    "m7-campaign-2",
    "m7-campaign-3",
    "m7-campaign-4",
    "m7-campaign-5"
  ],
  "frozenIn": "docs/M7_TEST_PLAN.md fixed-seed scenario protocol (S-A)"
}
```

## Distribution

```json
{
  "totals": {
    "creatureGoalChanged": 125,
    "creatureEncounterResolved": 117,
    "npcPactFormed": 129,
    "awakenedCount": 30
  },
  "minMax": {
    "maxEscalationBP": {
      "min": 0,
      "max": 1000
    },
    "awakenedCount": {
      "min": 0,
      "max": 6
    },
    "maxEventsPerMonth": {
      "min": 0,
      "max": 209
    },
    "maxLedgerEntriesPerMonth": {
      "min": 0,
      "max": 52
    }
  },
  "eventDistribution": {
    "ruinExplored": 0,
    "artifactRecorded": 0,
    "artifactDestroyed": 0,
    "creatureGoalChanged": 125,
    "creatureEncounterResolved": 117,
    "creatureDied": 0,
    "pactFormed": 129,
    "pactFormedNpc": 129,
    "pactTitheShortfall": 300,
    "pactBreached": 300,
    "pactEnded": 122,
    "realmTrialResolved": 0,
    "breakthroughAchieved": 30,
    "breakthroughWeakened": 23,
    "breakthroughEnded": 0
  }
}
```

Duration budget: protocol 120 months, 30 min.

