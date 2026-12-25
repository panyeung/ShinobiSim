# M8 scenario report: migrate-m7

- status: **passed**
- evidenceKind: deterministic-seed
- protocolCompliant: true (seeds=tests/fixtures/m7-portable-archive.json, months=12)
- node: v26.12.1
- platform: darwin 27.2.0 arm64
- host: Mac.lan / Apple M4 x10
- memory: total=25769803776B free=910786560B
- head: ba41e0789f8c35d7bd7d67814e3922775fe6fe17
- worktreeClean: true
- command: npm run report:m8:scenarios -- --scenario migrate-m7 --output-dir /Users/panyeung/.hermes/profiles/reviewer/cache/scratch/m8c10-rerun/scenarios
- timestamp: 2026-12-24T00:48:44.628Z
- checks: 12/12 passed
- invariantFailures: 0
- wallRuntimeMs: 161853.14

## Checks

| id | ok | detail |
|---|---|---|
| m7-portable-compat-hash | PASS | migrated=sha256:65657be756fc6345ee0755e7f0ca0d6bdd240cfd36a3dfd90f3665a975c5a303 expected=sha256:65657be756fc6345ee0755e7f0ca0d6bdd240cfd36a3dfd90f3665a975c5a303 |
| v8-marker-unique | PASS | v8 markers=1, sequence=6133 |
| m7-prefix-byte-preserved | PASS | prefix events=6132, source=6132 |
| m7-slices-preserved | PASS | civics and supernatural slices byte-identical to source |
| portable-import-hash | PASS | imported=sha256:65657be756fc6345ee0755e7f0ca0d6bdd240cfd36a3dfd90f3665a975c5a303 migrated=sha256:65657be756fc6345ee0755e7f0ca0d6bdd240cfd36a3dfd90f3665a975c5a303 |
| stored-migration-hash | PASS | stored=sha256:65657be756fc6345ee0755e7f0ca0d6bdd240cfd36a3dfd90f3665a975c5a303 migrated=sha256:65657be756fc6345ee0755e7f0ca0d6bdd240cfd36a3dfd90f3665a975c5a303 |
| advance-12m | PASS | final month=48, revision=68 |
| stored-final-hash-matches-portable | PASS | portable=sha256:a7ea787c34707f10b9593f59c1e5e471f56ca1d335bd93d8c2db1e04f65d52eb stored=sha256:a7ea787c34707f10b9593f59c1e5e471f56ca1d335bd93d8c2db1e04f65d52eb |
| final-hash-pinned | PASS | computed=sha256:a7ea787c34707f10b9593f59c1e5e471f56ca1d335bd93d8c2db1e04f65d52eb pinned=sha256:a7ea787c34707f10b9593f59c1e5e471f56ca1d335bd93d8c2db1e04f65d52eb |
| no-historical-selection | PASS | 0 historical_start_selected events |
| monthly-invariants | PASS | 0 invariant problems |
| protocol-fixed | PASS | fixed fixture/months |

## Result

```json
{
  "scenario": "migrate-m7",
  "evidenceKind": "deterministic-seed",
  "fixture": "tests/fixtures/m7-portable-archive.json",
  "sourceEventCount": 6132,
  "migratedEventCount": 6133,
  "expectedCompatHash": "sha256:65657be756fc6345ee0755e7f0ca0d6bdd240cfd36a3dfd90f3665a975c5a303",
  "migratedHash": "sha256:65657be756fc6345ee0755e7f0ca0d6bdd240cfd36a3dfd90f3665a975c5a303",
  "compatHashMatch": true,
  "v8MarkerCount": 1,
  "markerSequence": 6133,
  "prefixEventsBytePreserved": true,
  "m7SlicesPreserved": true,
  "portableImportHash": "sha256:65657be756fc6345ee0755e7f0ca0d6bdd240cfd36a3dfd90f3665a975c5a303",
  "portableImportHashMatches": true,
  "storedMigrationHash": "sha256:65657be756fc6345ee0755e7f0ca0d6bdd240cfd36a3dfd90f3665a975c5a303",
  "storedHashMatches": true,
  "finalAdvanceMonths": 12,
  "finalMonthIndex": 48,
  "finalRevision": 68,
  "finalHashAfter12Months": "sha256:a7ea787c34707f10b9593f59c1e5e471f56ca1d335bd93d8c2db1e04f65d52eb",
  "storedFinalHashAfter12Months": "sha256:a7ea787c34707f10b9593f59c1e5e471f56ca1d335bd93d8c2db1e04f65d52eb",
  "finalHashStoredMatchesPortable": true,
  "expectedFinalHash": "sha256:a7ea787c34707f10b9593f59c1e5e471f56ca1d335bd93d8c2db1e04f65d52eb",
  "finalHashMatchesPinned": true,
  "historicalSelectionCount": 0,
  "monthlyInvariantFailures": 0,
  "storage": {
    "migratedStateJsonBytes": 1441628,
    "migratedHistoryEventsBytes": 2719793,
    "finalStateJsonBytes": 1536125
  },
  "timings": {
    "portableAdvanceTickLatencyMs": {
      "count": 12,
      "min": 2460.3053750000036,
      "p50": 2596.9764999999898,
      "p95": 3589.3387920000023,
      "p99": 3589.3387920000023,
      "max": 3589.3387920000023
    },
    "storedAdvanceTickLatencyMs": {
      "count": 12,
      "min": 2455.143166000009,
      "p50": 2599.228000000003,
      "p95": 3562.989042000001,
      "p99": 3562.989042000001,
      "max": 3562.989042000001
    }
  }
}
```

