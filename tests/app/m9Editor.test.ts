import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

import { createM9ContentRegistry } from '../../src/simulation/core/m9Content';
import { advanceM9Month, type M9ArchiveBudgetContext } from '../../src/simulation/core/m9Engine';
import { hashM9WorldState } from '../../src/simulation/core/m9State';
import { M9_EDITOR_SANDBOX_MONTHS, M9_EDITOR_SANDBOX_SEED, type M9WorldState } from '../../src/simulation/core/m9Types';
import { createM9ScenarioWorld } from '../../src/simulation/core/m9WorldCreation';
import {
  m9PredicateSchema,
  m9EffectSchema,
  M9_RULE_EFFECT_KINDS,
  M9_RULE_PREDICATE_KINDS,
  M9_RULE_COMPARISON_OPS,
} from '../../src/simulation/rules/types';
import {
  buildM9ContentRegistry,
  resolveM9Scenario,
  type M9InstalledMod,
} from '../../src/modding/m9ModResolution';
import { parseM9ModPackage, validateM9ModPackage } from '../../src/modding/m9Package';
import {
  M9_EDITOR_REFERENCE_KINDS,
  exportM9EditorDraft,
  m9EditorBuildEffect,
  m9EditorBuildPredicate,
  m9EditorLabelsFor,
  m9EditorPackageFileName,
  m9EditorPreview,
  m9EditorQualify,
  m9EditorReferenceOptions,
  runM9EditorSandbox,
  validateM9EditorDraft,
  type M9EditorDraft,
  type M9EditorReferenceKind,
  type M9EditorRuleDraft,
} from '../../src/app/m9Editor';

const CJK = /[\u3400-\u9fff]/u;
const RAW_ID = /(?:\b[a-z][a-z0-9-]*:[a-z][a-z0-9._-]+\b)|(?:\bm9\.editor\.[A-Za-z0-9_.:]+\b)/u;

function qualify(modId: string, defName: string): string {
  return m9EditorQualify(modId, defName);
}

function baseRule(modId: string): M9EditorRuleDraft {
  return {
    defName: 'rule-breakthrough',
    label: '灵力突破',
    description: '消耗灵力获得觉醒印记',
    trigger: { kind: 'monthly' },
    appliesTo: 'living_characters',
    capabilities: ['read:frozen', 'write:traits', 'write:meters', 'emit:events'],
    conditions: [
      { kind: 'character.hasBloodline', bloodlineId: 'shinobi-m5:bloodline-1' },
      { kind: 'character.hasAwakened', negate: true },
      { kind: 'character.meter', meterId: qualify(modId, 'meter-energy'), op: 'gte', value: 2 },
    ],
    needMeterDefName: 'meter-energy',
    choices: [
      {
        choiceId: 'awaken',
        label: '觉醒',
        needBP: 7_000,
        costBP: 3_000,
        cost: [{ meterDefName: 'meter-energy', amount: 2 }],
        effects: [
          { kind: 'trait.add', traitId: qualify(modId, 'trait-mark') },
          { kind: 'meter.add', meterId: qualify(modId, 'meter-energy'), delta: -1 },
        ],
      },
      { choiceId: 'defer', label: '暂缓', needBP: 4_000, costBP: 6_000, effects: [] },
    ],
    maxFiresPerWorld: 6,
  };
}

function sampleDraft(overrides: Partial<M9EditorDraft> = {}): M9EditorDraft {
  const modId = overrides.modId ?? 'm9-editor-sample';
  return {
    modId,
    version: '1.0.0',
    mode: 'total-conversion',
    name: '编辑器示例',
    description: '在编辑器里创建的示例扩展',
    scenario: {
      defName: 'scenario-jade',
      label: '翡翠修炼场景',
      description: '编辑器创建的自定义场景',
      baseRules: 'exclude',
    },
    traits: [{ defName: 'trait-mark', label: '觉醒印记' }],
    meters: [{ defName: 'meter-energy', label: '灵力', min: 0, max: 10, initial: 5 }],
    rules: [baseRule(modId)],
    texts: [],
    ...overrides,
  };
}

