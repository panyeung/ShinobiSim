# M8 scenario report: branch-isolation

- status: **passed**
- evidenceKind: deterministic-seed
- protocolCompliant: true (seeds=m8-branch-1, months=48)
- node: v26.12.1
- platform: darwin 27.2.0 arm64
- host: Mac.lan / Apple M4 x10
- memory: total=25769803776B free=328646656B
- head: ba41e0789f8c35d7bd7d67814e3922775fe6fe17
- worktreeClean: true
- command: npm run report:m8:scenarios -- --scenario branch-isolation --output-dir /Users/panyeung/.hermes/profiles/reviewer/cache/scratch/m8c10-rerun/scenarios
- timestamp: 2026-12-24T00:42:09.388Z
- checks: 11/11 passed
- invariantFailures: 0
- wallRuntimeMs: 316160.99

## Checks

| id | ok | detail |
|---|---|---|
| prefix-common-bytes-equal | PASS | prefix events 4110 byte-identical for alpha/beta/main fork |
| hash-isolation-matches-reference | PASS | alpha=sha256:4b93e99ba6c590be4f17a3e2cb88124e8b4312f4ac65285757935478e20db272 ref=sha256:4b93e99ba6c590be4f17a3e2cb88124e8b4312f4ac65285757935478e20db272; beta=sha256:be9622b27f814690b52b883e7c595c94768a9237fe3bc655439812adb6e8a34b ref=sha256:be9622b27f814690b52b883e7c595c94768a9237fe3bc655439812adb6e8a34b |
| fork-after-events-isolated | PASS | unique alpha=1 beta=1 shared-deterministic=1974 leaked=0, alpha=sha256:4b93e99ba6c590be4f17a3e2cb88124e8b4312f4ac65285757935478e20db272, beta=sha256:be9622b27f814690b52b883e7c595c94768a9237fe3bc655439812adb6e8a34b |
| checkpoint-snapshot-independent | PASS | snapshots main/alpha/beta=1/1/1, checkpoints=0/2/2 |
| delete-leaf-no-dangling | PASS | dangling records=0, survivors unchanged=true |
| main-delete-rejected | PASS | deleteBranch(main) rejected BRANCH_CANNOT_DELETE_MAIN |
| main-unchanged-after-branches | PASS | main hash sha256:7401ec72994ed2054ca9c4d7a5db4f00e84e2cdf864a15546d24a70b99333ddc fork sha256:7401ec72994ed2054ca9c4d7a5db4f00e84e2cdf864a15546d24a70b99333ddc |
| reload-midway-equal | PASS | mid-run store reload equals in-memory state and events |
| branch-metadata | PASS | alpha=branch_8395781cd502, beta=branch_6bc1331e7f68, forkRevision=24 |
| monthly-invariants | PASS | 0 invariant problems |
| protocol-fixed | PASS | fixed seed/months |

## Result

```json
{
  "scenario": "branch-isolation",
  "evidenceKind": "deterministic-seed",
  "seed": "m8-branch-1",
  "prefixMonths": 24,
  "branchAdvanceMonths": 12,
  "forkMonthIndex": 24,
  "forkRevision": 24,
  "forkEventSequence": 4110,
  "forkHash": "sha256:7401ec72994ed2054ca9c4d7a5db4f00e84e2cdf864a15546d24a70b99333ddc",
  "alphaBranchId": "branch_8395781cd502",
  "betaBranchId": "branch_6bc1331e7f68",
  "alphaHash": "sha256:4b93e99ba6c590be4f17a3e2cb88124e8b4312f4ac65285757935478e20db272",
  "betaHash": "sha256:be9622b27f814690b52b883e7c595c94768a9237fe3bc655439812adb6e8a34b",
  "referenceAlphaHash": "sha256:4b93e99ba6c590be4f17a3e2cb88124e8b4312f4ac65285757935478e20db272",
  "referenceBetaHash": "sha256:be9622b27f814690b52b883e7c595c94768a9237fe3bc655439812adb6e8a34b",
  "alphaScript": "alpha: cautious explore of fork ruin ruin_417963ea14ad (in controlled actor location) + twelve 1-month advance commands (m8-branch-1:alpha:advance:1..12)",
  "betaScript": "beta: bold explore of the same fork ruin + six 2-month advance commands (m8-branch-1:beta:advance2:1..6) = 12 months",
  "commonPrefixBytesEqual": true,
  "hashIsolationMatchesReference": true,
  "forkAfterEventsIsolated": true,
  "uniqueAlphaEvents": 1,
  "uniqueBetaEvents": 1,
  "sharedDeterministicEvents": 1974,
  "leakedUniqueEvents": 0,
  "checkpointSnapshotIndependent": true,
  "deletedLeafNoDangling": true,
  "reloadMidwayEqual": true,
  "mainUnchanged": true,
  "mainDeleteRejected": true,
  "alphaSnapshotCount": 1,
  "betaSnapshotCount": 1,
  "alphaCheckpointCount": 2,
  "betaCheckpointCount": 2,
  "deletedBranchLabel": "alpha",
  "remainingBranchLabels": [
    "主线",
    "beta"
  ],
  "monthlyInvariantFailures": 0,
  "storage": {
    "mainStateJsonBytes": 1369003,
    "forkHistoryEventsBytes": 1839686,
    "alphaHistoryEventsBytes": 2717537,
    "betaHistoryEventsBytes": 2717528,
    "rawBytesBeforeDelete": 36941066,
    "rawBytesAfterDelete": 21680498
  }
}
```

