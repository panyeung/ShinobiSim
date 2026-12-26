# M9 scenario report: rules-stress

- status: **passed**
- evidenceKind: constructed-sample
- protocolCompliant: true (seeds=m9-rules-stress-1, months=12)
- node: v26.15.1
- platform: darwin 27.2.0 arm64
- host: Mac.lan / Apple M4 x10
- memory: total=25769803776B free=1746714624B
- head: eb21a01393085d75b23df86e7e9828bf6e50f054
- worktreeClean: false
- command: npm run report:m9:scenarios
- timestamp: 2026-12-26T03:00:13.213Z
- checks: 7/7 passed
- invariantFailures: 0
- wallRuntimeMs: 50231.85

## Checks

| id | ok | detail |
|---|---|---|
| stress-package-64-rules | PASS | rules=64 firing=32 nonFiring=32 expectedMonthlyFires=32 |
| max-fires-per-month-cap | PASS | maxRuleFiredPerMonth=32 cap=32 |
| rule-steps-upper-bound | PASS | upperBound=5472 cap=65664 maxLiving=72 |
| deterministic-repeat-hash | PASS | first=sha256:3a19695f93661b7ccc6bfb2557aa078acfcc6f57f6d021d40d965a5bca8c06cf second=sha256:3a19695f93661b7ccc6bfb2557aa078acfcc6f57f6d021d40d965a5bca8c06cf |
| rule-fire-counts-within-max | PASS | counts=32 rules |
| monthly-invariants | PASS | 0 invariant problems |
| protocol-fixed | PASS | fixed seed/months |

## Result