function alwaysRuleDraft(): M9EditorDraft {
  const modId = 'm9-editor-sandbox';
  return {
    modId,
    version: '1.0.0',
    mode: 'total-conversion',
    name: '沙盒示例',
    description: '每月对受控角色生效的示例规则',
    scenario: {
      defName: 'scenario-sandbox',
      label: '沙盒场景',
      description: '用于隔离沙盒测试',
      baseRules: 'exclude',
    },
    traits: [{ defName: 'trait-mark', label: '觉醒印记' }],
    meters: [{ defName: 'meter-energy', label: '灵力', min: 0, max: 10, initial: 5 }],
    rules: [{
      defName: 'rule-always',
      label: '每月修行',
      description: '每月提升印记与灵力',
      trigger: { kind: 'monthly' },
      appliesTo: 'controlled_character',
      capabilities: ['write:traits', 'write:meters', 'emit:events'],
      conditions: [],
      choices: [{
        choiceId: 'train',
        label: '修行',
        needBP: 5_000,
        costBP: 5_000,
        effects: [
          { kind: 'trait.add', traitId: qualify(modId, 'trait-mark') },
          { kind: 'meter.add', meterId: qualify(modId, 'meter-energy'), delta: 1 },
        ],
      }],
      maxFiresPerWorld: 24,
    }],
    texts: [],
  };
}

interface ArchiveSource {
  readonly worldId: string;
  readonly revision: number;
  readonly clock: { readonly monthIndex: number };
  readonly contracts: readonly { readonly contractId: string }[];
  readonly economy: { readonly ledger: readonly { readonly monthIndex: number }[] };
}

function nextArchive(state: ArchiveSource): M9ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  const contractFactsById: Record<string, { headRevision: number; terminalSettlement: null; deliveryReceipt: null }> = {};
  for (const contract of state.contracts) {
    contractFactsById[contract.contractId] = {
      headRevision: state.revision,
      terminalSettlement: null,
      deliveryReceipt: null,
    };
  }
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById,
    budget: {
      monthIndex,
      targetMonthStatus: 'next',
      unclassifiedLegacyEvents: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger.filter((entry) => entry.monthIndex >= monthIndex - 1).length,
    },
  };
}

