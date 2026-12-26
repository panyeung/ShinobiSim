# M9 package check

- schemaVersion: m9-package-check@1
- allPassed: true
- cases: 45/45 passed
- failed: 0
- covered codes: 45
- missingCodes: 0
- unexpected: 0
- wallRuntimeMs: 246.84

## Fixture package

- path: tests/fixtures/m9-custom-scenario.package.json
- manifest: id=m9-fixture-cultivation version=1.0.0 mode=total-conversion
- packageHash: fe17f303ea59aecf81529db2c3a7150beed6c2d1cd17348ed8ff340dd93b71b1
- contentHash: sha256:6c7ab61881dc0553486ce572da75fc5d7af23497a377d1d5c9af9f7615c13eee
- byteLength: 6177
- sanitizedCount: 0
- packIds: m9-fixture-cultivation
- definitionIds: m9-fixture-cultivation:meter-spirit-energy, m9-fixture-cultivation:rule-spiritual-breakthrough, m9-fixture-cultivation:scenario-jade-cultivation, m9-fixture-cultivation:trait-awakened-deferred, m9-fixture-cultivation:trait-awakened-mark
- matchesCompatExpected: true

## Code coverage

| code | covered |
|---|---|
| MOD_TOO_LARGE | yes |
| MOD_INVALID_JSON | yes |
| MOD_UNSUPPORTED_FORMAT | yes |
| MOD_TOO_COMPLEX | yes |
| MOD_MANIFEST_INVALID | yes |
| MOD_ID_INVALID | yes |
| MOD_VERSION_INVALID | yes |
| MOD_RANGE_INVALID | yes |
| MOD_INCOMPATIBLE_ENGINE | yes |
| MOD_LIMIT | yes |
| MOD_PACK_ID_MISMATCH | yes |
| MOD_DEFINITION_CONFLICT | yes |
| MOD_DEFINITION_KIND_UNKNOWN | yes |
| MOD_RULE_INVALID | yes |
| MOD_PREDICATE_INVALID | yes |
| MOD_PREDICATE_REFERENCE | yes |
| MOD_EFFECT_INVALID | yes |
| MOD_EFFECT_REFERENCE | yes |
| MOD_CAPABILITY_UNKNOWN | yes |
| MOD_CAPABILITY_MISSING | yes |
| MOD_FILES_MISMATCH | yes |
| MOD_HASH_MISMATCH | yes |
| MOD_ASSET_TYPE | yes |
| MOD_ASSET_INVALID | yes |
| MOD_ASSET_TOO_LARGE | yes |
| MOD_ASSET_LIMIT | yes |
| MOD_ASSET_DIMENSION | yes |
| MOD_ASSET_MISSING | yes |
| MOD_TEXT_INVALID | yes |
| MOD_TEXT_TOO_LONG | yes |
| MOD_TEXT_KEY_MISSING | yes |
| MOD_SCENARIO_INVALID | yes |
| MOD_UNRESOLVED_REFERENCE | yes |
| MOD_OVERRIDE_FORBIDDEN | yes |
| MOD_OVERRIDE_CONFLICT | yes |
| MOD_OVERRIDE_TARGET_MISSING | yes |
| MOD_DEPENDENCY_MISSING | yes |
| MOD_DEPENDENCY_VERSION | yes |
| MOD_DEPENDENCY_CYCLE | yes |
| MOD_DEPENDENCY_DEPTH | yes |
| MOD_DEPENDENCY_CLOSURE | yes |
| MOD_CONFLICT | yes |
| MOD_ALREADY_INSTALLED | yes |
| MOD_NOT_FOUND | yes |
| MOD_IN_USE | yes |

## Cases

