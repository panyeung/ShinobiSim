import type { Mutant } from './mutation-lib';

/**
 * Curated M5.5 mutation catalog (design note §10.1). Every anchor appears
 * exactly once in its target file, mutates rule code under src/simulation only,
 * and lists the smallest test files expected to kill it.
 */
export const MUTANTS: readonly Mutant[] = [
  {
    id: 'MUT-01',
    file: 'src/simulation/core/rng.ts',
    find: 'const nextState = (state + GOLDEN_GAMMA) & MASK_64;',
    replace: 'const nextState = (state + GOLDEN_GAMMA + 1n) & MASK_64;',
    tests: ['tests/unit/rng.test.ts'],
    note: 'SplitMix64 state advance off by one',
  },
  {
    id: 'MUT-02',
    file: 'src/simulation/core/rng.ts',
    find: 'if (candidate < cutoff) return candidate % maxExclusive;',
    replace: 'if (candidate < cutoff) return (candidate + 1) % maxExclusive;',
    tests: ['tests/unit/rng.test.ts'],
    note: 'nextInt shifts the unbiased rejection-sampling result by one',
  },
  {
    id: 'MUT-03',
    file: 'src/simulation/core/rng.ts',
    find: 'return (seedUint64 ^ fnv1a64(streamName)) & MASK_64;',
    replace: 'return (seedUint64 + fnv1a64(streamName)) & MASK_64;',
    tests: ['tests/unit/rng.test.ts'],
    note: 'stream seed mixing uses addition instead of XOR; pinned in rng.test.ts, and golden-run.test.ts will pin the same stream seed when integrated',
  },
  {
    id: 'MUT-04',
    file: 'src/simulation/core/clock.ts',
    find: 'month: (monthIndex % MONTHS_PER_YEAR) + 1,',
    replace: 'month: (monthIndex % MONTHS_PER_YEAR),',
    tests: ['tests/unit/clock.test.ts'],
    note: 'calendar months become zero-based',
  },
  {
    id: 'MUT-05',
    file: 'src/simulation/core/ids.ts',
    find: 'return left < right ? -1 : left > right ? 1 : 0;',
    replace: 'return left < right ? 1 : left > right ? -1 : 0;',
    tests: ['tests/unit/ids.test.ts'],
    note: 'compareStableIds returns the reversed sign',
  },
  {
    id: 'MUT-06',
    file: 'src/simulation/core/ids.ts',
    find: 'sha256Hex(material).slice(0, 12)',
    replace: 'sha256Hex(material).slice(0, 11)',
    tests: ['tests/unit/ids.test.ts'],
    note: 'derived stable ids shrink from 12 to 11 hex characters',
  },
  {
    id: 'MUT-07',
    file: 'src/simulation/core/hash.ts',
    find: "Object.is(value, -0) ? '0'",
    replace: "Object.is(value, -0) ? '-0'",
    tests: ['tests/unit/hash.test.ts'],
    note: 'canonicalJson serializes negative zero as -0 instead of 0',
  },
  {
    id: 'MUT-08',
    file: 'src/simulation/core/m5Engine.ts',
    find: 'if (command.expectedRevision !== state.revision) {',
    replace: 'if (command.expectedRevision > state.revision) {',
    tests: ['tests/integration/m5Determinism.test.ts'],
    note: 'stale expectedRevision below state.revision is accepted',
  },
  {
    id: 'MUT-09',
    file: 'src/simulation/core/m5Engine.ts',
    find: 'return existing.fingerprint === fingerprint',
    replace: 'return existing.fingerprint !== fingerprint',
    tests: ['tests/integration/m5Determinism.test.ts'],
    note: 'duplicate command fingerprint equivalence is inverted',
  },
  {
    id: 'MUT-10',
    file: 'src/simulation/core/m5Budget.ts',
    find: 'if (nextClassCount > classCap) {',
    replace: 'if (nextClassCount > classCap + 1) {',
    tests: ['tests/unit/m5Budget.test.ts'],
    note: 'monthly class caps allow one extra event per class',
  },
  {
    id: 'MUT-11',
    file: 'src/simulation/core/m5Budget.ts',
    find: "if (count > M5_MAX_MONTHLY_CONTRACT_EVENTS) return reject('MONTH_EVENT_BUDGET_EXCEEDED');",
    replace: "if (count > M5_MAX_MONTHLY_CONTRACT_EVENTS + 1) return reject('MONTH_EVENT_BUDGET_EXCEEDED');",
    tests: ['tests/unit/m5Budget.test.ts'],
    note: 'per-contract monthly event cap allows one extra event',
  },
  {
    id: 'MUT-12',
    file: 'src/simulation/sandbox/m5Sandbox.ts',
    find: 'return m5ScaledMortalityBands(bands, validated.settings.lifespanScaleBp);',
    replace: 'return m5ScaledMortalityBands(bands, validated.settings.lifespanScaleBp + 1);',
    tests: ['tests/unit/m5Sandbox.test.ts'],
    note: 'sandbox mortality bands scale by a shifted lifespanScaleBp',
  },
  {
    id: 'MUT-13',
    file: 'src/simulation/health/health.ts',
    find: 'Math.min(1000, state.vitality + 50)',
    replace: 'Math.min(1000, state.vitality + 51)',
    tests: ['tests/unit/health/health.test.ts'],
    note: 'recoverHealth restores 51 vitality instead of 50',
  },
  {
    id: 'MUT-14',
    file: 'src/simulation/health/health.ts',
    find: 'level: Math.max(i.level, incoming.level)',
    replace: 'level: Math.min(i.level, incoming.level)',
    tests: ['tests/unit/health/health.test.ts'],
    note: 'aggregateInjury keeps the weaker injury level instead of the stronger',
  },
  {
    id: 'MUT-15',
    file: 'src/simulation/politics/succession.ts',
    find: "consider(learnerId, 'disciple', 0);",
    replace: "consider(learnerId, 'blood', 0);",
    tests: ['tests/unit/m5Succession.test.ts'],
    note: 'disciples are ranked as blood relatives',
  },
  {
    id: 'MUT-16',
    file: 'src/simulation/politics/succession.ts',
    find: "if (characterById.get(characterId)?.status !== 'living') return false;",
    replace: "if (characterById.get(characterId)?.status === 'living') return false;",
    tests: ['tests/unit/m5Succession.test.ts'],
    note: 'succession eligibility keeps only dead characters',
  },
  {
    id: 'MUT-17',
    file: 'src/simulation/combat/resolver.ts',
    find: 'const hit = roll < hitBP;',
    replace: 'const hit = roll > hitBP;',
    tests: ['tests/unit/combat/resolver.test.ts', 'tests/unit/combat/resolver.properties.test.ts'],
    note: 'strike hit test inverts the roll comparison',
  },
  {
    id: 'MUT-18',
    file: 'src/simulation/combat/resolver.ts',
    find: 'target.vitality = Math.max(0, target.vitality - damage);',
    replace: 'target.vitality = Math.max(0, target.vitality - damage - 1);',
    tests: ['tests/unit/combat/resolver.test.ts', 'tests/unit/combat/resolver.properties.test.ts'],
    note: 'strike damage is off by one',
  },
  {
    id: 'MUT-19',
    file: 'src/simulation/economy/index.ts',
    find: "  if (!input.historyComplete) return fail('BUDGET_HISTORY_INCOMPLETE');\n  if (!isValidMonthIndex(input.monthIndex, 0)) return fail('INVALID_MONTH');",
    replace: "  if (false) return fail('BUDGET_HISTORY_INCOMPLETE');\n  if (!isValidMonthIndex(input.monthIndex, 0)) return fail('INVALID_MONTH');",
    tests: ['tests/unit/economy/economyOperations.test.ts'],
    note: 'applyEconomyOperations accepts incomplete budget history',
  },
];