describe('M9 editor draft package build, validate, preview and export', () => {
  it('assembles a valid M9ModPackage whose hashes match the shared packager validator', () => {
    const draft = sampleDraft();
    const result = validateM9EditorDraft(draft);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.packageHash).toMatch(/^[0-9a-f]{64}$/);
    expect(result.contentHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(result.scenarioId).toBe('m9-editor-sample:scenario-jade');
    expect(result.bytes.byteLength).toBeGreaterThan(0);
    expect(result.bytes.byteLength).toBeLessThanOrEqual(1_048_576);
    expect(result.sanitizedCount).toBe(0);
    expect(result.warnings).toEqual([]);

    // The same validator used by validateMod accepts the bytes and reproduces the hashes.
    const parsed = parseM9ModPackage(result.bytes, {
      resolvableDefinitions: createM9ContentRegistry().definitions().map((definition) => ({
        id: definition.id,
        kind: definition.kind,
        data: definition.data,
      })),
    });
    expect(parsed.manifest.id).toBe('m9-editor-sample');
    expect(parsed.manifest.mode).toBe('total-conversion');
    expect(parsed.manifest.contentPackIds).toEqual(['m9-editor-sample']);
    expect(parsed.manifest.capabilities).toEqual(['scenarios', 'traits', 'meters', 'rules']);
    expect(parsed.manifest.files.map((file) => file.path)).toEqual([
      'content/pack-1.json',
      'text/zh-CN.json',
    ]);
    const validated = validateM9ModPackage(result.bytes, {
      resolvableDefinitions: createM9ContentRegistry().definitions().map((definition) => ({
        id: definition.id,
        kind: definition.kind,
        data: definition.data,
      })),
    });
    expect(validated.packageHash).toBe(result.packageHash);
    expect(validated.manifest.files).toEqual(parsed.manifest.files);
  });

  it('rejects invalid weights and unresolved references with closed MOD_* codes', () => {
    const draft = sampleDraft();
    const invalidWeights = sampleDraft({
      rules: [{
        ...baseRule(draft.modId),
        choices: [
          {
            ...baseRule(draft.modId).choices[0]!,
            needBP: 6_000,
            costBP: 5_000,
          },
          ...baseRule(draft.modId).choices.slice(1),
        ],
      }],
    });
    const weightResult = validateM9EditorDraft(invalidWeights);
    expect(weightResult.ok).toBe(false);
    if (weightResult.ok) return;
    expect(weightResult.code).toBe('MOD_RULE_INVALID');
    expect(weightResult.message).toContain('MOD_RULE_INVALID');

    const badRef = sampleDraft({
      rules: [{
        ...baseRule(draft.modId),
        conditions: [{ kind: 'character.hasTrait', traitId: qualify(draft.modId, 'missing-trait') }],
      }],
    });
    const refResult = validateM9EditorDraft(badRef);
    expect(refResult.ok).toBe(false);
    if (refResult.ok) return;
    expect(refResult.code).toBe('MOD_PREDICATE_REFERENCE');

    const emptyLabel = sampleDraft({
      traits: [{ defName: 'trait-mark', label: '' }],
    });
    const labelResult = validateM9EditorDraft(emptyLabel);
    expect(labelResult.ok).toBe(false);
    if (labelResult.ok) return;
    expect(labelResult.code).toBe('MOD_TEXT_INVALID');

    const noScenarioDef = sampleDraft({
      texts: [{ key: 'm9-editor-sample:note.label', value: '' }],
    });
    const textResult = validateM9EditorDraft(noScenarioDef);
    expect(textResult.ok).toBe(false);
    if (textResult.ok) return;
    expect(textResult.code).toBe('MOD_TEXT_INVALID');
  });

  it('exports a downloadable package file name and bytes that re-validate identically', () => {
    const draft = sampleDraft();
    const exported = exportM9EditorDraft(draft);
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    expect(exported.fileName).toBe('m9-editor-sample-1.0.0.shinobi-mod.json');
    expect(exported.byteLength).toBe(exported.bytes.byteLength);
    const revalidated = validateM9ModPackage(exported.bytes, {
      resolvableDefinitions: createM9ContentRegistry().definitions().map((definition) => ({
        id: definition.id,
        kind: definition.kind,
        data: definition.data,
      })),
    });
    expect(revalidated.packageHash).toBe(exported.packageHash);
    expect(revalidated.packageHash).toBe(revalidated.packageHash.toLowerCase());
    const again = exportM9EditorDraft(draft);
    expect(again.ok).toBe(true);
    if (again.ok) expect(Array.from(again.bytes)).toEqual(Array.from(exported.bytes));
  });

  it('sanitizes package file names to <= 120 safe characters for arbitrary inputs (fast-check)', () => {
    fc.assert(fc.property(
      fc.string({ minLength: 0, maxLength: 80 }),
      fc.string({ minLength: 0, maxLength: 80 }),
      (modId, version) => {
        const fileName = m9EditorPackageFileName(modId, version);
        expect(fileName.length).toBeLessThanOrEqual(120);
        expect(fileName.endsWith('.shinobi-mod.json')).toBe(true);
        // Scan code points directly: file names may not contain path separators, control chars or Windows-reserved chars.
        expect([...fileName].every((character) => {
          const code = character.charCodeAt(0);
          return !'\\/:*?"<>|'.includes(character) && code > 0x1f;
        })).toBe(true);
        expect(fileName.slice(0, -'.shinobi-mod.json'.length).length).toBeGreaterThan(0);
      },
    ), { numRuns: 150 });
    expect(m9EditorPackageFileName('m9-x', '1.0.0')).toBe('m9-x-1.0.0.shinobi-mod.json');
  });

  it('previews the draft in zh-CN with no raw definition ids or label keys', () => {
    const draft = sampleDraft();
    const preview = m9EditorPreview(draft);
    const text = preview.lines.join('\n');
    expect(text).toContain('翡翠修炼场景');
    expect(text).toContain('灵力突破');
    expect(text).toContain('觉醒');
    expect(text).toContain('暂缓');
    expect(text).toContain('觉醒印记');
    expect(text).toContain('灵力');
    expect(CJK.test(text)).toBe(true);
    expect(text).not.toMatch(RAW_ID);
    expect(text).not.toContain('undefined');
    expect(text).not.toContain('m9-editor-sample');
    expect(preview.rules).toHaveLength(1);
    expect(preview.rules[0]!.label).toBe('灵力突破');

    fc.assert(fc.property(
      fc.stringMatching(/^[A-Za-z0-9]{1,12}$/),
      (userLabel) => {
        const variant = sampleDraft({
          name: userLabel,
          rules: [{
            ...baseRule(draft.modId),
            label: '规则名',
            choices: baseRule(draft.modId).choices.map((choice) => ({ ...choice })),
          }],
        });
        const lines = m9EditorPreview(variant).lines.join('\n');
        expect(lines).not.toMatch(RAW_ID);
        expect(lines).not.toContain('undefined');
      },
    ), { numRuns: 40 });
  });

  it('keeps the editor pure: preview and label helpers never touch storage', () => {
    const originalIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
    const originalLocalStorage = (globalThis as { localStorage?: unknown }).localStorage;
    vi.stubGlobal('indexedDB', { open: () => { throw new Error('storage access forbidden'); } });
    vi.stubGlobal('localStorage', new Proxy({}, {
      get: () => { throw new Error('storage access forbidden'); },
    }));
    try {
      const preview = m9EditorPreview(sampleDraft());
      expect(preview.lines.length).toBeGreaterThan(0);
      const labels = m9EditorLabelsFor(sampleDraft());
      expect(labels.labelOfDefinition('m9-editor-sample:trait-mark')).toBe('觉醒印记');
      expect(labels.labelOfChoice('m9-editor-sample:rule-breakthrough', 'awaken')).toBe('觉醒');
      expect(labels.labelOfDefinition('unknown:missing')).toBe(labels.labelOfDefinition('unknown:missing'));
      expect(labels.labelOfDefinition('unknown:missing')).not.toContain('unknown');
    } finally {
      vi.stubGlobal('indexedDB', originalIndexedDb);
      vi.stubGlobal('localStorage', originalLocalStorage);
    }
  });
});

