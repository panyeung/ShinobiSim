# M7 scenario report — breakthrough

- Report id: `M7-T-23`
- Evidence kind: `staged`
- Status: `passed`
- Protocol compliant: `true` (seedsFrozen=`true`, months=`132/132`)
- Protocol seeds: `m7-awaken-1`, `m7-awaken-2`, `m7-awaken-3`
- Measured head: `a49d2b62e9ff9f785c300a1a263763d93cdd84eb` (dirty=`false`)
- Wall runtime: 328615 ms
- Host/runtime: node=`v26.12.1` platform=`darwin` arch=`arm64` os=`27.2.0` host=`Mac.lan` cpu=`Apple M4` x10 totalMemoryBytes=25769803776
- Memory (heapUsedBytes): peak=84080872 end=84093680; rss peak=279216128
- CI: no (`CI` env unset; local run)

## Gate M7-AC-14 — passed

| Check | OK | Detail |
| --- | --- | --- |
| `seeds-completed-without-invariant-violations` | yes | 3/3 seeds clean |
| `three-paths-positive` | yes | paths achieved: shinobi-m7:path-beast-bond, shinobi-m7:path-forbidden-insight, shinobi-m7:path-spirit-awakening across 8 achievements |
| `wear-60-and-120` | yes | wear59 effective=600, wear60=0, wear120=aged |
| `death-month-deceased-ending` | yes | deathMonth={"monthIndex":4,"targetCharacterId":"character_97342cbc7d80","targetBreakthroughId":"breakthrough_000001","targetPactId":"pact_000002","characterStatus":"deceased","recordState":{"status":"ended","endReason":"deceased","endedMonthIndex":4,"wearMonths":1,"effectiveTierBonusBP":0},"events":[{"type":"character_died","payload":{"characterId":"character_97342cbc7d80","deathMonthIndex":4,"cause":"age","cancelledGoalIds":["goal_59004d5cb5ef","goal_7603a8d27b51","goal_90dd7efdfbb1"],"endedActivityIds":[],"wasFocused":false}},{"type":"pact_ended","payload":{"pactId":"pact_000002","reason":"partner_died","endedMonthIndex":4}},{"type":"breakthrough_ended","payload":{"breakthroughId":"breakthrough_000001","characterId":"character_97342cbc7d80","reason":"deceased","endedMonthIndex":4}}]} |
| `lifetime-six-and-no-seventh` | yes | lifetimeCount=6, monthsAfterCap=6, achievementsAfterCap=0 |
| `same-month-two-candidates-only-one-achievement` | yes | {"monthIndex":6,"eligibleAtStart":4,"achievementsInMonth":1,"ok":true} |
| `monthly-breakthrough-cap-one` | yes | perMonthCapViolations=0, monthsWithMoreThanOneAchievement=0 |
| `escalation-within-bounds` | yes | max escalationTotalBP 1000 <= 2800, max non-awakened 400 <= 2200 |
| `breakthrough-time-budget` | yes | m7-awaken-1:129/132, m7-awaken-2:4/132, m7-awaken-3:19/132 |

## Invariant problems

None recorded (strict schema + I-01..I-16 + conservation/caps checked each month/step).

## Seeds

- `m7-awaken-1` — staged / completed, monthsUsed=129
- `m7-awaken-2` — staged / completed, monthsUsed=4
- `m7-awaken-3` — staged / completed, monthsUsed=19

## Seed selection log

```json
{
  "roles": [
    "spirit-wear-and-same-month",
    "beast-bond-died",
    "forbidden-insight-lifetime-six"
  ],
  "seedRoles": [
    {
      "seed": "m7-awaken-1",
      "role": "spirit-wear-and-same-month"
    },
    {
      "seed": "m7-awaken-2",
      "role": "beast-bond-died"
    },
    {
      "seed": "m7-awaken-3",
      "role": "forbidden-insight-lifetime-six"
    }
  ],
  "wearEpisodeCandidates": "two lowest-id living characters hold the two insight artifacts; third lowest-id character is the sole knowledge-12 carrier",
  "deathEpisodeFixture": "four beast_bond pacts with the first four settlement spenders; post-achievement sandbox/short-lifespan staging kills only the awakened partner next month",
  "lifetimeEpisodeFixture": "five ended awakened records pre-staged so the sixth (forbidden-insight) fills the lifetime cap of 6",
  "offspringAwakenedInheritance": "not inducible in the scenario; M7 awakened records are append-only from breakthrough_monthly and never copied by succession/birth, and I-09/I-10 plus I-16 are enforced by the strict schema each month"
}
```

