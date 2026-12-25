# M8 scenario report: historical-240m

- status: **passed**
- evidenceKind: deterministic-seed
- protocolCompliant: true (seeds=m8-historical-1, months=252)
- node: v26.12.1
- platform: darwin 27.2.0 arm64
- host: Mac.lan / Apple M4 x10
- memory: total=25769803776B free=889192448B
- head: ba41e0789f8c35d7bd7d67814e3922775fe6fe17
- worktreeClean: true
- command: npm run report:m8:scenarios -- --scenario historical-240m --output-dir /Users/panyeung/.hermes/profiles/reviewer/cache/scratch/m8c10-rerun/scenarios
- timestamp: 2026-12-24T00:30:25.467Z
- checks: 10/10 passed
- invariantFailures: 0
- wallRuntimeMs: 703568.9

## Checks

| id | ok | detail |
|---|---|---|
| prehistory-invariants | PASS | 0 invariant problems across 651302.8 ms prehistory |
| selection-event-exactly-one-in-start-month | PASS | historical_start_selected in month 240: 1 |
| selection-budget-public-command | PASS | selection budgetClass=public_command, commandExecutionId=m8-historical-1:1 |
| selection-prehistory-months-240 | PASS | prehistoryMonths=240 |
| selection-controlled-character | PASS | controlled=character_02de68dbbca9 selected=character_02de68dbbca9 |
| advance-12m-to-month-252 | PASS | final month=252, revision=253 |
| selection-event-unique-world | PASS | 1 historical_start_selected events in full archive |
| n0-control-hashes-equal | PASS | default=sha256:65e6bbb4fd14c1c98325d4185bab8a1f76d19df686f416df1ee9ccf6b6a01e2b explicit=sha256:65e6bbb4fd14c1c98325d4185bab8a1f76d19df686f416df1ee9ccf6b6a01e2b history=sha256:65e6bbb4fd14c1c98325d4185bab8a1f76d19df686f416df1ee9ccf6b6a01e2b |
| final-hash-pinned | PASS | computed=sha256:b458c0df460e1affd02a8c36b08c0cd0ec81b7a0714f4e0081449fd1c25e2ae9 pinned=sha256:b458c0df460e1affd02a8c36b08c0cd0ec81b7a0714f4e0081449fd1c25e2ae9 |
| protocol-fixed | PASS | fixed seed/months |

## Result

```json
{
  "scenario": "historical-240m",
  "evidenceKind": "deterministic-seed",
  "seed": "m8-historical-1",
  "prehistoryMonths": 240,
  "advanceMonths": 12,
  "monthIndexAtSelection": 240,
  "selectedCharacterId": "character_02de68dbbca9",
  "previousCharacterId": "character_0cc30c98383f",
  "controlledCharacterIdAtSelection": "character_02de68dbbca9",
  "selectionEventCountAtStartMonth": 1,
  "selectionBudgetClass": "public_command",
  "selectionCommandExecutionId": "m8-historical-1:1",
  "selectionEventPrehistoryMonths": 240,
  "finalMonthIndex": 252,
  "finalRevision": 253,
  "finalHash": "sha256:b458c0df460e1affd02a8c36b08c0cd0ec81b7a0714f4e0081449fd1c25e2ae9",
  "expectedFinalHash": "sha256:b458c0df460e1affd02a8c36b08c0cd0ec81b7a0714f4e0081449fd1c25e2ae9",
  "hashMatchesPinned": true,
  "controlN0Seed": "m8-historical-0",
  "controlN0DefaultHash": "sha256:65e6bbb4fd14c1c98325d4185bab8a1f76d19df686f416df1ee9ccf6b6a01e2b",
  "controlN0ExplicitHash": "sha256:65e6bbb4fd14c1c98325d4185bab8a1f76d19df686f416df1ee9ccf6b6a01e2b",
  "controlHashesEqual": true,
  "controlHistoryStateEqual": true,
  "monthlyInvariantFailures": 0,
  "prehistoryTransientOriginExceptions": 239,
  "archiveFloorSequence": 1,
  "legacyEventsUnavailable": 0,
  "eventSequence": 41451,
  "retainedStateEvents": 2119,
  "fullHistoryEvents": 41451,
  "storage": {
    "stateJsonBytes": 2148192,
    "eventsJsonBytes": 954053,
    "historyEventsBytes": 18504888
  },
  "timings": {
    "prehistoryWallMs": 651302.7865,
    "prehistoryEngineMs": 337310.03682900034,
    "prehistoryInvariantCheckMs": 313992.7496709997,
    "selectionMs": 1399.8176249999087,
    "advanceMs": 34044.15779100021,
    "advanceTickLatencyMs": {
      "count": 12,
      "min": 2824.441292000003,
      "p50": 2833.9159579999978,
      "p95": 2856.782416999922,
      "p99": 2856.782416999922,
      "max": 2856.782416999922
    }
  },
  "worldCachePath": "/Users/panyeung/.hermes/profiles/reviewer/cache/scratch/m8c10-rerun/scenarios/historical-240m/world-cache.json.gz"
}
```