describe('M9 editor closed-enum builders and reference catalogs', () => {
  const referenceValues: Record<M9EditorReferenceKind, string> = {
    bloodline: 'shinobi-m5:bloodline-1',
    knowledge: 'shinobi-m6:knowledge-01',
    office: 'shinobi-m3:office-authority-s1',
    province: 'shinobi-m1:location-hidden-leaf',
    artifact: 'shinobi-m7:artifact-founder-seal',
    skill: 'ninjutsu',
  };

  it('offers reference select options from the inspector lists (no raw ids rendered)', () => {
    const options = m9EditorReferenceOptions();
    for (const kind of M9_EDITOR_REFERENCE_KINDS) {
      expect(options[kind].length, kind).toBeGreaterThan(0);
      for (const option of options[kind]) {
        expect(CJK.test(option.label), `${kind} ${option.value}`).toBe(true);
        expect(option.label).not.toContain(option.value);
        expect(option.label).not.toMatch(RAW_ID);
      }
      expect(options[kind].some((option) => option.value === referenceValues[kind]), kind).toBe(true);
    }
    expect(options.bloodline).toHaveLength(4);
    expect(options.knowledge).toHaveLength(12);
    expect(options.office).toHaveLength(6);
    expect(options.province).toHaveLength(8);
    expect(options.artifact).toHaveLength(8);
    expect(options.skill.map((option) => option.value)).toEqual(['taijutsu', 'ninjutsu', 'genjutsu']);
  });

  it('builds schema-valid predicates for every closed enum value and reference (fast-check property)', () => {
    const referenceFor = (kind: (typeof M9_RULE_PREDICATE_KINDS)[number]): string | undefined => {
      switch (kind) {
        case 'character.hasTrait':
        case 'world.traitCount':
          return 'm9-editor-sample:trait-mark';
        case 'character.meter':
          return 'm9-editor-sample:meter-energy';
        case 'character.hasBloodline':
          return referenceValues.bloodline;
        case 'character.carriesKnowledge':
          return referenceValues.knowledge;
        case 'character.holdsOffice':
          return referenceValues.office;
        case 'character.inProvince':
          return referenceValues.province;
        case 'character.holdsArtifact':
          return referenceValues.artifact;
        case 'character.skillXp':
          return referenceValues.skill;
        default:
          return undefined;
      }
    };
    fc.assert(fc.property(
      fc.constantFrom(...M9_RULE_PREDICATE_KINDS),
      fc.constantFrom(...M9_RULE_COMPARISON_OPS),
      fc.integer({ min: -1_000_000, max: 1_000_000 }),
      fc.boolean(),
      (kind, op, value, negate) => {
        const predicate = m9EditorBuildPredicate(kind, {
          ...(referenceFor(kind) === undefined ? {} : { reference: referenceFor(kind)! }),
          op,
          value,
          negate,
        });
        expect(m9PredicateSchema.safeParse(predicate).success, `${kind} ${JSON.stringify(predicate)}`).toBe(true);
        expect(predicate.negate === true).toBe(negate);
      },
    ), { numRuns: 200 });

    // Optional references (holdsArtifact / holdsOffice) can be omitted.
    for (const kind of ['character.holdsArtifact', 'character.holdsOffice'] as const) {
      const predicate = m9EditorBuildPredicate(kind, { reference: '' });
      expect(m9PredicateSchema.safeParse(predicate).success).toBe(true);
      expect('artifactId' in predicate || 'officeId' in predicate).toBe(false);
    }
  });

  it('builds schema-valid effects for every closed enum value (fast-check property)', () => {
    const refFor = (kind: (typeof M9_RULE_EFFECT_KINDS)[number]): string =>
      kind === 'meter.add' ? 'm9-editor-sample:meter-energy' : 'm9-editor-sample:trait-mark';
    fc.assert(fc.property(
      fc.constantFrom(...M9_RULE_EFFECT_KINDS),
      fc.integer({ min: -1_000, max: 1_000 }),
      (kind, delta) => {
        const effect = m9EditorBuildEffect(kind, { reference: refFor(kind), delta });
        expect(m9EffectSchema.safeParse(effect).success, `${kind} ${JSON.stringify(effect)}`).toBe(true);
      },
    ), { numRuns: 120 });
  });
});

