# M9 scenario report: custom-scenario-24m

- status: **passed**
- evidenceKind: deterministic-seed
- protocolCompliant: true (seeds=m9-custom-scenario-1, months=24)
- node: v26.15.1
- platform: darwin 27.2.0 arm64
- host: Mac.lan / Apple M4 x10
- memory: total=25769803776B free=1056112640B
- head: 17676ed08df2c733419b94252a76d251d8c17166
- worktreeClean: false
- command: npm run report:m9:scenarios -- --scenario custom-scenario-24m
- timestamp: 2026-12-26T05:26:07.911Z
- checks: 12/12 passed
- invariantFailures: 0
- wallRuntimeMs: 69099.92

## Checks

| id | ok | detail |
|---|---|---|
| fixture-origin | PASS | origin=scenario:m9-fixture-cultivation/scenario-jade-cultivation |
| closure-pinned | PASS | contentHash=sha256:5b0b8488d0ee58e1466221fbed2d0d4811d60046fa66d08c71aa1c156125cee9 modClosure=m9-fixture-cultivation |
| rules-start-empty | PASS | rules slice initialized empty |
| final-hash-golden | PASS | computed=sha256:8d5e02b07849ad0392a68480c6abee8a23278723fb1909b63c4f08478328d064 golden=sha256:8d5e02b07849ad0392a68480c6abee8a23278723fb1909b63c4f08478328d064 |
| golden-monthly-records | PASS | 24 monthly hashes/counts equal golden-run-m9-custom-scenario-24m.json |
| rule-fired-observed | PASS | ruleFiredCount=5 ruleFireCounts={"m9-fixture-cultivation:rule-spiritual-breakthrough":5} |
| rule-fire-counts-within-max | PASS | counts={"m9-fixture-cultivation:rule-spiritual-breakthrough":5} fixtureMaxFires=6 |
| monthly-fire-cap | PASS | maxRuleFiredPerMonth=5 <= 32 |
| rule-fired-payloads | PASS | 0 payload/invariant problems |
| trait-meter-bounds | PASS | traitBounds=true meterBounds=true fixtureTraitAdded=true fixtureMeterUpdated=true traits=5 meters=5 |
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
  "contentHash": "sha256:5b0b8488d0ee58e1466221fbed2d0d4811d60046fa66d08c71aa1c156125cee9",
  "origin": "scenario:m9-fixture-cultivation/scenario-jade-cultivation",
  "modClosure": [
    "m9-fixture-cultivation"
  ],
  "modId": "m9-fixture-cultivation",
  "scenarioId": "m9-fixture-cultivation:scenario-jade-cultivation",
  "fixture": "tests/fixtures/m9-custom-scenario.package.json",
  "packageByteLength": 6177,
  "packageHash": "c919fe2f8a2e6278609dc951da9911c9ae67d6f8b43241069600e35350d60f80",
  "packIds": [
    "m9-fixture-cultivation"
  ],
  "sanitizedCount": 0,
  "fixtureMaxFires": 6,
  "months": 24,
  "finalMonthIndex": 24,
  "finalRevision": 24,
  "finalEventCount": 2151,
  "finalHash": "sha256:8d5e02b07849ad0392a68480c6abee8a23278723fb1909b63c4f08478328d064",
  "goldenFinalHash": "sha256:8d5e02b07849ad0392a68480c6abee8a23278723fb1909b63c4f08478328d064",
  "goldenFinalHashMatch": true,
  "goldenRecordsMatch": true,
  "ruleFiredCount": 5,
  "ruleFireCounts": {
    "m9-fixture-cultivation:rule-spiritual-breakthrough": 5
  },
  "ruleFireCountsWithinMax": true,
  "monthlyMaxRuleFired": 5,
  "ruleFiredPayloadsValid": true,
  "fixtureTraitAdded": true,
  "fixtureMeterUpdated": true,
  "traitBoundsOk": true,
  "meterBoundsOk": true,
  "records": [
    {
      "monthIndex": 1,
      "revision": 1,
      "hash": "sha256:4f949523711aa8718b7d084e88890860b2e6ad6541761ba79f298efa3662b13e",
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
      "hash": "sha256:713ca56913d83a83f5110a847b87a44e01c7939e794c5cf9f42416fd2b3baeed",
      "eventCount": 419,
      "eventsThisMonth": 152,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 3,
      "revision": 3,
      "hash": "sha256:22063b5b681f30a37ef95ef82485ae2f45c416c1574a18c7de59eb5daa31b800",
      "eventCount": 569,
      "eventsThisMonth": 150,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 4,
      "revision": 4,
      "hash": "sha256:9e51768a22cde752ce11528c470c9fb756696bd10277c27ec68a5a2bbd8e4a2e",
      "eventCount": 777,
      "eventsThisMonth": 208,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 5,
      "revision": 5,
      "hash": "sha256:48fd55be2f1b7d732e940b3132834b1482d149227c1389e2e51261faa56b2448",
      "eventCount": 929,
      "eventsThisMonth": 152,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 6,
      "revision": 6,
      "hash": "sha256:2aa5d9b030b87c28cea27d4449454ef859684304843bb5f8372a09275a2b2db1",
      "eventCount": 1097,
      "eventsThisMonth": 168,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 7,
      "revision": 7,
      "hash": "sha256:1d6342db8193f739923c0924210e5d9b680a61cef42cf2222faa0af73a475474",
      "eventCount": 1252,
      "eventsThisMonth": 155,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 8,
      "revision": 8,
      "hash": "sha256:a8dc98222e3621daeecad3e2429b754c69ec5ab21ff92a74a01c9bf4f8222b32",
      "eventCount": 1443,
      "eventsThisMonth": 191,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 9,
      "revision": 9,
      "hash": "sha256:142ab496b053e2720aba55f93aede4f617070231835d1731bbe106e482497db3",
      "eventCount": 1600,
      "eventsThisMonth": 157,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 10,
      "revision": 10,
      "hash": "sha256:b9548dcd43a4621198ae2b46b725329c7e9daf193ee12ff36332ad2fdfe911c0",
      "eventCount": 1773,
      "eventsThisMonth": 173,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 11,
      "revision": 11,
      "hash": "sha256:0ae336d112ffc8941416e3496e07908724753cae6cdac193aff639ab93634e29",
      "eventCount": 1924,
      "eventsThisMonth": 151,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 12,
      "revision": 12,
      "hash": "sha256:4fe2a00183e5b8dcc1fd6786e85e6d5765e56065e63a6f594eacd7fb49f1eb1b",
      "eventCount": 2110,
      "eventsThisMonth": 186,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 13,
      "revision": 13,
      "hash": "sha256:693df71d8f57bac7bfda53bc50c2d18b8ff25dfd8eefbbb33530d7187f136dbc",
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
      "hash": "sha256:44ccd2e129913a61b04feea49a2b28d9e75d608043b3f7e256886b5a9fbad04b",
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
      "hash": "sha256:877489ccb825e0818ac029dd5b009cfa9bff1f4c071749d10a1ca894997cc843",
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
      "hash": "sha256:36235f480295fb7f97b3c155927b4f77449e180f61fc0e7386b3d4a604b7302b",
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
      "hash": "sha256:77cfdde0494c88b0d2abcf13d56e2dd4c8249ab86ae6e14e3889f535988a9113",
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
      "hash": "sha256:cfddd59611f75cdd2e48d9ed179332818a39b16fa3577b925e2eedd9ba4155dc",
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
      "hash": "sha256:9911fbea97ce3e7bfd2fdbc5926cd0353992b26b5fa74b885f36e922bc6f4456",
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
      "hash": "sha256:1df907539315ece75e3d05d0570a11d646290243c72af9a1fcdcd206b8839d01",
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
      "hash": "sha256:f3e4f05da4a06a5722fe4dd2d651ffec26abab602f08ff55da4750ec1902aa4c",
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
      "hash": "sha256:faf8ca069408f955dd2354ab6e0ee5f43ebdc97d4fd0d3e130b09b364f9025b7",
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
      "hash": "sha256:7486e113b3b972ab6e04fd53ffbf980e3460e00d7c84437999e10272462de83b",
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
      "hash": "sha256:8d5e02b07849ad0392a68480c6abee8a23278723fb1909b63c4f08478328d064",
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
    "stateJsonBytes": 1378316,
    "eventsJsonBytes": 961818,
    "fullHistoryEventsBytes": 1838273,
    "m9ModsRecordJsonBytes": 9333
  },
  "timings": {
    "packageValidationMs": 2.91945800000002,
    "registryBuildMs": 2.3226660000000265,
    "scenarioWorldCreationMs": 125.73075,
    "advanceMs": 35364.276372,
    "tickLatencyMs": {
      "min": 264.022708,
      "p50": 1894.6056670000035,
      "p95": 1999.3471659999996,
      "p99": 2020.732624999997,
      "max": 2020.732624999997,
      "count": 24
    }
  }
}
```