/**
 * M6 civics mutation catalog (design §8 layer 3, test plan M6-T-10). Kept
 * separate from the 19-entry M5 `MUTANTS` catalog so `npm run mutation:report`
 * keeps its exact M5 behaviour and `npm run mutation:report:m6` runs only these
 * eight. Every anchor appears exactly once in its target file under
 * src/simulation/** and lists the smallest killer test file.
 */
export const M6_MUTANTS: readonly Mutant[] = [
  {
    id: 'MUT-20',
    file: 'src/simulation/civics/war.ts',
    find: 'if (amount <= 0) continue;',
    replace: 'if (amount >= 0) continue;',
    tests: ['tests/unit/civics/war.test.ts'],
    note: 'war monthly supply is never deducted (consumption operations are skipped)',
  },
  {
    id: 'MUT-21',
    file: 'src/simulation/civics/war.ts',
    find: "          quantity: indemnityCurrency,\n          commandExecutionId: null,\n        });",
    replace: "          quantity: indemnityCurrency,\n          commandExecutionId: null,\n        });\n        economyOperations.push({\n          kind: 'transfer_resources',\n          sourceAccountId: accountIdOf(loserCapital, WAR_RESOURCE_IDS.currency),\n          destinationAccountId: accountIdOf(winnerCapital, WAR_RESOURCE_IDS.currency),\n          resourceId: WAR_RESOURCE_IDS.currency,\n          quantity: indemnityCurrency,\n          commandExecutionId: null,\n        });",
    tests: ['tests/unit/civics/war.test.ts'],
    note: 'war indemnity is booked twice (duplicate transfer_resources operation)',
  },
  {
    id: 'MUT-22',
    file: 'src/simulation/civics/war.ts',
    find: 'war.score = Math.max(-limit, Math.min(limit, war.score + (aggressorWon ? 1 : -1)));',
    replace: 'war.score = Math.max(-limit, Math.min(limit, war.score + (aggressorWon ? -1 : 1)));',
    tests: ['tests/unit/civics/war.test.ts'],
    note: 'campaign outcome moves the war score in the opposite direction',
  },
  {
    id: 'MUT-23',
    file: 'src/simulation/civics/war.ts',
    find: "  if (hasActiveTruce(truces, aggressor.nationId, target.nationId, monthIndex)) return 'WAR_TRUCE_ACTIVE';",
    replace: "  if (false && hasActiveTruce(truces, aggressor.nationId, target.nationId, monthIndex)) return 'WAR_TRUCE_ACTIVE';",
    tests: ['tests/unit/civics/war.test.ts'],
    note: 'the active-truce declaration check is deleted, so a truce no longer blocks war',
  },
  {
    id: 'MUT-24',
    file: 'src/simulation/civics/knowledge.ts',
    find: '    if (entry.carrierIds.length > 0 || entry.archivedInInstitutionId !== null) continue;',
    replace: '    if (entry.carrierIds.length === 0 && entry.archivedInInstitutionId === null) continue;',
    tests: ['tests/unit/civics/knowledge.test.ts'],
    note: 'knowledge loss condition is inverted (entries with carriers or an archive are lost)',
  },
  {
    id: 'MUT-25',
    file: 'src/simulation/civics/knowledge.ts',
    find: '    if (entry.carrierIds.length > 0 || entry.archivedInInstitutionId !== null) continue;',
    replace: '    if (entry.carrierIds.length > 0) continue;',
    tests: ['tests/unit/civics/knowledge.test.ts'],
    note: 'an archive no longer protects zero-carrier knowledge from loss',
  },
  {
    id: 'MUT-26',
    file: 'src/simulation/civics/villages.ts',
    find: '        population: rules.migrants,',
    replace: '        population: rules.migrants + 1,',
    tests: ['tests/unit/civics/villages.property.test.ts'],
    note: 'village founding creates one extra person, breaking total population conservation',
  },
  {
    id: 'MUT-27',
    file: 'src/simulation/civics/villages.ts',
    find: '  if (provinceCount + 1 > rules.maxSettlementsPerProvince) {',
    replace: '  if (provinceCount + 1 > rules.maxSettlementsPerProvince + 1) {',
    tests: ['tests/unit/civics/villages.property.test.ts'],
    note: 'per-province settlement cap is off by one and allows one extra settlement',
  },
];