describe('M9 editor isolated sandbox (12 months, in-memory, zero storage)', () => {
  it('advances a fresh scenario world 12 months, reports counts/changes/final hash and matches the direct in-memory world', () => {
    const draft = alwaysRuleDraft();
    const originalIndexedDb = (globalThis as { indexedDB?: unknown }).indexedDB;
    const originalLocalStorage = (globalThis as { localStorage?: unknown }).localStorage;
    vi.stubGlobal('indexedDB', { open: () => { throw new Error('storage access forbidden'); } });
    vi.stubGlobal('localStorage', new Proxy({}, {
      get: () => { throw new Error('storage access forbidden'); },
    }));
    let result: ReturnType<typeof runM9EditorSandbox>;
    let elapsedMs: number;
    try {
      const started = performance.now();
      result = runM9EditorSandbox(draft);
      elapsedMs = performance.now() - started;
      expect(elapsedMs).toBeGreaterThan(0);
    } finally {
      vi.stubGlobal('indexedDB', originalIndexedDb);
      vi.stubGlobal('localStorage', originalLocalStorage);
    }
    console.info(`[M9 R3] m9Editor sandbox 12 months (always rule) elapsedMs=${elapsedMs.toFixed(1)}`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const report = result.report;
    expect(report.seed).toBe(M9_EDITOR_SANDBOX_SEED);
    expect(report.months).toHaveLength(M9_EDITOR_SANDBOX_MONTHS);
    expect(report.months.map((row) => row.monthIndex)).toEqual(
      Array.from({ length: M9_EDITOR_SANDBOX_MONTHS }, (_, index) => index + 1),
    );
    const total = report.months.reduce((sum, row) => sum + row.ruleFired, 0);
    expect(report.ruleFiredTotal).toBe(total);
    expect(total).toBeGreaterThan(0);
    for (const row of report.months) {
      expect(row.ruleFired).toBeLessThanOrEqual(32);
      expect(Number.isInteger(row.traitsAdded)).toBe(true);
      expect(Number.isInteger(row.meterChanges)).toBe(true);
    }
    expect(report.traitChanges.some((change) => change.change === 'added' && change.traitLabel === '觉醒印记')).toBe(true);
    expect(report.meterChanges.some((change) => change.meterLabel === '灵力' && change.after > change.before)).toBe(true);
    for (const change of [...report.traitChanges, ...report.meterChanges]) {
      expect(CJK.test(change.characterLabel), change.characterLabel).toBe(true);
      expect(change.characterLabel).not.toMatch(RAW_ID);
      expect(change.characterLabel).not.toContain(change.characterId);
    }
    expect(report.finalMonthIndex).toBe(12);
    expect(report.finalHash).toMatch(/^sha256:[0-9a-f]{64}$/);

    // Determinism: a second run yields the same report and hash.
    const second = runM9EditorSandbox(draft);
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.report.finalHash).toBe(report.finalHash);
      expect(second.report.months).toEqual(report.months);
      expect(second.report.traitChanges).toEqual(report.traitChanges);
      expect(second.report.meterChanges).toEqual(report.meterChanges);
    }

    // Equivalence with an independent in-memory createM9ScenarioWorld + 12 months.
    const validated = validateM9EditorDraft(draft);
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    const base = createM9ContentRegistry();
    const installed: M9InstalledMod[] = [{
      manifest: validated.manifest,
      content: parseM9ModPackage(validated.bytes).content,
    }];
    const resolved = resolveM9Scenario(installed, validated.scenarioId, base);
    const built = buildM9ContentRegistry(base, installed, resolved.modIds);
    let state: M9WorldState = createM9ScenarioWorld({
      seed: M9_EDITOR_SANDBOX_SEED,
      scenario: resolved,
      closureRegistry: built.registry,
    });
    for (let month = 1; month <= M9_EDITOR_SANDBOX_MONTHS; month += 1) {
      const outcome = advanceM9Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
      expect(outcome.result.status).toBe('applied');
      state = outcome.state;
    }
    expect(hashM9WorldState(state)).toBe(report.finalHash);
    expect(state.clock.monthIndex).toBe(report.finalMonthIndex);
    expect(state.revision).toBe(report.finalRevision);
  }, 120_000);

  it('reports the sandbox rejection for an invalid draft instead of throwing', () => {
    const invalid = sampleDraft({
      rules: [{
        ...baseRule('m9-editor-sample'),
        choices: [{
          ...baseRule('m9-editor-sample').choices[0]!,
          needBP: 10_001,
          costBP: 0,
        }],
      }],
    });
    const result = runM9EditorSandbox(invalid);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('MOD_RULE_INVALID');
  });

  it('contains no innerHTML/DOM write in the pure editor modules', () => {
    for (const file of ['m9Editor.ts', 'm9App.ts']) {
      const source = readFileSync(new URL(`../../src/app/${file}`, import.meta.url), 'utf8');
      expect(source, file).not.toContain('innerHTML');
      expect(source, file).not.toContain('outerHTML');
      expect(source, file).not.toContain('insertAdjacentHTML');
      expect(source, file).not.toContain('document');
      expect(source, file).not.toContain('eslint-disable');
    }
    expect(M9_RULE_PREDICATE_KINDS).toHaveLength(15);
    expect(M9_RULE_EFFECT_KINDS).toHaveLength(3);
  });
});
