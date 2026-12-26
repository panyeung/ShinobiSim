# M9 scenario report: standard-24m

- status: **passed**
- evidenceKind: deterministic-seed
- protocolCompliant: true (seeds=m9-golden-standard-1, months=24)
- node: v26.15.1
- platform: darwin 27.2.0 arm64
- host: Mac.lan / Apple M4 x10
- memory: total=25769803776B free=1828241408B
- head: f60c94d74d853a6892c03da906923769bc8d0895
- worktreeClean: true
- command: npm run report:m9:scenarios
- timestamp: 2026-12-26T03:12:42.772Z
- checks: 7/7 passed
- invariantFailures: 0
- wallRuntimeMs: 64587.1

## Checks

| id | ok | detail |
|---|---|---|
| final-hash-golden | PASS | computed=sha256:ae9067ef04726e430a8a6ac1c40533793dc8166c7303937f48262db073738e1c golden=sha256:ae9067ef04726e430a8a6ac1c40533793dc8166c7303937f48262db073738e1c |
| golden-monthly-records | PASS | 24 monthly hashes/counts equal golden-run-m9-standard-24m.json |
| no-rule-fired | PASS | ruleFiredCount=0 ruleFireCounts={} |
| advance-24m | PASS | final month=24 revision=24 events=4091 |
| n0-control-hashes-equal | PASS | default=sha256:1f4006d01f175701067b207c748af952052f65be8a7ff6e56497c867b15033ff explicit=sha256:1f4006d01f175701067b207c748af952052f65be8a7ff6e56497c867b15033ff |
| monthly-invariants | PASS | 0 invariant problems |
| protocol-fixed | PASS | fixed seed/months |

## Result

