# M8 scenario report: legends

- status: **passed**
- evidenceKind: deterministic-seed
- protocolCompliant: true (seeds=m8-golden-public-1, m8-historical-1, months=252)
- node: v26.12.1
- platform: darwin 27.2.0 arm64
- host: Mac.lan / Apple M4 x10
- memory: total=25769803776B free=1071497216B
- head: ba41e0789f8c35d7bd7d67814e3922775fe6fe17
- worktreeClean: true
- command: npm run report:m8:scenarios -- --scenario legends --output-dir /Users/panyeung/.hermes/profiles/reviewer/cache/scratch/m8c10-rerun/scenarios
- timestamp: 2026-12-24T00:47:26.003Z
- checks: 9/9 passed
- invariantFailures: 0
- wallRuntimeMs: 78285.6

## Checks

| id | ok | detail |
|---|---|---|
| golden-24m-hash-match | PASS | computed=sha256:04dec1bb32d800e6c2b40006dc5aa1cfe3482ee9d5ea5ffa498cbe000ba3e4ad fixture=sha256:04dec1bb32d800e6c2b40006dc5aa1cfe3482ee9d5ea5ffa498cbe000ba3e4ad |
| 240m-world-hash | PASS | computed=sha256:b458c0df460e1affd02a8c36b08c0cd0ec81b7a0714f4e0081449fd1c25e2ae9 source=cache pinned=sha256:b458c0df460e1affd02a8c36b08c0cd0ec81b7a0714f4e0081449fd1c25e2ae9 |
| legends-world-queries | PASS | 24m and 240m worlds satisfy caps, ordering, truncation and repeatability |
| read-only-preserved | PASS | hash and storage bytes unchanged across legends queries |
| repeatable-queries | PASS | overview/list/entry repeated calls are deep-equal |
| constructed-history-gap | PASS | historyGap={"floorSequence":2,"legacyEventsUnavailable":1,"messageKey":"m8.legends.historyGap"} |
| constructed-sample-labelled | PASS | constructed sample labelled constructed-sample (not natural evidence) |
| monthly-invariants | PASS | 0 invariant problems |
| protocol-fixed | PASS | fixed seeds/months |

## Result

```json
{
  "scenario": "legends",
  "evidenceKind": "deterministic-seed",
  "seed24m": "m8-golden-public-1",
  "seed240m": "m8-historical-1",
  "world240Source": "cache",
  "worlds": [
    {
      "world": "24m",
      "seed": "m8-golden-public-1",
      "months": 24,
      "finalHash": "sha256:04dec1bb32d800e6c2b40006dc5aa1cfe3482ee9d5ea5ffa498cbe000ba3e4ad",
      "goldenFinalHash": "sha256:04dec1bb32d800e6c2b40006dc5aa1cfe3482ee9d5ea5ffa498cbe000ba3e4ad",
      "goldenFinalHashMatch": true,
      "overviewTwiceEqual": true,
      "historyGapNull": true,
      "queries": 19,
      "maxEntriesPerKind": 72,
      "maxPageSize": 50,
      "maxTimeline": 55,
      "kindSummaries": [
        {
          "kind": "person",
          "count": 72,
          "truncated": false,
          "listPages": 2,
          "listEntries": 72,
          "timelineMax": 55,
          "entrySampleCount": 2,
          "totalCount": 72
        },
        {
          "kind": "family",
          "count": 4,
          "truncated": false,
          "listPages": 1,
          "listEntries": 4,
          "timelineMax": 0,
          "entrySampleCount": 2,
          "totalCount": 4
        },
        {
          "kind": "place",
          "count": 21,
          "truncated": false,
          "listPages": 1,
          "listEntries": 21,
          "timelineMax": 0,
          "entrySampleCount": 2,
          "totalCount": 21
        },
        {
          "kind": "technique",
          "count": 12,
          "truncated": false,
          "listPages": 1,
          "listEntries": 12,
          "timelineMax": 3,
          "entrySampleCount": 2,
          "totalCount": 12
        },
        {
          "kind": "artifact",
          "count": 4,
          "truncated": false,
          "listPages": 1,
          "listEntries": 4,
          "timelineMax": 1,
          "entrySampleCount": 2,
          "totalCount": 4
        },
        {
          "kind": "event",
          "count": 37,
          "truncated": false,
          "listPages": 1,
          "listEntries": 37,
          "timelineMax": 1,
          "entrySampleCount": 2,
          "totalCount": 37
        }
      ],
      "timings": {
        "overviewMs": 10.551250000004075,
        "listMs": 46.18729000000167,
        "entryMs": 80.15124899998773
      }
    },
    {
      "world": "240m",
      "seed": "m8-historical-1",
      "months": 252,
      "finalHash": "sha256:b458c0df460e1affd02a8c36b08c0cd0ec81b7a0714f4e0081449fd1c25e2ae9",
      "goldenFinalHashMatch": true,
      "overviewTwiceEqual": true,
      "historyGapNull": true,
      "queries": 19,
      "maxEntriesPerKind": 90,
      "maxPageSize": 50,
      "maxTimeline": 200,
      "kindSummaries": [
        {
          "kind": "person",
          "count": 72,
          "truncated": false,
          "listPages": 2,
          "listEntries": 72,
          "timelineMax": 200,
          "entrySampleCount": 2,
          "totalCount": 72
        },
        {
          "kind": "family",
          "count": 4,
          "truncated": false,
          "listPages": 1,
          "listEntries": 4,
          "timelineMax": 0,
          "entrySampleCount": 2,
          "totalCount": 4
        },
        {
          "kind": "place",
          "count": 21,
          "truncated": false,
          "listPages": 1,
          "listEntries": 21,
          "timelineMax": 2,
          "entrySampleCount": 2,
          "totalCount": 21
        },
        {
          "kind": "technique",
          "count": 12,
          "truncated": false,
          "listPages": 1,
          "listEntries": 12,
          "timelineMax": 7,
          "entrySampleCount": 2,
          "totalCount": 12
        },
        {
          "kind": "artifact",
          "count": 4,
          "truncated": false,
          "listPages": 1,
          "listEntries": 4,
          "timelineMax": 1,
          "entrySampleCount": 2,
          "totalCount": 4
        },
        {
          "kind": "event",
          "count": 90,
          "truncated": false,
          "listPages": 2,
          "listEntries": 90,
          "timelineMax": 1,
          "entrySampleCount": 2,
          "totalCount": 90
        }
      ],
      "timings": {
        "overviewMs": 81.87541600000986,
        "listMs": 472.4949590000033,
        "entryMs": 708.8312479999586
      }
    }
  ],
  "constructedSample": {
    "evidenceKind": "constructed-sample",
    "description": "constructed prefix gap from the 24m deterministic archive (first sequence dropped; archiveFloorSequence=2, legacyEventsUnavailable=1)",
    "archiveFloorSequence": 2,
    "legacyEventsUnavailable": 1,
    "overviewHistoryGap": {
      "floorSequence": 2,
      "legacyEventsUnavailable": 1,
      "messageKey": "m8.legends.historyGap"
    },
    "listHistoryGap": true,
    "entryHistoryGap": true,
    "eventsDropped": 1
  },
  "readOnlyPreserved": true,
  "repeatable": true,
  "monthlyInvariantFailures": 0,
  "timings": {
    "world24": {
      "overviewMs": 10.551250000004075,
      "listMs": 46.18729000000167,
      "entryMs": 80.15124899998773
    },
    "world240": {
      "overviewMs": 81.87541600000986,
      "listMs": 472.4949590000033,
      "entryMs": 708.8312479999586
    }
  }
}
```

