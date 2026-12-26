# M9 scenario report: migrate-m8

- status: **passed**
- evidenceKind: deterministic-seed
- protocolCompliant: true (seeds=tests/fixtures/m8-portable-archive.json, months=12)
- node: v26.15.1
- platform: darwin 27.2.0 arm64
- host: Mac.lan / Apple M4 x10
- memory: total=25769803776B free=1364525056B
- head: f60c94d74d853a6892c03da906923769bc8d0895
- worktreeClean: false
- command: npm run report:m9:scenarios
- timestamp: 2026-12-26T03:15:42.429Z
- checks: 11/11 passed
- invariantFailures: 0
- wallRuntimeMs: 78375.52

## Checks

| id | ok | detail |
|---|---|---|
| compat-hash | PASS | computed=sha256:d39e3561e1d014e2fa7600699431b81d65c2b03a1f7a93a49b1d54d199dbc5ea expected=sha256:d39e3561e1d014e2fa7600699431b81d65c2b03a1f7a93a49b1d54d199dbc5ea |
| v9-marker-unique | PASS | v9 markers=1 addedEvents=1 sequence=6057 |
| rules-slice-empty | PASS | rules={"traitIdsByCharacterId":{},"metersByCharacterId":{},"ruleFireCounts":{}} |
| standard-pin | PASS | modClosure=[] scenarioId=shinobi-m9:scenario-standard |
| m7-m8-slices-preserved | PASS | supernatural and civics byte-identical to frozen M8 source |
| stored-path-hash-match | PASS | stored=sha256:d39e3561e1d014e2fa7600699431b81d65c2b03a1f7a93a49b1d54d199dbc5ea portable=sha256:d39e3561e1d014e2fa7600699431b81d65c2b03a1f7a93a49b1d54d199dbc5ea |
| stored-final-hash | PASS | stored=sha256:3572482149976e9e5a5eac37550962b075f11c74f6f3a5c1431b030de01f970b portable=sha256:3572482149976e9e5a5eac37550962b075f11c74f6f3a5c1431b030de01f970b |
| advance-12m | PASS | final month=48 revision=49 |
| final-hash-pinned | PASS | computed=sha256:3572482149976e9e5a5eac37550962b075f11c74f6f3a5c1431b030de01f970b pinned=sha256:3572482149976e9e5a5eac37550962b075f11c74f6f3a5c1431b030de01f970b |
| monthly-invariants | PASS | 0 invariant problems |
| protocol-fixed | PASS | fixed fixture/months |

## Result

```json
{
  "scenario": "migrate-m8",
  "evidenceKind": "deterministic-seed",
  "seed": "tests/fixtures/m8-portable-archive.json",
  "fixture": "tests/fixtures/m8-portable-archive.json",
  "engineVersion": "0.11.0",
  "schemaVersion": 11,
  "contentPack": "shinobi-m9@1.0.0",
  "contentHash": "sha256:1a6575d72abdc308ec20c3b48b7f7add8d4ab402cdf8d845e9c70d0a187475ce",
  "origin": "migrated:ef36da04e68402cf11fccf4a784ad83831d51352b68e0ca477abef71e526d067",
  "modClosure": [],
  "scenarioId": "shinobi-m9:scenario-standard",
  "sourceEventCount": 6056,
  "migratedEventCount": 6057,
  "migrationMarkerCount": 1,
  "migrationEventsAdded": 1,
  "migrationMarkerSequence": 6057,
  "rulesEmpty": true,
  "compatExpectedHash": "sha256:d39e3561e1d014e2fa7600699431b81d65c2b03a1f7a93a49b1d54d199dbc5ea",
  "migratedHash": "sha256:d39e3561e1d014e2fa7600699431b81d65c2b03a1f7a93a49b1d54d199dbc5ea",
  "compatHashMatch": true,
  "sourceSlicesPreserved": true,
  "portableStoredHashMatches": true,
  "storedHash": "sha256:d39e3561e1d014e2fa7600699431b81d65c2b03a1f7a93a49b1d54d199dbc5ea",
  "finalAdvanceMonths": 12,
  "finalMonthIndex": 48,
  "finalRevision": 49,
  "finalHashAfter12Months": "sha256:3572482149976e9e5a5eac37550962b075f11c74f6f3a5c1431b030de01f970b",
  "storedFinalHash": "sha256:3572482149976e9e5a5eac37550962b075f11c74f6f3a5c1431b030de01f970b",
  "finalHashStoredMatchesPortable": true,
  "expectedFinalHash": "sha256:3572482149976e9e5a5eac37550962b075f11c74f6f3a5c1431b030de01f970b",
  "finalHashMatchesPinned": true,
  "monthlyInvariantFailures": 0,
  "storage": {
    "migratedStateJsonBytes": 1458638,
    "migratedHistoryEventsBytes": 2697274,
    "finalStateJsonBytes": 1549663
  },
  "timings": {
    "migrationMs": 6495.42404100002,
    "advanceMs": 14531.149915999995,
    "tickLatencyMs": {
      "min": 780.020749999996,
      "p50": 1190.7690000000002,
      "p95": 1676.6737499999872,
      "p99": 1676.6737499999872,
      "max": 1676.6737499999872,
      "count": 12
    }
  }
}
```