```json
{
  "scenario": "rules-stress",
  "evidenceKind": "constructed-sample",
  "seed": "m9-rules-stress-1",
  "engineVersion": "0.11.0",
  "schemaVersion": 11,
  "contentPack": "shinobi-m9@1.0.0",
  "contentHash": "sha256:ae0d9f011c1f9cd405baba02654ae05cfa561f5f8e60265eec0027c026961feb",
  "origin": "scenario:m9-perf-stress/scenario-stress",
  "modClosure": [
    "m9-perf-stress"
  ],
  "scenarioId": "m9-perf-stress:scenario-stress",
  "ruleCount": 64,
  "firingRuleCount": 32,
  "nonFiringRuleCount": 32,
  "maxRuleFiresPerMonth": 32,
  "monthlyCap": 32,
  "ruleFiredCount": 384,
  "ruleFireCounts": {
    "m9-perf-stress:rule-01": 12,
    "m9-perf-stress:rule-02": 12,
    "m9-perf-stress:rule-03": 12,
    "m9-perf-stress:rule-04": 12,
    "m9-perf-stress:rule-05": 12,
    "m9-perf-stress:rule-06": 12,
    "m9-perf-stress:rule-07": 12,
    "m9-perf-stress:rule-08": 12,
    "m9-perf-stress:rule-09": 12,
    "m9-perf-stress:rule-10": 12,
    "m9-perf-stress:rule-11": 12,
    "m9-perf-stress:rule-12": 12,
    "m9-perf-stress:rule-13": 12,
    "m9-perf-stress:rule-14": 12,
    "m9-perf-stress:rule-15": 12,
    "m9-perf-stress:rule-16": 12,
    "m9-perf-stress:rule-17": 12,
    "m9-perf-stress:rule-18": 12,
    "m9-perf-stress:rule-19": 12,
    "m9-perf-stress:rule-20": 12,
    "m9-perf-stress:rule-21": 12,
    "m9-perf-stress:rule-22": 12,
    "m9-perf-stress:rule-23": 12,
    "m9-perf-stress:rule-24": 12,
    "m9-perf-stress:rule-25": 12,
    "m9-perf-stress:rule-26": 12,
    "m9-perf-stress:rule-27": 12,
    "m9-perf-stress:rule-28": 12,
    "m9-perf-stress:rule-29": 12,
    "m9-perf-stress:rule-30": 12,
    "m9-perf-stress:rule-31": 12,
    "m9-perf-stress:rule-32": 12
  },
  "ruleFireCountsWithinMax": true,
  "ruleStepsUpperBound": 5472,
  "stepCap": 65664,
  "maxLivingCharacters": 72,
  "deterministicRepeatHashMatch": true,
  "finalHash": "sha256:3a19695f93661b7ccc6bfb2557aa078acfcc6f57f6d021d40d965a5bca8c06cf",
  "months": 12,
  "finalMonthIndex": 12,
  "finalRevision": 12,
  "monthlyRecords": [
    {
      "monthIndex": 1,
      "revision": 1,
      "hash": "sha256:eee04303493a4690d89d01180af7d3dc49e0314cd2c5e7ac5d4bbc3eac233e01",
      "eventCount": 288,
      "eventsThisMonth": 185,
      "ruleFiredThisMonth": 32,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 2,
      "revision": 2,
      "hash": "sha256:b5f2c3f7aade3cf1c3027d3b87598b2a0b46e478194a0a4feb1c85e450966f8d",
      "eventCount": 473,
      "eventsThisMonth": 185,
      "ruleFiredThisMonth": 32,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 3,
      "revision": 3,
      "hash": "sha256:e8fd10ff8427c44bbcdbf4dfc7061ac72db225b7bc8f70bf446cd5cf97ffda60",
      "eventCount": 658,
      "eventsThisMonth": 185,
      "ruleFiredThisMonth": 32,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 4,
      "revision": 4,
      "hash": "sha256:ec3e59d237235ede87fa67e30d68856ef0e975bb6dccc42df57868c44584f24b",
      "eventCount": 905,
      "eventsThisMonth": 247,
      "ruleFiredThisMonth": 32,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 5,
      "revision": 5,
      "hash": "sha256:e0cf32dc0dfe16da8b5ecf3e751879c04feab5653908f2c20618ca8a29b39e40",
      "eventCount": 1088,
      "eventsThisMonth": 183,
      "ruleFiredThisMonth": 32,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 6,
      "revision": 6,
      "hash": "sha256:6e518b266ca385f0b470ee957fded89e380d3925777c1096373a77e13bd36d9c",
      "eventCount": 1278,
      "eventsThisMonth": 190,
      "ruleFiredThisMonth": 32,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 7,
      "revision": 7,
      "hash": "sha256:0f89e5da0e6848b93c7e84b15487430977461e8da7cbec26117c6ca313f397e5",
      "eventCount": 1466,
      "eventsThisMonth": 188,
      "ruleFiredThisMonth": 32,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 8,
      "revision": 8,
      "hash": "sha256:6e8a2d12f3bfedc394226c4e9bedd17767c7bba39cf1cf915a969d373f96a05d",
      "eventCount": 1686,
      "eventsThisMonth": 220,
      "ruleFiredThisMonth": 32,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 9,
      "revision": 9,
      "hash": "sha256:67f4252697404fa24675050487755f3177ec30931d5d8e5edf8e5f2b949479d7",
      "eventCount": 1875,
      "eventsThisMonth": 189,
      "ruleFiredThisMonth": 32,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 10,
      "revision": 10,
      "hash": "sha256:969157d58af4e43ddbdf109ebddab94ec9d00e7edd4dedd192a6fb113b6ba0d8",
      "eventCount": 2085,
      "eventsThisMonth": 210,
      "ruleFiredThisMonth": 32,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 11,
      "revision": 11,
      "hash": "sha256:3d977430e2d35db3e6e0ad7dd7e9516533c76119615e57b3a45d6f563e2facb3",
      "eventCount": 2151,
      "eventsThisMonth": 185,
      "ruleFiredThisMonth": 32,
      "commandStatuses": [
        "advance:applied"
      ]
    },
    {
      "monthIndex": 12,
      "revision": 12,
      "hash": "sha256:3a19695f93661b7ccc6bfb2557aa078acfcc6f57f6d021d40d965a5bca8c06cf",
      "eventCount": 2151,
      "eventsThisMonth": 207,
      "ruleFiredThisMonth": 32,
      "commandStatuses": [
        "advance:applied"
      ]
    }
  ],
  "monthlyInvariantFailures": 0,
  "storage": {
    "stateJsonBytes": 1323690,
    "eventsJsonBytes": 1006967,
    "fullHistoryEventsBytes": 1160908
  },
  "timings": {
    "firstRunTickLatencyMs": {
      "min": 220.0873750000028,
      "p50": 1178.0617919999931,
      "p95": 1795.8340829999943,
      "p99": 1795.8340829999943,
      "max": 1795.8340829999943,
      "count": 12
    },
    "secondRunTickLatencyMs": {
      "min": 216.82687499999884,
      "p50": 1176.8890419999952,
      "p95": 1802.0715420000197,
      "p99": 1802.0715420000197,
      "max": 1802.0715420000197,
      "count": 12
    },
    "firstRunMs": 12906.93566700007
  }
}
```

