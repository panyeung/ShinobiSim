# 变异测试报告

- head: `438deda580876626c5783c5159bf02f63c5409eb`
- killedRate: 1.000 (8/8) | 门槛: ≥ 0.8 | GATE PASS
- counts: total=8 killed=8 survived=0 error=0
- dirty: false | durationMs: 5050 | generatedAt: 2026-12-18T16:56:37.179Z

| ID | 文件:行 | 变异 | 结果 | 耗时 | 失败用例 |
| --- | --- | --- | --- | --- | --- |
| MUT-20 | `src/simulation/civics/war.ts:950` | `if (amount <= 0) continue;` → `if (amount >= 0) continue;` | killed | 0.4s | `tests/unit/civics/war.test.ts > M6 war rules: supply, shortage and campaign > pays monthly supply, resolves one campaign, casualties and legitimacy` |
| MUT-21 | `src/simulation/civics/war.ts:1097` | `          quantity: indemnityCurrency,⏎          commandExecutionId: null,⏎        });` → `          quantity: indemnityCurrency,⏎          commandExecutionId: null,⏎        });⏎        economyOperations.push({⏎          kind: 'transfer_resources',⏎          sourceAccountId: accountIdOf(loserCapital, WAR_RESOURCE_IDS.currency),⏎          destinationAccountId: accountIdOf(winnerCapital, WAR_RESOURCE_IDS.currency),⏎          resourceId: WAR_RESOURCE_IDS.currency,⏎          quantity: indemnityCurrency,⏎          commandExecutionId: null,⏎        });` | killed | 0.4s | `tests/unit/civics/war.test.ts > M6 war rules: outcomes and truces > transfers the front settlement, indemnity and writes a 24-month truce on victory` |
| MUT-22 | `src/simulation/civics/war.ts:1006` | `war.score = Math.max(-limit, Math.min(limit, war.score + (aggressorWon ? 1 : -1)));` → `war.score = Math.max(-limit, Math.min(limit, war.score + (aggressorWon ? -1 : 1)));` | killed | 0.4s | `tests/unit/civics/war.test.ts > M6 war rules: supply, shortage and campaign > pays monthly supply, resolves one campaign, casualties and legitimacy` |
| MUT-23 | `src/simulation/civics/war.ts:528` | `  if (hasActiveTruce(truces, aggressor.nationId, target.nationId, monthIndex)) return 'WAR_TRUCE_ACTIVE';` → `  if (false && hasActiveTruce(truces, aggressor.nationId, target.nationId, monthIndex)) return 'WAR_TRUCE_ACTIVE';` | killed | 0.4s | `tests/unit/civics/war.test.ts > M6 war rules: declare_war and propose_peace > rejects declare_war with the frozen M6 codes` |
| MUT-24 | `src/simulation/civics/knowledge.ts:852` | `    if (entry.carrierIds.length > 0 \|\| entry.archivedInInstitutionId !== null) continue;` → `    if (entry.carrierIds.length === 0 && entry.archivedInInstitutionId === null) continue;` | killed | 0.4s | `tests/unit/civics/knowledge.test.ts > resolveKnowledgeMonthly: research cancellation > cancels a project after three consecutive stalled months and clears its progress` |
| MUT-25 | `src/simulation/civics/knowledge.ts:852` | `    if (entry.carrierIds.length > 0 \|\| entry.archivedInInstitutionId !== null) continue;` → `    if (entry.carrierIds.length > 0) continue;` | killed | 0.4s | `tests/unit/civics/knowledge.test.ts > resolveKnowledgeMonthly: archives and loss > loads known knowledge into an active archive up to capacity (6 with sealing lore)` |
| MUT-26 | `src/simulation/civics/villages.ts:604` | `        population: rules.migrants,` → `        population: rules.migrants + 1,` | killed | 0.4s | `tests/unit/civics/villages.property.test.ts > M6-C4 village founding pure rules (design §3.4, §4.1, §4.2, §10) > property 1: a successful founding conserves currency (144 including escrow) and total population` |
| MUT-27 | `src/simulation/civics/villages.ts:462` | `  if (provinceCount + 1 > rules.maxSettlementsPerProvince) {` → `  if (provinceCount + 1 > rules.maxSettlementsPerProvince + 1) {` | killed | 0.4s | `tests/unit/civics/villages.property.test.ts > M6-C4 village founding pure rules (design §3.4, §4.1, §4.2, §10) > property 2: province cap <= 2, settlement cap <= 10, and village serials 1..4 are unique and increasing` |

## 存活（需 reviewer 判断是否补测试）

- 无
