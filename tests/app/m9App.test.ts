import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';

import {
  M9_ADVANCE_MONTH_OPTIONS,
  buildM9AdvanceCommand,
  m9AdvanceMonthOptions,
  m9BusyAvailability,
  m9CharacterDisplayName,
  m9CharacterOptions,
  m9CharacterRulesView,
  m9CommandId,
  m9FetchExtensions,
  m9FetchWorldRules,
  m9FileToBase64,
  m9FormatTimestamp,
  m9RuleHistoryRows,
  m9RulesOverviewView,
  m9ScenarioCreateAvailability,
  m9ShortHash,
  m9ValidationLines,
  m9WorldAdvanceAvailability,
  m9WorldExportAvailability,
  m9WorldImportAvailability,
  m9WorldSaveAvailability,
  type M9ClientPort,
  type M9ExtensionsData,
  type M9ScenarioViewRow,
} from '../../src/app/m9App';
import { localizeM9Text } from '../../src/app/m9Localization';
import { validateM9EditorDraft, type M9EditorDraft } from '../../src/app/m9Editor';
import { advanceM9Month, type M9ArchiveBudgetContext } from '../../src/simulation/core/m9Engine';
import { createM9ContentRegistry, M9_STANDARD_SCENARIO_ID } from '../../src/simulation/core/m9Content';
import { characterRulesQuery, rulesOverviewQuery } from '../../src/simulation/core/m9Queries';
import { createM9ScenarioWorld, createM9World } from '../../src/simulation/core/m9WorldCreation';
import { M9_EDITOR_SANDBOX_SEED } from '../../src/simulation/rules/types';
import type { M9WorldState } from '../../src/simulation/core/m9Types';
import {
  buildM9ContentRegistry,
  resolveM9Scenario,
  type M9InstalledMod,
} from '../../src/modding/m9ModResolution';
import { parseM9ModPackage } from '../../src/modding/m9Package';
import { bytesToBase64 } from '../../src/workers/m9Protocol';
import type { M9ValidateModResult } from '../../src/workers/m9Protocol';

const CJK = /[\u3400-\u9fff]/u;
const RAW_ID = /(?:m9-editor-sample:|m9-editor-sandbox:|shinobi-m\d+:|m9\.(?:editor|mods|scenarios|rules)\.[A-Za-z0-9_.:]+)/u;

function alwaysDraft(): M9EditorDraft {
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
          { kind: 'trait.add', traitId: `${modId}:trait-mark` },
          { kind: 'meter.add', meterId: `${modId}:meter-energy`, delta: 1 },
        ],
      }],
      maxFiresPerWorld: 24,
    }],
    texts: [],
  };
}

function fakeClient(overrides: Partial<M9ClientPort> = {}): M9ClientPort {
  const base: Record<string, unknown> = {
    create: vi.fn(),
    load: vi.fn(),
    listStored: vi.fn(async () => []),
    save: vi.fn(),
    advance: vi.fn(),
    cancel: vi.fn(async () => true),
    query: vi.fn(),
    exportPortable: vi.fn(),
    importPortable: vi.fn(),
    validateMod: vi.fn(),
    installMod: vi.fn(),
    listMods: vi.fn(async () => []),
    removeMod: vi.fn(async () => true),
    setModEnabled: vi.fn(),
    exportMod: vi.fn(),
    listScenarios: vi.fn(async () => []),
    close: vi.fn(),
  };
  return { ...base, ...overrides } as unknown as M9ClientPort;
}