```json
{
  "scenario": "standard-24m",
  "evidenceKind": "deterministic-seed",
  "seed": "m9-golden-standard-1",
  "engineVersion": "0.11.0",
  "schemaVersion": 11,
  "contentPack": "shinobi-m9@1.0.0",
  "contentHash": "sha256:1a6575d72abdc308ec20c3b48b7f7add8d4ab402cdf8d845e9c70d0a187475ce",
  "origin": "new",
  "modClosure": [],
  "months": 24,
  "finalMonthIndex": 24,
  "finalRevision": 24,
  "finalEventCount": 2151,
  "finalHash": "sha256:ae9067ef04726e430a8a6ac1c40533793dc8166c7303937f48262db073738e1c",
  "goldenFinalHash": "sha256:ae9067ef04726e430a8a6ac1c40533793dc8166c7303937f48262db073738e1c",
  "goldenFinalHashMatch": true,
  "goldenRecordsMatch": true,
  "ruleFiredCount": 0,
  "ruleFireCounts": {},
  "records": [
    {
      "monthIndex": 1,
      "revision": 1,
      "hash": "sha256:c0cecd88ac5ace5d8b4e6ad24e5482790e7a6ed2ae3235e0f85703d2c2416d7d",
      "eventCount": 256,
      "eventsThisMonth": 153,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 2,
      "revision": 2,
      "hash": "sha256:5966da88786fcea35d708fc63735ad07be287c1e93472e1f8d26a372266b20d5",
      "eventCount": 406,
      "eventsThisMonth": 150,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 3,
      "revision": 3,
      "hash": "sha256:932c8a1b3e1d74d7502ab4dff169ae1e3c2abc5065f96e620ce72cd8dd4595d2",
      "eventCount": 558,
      "eventsThisMonth": 152,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 4,
      "revision": 4,
      "hash": "sha256:9956ecd6168b9f9c60010708f38d9a991ba1c1f91cc6731f95333ca62c851528",
      "eventCount": 767,
      "eventsThisMonth": 209,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 5,
      "revision": 5,
      "hash": "sha256:296211e136585e4e9f7827ddd2f3197a66e342e3a5604e0be979cd85c3a1db75",
      "eventCount": 926,
      "eventsThisMonth": 159,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 6,
      "revision": 6,
      "hash": "sha256:e5de9b90c56bde855c87624129017c218a91379c1b409612f676e97adea4d552",
      "eventCount": 1093,
      "eventsThisMonth": 167,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 7,
      "revision": 7,
      "hash": "sha256:73a8d4c90d7a964be0966170de01e566b22c9c8e6f93bf0a47d2a42610120513",
      "eventCount": 1250,
      "eventsThisMonth": 157,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 8,
      "revision": 8,
      "hash": "sha256:cd5be5c5f5e2f50f70ba7e7cd4b39c57b0970c107fc199732f35a5964cecab37",
      "eventCount": 1443,
      "eventsThisMonth": 193,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 9,
      "revision": 9,
      "hash": "sha256:18b8186a2ab41998910c96d07515ccbbe18f2549302df9dfc6bf2207ef7f0522",
      "eventCount": 1599,
      "eventsThisMonth": 156,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 10,
      "revision": 10,
      "hash": "sha256:68d7a63ab83c5c8a5b0313c14e68a8c022f04e13a28396ceef85b14b528b22cf",
      "eventCount": 1772,
      "eventsThisMonth": 173,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 11,
      "revision": 11,
      "hash": "sha256:eeafab74ac01fa614f6b6447638a94ef4122dbac553c12148bec8880afd04d45",
      "eventCount": 1930,
      "eventsThisMonth": 158,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 12,
      "revision": 12,
      "hash": "sha256:358f7876e37675f1f6247c1c29b2a8f32bf0e1a2992d5e03fcd03b47889abca0",
      "eventCount": 2109,
      "eventsThisMonth": 179,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 13,
      "revision": 13,
      "hash": "sha256:40920dc712f963cc3b9e6d7c834fb351513c9eaab8fa48ff93cb24b47d715ea4",
      "eventCount": 2151,
      "eventsThisMonth": 155,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 14,
      "revision": 14,
      "hash": "sha256:c4e521ece841b1de56f6035c1a5f3876e1d316659badfe392ce9592369a435ed",
      "eventCount": 2151,
      "eventsThisMonth": 182,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 15,
      "revision": 15,
      "hash": "sha256:c9abf2e812f69fa277a63beae6aea62ccf527459963162294d1aad3c0ce46785",
      "eventCount": 2151,
      "eventsThisMonth": 153,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 16,
      "revision": 16,
      "hash": "sha256:53822e6aac4be52efd8c740c42b7d37251caae966d5df922dffad4aa7811968a",
      "eventCount": 2151,
      "eventsThisMonth": 171,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 17,
      "revision": 17,
      "hash": "sha256:da8adeb4e417058cca49afd2a8c6e2163f9cb78da4e6ad1b229e0d9f6dfe0f4f",
      "eventCount": 2151,
      "eventsThisMonth": 157,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 18,
      "revision": 18,
      "hash": "sha256:7fc400474b6f4b83ecb1ff535ee38c9d7e4baaef12ea78009e82c91506963dd2",
      "eventCount": 2151,
      "eventsThisMonth": 178,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 19,
      "revision": 19,
      "hash": "sha256:65e67c87fd467288102dbab78e2b819c747e2ed018f32d5f4baabb2c23110d5c",
      "eventCount": 2151,
      "eventsThisMonth": 155,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 20,
      "revision": 20,
      "hash": "sha256:14bf4f405945a6d7826ea3b80d85448e26a01991fa24cf582d5176fd20de49ab",
      "eventCount": 2151,
      "eventsThisMonth": 179,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 21,
      "revision": 21,
      "hash": "sha256:060cb1babed7a3c54d359dfd0cbd4e54834049a5266c73d60d42cc2448659b76",
      "eventCount": 2151,
      "eventsThisMonth": 156,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 22,
      "revision": 22,
      "hash": "sha256:4e4892be6a4c0bb8cab152cb51160715da79efeff388fe82599451c757036395",
      "eventCount": 2151,
      "eventsThisMonth": 169,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 23,
      "revision": 23,
      "hash": "sha256:c704730fc9d045844f406dde6a5341f40d858a69195ad1e0cbb7bc5d3898f8ca",
      "eventCount": 2151,
      "eventsThisMonth": 151,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 24,
      "revision": 24,
      "hash": "sha256:ae9067ef04726e430a8a6ac1c40533793dc8166c7303937f48262db073738e1c",
      "eventCount": 2151,
      "eventsThisMonth": 176,
      "ruleFiredThisMonth": 0,
      "commandStatuses": [
        "advance:applied"
      ]
    }
  ],
  "controlN0Seed": "m9-golden-standard-0",
  "controlN0DefaultHash": "sha256:1f4006d01f175701067b207c748af952052f65be8a7ff6e56497c867b15033ff",
  "controlN0ExplicitHash": "sha256:1f4006d01f175701067b207c748af952052f65be8a7ff6e56497c867b15033ff",
  "controlHashesEqual": true,
  "monthlyInvariantFailures": 0,
  "storage": {
    "stateJsonBytes": 1362268,
    "eventsJsonBytes": 952819,
    "fullHistoryEventsBytes": 1820695
  },
  "timings": {
    "advanceMs": 33055.10204499999,
    "tickLatencyMs": {
      "min": 232.91249999999997,
      "p50": 1776.7137919999986,
      "p95": 1831.4087499999987,
      "p99": 1841.5665000000008,
      "max": 1841.5665000000008,
      "count": 24
    }
  }
}
```

