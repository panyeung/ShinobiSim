# M7 scenario report — ruins

- Report id: `M7-T-20`
- Evidence kind: `staged`
- Status: `passed`
- Protocol compliant: `true` (seedsFrozen=`true`, months=`24/24`)
- Protocol seeds: `m7-ruin-1`, `m7-ruin-2`, `m7-ruin-3`
- Measured head: `40e75482a90eba0223107aa5ef6a8ee7f7aaf407` (dirty=`false`)
- Wall runtime: 5673 ms
- Host/runtime: node=`v26.12.1` platform=`darwin` arch=`arm64` os=`27.2.0` host=`Mac.lan` cpu=`Apple M4` x10 totalMemoryBytes=25769803776
- Memory (heapUsedBytes): peak=150597112 end=150607000; rss peak=287817728
- CI: no (`CI` env unset; local run)

## Gate M7-AC-17 — passed

| Check | OK | Detail |
| --- | --- | --- |
| `seeds-completed-without-invariant-violations` | yes | 3/3 seeds clean |
| `all-four-outcomes-observed` | yes | outcomes observed: loot, lore, open, ward_strike across 72 applied explorations |
| `threshold-outcome-matches` | yes | all 72 applied explorations match cautious/bold + guard-aware thresholds |
| `cautious-and-bold-covered` | yes | cautious=36, bold=36 |
| `guarded-and-unguarded-covered` | yes | guarded=18, unguarded=54, wardBrokenRows=27, sealedRows=45 |
| `ward-strike-vitality-250` | yes | 27 ward_strike rows, all vitality -250 floored at 1: true |
| `loot-blueprint-at-most-one-instance` | yes | 6 loot rows, artifactInstancesForBlueprint==1 and relic cleared: true |
| `seventh-exploration-rejected` | yes | 12/12 seventh explorations rejected RUIN_EXPLORATION_LIMIT |
| `collapse-120-cleans-holding-ruin-and-artifact` | yes | ruin_collapsed + artifact_destroyed observed; held artifact null, remaining relic null, provenance last destroyed |

## Invariant problems

None recorded (strict schema + I-01..I-16 + conservation/caps checked each month/step).

## Seeds

- `m7-ruin-1` — staged / completed, monthsUsed=0
- `m7-ruin-2` — staged / completed, monthsUsed=0
- `m7-ruin-3` — staged / completed, monthsUsed=1

## Seed selection log

```json
{
  "explorationEpisodesPerSeed": 4,
  "guardedRuinIndex": 0,
  "wardBrokenRuinIndex": 2,
  "collapseEpisodeSeed": "m7-ruin-3",
  "collapseErosionStaging": "erosionMonths=119 then one real advance month",
  "seedRoles": [
    {
      "seed": "m7-ruin-1",
      "role": "four-outcome-explore-episodes"
    },
    {
      "seed": "m7-ruin-2",
      "role": "four-outcome-explore-episodes"
    },
    {
      "seed": "m7-ruin-3",
      "role": "four-outcome-explore-episodes"
    }
  ]
}
```