| code | case | expected | actual | result |
|---|---|---|---|---|
| MOD_TOO_LARGE | package bytes = 1,048,577 | MOD_TOO_LARGE | MOD_TOO_LARGE | PASS |
| MOD_INVALID_JSON | malformed JSON | MOD_INVALID_JSON | MOD_INVALID_JSON | PASS |
| MOD_UNSUPPORTED_FORMAT | format other-mod | MOD_UNSUPPORTED_FORMAT | MOD_UNSUPPORTED_FORMAT | PASS |
| MOD_TOO_COMPLEX | JSON nesting depth 33 | MOD_TOO_COMPLEX | MOD_TOO_COMPLEX | PASS |
| MOD_MANIFEST_INVALID | manifest missing mode | MOD_MANIFEST_INVALID | MOD_MANIFEST_INVALID | PASS |
| MOD_ID_INVALID | manifest id Bad_Id | MOD_ID_INVALID | MOD_ID_INVALID | PASS |
| MOD_VERSION_INVALID | manifest version 1.0 | MOD_VERSION_INVALID | MOD_VERSION_INVALID | PASS |
| MOD_RANGE_INVALID | engine range missing upper bound | MOD_RANGE_INVALID | MOD_RANGE_INVALID | PASS |
| MOD_INCOMPATIBLE_ENGINE | engine range excludes 0.11.0 | MOD_INCOMPATIBLE_ENGINE | MOD_INCOMPATIBLE_ENGINE | PASS |
| MOD_LIMIT | 17 dependencies exceeds limit 16 | MOD_LIMIT | MOD_LIMIT | PASS |
| MOD_PACK_ID_MISMATCH | contentPackIds not equal manifest id | MOD_PACK_ID_MISMATCH | MOD_PACK_ID_MISMATCH | PASS |
| MOD_DEFINITION_CONFLICT | duplicate definition id inside pack | MOD_DEFINITION_CONFLICT | MOD_DEFINITION_CONFLICT | PASS |
| MOD_DEFINITION_KIND_UNKNOWN | definition kind m9_unknown | MOD_DEFINITION_KIND_UNKNOWN | MOD_DEFINITION_KIND_UNKNOWN | PASS |
| MOD_RULE_INVALID | maxFiresPerWorld 0 | MOD_RULE_INVALID | MOD_RULE_INVALID | PASS |
| MOD_PREDICATE_INVALID | unknown predicate kind | MOD_PREDICATE_INVALID | MOD_PREDICATE_INVALID | PASS |
| MOD_PREDICATE_REFERENCE | hasTrait references missing own trait | MOD_PREDICATE_REFERENCE | MOD_PREDICATE_REFERENCE | PASS |
| MOD_EFFECT_INVALID | unknown effect kind frozen.write | MOD_EFFECT_INVALID | MOD_EFFECT_INVALID | PASS |
| MOD_EFFECT_REFERENCE | trait.add references missing own trait | MOD_EFFECT_REFERENCE | MOD_EFFECT_REFERENCE | PASS |
| MOD_CAPABILITY_UNKNOWN | rule capability write:all | MOD_CAPABILITY_UNKNOWN | MOD_CAPABILITY_UNKNOWN | PASS |
| MOD_CAPABILITY_MISSING | rule missing read:frozen | MOD_CAPABILITY_MISSING | MOD_CAPABILITY_MISSING | PASS |
| MOD_FILES_MISMATCH | manifest files omits text/zh-CN.json | MOD_FILES_MISMATCH | MOD_FILES_MISMATCH | PASS |
| MOD_HASH_MISMATCH | tampered content file sha256 | MOD_HASH_MISMATCH | MOD_HASH_MISMATCH | PASS |
| MOD_ASSET_TYPE | non-PNG asset path assets/jade.svg | MOD_ASSET_TYPE | MOD_ASSET_TYPE | PASS |
| MOD_ASSET_INVALID | invalid asset path assets/Bad.png | MOD_ASSET_INVALID | MOD_ASSET_INVALID | PASS |
| MOD_ASSET_TOO_LARGE | single PNG 65,537 bytes | MOD_ASSET_TOO_LARGE | MOD_ASSET_TOO_LARGE | PASS |
| MOD_ASSET_LIMIT | total asset bytes 524,289 | MOD_ASSET_LIMIT | MOD_ASSET_LIMIT | PASS |
| MOD_ASSET_DIMENSION | PNG dimension 513x1 | MOD_ASSET_DIMENSION | MOD_ASSET_DIMENSION | PASS |
| MOD_ASSET_MISSING | scenario iconPath missing from assets | MOD_ASSET_MISSING | MOD_ASSET_MISSING | PASS |
| MOD_TEXT_INVALID | empty text value after sanitization | MOD_TEXT_INVALID | MOD_TEXT_INVALID | PASS |
| MOD_TEXT_TOO_LONG | text value 513 codepoints | MOD_TEXT_TOO_LONG | MOD_TEXT_TOO_LONG | PASS |
| MOD_TEXT_KEY_MISSING | rule labelKey does not resolve | MOD_TEXT_KEY_MISSING | MOD_TEXT_KEY_MISSING | PASS |
| MOD_SCENARIO_INVALID | total-conversion scenario with baseRules include | MOD_SCENARIO_INVALID | MOD_SCENARIO_INVALID | PASS |
| MOD_UNRESOLVED_REFERENCE | cross-mod trait reference outside closure | MOD_UNRESOLVED_REFERENCE | MOD_UNRESOLVED_REFERENCE | PASS |
| MOD_OVERRIDE_FORBIDDEN | override of frozen namespace shinobi-m8 | MOD_OVERRIDE_FORBIDDEN | MOD_OVERRIDE_FORBIDDEN | PASS |
| MOD_OVERRIDE_CONFLICT | two overrides of the same target | MOD_OVERRIDE_CONFLICT | MOD_OVERRIDE_CONFLICT | PASS |
| MOD_OVERRIDE_TARGET_MISSING | override target missing from closure | MOD_OVERRIDE_TARGET_MISSING | MOD_OVERRIDE_TARGET_MISSING | PASS |
| MOD_DEPENDENCY_MISSING | resolution: dependency id not installed | MOD_DEPENDENCY_MISSING | MOD_DEPENDENCY_MISSING | PASS |
| MOD_DEPENDENCY_VERSION | resolution: dependency version outside range | MOD_DEPENDENCY_VERSION | MOD_DEPENDENCY_VERSION | PASS |
| MOD_DEPENDENCY_CYCLE | resolution: two-mod dependency cycle | MOD_DEPENDENCY_CYCLE | MOD_DEPENDENCY_CYCLE | PASS |
| MOD_DEPENDENCY_DEPTH | resolution: dependency depth 7 (chain of 8) | MOD_DEPENDENCY_DEPTH | MOD_DEPENDENCY_DEPTH | PASS |
| MOD_DEPENDENCY_CLOSURE | resolution: closure of 9 mods | MOD_DEPENDENCY_CLOSURE | MOD_DEPENDENCY_CLOSURE | PASS |
| MOD_CONFLICT | resolution: symmetric conflict inside closure | MOD_CONFLICT | MOD_CONFLICT | PASS |
| MOD_ALREADY_INSTALLED | store: install same mod id with a different package hash | MOD_ALREADY_INSTALLED | MOD_ALREADY_INSTALLED | PASS |
| MOD_NOT_FOUND | store: delete an uninstalled mod id | MOD_NOT_FOUND | MOD_NOT_FOUND | PASS |
| MOD_IN_USE | store: delete a mod pinned by a stored scenario world | MOD_IN_USE | MOD_IN_USE | PASS |

