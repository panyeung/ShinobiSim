# M9 scenario report: package-rejections

- status: **passed**
- evidenceKind: constructed-sample
- protocolCompliant: true (seeds=tests/fixtures/m9-custom-scenario.package.json, months=0)
- node: v26.15.1
- platform: darwin 27.2.0 arm64
- host: Mac.lan / Apple M4 x10
- memory: total=25769803776B free=1288912896B
- head: eb21a01393085d75b23df86e7e9828bf6e50f054
- worktreeClean: false
- command: npm run report:m9:scenarios
- timestamp: 2026-12-26T03:02:22.238Z
- checks: 4/4 passed
- invariantFailures: 0
- wallRuntimeMs: 187.22

## Checks

| id | ok | detail |
|---|---|---|
| fixture-compat-pins | PASS | packageHash=fe17f303ea59aecf81529db2c3a7150beed6c2d1cd17348ed8ff340dd93b71b1 contentHash=sha256:6c7ab61881dc0553486ce572da75fc5d7af23497a377d1d5c9af9f7615c13eee bytes=6177 |
| matrix-all-cases | PASS | 45/45 cases matched their expected MOD_* code |
| matrix-code-table-complete | PASS | covered=45 missing=none |
| protocol-fixed | PASS | fixed fixture/constructed matrix |

## Result

```json
{
  "scenario": "package-rejections",
  "evidenceKind": "constructed-sample",
  "seed": "tests/fixtures/m9-custom-scenario.package.json",
  "fixture": "tests/fixtures/m9-custom-scenario.package.json",
  "fixtureByteLength": 6177,
  "fixturePackageHash": "fe17f303ea59aecf81529db2c3a7150beed6c2d1cd17348ed8ff340dd93b71b1",
  "fixtureContentHash": "sha256:6c7ab61881dc0553486ce572da75fc5d7af23497a377d1d5c9af9f7615c13eee",
  "fixtureMatchesCompatExpected": true,
  "matrixCaseCount": 45,
  "matrixPassedCount": 45,
  "matrixFailedCount": 0,
  "coveredCodes": [
    "MOD_TOO_LARGE",
    "MOD_INVALID_JSON",
    "MOD_UNSUPPORTED_FORMAT",
    "MOD_TOO_COMPLEX",
    "MOD_MANIFEST_INVALID",
    "MOD_ID_INVALID",
    "MOD_VERSION_INVALID",
    "MOD_RANGE_INVALID",
    "MOD_INCOMPATIBLE_ENGINE",
    "MOD_LIMIT",
    "MOD_PACK_ID_MISMATCH",
    "MOD_DEFINITION_CONFLICT",
    "MOD_DEFINITION_KIND_UNKNOWN",
    "MOD_RULE_INVALID",
    "MOD_PREDICATE_INVALID",
    "MOD_PREDICATE_REFERENCE",
    "MOD_EFFECT_INVALID",
    "MOD_EFFECT_REFERENCE",
    "MOD_CAPABILITY_UNKNOWN",
    "MOD_CAPABILITY_MISSING",
    "MOD_FILES_MISMATCH",
    "MOD_HASH_MISMATCH",
    "MOD_ASSET_TYPE",
    "MOD_ASSET_INVALID",
    "MOD_ASSET_TOO_LARGE",
    "MOD_ASSET_LIMIT",
    "MOD_ASSET_DIMENSION",
    "MOD_ASSET_MISSING",
    "MOD_TEXT_INVALID",
    "MOD_TEXT_TOO_LONG",
    "MOD_TEXT_KEY_MISSING",
    "MOD_DEPENDENCY_MISSING",
    "MOD_DEPENDENCY_VERSION",
    "MOD_DEPENDENCY_CYCLE",
    "MOD_DEPENDENCY_DEPTH",
    "MOD_DEPENDENCY_CLOSURE",
    "MOD_CONFLICT",
    "MOD_OVERRIDE_FORBIDDEN",
    "MOD_OVERRIDE_CONFLICT",
    "MOD_OVERRIDE_TARGET_MISSING",
    "MOD_ALREADY_INSTALLED",
    "MOD_NOT_FOUND",
    "MOD_IN_USE",
    "MOD_SCENARIO_INVALID",
    "MOD_UNRESOLVED_REFERENCE"
  ],
  "missingCodes": [],
  "unexpected": [],
  "allPassed": true,
  "wallRuntimeMs": 165.11
}
```