async function extensionsFixture(): Promise<{
  extensions: M9ExtensionsData;
  draft: M9EditorDraft;
  bytes: Uint8Array;
}> {
  const draft = alwaysDraft();
  const validated = validateM9EditorDraft(draft);
  if (!validated.ok) throw new Error(validated.message);
  const packageBytes = validated.bytes;
  const base64 = bytesToBase64(packageBytes);
  const modRow = {
    modId: draft.modId,
    version: draft.version,
    mode: draft.mode,
    manifest: validated.manifest,
    packageHash: validated.packageHash,
    packageByteLength: packageBytes.byteLength,
    contentHash: validated.contentHash,
    enabled: true,
    installedAtEpochMs: 1_735_000_000_000,
    fileName: `${draft.modId}-${draft.version}.shinobi-mod.json`,
  };
  const scenarioLabelKey = `${draft.modId}:scenario.${draft.scenario.defName}.label`;
  const scenarioDescriptionKey = `${draft.modId}:scenario.${draft.scenario.defName}.description`;
  const client = fakeClient({
    listMods: vi.fn(async () => [modRow]),
    listScenarios: vi.fn(async () => [{
      scenarioId: M9_STANDARD_SCENARIO_ID,
      labelKey: 'm9.scenarios.standard.label',
      descriptionKey: 'm9.scenarios.standard.description',
      iconAssetPath: null,
      mode: 'standard' as const,
      modIds: [],
      modClosureReady: true,
      baseRules: 'include' as const,
    }, {
      scenarioId: `${draft.modId}:${draft.scenario.defName}`,
      labelKey: scenarioLabelKey,
      descriptionKey: scenarioDescriptionKey,
      iconAssetPath: null,
      mode: 'total-conversion' as const,
      modIds: [draft.modId],
      modClosureReady: true,
      baseRules: 'exclude' as const,
    }, {
      scenarioId: 'm9-broken:scenario-missing-dependency',
      labelKey: 'm9-broken:scenario.label',
      descriptionKey: 'm9-broken:scenario.description',
      iconAssetPath: null,
      mode: 'scenario' as const,
      modIds: ['m9-broken'],
      modClosureReady: false,
      reasonCode: 'MOD_DEPENDENCY_MISSING',
      baseRules: 'include' as const,
    }]),
    exportMod: vi.fn(async (modId: string) => {
      if (modId !== draft.modId) throw new Error('not found');
      return {
        fileName: modRow.fileName,
        base64,
        sha256: 'sha256:2a'.repeat(1),
        byteLength: packageBytes.byteLength,
      };
    }),
  });
  const extensions = await m9FetchExtensions(client);
  return { extensions, draft, bytes: packageBytes };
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

function scenarioWorldEvents(): M9WorldState {
  const draft = alwaysDraft();
  const validated = validateM9EditorDraft(draft);
  if (!validated.ok) throw new Error(validated.message);
  const base = createM9ContentRegistry();
  const installed: M9InstalledMod[] = [{
    manifest: validated.manifest,
    content: parseM9ModPackage(validated.bytes).content,
  }];
  const resolved = resolveM9Scenario(installed, validated.scenarioId, base);
  const built = buildM9ContentRegistry(base, installed, resolved.modIds);
  let state = createM9ScenarioWorld({
    seed: M9_EDITOR_SANDBOX_SEED,
    scenario: resolved,
    closureRegistry: built.registry,
  });
  for (let month = 1; month <= 2; month += 1) {
    const outcome = advanceM9Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
    expect(outcome.result.status).toBe('applied');
    state = outcome.state;
  }
  return state;
}

describe('M9 extensions data and labels', () => {
  it('resolves mod and scenario names from exported package text and never shows raw keys/ids', async () => {
    const { extensions } = await extensionsFixture();
    expect(extensions.mods).toHaveLength(1);
    const mod = extensions.mods[0]!;
    expect(mod.displayName).toBe('沙盒示例');
    expect(mod.description).toBe('每月对受控角色生效的示例规则');
    expect(mod.modeLabel).toBe('总转换');
    expect(mod.enabledLabel).toBe('已启用');
    expect(mod.shortHash.length).toBeLessThanOrEqual(17);
    expect(mod.installedAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(extensions.scenarios).toHaveLength(3);
    const standard = extensions.scenarios[0]!;
    expect(standard.isStandard).toBe(true);
    expect(standard.label).toBe('标准场景');
    expect(standard.modeLabel).toBe('标准场景');
    expect(standard.baseRulesLabel).toBe('包含');
    const custom = extensions.scenarios[1]!;
    expect(custom.label).toBe('沙盒场景');
    expect(custom.description).toBe('用于隔离沙盒测试');
    expect(custom.baseRulesLabel).toBe('排除');
    expect(custom.modClosureLabels).toEqual(['沙盒示例']);
    expect(custom.reason).toBe('');
    const broken = extensions.scenarios[2]!;
    expect(broken.modClosureReady).toBe(false);
    expect(CJK.test(broken.reason)).toBe(true);
    expect(broken.reason).toContain('MOD_DEPENDENCY_MISSING');
    for (const row of extensions.mods) {
      for (const value of [row.displayName, row.description, row.modeLabel, row.enabledLabel, row.fileName]) {
        expect(value).not.toMatch(RAW_ID);
      }
    }
    for (const row of extensions.scenarios) {
      for (const value of [row.label, row.description, ...row.modClosureLabels, row.reason]) {
        expect(value).not.toMatch(RAW_ID);
      }
    }
    expect(extensions.resolver.resolveKey('unknown:key')).toBe(localizeM9Text('m9.rules.unknownName'));
    expect(extensions.resolver.resolveDefinition('unknown:def')).toBe(localizeM9Text('m9.rules.unknownName'));
    expect(extensions.resolver.resolveChoice('unknown:rule', 'x')).toBe(localizeM9Text('m9.rules.unknownChoice'));
    expect(extensions.resolver.resolveMod('unknown-mod')).toBe(localizeM9Text('m9.mods.reason.unknown'));
    expect(extensions.resolver.resolveChoice('m9-editor-sandbox:rule-always', 'train')).toBe('修行');
  });

  it('falls back to zh-CN placeholders when a package cannot be exported', async () => {
    const { extensions } = await extensionsFixture();
    const client = fakeClient({
      listMods: vi.fn(async () => [{
        modId: 'm9-unreadable',
        version: '1.0.0',
        mode: 'content' as const,
        manifest: {
          id: 'm9-unreadable', version: '1.0.0',
          nameKey: 'm9-unreadable:name.label', descriptionKey: 'm9-unreadable:description.label',
          mode: 'content' as const, compatibleEngineRange: '>=0.11.0 <0.12.0',
          dependencies: [], conflicts: [], contentPackIds: ['m9-unreadable'],
          capabilities: [], overrides: [], files: [],
        },
        packageHash: 'abcd'.repeat(16),
        packageByteLength: 12,
        contentHash: 'sha256:' + 'ef'.repeat(32),
        enabled: false,
        installedAtEpochMs: 0,
        fileName: 'x.shinobi-mod.json',
      }]),
      listScenarios: vi.fn(async () => []),
      exportMod: vi.fn(async () => { throw new Error('export unavailable'); }),
    });
    const parsed = await m9FetchExtensions(client);
    expect(parsed.mods[0]!.displayName).toBe(localizeM9Text('m9.rules.unknownName'));
    expect(parsed.mods[0]!.description).toBe(localizeM9Text('m9.rules.unknownName'));
    expect(parsed.mods[0]!.displayName).not.toContain('m9-unreadable');
    expect(extensions.resolver.hasKey('m9.scenarios.standard.label')).toBe(true);
  });
});

describe('M9 availability gates with zh-CN reasons', () => {
  it('gates scenario creation, world actions and busy flags with localized reasons (fast-check)', async () => {
    const { extensions } = await extensionsFixture();
    const ready = extensions.scenarios[1]!;
    const notReady = extensions.scenarios[2]!;
    const standard = extensions.scenarios[0]!;
    const state = createM9World({ seed: 'm9-availability' });
    const idle = { busy: false };
    const busy = { busy: true };

    expect(m9BusyAvailability(idle)).toEqual({ enabled: true, reason: '' });
    expect(m9BusyAvailability(busy).enabled).toBe(false);
    expect(CJK.test(m9BusyAvailability(busy).reason)).toBe(true);

    expect(m9ScenarioCreateAvailability(ready, 'm9-campaign-1', idle).enabled).toBe(true);
    expect(m9ScenarioCreateAvailability(ready, '   ', idle).reason).toBe(localizeM9Text('m9.scenarios.reason.needSeed'));
    expect(m9ScenarioCreateAvailability(null, 'seed', idle).reason).toBe(localizeM9Text('m9.scenarios.reason.notFound'));
    expect(m9ScenarioCreateAvailability(notReady, 'seed', idle).enabled).toBe(false);
    expect(m9ScenarioCreateAvailability(notReady, 'seed', idle).reason).toBe(notReady.reason);
    expect(m9ScenarioCreateAvailability(standard, 'seed', busy).reason).toBe(localizeM9Text('m9.reason.busy'));

    expect(m9WorldAdvanceAvailability(state, 3, idle).enabled).toBe(true);
    expect(m9WorldAdvanceAvailability(null, 3, idle).reason).toBe(localizeM9Text('m9.world.reason.noWorld'));
    expect(m9WorldAdvanceAvailability(state, 2, idle).reason).toBe(localizeM9Text('m9.world.reason.invalidMonths'));
    expect(m9WorldAdvanceAvailability(state, 3, busy).reason).toBe(localizeM9Text('m9.reason.busy'));
    expect(m9WorldSaveAvailability(state, idle).enabled).toBe(true);
    expect(m9WorldSaveAvailability(null, idle).reason).toBe(localizeM9Text('m9.world.reason.noWorld'));
    expect(m9WorldExportAvailability(state, idle).enabled).toBe(true);
    expect(m9WorldExportAvailability(null, idle).enabled).toBe(false);
    expect(m9WorldImportAvailability(idle).enabled).toBe(true);
    expect(m9WorldImportAvailability(busy).enabled).toBe(false);

    fc.assert(fc.property(
      fc.boolean(),
      fc.string({ maxLength: 12 }),
      fc.constantFrom('ready', 'notReady', 'standard'),
      (isBusy, seed, which) => {
        const scenario = which === 'ready' ? ready : which === 'notReady' ? notReady : standard;
        const availability = m9ScenarioCreateAvailability(scenario as M9ScenarioViewRow, seed, { busy: isBusy });
        if (availability.enabled) {
          expect(availability.reason).toBe('');
        } else {
          expect(CJK.test(availability.reason), availability.reason).toBe(true);
          expect(availability.reason).not.toMatch(RAW_ID);
        }
      },
    ), { numRuns: 80 });
  });

  it('builds deterministic advance commands and month options', () => {
    const command = buildM9AdvanceCommand({
      commandId: m9CommandId('world-1', 'main', 0, 'advance', 1),
      actorId: 'player_0001',
      expectedRevision: 0,
      months: 3,
    });
    expect(command.kind).toBe('advance');
    if (command.kind !== 'advance') return;
    expect(command.payload).toEqual({ months: 3, interruptionPolicy: 'important-events' });
    expect(command.expectedRevision).toBe(0);
    expect(m9CommandId('world-1', 'main', 0, 'advance', 1)).toBe(command.commandId);
    expect(m9CommandId('world-1', 'main', 1, 'advance', 1)).not.toBe(command.commandId);
    expect(M9_ADVANCE_MONTH_OPTIONS).toEqual([1, 3, 12]);
    expect(m9AdvanceMonthOptions().map((option) => option.value)).toEqual(['1', '3', '12']);
    for (const option of m9AdvanceMonthOptions()) expect(CJK.test(option.label)).toBe(true);
  });
});

describe('M9 world rules overview, history and character rules inspector views', () => {
  it('fetches rules_overview and character_rules through the client and formats them in zh-CN', async () => {
    const { extensions } = await extensionsFixture();
    const state = createM9World({ seed: 'm9-query-test' });
    const resolver = extensions.resolver;
    const client = fakeClient({
      query: vi.fn(async (query: { kind: string; payload?: { characterId?: string } }) => {
        if (query.kind === 'rules_overview') return { kind: 'rules_overview', value: rulesOverviewQuery(state) };
        if (query.kind === 'character_rules') {
          return { kind: 'character_rules', value: characterRulesQuery(state, query.payload!.characterId!) };
        }
        throw new Error(`unexpected query ${query.kind}`);
      }) as unknown as M9ClientPort['query'],
    });
    const data = await m9FetchWorldRules(client, state);
    expect(data.overview).toEqual(rulesOverviewQuery(state));
    expect(data.characters.length).toBeGreaterThan(0);
    expect(data.selectedCharacterId.length).toBeGreaterThan(0);
    expect(data.selectedCharacterId).toBe(String(state.politics.controlledCharacterId));
    expect(data.characterRules).toEqual(characterRulesQuery(state, data.selectedCharacterId));

    const overviewView = m9RulesOverviewView(data.overview, resolver);
    expect(overviewView.scenarioLabel).toBe('标准场景');
    expect(overviewView.baseRulesLabel).toBe('包含');
    expect(overviewView.ruleCount).toBe(0);
    expect(overviewView.historyGap).toBe(false);

    const characterView = m9CharacterRulesView(data.characterRules, resolver);
    expect(characterView.found).toBe(true);
    expect(characterView.message).toBe('');
    expect(characterView.traits).toEqual([]);
    expect(characterView.meters).toEqual([]);

    const notFound = m9CharacterRulesView({ error: 'CHARACTER_NOT_FOUND', characterId: 'missing' }, resolver);
    expect(notFound.found).toBe(false);
    expect(notFound.message).toBe(localizeM9Text('m9.rules.character.notFound'));

    // Names are resolved for living characters only and never expose raw ids.
    expect(m9CharacterOptions(state).every((option) => CJK.test(option.name))).toBe(true);
    expect(m9CharacterDisplayName(state, null)).toBe(localizeM9Text('m9.character.none'));
    expect(m9CharacterDisplayName(state, 'missing-character')).toBe(localizeM9Text('m9.character.unknown'));
    expect(m9CharacterDisplayName(state, data.selectedCharacterId)).not.toContain(data.selectedCharacterId);
  });

  it('maps real rule_fired events to zh-CN history rows without raw ids or label keys', async () => {
    const { extensions } = await extensionsFixture();
    const state = scenarioWorldEvents();
    const rows = m9RuleHistoryRows(state, extensions.resolver);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(CJK.test(row.text), row.text).toBe(true);
      expect(row.text).toContain('每月修行');
      expect(row.text).toContain('修行');
      expect(row.text).not.toMatch(RAW_ID);
      expect(row.text).not.toContain('m9-editor-sandbox');
      expect(row.ruleLabel).not.toMatch(RAW_ID);
      expect(row.choiceLabel).not.toMatch(RAW_ID);
      expect(row.characterName).not.toMatch(RAW_ID);
      expect(row.scoreBP).toBeGreaterThanOrEqual(0);
      expect(row.scoreBP).toBeLessThanOrEqual(10_000);
      for (const outcome of row.outcomes) {
        expect(CJK.test(outcome), outcome).toBe(true);
        expect(outcome).not.toMatch(RAW_ID);
      }
    }
    const first = rows[0]!;
    expect(first.outcomes.some((line) => line.includes('觉醒印记'))).toBe(true);
    expect(first.outcomes.some((line) => line.includes('灵力'))).toBe(true);

    const overviewView = m9RulesOverviewView(rulesOverviewQuery(state), extensions.resolver);
    expect(overviewView.ruleCount).toBe(1);
    expect(overviewView.traitDefinitionCount).toBe(1);
    expect(overviewView.meterDefinitionCount).toBe(1);
    expect(overviewView.fireRows).toHaveLength(1);
    expect(overviewView.fireRows[0]!.label).toBe('每月修行');
    expect(overviewView.fireRows[0]!.max).toBe(24);
    expect(overviewView.activeTraitLabels).toContain('觉醒印记');
    expect(overviewView.firesThisMonth).toBeGreaterThan(0);
  });

  it('formats validateMod results through the closed mod code table', async () => {
    const { extensions } = await extensionsFixture();
    const ok = {
      ok: true,
      manifest: { nameKey: 'm9-editor-sandbox:name.label' },
      packageHash: 'ab'.repeat(32),
      contentHash: `sha256:${'cd'.repeat(32)}`,
      closure: ['m9-editor-sandbox'],
      dependencyOrder: ['m9-editor-sandbox'],
      sanitizedCount: 2,
      warnings: ['2 text value(s) were sanitized'],
    } as unknown as M9ValidateModResult;
    const lines = m9ValidationLines(ok, extensions.resolver);
    expect(lines[0]).toContain(localizeM9Text('m9.mods.validateOk').slice(0, 4));
    expect(lines.join('\n')).not.toContain('ab'.repeat(32));
    expect(lines[1]).toBe(localizeM9Text('m9.mods.sanitizedWarning', { count: 2 }));
    for (const line of lines) expect(CJK.test(line)).toBe(true);

    const failed = m9ValidationLines(
      { ok: false, code: 'MOD_RULE_INVALID', message: 'MOD_RULE_INVALID: raw detail' },
      extensions.resolver,
    );
    expect(failed[0]).toContain('MOD_RULE_INVALID');
    expect(failed[0]).not.toContain('raw detail');
    expect(CJK.test(failed[0]!)).toBe(true);
  });

  it('helpers: base64 files, timestamps and short hashes (fast-check)', async () => {
    const base64 = await m9FileToBase64({ arrayBuffer: async () => new TextEncoder().encode('m9').buffer });
    expect(base64).toBe(btoa('m9'));
    expect(m9FormatTimestamp(1_735_000_000_000)).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    fc.assert(fc.property(fc.string({ maxLength: 200 }), (hash) => {
      const short = m9ShortHash(hash);
      expect(short.length).toBeLessThanOrEqual(17);
      if (hash.length > 16) expect(short).not.toBe(hash);
    }), { numRuns: 60 });
  });
});
