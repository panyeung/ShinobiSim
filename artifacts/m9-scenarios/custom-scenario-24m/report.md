# M9 scenario report: custom-scenario-24m

- status: **passed**
- evidenceKind: deterministic-seed
- protocolCompliant: true (seeds=m9-custom-scenario-1, months=24)
- node: v26.15.1
- platform: darwin 27.2.0 arm64
- host: Mac.lan / Apple M4 x10
- memory: total=25769803776B free=482689024B
- head: eb21a01393085d75b23df86e7e9828bf6e50f054
- worktreeClean: false
- command: npm run report:m9:scenarios
- timestamp: 2026-12-26T02:59:07.425Z
- checks: 12/12 passed
- invariantFailures: 0
- wallRuntimeMs: 65786.47

## Checks

| id | ok | detail |
|---|---|---|
| fixture-origin | PASS | origin=scenario:m9-fixture-cultivation/scenario-jade-cultivation |
| closure-pinned | PASS | contentHash=sha256:6c7ab61881dc0553486ce572da75fc5d7af23497a377d1d5c9af9f7615c13eee modClosure=m9-fixture-cultivation |
| rules-start-empty | PASS | rules slice initialized empty |
| final-hash-golden | PASS | computed=sha256:fc6ec5ad5d160f88707919014bb4edba5fe665cfbe73722e153d06a77aa62ee6 golden=sha256:fc6ec5ad5d160f88707919014bb4edba5fe665cfbe73722e153d06a77aa62ee6 |
| golden-monthly-records | PASS | 24 monthly hashes/counts equal golden-run-m9-custom-scenario-24m.json |
| rule-fired-observed | PASS | ruleFiredCount=6 ruleFireCounts={"m9-fixture-cultivation:rule-spiritual-breakthrough":6} |
| rule-fire-counts-within-max | PASS | counts={"m9-fixture-cultivation:rule-spiritual-breakthrough":6} fixtureMaxFires=6 |
| monthly-fire-cap | PASS | maxRuleFiredPerMonth=5 <= 32 |
| rule-fired-payloads | PASS | 0 payload/invariant problems |
| trait-meter-bounds | PASS | traitBounds=true meterBounds=true fixtureTraitAdded=false fixtureMeterUpdated=false traits=0 meters=0 |
| monthly-invariants | PASS | 0 invariant problems |
| protocol-fixed | PASS | fixed seed/months |

## Result

