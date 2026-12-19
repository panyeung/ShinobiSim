# M7 scenario report — breakthrough

- Report id: `M7-T-23`
- Evidence kind: `staged`
- Status: `failed`
- Protocol compliant: `true` (seedsFrozen=`true`, months=`132/132`)
- Protocol seeds: `m7-awaken-1`, `m7-awaken-2`, `m7-awaken-3`
- Measured head: `44edc7179ee3dddb934ebaec6689ee72e3e77c38` (dirty=`false`)
- Wall runtime: 545844 ms
- Host/runtime: node=`v26.12.1` platform=`darwin` arch=`arm64` os=`27.2.0` host=`Mac.lan` cpu=`Apple M4` x10 totalMemoryBytes=25769803776
- Memory (heapUsedBytes): peak=80885320 end=80898128; rss peak=284098560
- CI: no (`CI` env unset; local run)

## Gate M7-AC-14 — failed

| Check | OK | Detail |
| --- | --- | --- |
| `seeds-completed-without-invariant-violations` | yes | 3/3 seeds clean |
| `three-paths-positive` | no | paths achieved: shinobi-m7:path-forbidden-insight, shinobi-m7:path-spirit-awakening across 8 achievements |
| `wear-60-and-120` | yes | wear59 effective=600, wear60=0, wear120=aged |
| `death-month-deceased-ending` | yes | deathMonth={"monthIndex":36,"targetCharacterId":"character_116173e3c3c9","targetBreakthroughId":"breakthrough_000001","targetPactId":null,"characterStatus":"deceased","recordState":{"status":"ended","endReason":"deceased","endedMonthIndex":36,"wearMonths":1,"effectiveTierBonusBP":0},"events":[{"type":"character_died","payload":{"characterId":"character_116173e3c3c9","deathMonthIndex":36,"cause":"age","cancelledGoalIds":["goal_0aef88f1d0af","goal_a435e8c0d7f6","goal_d9f624e127c8","goal_e9ccbda7b858"],"endedActivityIds":[],"wasFocused":false}},{"type":"breakthrough_ended","payload":{"breakthroughId":"breakthrough_000001","characterId":"character_116173e3c3c9","reason":"deceased","endedMonthIndex":36}}]} |
| `lifetime-six-and-no-seventh` | yes | lifetimeCount=6, monthsAfterCap=6, achievementsAfterCap=0 |
| `same-month-two-candidates-only-one-achievement` | yes | {"monthIndex":8,"eligibleAtStart":3,"achievementsInMonth":1,"ok":true} |
| `monthly-breakthrough-cap-one` | yes | perMonthCapViolations=0, monthsWithMoreThanOneAchievement=0 |
| `escalation-within-bounds` | yes | max escalationTotalBP 900 <= 2800, max non-awakened 300 <= 2200 |
| `breakthrough-time-budget` | yes | m7-awaken-1:131/132, m7-awaken-2:36/132, m7-awaken-3:19/132 |

## Invariant problems

None recorded (strict schema + I-01..I-16 + conservation/caps checked each month/step).

## Seeds

- `m7-awaken-1` — staged / completed, monthsUsed=131
- `m7-awaken-2` — staged / completed, monthsUsed=36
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