/**
 * M7 supernatural mutation catalog (design §7 layer 3, test plan M7-T-27).
 * Kept separate from the M5 `MUTANTS` (19) and M6 `M6_MUTANTS` (8) catalogs so
 * `npm run mutation:report` and `mutation:report:m6` keep their exact
 * behaviour and `npm run mutation:report:m7` runs only these eight. Every
 * anchor appears exactly once in its target file under
 * src/simulation/supernatural/** and lists the smallest killer test file.
 */
export const M7_MUTANTS: readonly Mutant[] = [
  {
    id: 'MUT-28',
    file: 'src/simulation/supernatural/ruins.ts',
    find: 'if (rollBP < lootThresholdBP) {',
    replace: 'if (rollBP > lootThresholdBP) {',
    tests: ['tests/unit/supernatural/ruins.test.ts'],
    note: 'explore_ruin loot threshold comparison flips sign (boundary roll becomes open, loot range becomes strike)',
  },
  {
    id: 'MUT-29',
    file: 'src/simulation/supernatural/artifacts.ts',
    find: 'if (artifacts.some((artifact) => artifact.blueprintId === blueprint.blueprintId || artifact.artifactId === artifactId)) {',
    replace: 'if (false && artifacts.some((artifact) => artifact.blueprintId === blueprint.blueprintId || artifact.artifactId === artifactId)) {',
    tests: ['tests/unit/supernatural/artifacts.test.ts'],
    note: 'artifact_recorded no longer rejects an existing blueprint instance (one-instance-per-blueprint invariant)',
  },
  {
    id: 'MUT-30',
    file: 'src/simulation/supernatural/pacts.ts',
    find: 'if (available >= pact.titheAmount) {',
    replace: 'if (false) {',
    tests: ['tests/unit/supernatural/pacts.test.ts'],
    note: 'pact tithe is never deducted (every funded pact falls into the shortfall/breach path)',
  },
  {
    id: 'MUT-31',
    file: 'src/simulation/supernatural/pacts.ts',
    find: 'return pact.breachCount === 0 ? grantBP : 0;',
    replace: 'return grantBP;',
    tests: ['tests/unit/supernatural/pacts.test.ts'],
    note: 'a breached pact keeps its escalation grant (breachCount no longer suppresses the grant)',
  },
  {
    id: 'MUT-32',
    file: 'src/simulation/supernatural/realms.ts',
    find: "if (input.realms.some((candidate) => candidate.visitorCharacterId !== null)) return reject('REALM_OCCUPIED');",
    replace: "if (false && input.realms.some((candidate) => candidate.visitorCharacterId !== null)) return reject('REALM_OCCUPIED');",
    tests: ['tests/unit/supernatural/realms.test.ts'],
    note: 'the single-visitor REALM_OCCUPIED check is deleted, allowing two visitors at once',
  },
  {
    id: 'MUT-33',
    file: 'src/simulation/supernatural/breakthroughs.ts',
    find: 'if (achievements >= rules.monthlyAchievementCap) break;',
    replace: 'if (achievements >= rules.monthlyAchievementCap + 1) break;',
    tests: ['tests/unit/supernatural/breakthroughs.test.ts'],
    note: 'breakthrough_monthly cap is off by one and allows two achievements in the same month',
  },
  {
    id: 'MUT-34',
    file: 'src/simulation/supernatural/power.ts',
    find: 'return record.status === \'active\' && record.wearMonths < config.awakenedDecayStartMonths',
    replace: 'return record.status === \'active\' && record.wearMonths <= config.awakenedDecayStartMonths',
    tests: ['tests/unit/supernatural/power.test.ts'],
    note: 'escalation bound ignores the wear decay at exactly decayStartMonths (keeps the +600 tier bonus)',
  },
  {
    id: 'MUT-35',
    file: 'src/simulation/supernatural/creatures.ts',
    find: '        && character.provinceId === creature.provinceId\n        && !realmBound.has(character.characterId))',
    replace: '        && character.provinceId === creature.provinceId)',
    tests: ['tests/unit/supernatural/creatures.test.ts'],
    note: 'creature hunt goal selection includes realm-bound characters in the same province',
  },
];

