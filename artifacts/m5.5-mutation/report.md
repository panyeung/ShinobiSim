# 变异测试报告

- head: `511fe9a800ccd64f6769307aee756b1400ca11d4`
- killedRate: 0.947 (18/19) | 门槛: ≥ 0.8 | GATE PASS
- counts: total=19 killed=18 survived=1 error=0
- dirty: false | durationMs: 103327 | generatedAt: 2026-12-17T21:05:49.017Z

| ID | 文件:行 | 变异 | 结果 | 耗时 | 失败用例 |
| --- | --- | --- | --- | --- | --- |
| MUT-01 | `src/simulation/core/rng.ts:25` | `const nextState = (state + GOLDEN_GAMMA) & MASK_64;` → `const nextState = (state + GOLDEN_GAMMA + 1n) & MASK_64;` | killed | 0.4s | `tests/unit/rng.test.ts > versioned seeded RNG > matches the published SplitMix64 reference values` |
| MUT-02 | `src/simulation/core/rng.ts:114` | `if (candidate < cutoff) return candidate % maxExclusive;` → `if (candidate < cutoff) return (candidate + 1) % maxExclusive;` | killed | 0.4s | `tests/unit/rng.test.ts > versioned seeded RNG > matches the unbiased rejection-sampling reference model` |
| MUT-03 | `src/simulation/core/rng.ts:58` | `return (seedUint64 ^ fnv1a64(streamName)) & MASK_64;` → `return (seedUint64 + fnv1a64(streamName)) & MASK_64;` | killed | 0.4s | `tests/unit/rng.test.ts > versioned seeded RNG > pins the XOR stream-seed seed derivation` |
| MUT-04 | `src/simulation/core/clock.ts:27` | `month: (monthIndex % MONTHS_PER_YEAR) + 1,` → `month: (monthIndex % MONTHS_PER_YEAR),` | killed | 0.4s | `tests/unit/clock.test.ts > integer month clock > maps month index zero to the first month of the epoch year` |
| MUT-05 | `src/simulation/core/ids.ts:8` | `return left < right ? -1 : left > right ? 1 : 0;` → `return left < right ? 1 : left > right ? -1 : 0;` | killed | 0.4s | `tests/unit/ids.test.ts > ids > orders identifiers by UTF-16 code units with antisymmetry and transitivity` |
| MUT-06 | `src/simulation/core/ids.ts:43` | `sha256Hex(material).slice(0, 12)` → `sha256Hex(material).slice(0, 11)` | killed | 0.4s | `tests/unit/ids.test.ts > ids > derives stable ids from material without depending on call order` |
| MUT-07 | `src/simulation/core/hash.ts:27` | `Object.is(value, -0) ? '0'` → `Object.is(value, -0) ? '-0'` | killed | 0.4s | `tests/unit/hash.test.ts > canonical state hashing > canonicalizes negative zero to zero` |
| MUT-08 | `src/simulation/core/m5Engine.ts:963` | `if (command.expectedRevision !== state.revision) {` → `if (command.expectedRevision > state.revision) {` | survived | 15.8s |  |
| MUT-09 | `src/simulation/core/m5Engine.ts:956` | `return existing.fingerprint === fingerprint` → `return existing.fingerprint !== fingerprint` | killed | 10.8s | `tests/integration/m5Determinism.test.ts > M5 determinism and replay equivalence > keeps duplicate and rejected command paths byte-identical` |
| MUT-10 | `src/simulation/core/m5Budget.ts:216` | `if (nextClassCount > classCap) {` → `if (nextClassCount > classCap + 1) {` | killed | 0.4s | `tests/unit/m5Budget.test.ts > M5 monthly class caps > accepts exact class caps and rejects one over for every class` |
| MUT-11 | `src/simulation/core/m5Budget.ts:196` | `if (count > M5_MAX_MONTHLY_CONTRACT_EVENTS) return reject('MONTH_EVENT_BUDGET_EXCEEDED');` → `if (count > M5_MAX_MONTHLY_CONTRACT_EVENTS + 1) return reject('MONTH_EVENT_BUDGET_EXCEEDED');` | killed | 0.4s | `tests/unit/m5Budget.test.ts > M5 command event-group caps > enforces the per-contract monthly event boundary at exactly five events` |
| MUT-12 | `src/simulation/sandbox/m5Sandbox.ts:93` | `return m5ScaledMortalityBands(bands, validated.settings.lifespanScaleBp);` → `return m5ScaledMortalityBands(bands, validated.settings.lifespanScaleBp + 1);` | killed | 0.4s | `tests/unit/m5Sandbox.test.ts > M5 sandbox lifespan rule: frozen M2 default regression > matches frozen M2 mortalityHazardBP for every age 0..1500 at lifespanScaleBp 10000` |
| MUT-13 | `src/simulation/health/health.ts:46` | `Math.min(1000, state.vitality + 50)` → `Math.min(1000, state.vitality + 51)` | killed | 0.4s | `tests/unit/health/health.test.ts > M4 health reducers > restores exactly 50 vitality and 100 energy per month up to the cap` |
| MUT-14 | `src/simulation/health/health.ts:38` | `level: Math.max(i.level, incoming.level)` → `level: Math.min(i.level, incoming.level)` | killed | 0.4s | `tests/unit/health/health.test.ts > M4 health reducers > merges a valid recovering injury with a new same-area injury without rejecting it` |
| MUT-15 | `src/simulation/politics/succession.ts:77` | `consider(learnerId, 'disciple', 0);` → `consider(learnerId, 'blood', 0);` | killed | 12.9s | `tests/unit/m5Succession.test.ts > M5 controlled-character succession > property: controlled death picks the independent oracle heir (or observer) and orders control before focus` |
| MUT-16 | `src/simulation/politics/succession.ts:46` | `if (characterById.get(characterId)?.status !== 'living') return false;` → `if (characterById.get(characterId)?.status === 'living') return false;` | killed | 7.3s | `tests/unit/m5Succession.test.ts > M5 controlled-character succession > playtest F1 regression: a living completed-teaching disciple inherits after a shortened-lifespan controlled death` |
| MUT-17 | `src/simulation/combat/resolver.ts:686` | `const hit = roll < hitBP;` → `const hit = roll > hitBP;` | killed | 2.3s | `tests/unit/combat/resolver.properties.test.ts > combat resolver generated encounters > never applies an injury to a character killed in the same encounter` |
| MUT-18 | `src/simulation/combat/resolver.ts:697` | `target.vitality = Math.max(0, target.vitality - damage);` → `target.vitality = Math.max(0, target.vitality - damage - 1);` | killed | 2.4s | `tests/unit/combat/resolver.test.ts > combat resolver damage, injuries and events > records one injury per character at the cumulative 250/500/750 level` |
| MUT-19 | `src/simulation/economy/index.ts:593` | `  if (!input.historyComplete) return fail('BUDGET_HISTORY_INCOMPLETE');⏎  if (!isValidMonthIndex(input.monthIndex, 0)) return fail('INVALID_MONTH');` → `  if (false) return fail('BUDGET_HISTORY_INCOMPLETE');⏎  if (!isValidMonthIndex(input.monthIndex, 0)) return fail('INVALID_MONTH');` | killed | 1.1s | `tests/unit/economy/economyOperations.test.ts > M3 economy operations > rejects incomplete ledger history and a settlement month outside the calendar` |

## 存活（需 reviewer 判断是否补测试）

- **MUT-08** `src/simulation/core/m5Engine.ts:963` — `if (command.expectedRevision !== state.revision) {` → `if (command.expectedRevision > state.revision) {`
