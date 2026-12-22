# 变异测试报告

- head: `a49d2b62e9ff9f785c300a1a263763d93cdd84eb`
- killedRate: 1.000 (8/8) | 门槛: ≥ 0.8 | GATE PASS
- counts: total=8 killed=8 survived=0 error=0
- dirty: false | durationMs: 9194 | generatedAt: 2026-12-20T10:47:22.437Z

| ID | 文件:行 | 变异 | 结果 | 耗时 | 失败用例 |
| --- | --- | --- | --- | --- | --- |
| MUT-28 | `src/simulation/supernatural/ruins.ts:285` | `if (rollBP < lootThresholdBP) {` → `if (rollBP > lootThresholdBP) {` | killed | 0.4s | `tests/unit/supernatural/ruins.test.ts > M7 ruins: exploration threshold boundaries > cautious settles L-1/L/O-1/O for loot, open and ward_strike (cairn ward 3,000 -> L 7,000, O 8,000)` |
| MUT-29 | `src/simulation/supernatural/artifacts.ts:278` | `if (artifacts.some((artifact) => artifact.blueprintId === blueprint.blueprintId \|\| artifact.artifactId === artifactId)) {` → `if (false && artifacts.some((artifact) => artifact.blueprintId === blueprint.blueprintId \|\| artifact.artifactId === artifactId)) {` | killed | 0.4s | `tests/unit/supernatural/artifacts.test.ts > M7 artifacts: identity, traits and unique instance > rejects a blueprint band outside {min,max} and a second instance for the same blueprint forever` |
| MUT-30 | `src/simulation/supernatural/pacts.ts:977` | `if (available >= pact.titheAmount) {` → `if (false) {` | killed | 0.8s | `tests/unit/supernatural/pacts.test.ts > M7-C6 pact grant gating (I-11) > does not auto-restore the grant after a breach (full payment keeps breachCount)` |
| MUT-31 | `src/simulation/supernatural/pacts.ts:1031` | `return pact.breachCount === 0 ? grantBP : 0;` → `return grantBP;` | killed | 0.7s | `tests/unit/supernatural/pacts.test.ts > M7-C6 pact break_pact pure rules > always ends the pact with a breach count capped at the limit and zero grant` |
| MUT-32 | `src/simulation/supernatural/realms.ts:493` | `if (input.realms.some((candidate) => candidate.visitorCharacterId !== null)) return reject('REALM_OCCUPIED');` → `if (false && input.realms.some((candidate) => candidate.visitorCharacterId !== null)) return reject('REALM_OCCUPIED');` | killed | 0.4s | `tests/unit/supernatural/realms.test.ts > M7-C7 enter_realm pure rules > rejects any occupied realm (target occupied or another realm occupied) with REALM_OCCUPIED` |
| MUT-33 | `src/simulation/supernatural/breakthroughs.ts:369` | `if (achievements >= rules.monthlyAchievementCap) break;` → `if (achievements >= rules.monthlyAchievementCap + 1) break;` | killed | 0.4s | `tests/unit/supernatural/breakthroughs.test.ts > M7-5 new achievements > stops after one achievement in the month, drawing once per eligible candidate` |
| MUT-34 | `src/simulation/supernatural/power.ts:88` | `return record.status === 'active' && record.wearMonths < config.awakenedDecayStartMonths` → `return record.status === 'active' && record.wearMonths <= config.awakenedDecayStartMonths` | killed | 0.4s | `tests/unit/supernatural/power.test.ts > effectiveTierBonusBP > grants the tier bonus only while active and below the decay start` |
| MUT-35 | `src/simulation/supernatural/creatures.ts:286` | `        && character.provinceId === creature.provinceId⏎        && !realmBound.has(character.characterId))` → `        && character.provinceId === creature.provinceId)` | killed | 0.4s | `tests/unit/supernatural/creatures.test.ts > M7-C5 selectCreatureGoal priority > hunts the lowest stable living, non-realm character id in the same province when no ruin or pact candidate is present` |

## 存活（需 reviewer 判断是否补测试）

- 无