/**
 * M8 mutation catalog (design §10 layer 3, test plan M8-T-27). Kept separate
 * from the M5 `MUTANTS` (19), M6 `M6_MUTANTS` (8) and M7 `M7_MUTANTS` (8)
 * catalogs so `mutation:report`, `:m6` and `:m7` keep their exact behaviour
 * and `npm run mutation:report:m8` runs only these ten. Every anchor appears
 * exactly once in its target file and lists the smallest killer test file.
 */
export const M8_MUTANTS: readonly Mutant[] = [
  {
    id: 'MUT-36',
    file: 'src/simulation/history/selection.ts',
    find: "  if (projection.monthIndex !== expectedStartMonth || projection.hasSelectionEventThisMonth) {\n    return { allowed: false, code: 'HISTORICAL_SELECTION_CLOSED' };\n  }",
    replace: "  if (projection.hasSelectionEventThisMonth) {\n    return { allowed: false, code: 'HISTORICAL_SELECTION_CLOSED' };\n  }",
    tests: ['tests/unit/history/selection.test.ts'],
    note: 'the HISTORICAL_SELECTION_CLOSED month guard is deleted, so a living character can be selected outside the start month',
  },
  {
    id: 'MUT-37',
    file: 'src/simulation/history/selection.ts',
    find: "  if (projection.characterStatus !== 'living') {\n    return { allowed: false, code: 'CHARACTER_UNAVAILABLE' };\n  }",
    replace: "  if (false && projection.characterStatus !== 'living') {\n    return { allowed: false, code: 'CHARACTER_UNAVAILABLE' };\n  }",
    tests: ['tests/unit/history/selection.test.ts'],
    note: 'selection accepts deceased and missing characters as if they were living',
  },
  {
    id: 'MUT-38',
    file: 'src/simulation/core/m8WorldCreation.ts',
    find: '  for (let month = 1; month <= historicalStartMonths; month += 1) {',
    replace: '  for (let month = 1; month <= historicalStartMonths + 1; month += 1) {',
    tests: ['tests/integration/m8HistoricalStart.test.ts'],
    note: 'the prehistory loop runs one extra month (month <= N + 1), so a historical start lands at N + 1',
  },
  {
    id: 'MUT-39',
    file: 'src/simulation/core/m8WorldCreation.ts',
    find: '  for (let month = 1; month <= historicalStartMonths; month += 1) {',
    replace: '  for (let month = 1; month <= 0; month += 1) {',
    tests: ['tests/integration/m8HistoricalStart.test.ts'],
    note: 'the prehistory loop never executes, so historicalStartMonths > 0 skips prehistory and returns month 0',
  },
  {
    id: 'MUT-40',
    file: 'src/persistence/m8Store.ts',
    find: '      const newWorldKey = worldKeyOf(worldId, newBranchId);',
    replace: '      const newWorldKey = worldKeyOf(worldId, sourceBranchId);',
    tests: ['tests/persistence/m8Branches.test.ts'],
    note: 'createBranch reuses the source branch worldKey instead of isolating the new branch under its own key',
  },
  {
    id: 'MUT-41',
    file: 'src/persistence/m8Store.ts',
    find: "        if (isRecord(raw) && raw.worldId === worldId && raw.parentBranchId === branchId) {\n          throw new M8StoreError(\n            'BRANCH_HAS_CHILDREN',",
    replace: "        if (false && isRecord(raw) && raw.worldId === worldId && raw.parentBranchId === branchId) {\n          throw new M8StoreError(\n            'BRANCH_HAS_CHILDREN',",
    tests: ['tests/persistence/m8BranchLifecycle.test.ts'],
    note: 'deleteBranch ignores BRANCH_HAS_CHILDREN and deletes a branch that still has child branches',
  },
  {
    id: 'MUT-42',
    file: 'src/persistence/m8Store.ts',
    find: "      if (raw.worldId !== worldId || raw.branchId !== branchId) {\n        throw new M8StoreError('SNAPSHOT_NOT_FOUND', `Snapshot ${input.snapshotId} belongs to another world or branch`);\n      }\n      if (raw.worldKey !== worldKey) {\n        throw new M8StoreError('SNAPSHOT_CORRUPT', `Snapshot ${input.snapshotId} worldKey does not match its identity`);\n      }\n      await requestResult(snapshots.delete(input.snapshotId));",
    replace: "      if (raw.worldId !== worldId) {\n        throw new M8StoreError('SNAPSHOT_NOT_FOUND', `Snapshot ${input.snapshotId} belongs to another world or branch`);\n      }\n      if (raw.worldKey !== worldKey) {\n        throw new M8StoreError('SNAPSHOT_CORRUPT', `Snapshot ${input.snapshotId} worldKey does not match its identity`);\n      }\n      await requestResult(snapshots.delete(input.snapshotId));",
    tests: ['tests/persistence/m8Snapshots.test.ts'],
    note: 'deleteSnapshot checks only worldId, so a snapshot from another branch in the same world is deleted instead of rejected',
  },
  {
    id: 'MUT-43',
    file: 'src/persistence/m8Archive.ts',
    find: "    const guard = createM8ByteGuard(maxDocumentBytes, 'IMPORT_TOO_LARGE', 'Decompressed M8 portable document');",
    replace: "    const guard = createM8ByteGuard(Number.MAX_SAFE_INTEGER, 'IMPORT_TOO_LARGE', 'Decompressed M8 portable document');",
    tests: ['tests/persistence/m8Archive.test.ts'],
    note: 'the gzip decompression document cap is disabled, so a decompression bomb is not aborted at maxDocumentBytes',
  },
  {
    id: 'MUT-44',
    file: 'src/persistence/m8Archive.ts',
    find: "  if (envelope.engineVersion !== M8_ENGINE_VERSION) {\n    throw incompatible(\n      `M8 portable archive requires engine ${M8_ENGINE_VERSION}; the envelope declares ${envelope.engineVersion}`,\n    );\n  }",
    replace: "  if (false && envelope.engineVersion !== M8_ENGINE_VERSION) {\n    throw incompatible(\n      `M8 portable archive requires engine ${M8_ENGINE_VERSION}; the envelope declares ${envelope.engineVersion}`,\n    );\n  }",
    tests: ['tests/persistence/m8Archive.test.ts'],
    note: 'parseM8PortableArchive skips the envelope engineVersion check and accepts a document from another engine version',
  },
  {
    id: 'MUT-45',
    file: 'src/simulation/history/legends.ts',
    find: '  const historyGap: LegendsHistoryGap | null = history.archiveFloorSequence > 1\n    || history.legacyEventsUnavailable > 0',
    replace: '  const historyGap: LegendsHistoryGap | null = false\n    || false',
    tests: ['tests/unit/history/legends.test.ts'],
    note: 'buildLegendsIndex never reports a history gap (archiveFloorSequence and legacyEventsUnavailable are ignored)',
  },
];

