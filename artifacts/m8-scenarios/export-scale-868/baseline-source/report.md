# M8 export-scale report (export-scale-868)

- seed: m8-export-scale-1
- evidenceKind: deterministic-seed
- status: **passed**
- node: v26.12.1; platform: darwin; cpu: Apple M4
- command: npm run m8:export-scale --
- wallRuntimeMs: 1407931.97

## Month 868 export

- monthsAdvanced: 868; finalMonthIndex: 868; finalRevision: 868
- hash: sha256:fcaedce93b15bb1a4272e055041f1e4f85019d9f8599fd04666edcc208811b17
- fullHistoryEvents: 92927; retainedStateEvents: 2119; eventSequence: 92927
- lastEventId: evt_001zpb; lastEventSequence: 92927
- file: 主线-m868-r868.shinobi.gz -> artifacts/m8-scenarios/export-scale-868/主线-m868-r868.shinobi.gz
- fileBytes: 3561685 (cap 16777216); documentBytes: 45950311 (cap 67108864)
- sha256: 3029d68baf3fe7f99e3337f4b62586200e9b486731336f393fa0fa20c5d94251; gzipMagic: true; compression: gzip
- buildMs: 1332377.331084; encodeMs: 277.54074999992736; decodeMs: 194.1308329999447; parseMs: 24557.99812500016

## Month 697 spot check

- exported: true; error: null; fileBytes: 3514793; sha256: af9bd6b41a67f22056ef7554c895a79cee561453b656c6a674855c23aa36817c; encodeMs: 296.28941600001417

## Round trip

- stateHashBefore: sha256:fcaedce93b15bb1a4272e055041f1e4f85019d9f8599fd04666edcc208811b17
- stateHashAfter: sha256:fcaedce93b15bb1a4272e055041f1e4f85019d9f8599fd04666edcc208811b17
- eventsBefore/After: 92927 / 92927
- eventsDeepEqual: true; stateDeepEqual: true; noDuplicateSequences: true; noDuplicateIds: true; contiguous: true

## Legends 868 latency (soft target)

- overviewMs: 215.5631669999566; listMs: 176.22937500011176; entryMs: 165.06633300008252; softTargetMs: 5000; softTargetMet: true
- softTargets: encode=true (277.54074999992736/60000ms) decode=true (24752.128958000103/120000ms) legends=true (215.5631669999566/5000ms)

## Checks

| id | ok | detail |
|---|---|---|
| file-cap-16mib | PASS | fileBytes=3561685 cap=16777216 |
| document-cap-64mib | PASS | documentBytes=45950311 cap=67108864 |
| gzip-magic | PASS | first bytes=31,139 |
| round-trip-state-hash | PASS | before=sha256:fcaedce93b15bb1a4272e055041f1e4f85019d9f8599fd04666edcc208811b17 after=sha256:fcaedce93b15bb1a4272e055041f1e4f85019d9f8599fd04666edcc208811b17 stateDeepEqual=true |
| round-trip-events-deep-equal | PASS | before=92927 after=92927 deepEqual=true |
| round-trip-no-duplicates-contiguous | PASS | duplicateSeqs=false duplicateIds=false contiguous=true |
| round-trip-validator | PASS | validateM8DecodedRoundTrip clean |
| month-868-reached | PASS | month=868 revision=868 |
| month-697-spot-export | PASS | exported=true bytes=3514793 error=null |
| invariants-clean | PASS | 0 invariant problems |
| soft-targets-disclosed | PASS | encode=277.5ms/60000ms decode+parse=24752.1ms/120000ms legends=215.6ms/5000ms (soft, non-gating) |

## Invariant failures

- none