```json
{
  "scenario": "custom-scenario-24m",
  "evidenceKind": "deterministic-seed",
  "seed": "m9-custom-scenario-1",
  "engineVersion": "0.11.0",
  "schemaVersion": 11,
  "contentPack": "shinobi-m9@1.0.0",
  "contentHash": "sha256:6c7ab61881dc0553486ce572da75fc5d7af23497a377d1d5c9af9f7615c13eee",
  "origin": "scenario:m9-fixture-cultivation/scenario-jade-cultivation",
  "modClosure": [
    "m9-fixture-cultivation"
  ],
  "modId": "m9-fixture-cultivation",
  "scenarioId": "m9-fixture-cultivation:scenario-jade-cultivation",
  "fixture": "tests/fixtures/m9-custom-scenario.package.json",
  "packageByteLength": 6177,
  "packageHash": "fe17f303ea59aecf81529db2c3a7150beed6c2d1cd17348ed8ff340dd93b71b1",
  "packIds": [
    "m9-fixture-cultivation"
  ],
  "sanitizedCount": 0,
  "fixtureMaxFires": 6,
  "months": 24,
  "finalMonthIndex": 24,
  "finalRevision": 24,
  "finalEventCount": 2151,
  "finalHash": "sha256:fc6ec5ad5d160f88707919014bb4edba5fe665cfbe73722e153d06a77aa62ee6",
  "goldenFinalHash": "sha256:fc6ec5ad5d160f88707919014bb4edba5fe665cfbe73722e153d06a77aa62ee6",
  "goldenFinalHashMatch": true,
  "goldenRecordsMatch": true,
  "ruleFiredCount": 6,
  "ruleFireCounts": {
    "m9-fixture-cultivation:rule-spiritual-breakthrough": 6
  },
  "ruleFireCountsWithinMax": true,
  "monthlyMaxRuleFired": 5,
  "ruleFiredPayloadsValid": true,
  "fixtureTraitAdded": false,
  "fixtureMeterUpdated": false,
  "traitBoundsOk": true,
  "meterBoundsOk": true,
  "records": [
    {
      "monthIndex": 1,
      "revision": 1,
      "hash": "sha256:22255c11f5604e69143481f4321e62ee6e9f525782dbe858b60125d0bed0bdf3",
      "eventCount": 267,
      "eventsThisMonth": 164,
      "ruleFiredThisMonth": 5,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 2,
      "revision": 2,
      "hash": "sha256:e28d96dfccb15c60c35d3ba26be71695b44317fabb729d29d723a241585c83e3",
      "eventCount": 420,
      "eventsThisMonth": 153,
      "ruleFiredThisMonth": 1,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 3,
      "revision": 3,
      "hash": "sha256:f898e7569dc3e3148bbd8c0227d9ece2dab4fad8b4c963adf92e43d7c519f69b",
      "eventCount": 570,
      "eventsThisMonth": 150,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 4,
      "revision": 4,
      "hash": "sha256:139d07b29425bc3bb3641c1762a9b28c7224b0c61eec80528b5ed9d68cc53cd3",
      "eventCount": 778,
      "eventsThisMonth": 208,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 5,
      "revision": 5,
      "hash": "sha256:de20d096a9c4c55a272be82c69c97948433efe9e26c496e5d3e7ee8e2a210487",
      "eventCount": 930,
      "eventsThisMonth": 152,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 6,
      "revision": 6,
      "hash": "sha256:93f733bc90e0d96ee3e0c647201646d11d27f516442cfa5488dd44c414d635a0",
      "eventCount": 1098,
      "eventsThisMonth": 168,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 7,
      "revision": 7,
      "hash": "sha256:cc48c41d675dbf98738b69de1b4a4913ec1e3de792744f948ed943435e8fe61d",
      "eventCount": 1253,
      "eventsThisMonth": 155,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 8,
      "revision": 8,
      "hash": "sha256:89d2343625438d96d0090123fc48d793f826f1c439acb1f95ecbe0cee7bdbc83",
      "eventCount": 1444,
      "eventsThisMonth": 191,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 9,
      "revision": 9,
      "hash": "sha256:78e0bfa130a772fcb96e177a698cbecf144b179f88e0047d91b82aa208ffff17",
      "eventCount": 1601,
      "eventsThisMonth": 157,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 10,
      "revision": 10,
      "hash": "sha256:a4a1b7e8c41bebf79978e194ab5fa9278f08f4685ee2bf40b23fc7a7478477c5",
      "eventCount": 1774,
      "eventsThisMonth": 173,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 11,
      "revision": 11,
      "hash": "sha256:56bac5216e046a29b68049ba46b375cf27f36a85587654aee26689cd59685dc9",
      "eventCount": 1925,
      "eventsThisMonth": 151,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 12,
      "revision": 12,
      "hash": "sha256:69ab11c9df6da2e472271633b6ba4f72bc4e840c3ca12674f27fa2594c1e0888",
      "eventCount": 2111,
      "eventsThisMonth": 186,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 13,
      "revision": 13,
      "hash": "sha256:a71ffa5565cba0172c6fa5edba448e2a0b2250f990eaa4e6117ff2b1f85b9927",
      "eventCount": 2151,
      "eventsThisMonth": 160,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 14,
      "revision": 14,
      "hash": "sha256:46016e3482f417ab93742d28f72a11a502843d1345f01bac3a9855d57059dc2a",
      "eventCount": 2151,
      "eventsThisMonth": 177,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 15,
      "revision": 15,
      "hash": "sha256:0cc7f9335c3b58b727f99afefde94d4973fd14f8851283a1155477df7b0a3011",
      "eventCount": 2151,
      "eventsThisMonth": 154,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 16,
      "revision": 16,
      "hash": "sha256:a91812ea354ae2872f891bfd50812f6a04dbfa55924a3ac400c26b1414b7631f",
      "eventCount": 2151,
      "eventsThisMonth": 175,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 17,
      "revision": 17,
      "hash": "sha256:393a9e7c4ffd45ca50395eda97bfe300c9296bf91d18d6c4f1451a3b771c22cf",
      "eventCount": 2151,
      "eventsThisMonth": 154,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 18,
      "revision": 18,
      "hash": "sha256:8264bb432a56fa5d8c6e45747470856096ee714d9e065eae9b4b1229ec42a6bf",
      "eventCount": 2151,
      "eventsThisMonth": 185,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 19,
      "revision": 19,
      "hash": "sha256:b5525ba4e84d633585b698c15c1f5c8d7148f6474e6d7a3d7e8210341a447105",
      "eventCount": 2151,
      "eventsThisMonth": 152,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 20,
      "revision": 20,
      "hash": "sha256:41d61743545ab5fb7d50c5c63040e0f4cd53fa1701707c7fe4c9fc09b0fcc4d1",
      "eventCount": 2151,
      "eventsThisMonth": 178,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 21,
      "revision": 21,
      "hash": "sha256:f82788c58ff4ee7218ed2124e0608e93b383bf77210ba4b06bcdd7950b1abd77",
      "eventCount": 2151,
      "eventsThisMonth": 153,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 22,
      "revision": 22,
      "hash": "sha256:ed20d94891dd1ebf499737a3d548d46e93d22644274a467832d6a88d2555fc10",
      "eventCount": 2151,
      "eventsThisMonth": 171,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 23,
      "revision": 23,
      "hash": "sha256:d35d73de080d9c7afad507cef63d1e5b8110456befa7ea79e31f8ec1965f9857",
      "eventCount": 2151,
      "eventsThisMonth": 156,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 24,
      "revision": 24,
      "hash": "sha256:fc6ec5ad5d160f88707919014bb4edba5fe665cfbe73722e153d06a77aa62ee6",
      "eventCount": 2151,
      "eventsThisMonth": 183,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    }
  ],
  "monthlyInvariantFailures": 0,
  "storage": {
    "stateJsonBytes": 1377588,
    "eventsJsonBytes": 961818,
    "fullHistoryEventsBytes": 1838161,
    "m9ModsRecordJsonBytes": 9333
  },
  "timings": {
    "packageValidationMs": 2.9105410000047414,
    "registryBuildMs": 2.1060830000060378,
    "scenarioWorldCreationMs": 58.10633399999642,
    "advanceMs": 33625.383375000005,
    "tickLatencyMs": {
      "min": 215.4750420000055,
      "p50": 1801.0772920000018,
      "p95": 1845.9027919999935,
      "p99": 1847.6888330000074,
      "max": 1847.6888330000074,
      "count": 24
    }
  }
}
```