/**
 * M9 mutation catalog (design §9 layer 3, test plan M9-T-32). Kept separate
 * from the M5 `MUTANTS` (19), M6 `M6_MUTANTS` (8), M7 `M7_MUTANTS` (8) and M8
 * `M8_MUTANTS` (10) catalogs so `mutation:report` and `:m6`/`:m7`/`:m8` keep
 * their exact behaviour and `npm run mutation:report:m9` runs only these
 * twelve. Every anchor appears exactly once in its target file and lists the
 * smallest killer test file.
 */
export const M9_MUTANTS: readonly Mutant[] = [
  {
    id: 'MUT-46',
    file: 'src/simulation/rules/evaluate.ts',
    find: '  return predicate.negate === true ? !value : value;',
    replace: '  return predicate.negate === true ? value : value;',
    tests: ['tests/unit/rules/evaluate.test.ts'],
    note: 'predicate.negate is ignored, so a negated predicate keeps the un-negated result',
  },
  {
    id: 'MUT-47',
    file: 'src/simulation/rules/monthly.ts',
    find: '.sort((left, right) => compareStableIds(left.ruleId, right.ruleId))',
    replace: '.sort((left, right) => compareStableIds(right.ruleId, left.ruleId))',
    tests: ['tests/unit/rules/monthly.test.ts'],
    note: 'rules are traversed in descending ruleId order instead of ascending, so later rules no longer observe earlier rule writes',
  },
  {
    id: 'MUT-48',
    file: 'src/simulation/rules/score.ts',
    find: 'if (compareStableIds(candidate.choiceId, selected.choiceId) < 0) selected = candidate;',
    replace: 'if (compareStableIds(candidate.choiceId, selected.choiceId) > 0) selected = candidate;',
    tests: ['tests/unit/rules/score.test.ts'],
    note: 'equal-score tie-break selects the largest choiceId instead of the smallest',
  },
  {
    id: 'MUT-49',
    file: 'src/simulation/rules/score.ts',
    find: 'const score = Math.floor(needProduct / M9_MAX_WEIGHT_BP)',
    replace: 'const score = Math.floor(needProduct / M9_MAX_WEIGHT_BP) + 1',
    tests: ['tests/unit/rules/score.test.ts'],
    note: 'scoreChoice adds a +1 weight offset to every score',
  },
  {
    id: 'MUT-50',
    file: 'src/simulation/rules/monthly.ts',
    find: 'if (currentCount >= definition.maxFiresPerWorld) break;',
    replace: 'if (currentCount > definition.maxFiresPerWorld) break;',
    tests: ['tests/unit/rules/monthly.test.ts'],
    note: 'maxFiresPerWorld allows one extra fire per rule (off-by-one comparison)',
  },
  {
    id: 'MUT-51',
    file: 'src/simulation/rules/monthly.ts',
    find: 'if (firedCount >= M9_RULE_MONTHLY_CAP) {',
    replace: 'if (firedCount > M9_RULE_MONTHLY_CAP) {',
    tests: ['tests/unit/rules/monthly.test.ts'],
    note: 'the 32 fires/month cap check allows the 33rd rule_fired instead of rejecting with RULE_FIRE_LIMIT',
  },
  {
    id: 'MUT-52',
    file: 'src/simulation/rules/evaluate.ts',
    find: 'return steps.steps <= steps.cap;',
    replace: 'return steps.steps <= steps.cap || true;',
    tests: ['tests/unit/rules/evaluate.test.ts'],
    note: 'the step cap check never rejects, so RULE_EVALUATION_LIMIT is never returned',
  },
  {
    id: 'MUT-53',
    file: 'src/simulation/rules/effects.ts',
    find: 'const after = Math.min(definition.max, Math.max(definition.min, raw));',
    replace: 'const after = raw;',
    tests: ['tests/unit/rules/effects.test.ts'],
    note: 'meter.add is not clamped to the meter definition bounds',
  },
  {
    id: 'MUT-54',
    file: 'src/simulation/rules/evaluate.ts',
    find: 'if (value < cost.amount) {',
    replace: 'if (value < cost.amount && false) {',
    tests: ['tests/unit/rules/evaluate.test.ts'],
    note: 'cost eligibility is never checked, so unaffordable choices stay eligible',
  },
  {
    id: 'MUT-55',
    file: 'src/simulation/rules/monthly.ts',
    find: "budgetClass: 'rule_monthly',",
    replace: "budgetClass: 'public_command',",
    tests: ['tests/unit/rules/monthly.test.ts'],
    note: 'rule_fired events are emitted with the public_command budget class instead of rule_monthly',
  },
  {
    id: 'MUT-56',
    file: 'src/modding/m9ModResolution.ts',
    find: 'if (remaining.size > 0) {',
    replace: 'if (false) {',
    tests: ['tests/unit/m9ModResolution.test.ts'],
    note: 'Kahn cycle detection is deleted, so a dependency cycle is not rejected with MOD_DEPENDENCY_CYCLE',
  },
  {
    id: 'MUT-57',
    file: 'src/modding/m9ModResolution.ts',
    find: 'if (isFrozenNamespace(targetNamespace)) {',
    replace: 'if (false && isFrozenNamespace(targetNamespace)) {',
    tests: ['tests/unit/m9ModResolution.test.ts'],
    note: 'override frozen-namespace check is deleted, so an override may target a frozen core/shinobi namespace',
  },
];
