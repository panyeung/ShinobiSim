import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { compareStableIds, formatSequenceId } from '../../src/simulation/core/ids';
import { createM6ContentRegistry } from '../../src/simulation/core/m6Content';
import { createM6World } from '../../src/simulation/core/m6WorldCreation';
import * as M8Types from '../../src/simulation/core/m8Types';
import type { ContentManifest, ContentPack } from '../../src/simulation/core/registry';
import * as RulesTypes from '../../src/simulation/rules/types';
import {
  M9_CONTENT_PACK_VERSION,
  M9_ENGINE_VERSION,
  M9_SCHEMA_VERSION,
} from '../../src/simulation/core/m9Types';
import { createM9ContentRegistry } from '../../src/simulation/core/m9Content';
import {
  checkM9WorldInvariants,
  createM9WorldStateSchema,
  deriveM9ControllerId,
  deriveM9WorldId,
  hashM9WorldState,
  m9RulesStateSchema as stateRulesSchema,
  m9WorldStateObjectSchema as m9StateObjectSchema,
  type M9WorldState,
} from '../../src/simulation/core/m9State';
import * as M9Types from '../../src/simulation/core/m9Types';

const M6_REGISTRY = createM6ContentRegistry();
const BASE_MANIFEST: ContentManifest = createM9ContentRegistry().manifest();
const SEED = 'm9-state-fixture';
const SCHEMA = createM9WorldStateSchema();
const MIGRATION_ID = 'a'.repeat(64);
const MIGRATED_ORIGIN = `migrated:${MIGRATION_ID}`;

const RULE_ID = 'm9-testmod:rule-test';
const TRAIT_ID = 'm9-testmod:trait-a';
const TRAIT_B_ID = 'm9-testmod:trait-b';
const METER_ID = 'm9-testmod:meter-a';
const SCENARIO_ORIGIN = 'scenario:m9-testmod/scenario-demo';

const RULE_DATA: ContentPack['definitions'][number]['data'] = {
  labelKey: 'm9.test.rule.label',
  descriptionKey: 'm9.test.rule.description',
  trigger: { kind: 'monthly' },
  appliesTo: 'living_characters',
  capabilities: ['read:frozen', 'write:traits', 'write:meters', 'emit:events'],
  conditions: [
    { kind: 'character.living' },
    { kind: 'character.meter', meterId: METER_ID, op: 'gte', value: 1 },
  ],
  needMeterId: METER_ID,
  choices: [
    {
      choiceId: 'act',
      weights: { needBP: 5_000, costBP: 5_000 },
      cost: [{ meterId: METER_ID, amount: 1 }],
      when: [{ kind: 'world.monthIndex', op: 'gte', value: 1 }],
      effects: [
        { kind: 'trait.add', traitId: TRAIT_ID },
        { kind: 'meter.add', meterId: METER_ID, delta: -1 },
      ],
    },
    { choiceId: 'defer', weights: { needBP: 3_000, costBP: 7_000 }, effects: [] },
  ],
  maxFiresPerWorld: 1_000,
};

const TEST_PACK: ContentPack = {
  id: 'm9-testmod',
  version: '1.0.0',
  definitions: [
    { id: TRAIT_ID, kind: 'm9_trait', version: '1.0.0', data: { labelKey: 'm9.test.trait.a' } },
    { id: TRAIT_B_ID, kind: 'm9_trait', version: '1.0.0', data: { labelKey: 'm9.test.trait.b' } },
    { id: METER_ID, kind: 'm9_meter', version: '1.0.0', data: { labelKey: 'm9.test.meter.a', min: 0, max: 10, initial: 3 } },
    { id: RULE_ID, kind: 'm9_rule', version: '1.0.0', data: RULE_DATA },
    {
      id: 'm9-testmod:scenario-demo',
      kind: 'm9_scenario',
      version: '1.0.0',
      data: {
        labelKey: 'm9.test.scenario.label',
        descriptionKey: 'm9.test.scenario.description',
        modIds: ['m9-testmod'],
        baseRules: 'exclude',
      },
    },
    {
      id: 'm9-testmod:scenario-orphan',
      kind: 'm9_scenario',
      version: '1.0.0',
      data: {
        labelKey: 'm9.test.scenario.orphan.label',
        descriptionKey: 'm9.test.scenario.orphan.description',
        modIds: ['m9-missing'],
        baseRules: 'exclude',
      },
    },
  ],
};
const MOD_REGISTRY = createM9ContentRegistry().withPacks(TEST_PACK);
const MOD_MANIFEST: ContentManifest = MOD_REGISTRY.manifest();

const EMPTY_SUPERNATURAL = {
  nextPactSerial: 1,
  nextBreakthroughSerial: 1,
  ruins: [],
  artifacts: [],
  creatures: [],
  pacts: [],
  realms: [],
  awakened: [],
};

function emptyRules() {
  return { traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: {} };
}

interface FixtureOptions {
  readonly origin?: M9Types.M9Origin;
  readonly monthIndex?: number;
  readonly manifest?: ContentManifest;
  readonly seed?: string;
}

function buildFixture(options: FixtureOptions = {}): M9WorldState {
  const origin = options.origin ?? 'new';
  const monthIndex = options.monthIndex ?? 0;
  const manifest = options.manifest ?? BASE_MANIFEST;
  const seed = options.seed ?? SEED;
  const m6 = createM6World({ seed, registry: M6_REGISTRY });
  const worldId = deriveM9WorldId({ contentHash: manifest.hash, seed, origin });
  const controllerId = deriveM9ControllerId(worldId, seed);
  const v8Sequence = m6.eventSequence + 1;
  const v8Marker = M8Types.m8EmittedEventSchema.parse({
    eventFormatVersion: M8Types.M8_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', v8Sequence),
    monthIndex: m6.clock.monthIndex,
    sequence: v8Sequence,
    participants: [],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'migration',
    commandExecutionId: null,
    type: 'world_upgraded',
    payload: {
      sourceWorldId: m6.worldId,
      sourceEngineVersion: '0.9.0',
      sourceSchemaVersion: 9,
      sourceArchiveFloorSequence: m6.archiveFloorSequence,
      sourceLegacyEventsUnavailable: m6.legacyEventsUnavailable,
      sourceHistoryDigest: 'e'.repeat(64),
      targetEngineVersion: M8Types.M8_ENGINE_VERSION,
      targetSchemaVersion: M8Types.M8_SCHEMA_VERSION,
      targetOrigin: 'new',
      targetContentVersion: M8Types.M8_CONTENT_PACK_VERSION,
      targetContentHash: `sha256:${'c'.repeat(64)}`,
      migrationId: 'f'.repeat(64),
    },
  });
  const v9Sequence = v8Sequence + 1;
  const migrationId = origin.startsWith('migrated:') ? origin.slice('migrated:'.length) : 'f'.repeat(64);
  const marker = M9Types.m9WorldUpgradedEventSchema.parse({
    eventFormatVersion: M9Types.M9_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', v9Sequence),
    monthIndex: m6.clock.monthIndex,
    sequence: v9Sequence,
    participants: [],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'migration',
    commandExecutionId: null,
    type: 'world_upgraded',
    payload: {
      sourceWorldId: m6.worldId,
      sourceEngineVersion: '0.10.0',
      sourceSchemaVersion: 10,
      sourceArchiveFloorSequence: m6.archiveFloorSequence,
      sourceLegacyEventsUnavailable: m6.legacyEventsUnavailable,
      sourceHistoryDigest: 'e'.repeat(64),
      targetEngineVersion: M9_ENGINE_VERSION,
      targetSchemaVersion: M9_SCHEMA_VERSION,
      targetOrigin: origin,
      targetContentVersion: M9_CONTENT_PACK_VERSION,
      targetContentHash: manifest.hash,
      migrationId,
    },
  });
  const events = [...(m6.events as unknown as unknown[]), v8Marker, marker];
  const state = {
    ...m6,
    schemaVersion: M9_SCHEMA_VERSION,
    engineVersion: M9_ENGINE_VERSION,
    clock: { ...m6.clock, monthIndex },
    tickCount: monthIndex,
    worldId,
    controllerId,
    origin,
    content: manifest,
    events,
    eventSequence: v9Sequence,
    worldUpgradedSequence: v9Sequence,
    diagnostics: { ...m6.diagnostics, eventsDropped: v9Sequence - events.length },
    currentMonthEventCount: events.filter((event) =>
      (event as unknown as { monthIndex: number }).monthIndex === monthIndex).length,
    supernatural: EMPTY_SUPERNATURAL,
    rules: emptyRules(),
  } as unknown as M9WorldState;
  return state;
}

const BASE = buildFixture();
const HISTORICAL_BASE = buildFixture({ origin: 'historical:60', monthIndex: 60 });
const MIGRATED_BASE = buildFixture({ origin: MIGRATED_ORIGIN });
const SCENARIO_BASE = buildFixture({ origin: SCENARIO_ORIGIN, monthIndex: 1, manifest: MOD_MANIFEST });

function clone(state: M9WorldState = BASE): M9WorldState {
  return structuredClone(state);
}

interface MarkerView {
  eventFormatVersion: number;
  type: string;
  sequence: number;
  monthIndex: number;
  payload: Record<string, unknown>;
  participants: unknown[];
}

function markerOf(state: M9WorldState): MarkerView {
  const marker = state.events.find((event) => event.sequence === state.worldUpgradedSequence);
  if (marker === undefined) throw new Error('fixture marker missing');
  return marker as unknown as MarkerView;
}

function firstLivingId(state: M9WorldState): string {
  const character = state.characters.find((entry) => entry.status === 'living');
  if (character === undefined) throw new Error('fixture has no living character');
  return character.characterId as string;
}

function issueText(issues: readonly unknown[], prefix = ''): string {
  const parts: string[] = [];
  for (const raw of issues) {
    const issue = raw as {
      path?: (string | number)[];
      message?: string;
      code?: string;
      errors?: unknown[][];
    };
    const path = [prefix, ...(issue.path ?? []).map(String)].filter(Boolean).join('.');
    if (issue.code === 'invalid_union' && Array.isArray(issue.errors)) {
      for (const branch of issue.errors) parts.push(issueText(branch ?? [], path));
    } else if (issue.message) {
      parts.push(`${path}: ${issue.message}`);
    }
  }
  return parts.filter(Boolean).join(' | ');
}

function issuesOf(state: unknown): string {
  const parsed = SCHEMA.safeParse(state);
  if (parsed.success) return '';
  return issueText(parsed.error.issues);
}

function expectValid(state: unknown, label: string): void {
  expect(SCHEMA.safeParse(state).success, `${label}: ${issuesOf(state)}`).toBe(true);
}

function expectInvalid(state: unknown, label: string, needle: string): string {
  const parsed = SCHEMA.safeParse(state);
  expect(parsed.success, `${label} should be rejected`).toBe(false);
  const issues = parsed.success ? '' : issueText(parsed.error.issues);
  expect(issues, `${label} reason`).toContain(needle);
  return issues;
}

interface RuleFiredOptions {
  readonly sequence?: number;
  readonly monthIndex?: number;
  readonly characterId?: string;
  readonly ruleId?: string;
  readonly choiceId?: string;
  readonly scoreBP?: number;
  readonly commandExecutionId?: string | null;
  readonly budgetClass?: string;
  readonly eventFormatVersion?: number;
}

function ruleFiredRaw(state: M9WorldState, options: RuleFiredOptions = {}): Record<string, unknown> {
  const sequence = options.sequence ?? state.eventSequence + 1;
  const characterId = options.characterId ?? firstLivingId(state);
  return {
    eventFormatVersion: options.eventFormatVersion ?? M9Types.M9_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', sequence),
    monthIndex: options.monthIndex ?? state.clock.monthIndex,
    sequence,
    participants: [{ kind: 'character', id: characterId }],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: options.budgetClass ?? 'rule_monthly',
    commandExecutionId: options.commandExecutionId === undefined ? 'cmd_advance_002' : options.commandExecutionId,
    type: 'rule_fired',
    payload: {
      ruleId: options.ruleId ?? RULE_ID,
      characterId,
      choiceId: options.choiceId ?? 'act',
      scoreBP: options.scoreBP ?? 5_000,
      tie: false,
      outcomes: { traitsAdded: [], traitsRemoved: [], meterChanges: [] },
    },
  };
}

function appendRawEvent(state: M9WorldState, raw: Record<string, unknown>): void {
  const parsed = M9Types.m9ArchiveEventSchema.parse(raw);
  const sequence = raw.sequence as number;
  (state.events as unknown[]).push(parsed);
  state.eventSequence = sequence;
  state.currentMonthEventCount = state.events.filter((event) =>
    event.monthIndex === state.clock.monthIndex).length;
}

function appendRuleFired(state: M9WorldState, options: RuleFiredOptions = {}): void {
  appendRawEvent(state, ruleFiredRaw(state, options));
}

function retaggedSelectionRaw(state: M9WorldState, options: {
  sequence?: number;
  monthIndex?: number;
  format?: number;
} = {}): Record<string, unknown> {
  const sequence = options.sequence ?? state.eventSequence + 1;
  const characterId = firstLivingId(state);
  return {
    eventFormatVersion: options.format ?? M9Types.M9_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', sequence),
    monthIndex: options.monthIndex ?? state.clock.monthIndex,
    sequence,
    participants: [{ kind: 'character', id: characterId }],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'public_command',
    commandExecutionId: 'cmd_select_001',
    type: 'historical_start_selected',
    payload: { previousCharacterId: null, nextCharacterId: characterId, prehistoryMonths: 0 },
  };
}

function retaggedRuinOpenedRaw(state: M9WorldState, options: {
  sequence?: number;
  monthIndex?: number;
  budgetClass?: string;
  commandExecutionId?: string | null;
} = {}): Record<string, unknown> {
  const sequence = options.sequence ?? state.eventSequence + 1;
  const characterId = firstLivingId(state);
  const budgetClass = options.budgetClass ?? 'public_command';
  const commandExecutionId = options.commandExecutionId === undefined
    ? (budgetClass === 'initialization' || budgetClass === 'migration' ? null : 'cmd_ruin_001')
    : options.commandExecutionId;
  return {
    eventFormatVersion: M9Types.M9_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', sequence),
    monthIndex: options.monthIndex ?? state.clock.monthIndex,
    sequence,
    participants: [
      { kind: 'character', id: characterId },
      { kind: 'province', id: 'shinobi-m3:province-p4' },
      { kind: 'ruin', id: 'ruin_000001' },
    ].sort((left, right) => compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id)),
    causalRefs: [],
    visibility: 'objective',
    budgetClass,
    commandExecutionId,
    type: 'ruin_opened',
    payload: { ruinId: 'ruin_000001', provinceId: 'shinobi-m3:province-p4', explorerCharacterId: characterId },
  };
}

interface RetagTemplate {
  readonly type: string;
  readonly budgetClass: string;
  readonly commandExecutionId: string | null;
  readonly participants: readonly { readonly kind: string; readonly id: string }[];
  readonly payload: Record<string, unknown>;
}

// Real M1–M6 pipeline events taken verbatim from the committed
// tests/fixtures/m6-portable-archive.json archive (type, budgetClass,
// commandExecutionId, participants and payload). None of them is a member of
// the 25-type M9 budget-mapping catalog, yet all are legal v9 retag events.
const RETAG_TEMPLATES = {
  activity_started: {
    type: 'activity_started',
    budgetClass: 'contract_monthly',
    commandExecutionId: 'cmd_30f7d18ce1f4',
    participants: [
      { kind: 'character', id: 'character_4dc1ad89b440' },
      { kind: 'contract', id: 'contract_8fb56ce0920b' },
      { kind: 'province', id: 'shinobi-m1:location-river-crossing' },
    ],
    payload: {
      characterId: 'character_4dc1ad89b440',
      goalId: 'goal_1506402c8b02',
      activityId: 'activity_9bdcd0934aa5',
      kind: 'travel',
      targetId: 'shinobi-m1:location-river-crossing',
    },
  },
  character_initialized: {
    type: 'character_initialized',
    budgetClass: 'initialization',
    commandExecutionId: null,
    participants: [{ kind: 'character', id: 'character_0318b080da44' }],
    payload: {
      characterId: 'character_0318b080da44',
      templateId: 'shinobi-m5:character-25',
      clanId: 'shinobi-m3:clan-s4-s6',
      officeMembershipOfficeIds: [],
      bloodlineId: null,
      professionId: 'shinobi-m5:profession-1',
    },
  },
  contract_accepted: {
    type: 'contract_accepted',
    budgetClass: 'contract_monthly',
    commandExecutionId: 'cmd_30f7d18ce1f4',
    participants: [
      { kind: 'account', id: 'account_f53a1297e445' },
      { kind: 'character', id: 'character_4dc1ad89b440' },
      { kind: 'contract', id: 'contract_8fb56ce0920b' },
      { kind: 'settlement', id: 'shinobi-m3:settlement-s5' },
    ],
    payload: {
      contractId: 'contract_8fb56ce0920b',
      recipientCharacterId: 'character_4dc1ad89b440',
      rewardAccountId: 'account_f53a1297e445',
    },
  },
  contract_created: {
    type: 'contract_created',
    budgetClass: 'public_command',
    commandExecutionId: 'command_094a34d763af',
    participants: [
      { kind: 'account', id: 'account_7cd0fa7a63dc' },
      { kind: 'account', id: 'account_96c8b5bb52b6' },
      { kind: 'character', id: 'character_19236fb5f17f' },
      { kind: 'contract', id: 'contract_8fb56ce0920b' },
      { kind: 'office', id: 'shinobi-m3:office-authority-s2' },
      { kind: 'province', id: 'shinobi-m1:location-river-crossing' },
      { kind: 'settlement', id: 'shinobi-m3:settlement-s2' },
    ],
    payload: {
      contractId: 'contract_8fb56ce0920b',
      issuerCharacterId: 'character_19236fb5f17f',
      issuerOfficeId: 'shinobi-m3:office-authority-s2',
      issuerAccountId: 'account_96c8b5bb52b6',
      escrowAccountId: 'account_7cd0fa7a63dc',
      objective: { kind: 'reach_province', targetProvinceId: 'shinobi-m1:location-river-crossing' },
      deadlineMonthIndex: 12,
      rewardResourceId: 'shinobi-m3:resource-currency',
      rewardQuantity: 1,
    },
  },
  goal_selected: {
    type: 'goal_selected',
    budgetClass: 'inherited_pipeline',
    commandExecutionId: 'cmd_30f7d18ce1f4',
    participants: [{ kind: 'character', id: 'character_0318b080da44' }],
    payload: {
      characterId: 'character_0318b080da44',
      goalId: 'goal_0d0789bd156f',
      score: 4230,
      reasonCodes: [],
    },
  },
  institution_founded: {
    type: 'institution_founded',
    budgetClass: 'institution_monthly',
    commandExecutionId: 'cmd_30f7d18ce1f4',
    participants: [
      { kind: 'character', id: 'character_ef2e296c43c0' },
      { kind: 'institution', id: 'institution_000001' },
      { kind: 'settlement', id: 'shinobi-m3:settlement-s6' },
    ],
    payload: {
      institutionId: 'institution_000001',
      blueprintId: 'shinobi-m6:blueprint-academy',
      settlementId: 'shinobi-m3:settlement-s6',
      founderCharacterId: 'character_ef2e296c43c0',
      trigger: 'emergence',
      cost: { food: 8, materials: 4 },
    },
  },
  institution_role_changed: {
    type: 'institution_role_changed',
    budgetClass: 'institution_monthly',
    commandExecutionId: 'cmd_30f7d18ce1f4',
    participants: [
      { kind: 'character', id: 'character_29502110febd' },
      { kind: 'institution', id: 'institution_000001' },
    ],
    payload: {
      institutionId: 'institution_000001',
      slotId: 'scholar-1',
      previousHolderId: null,
      holderId: 'character_29502110febd',
      reason: 'assigned',
    },
  },
  knowledge_invented: {
    type: 'knowledge_invented',
    budgetClass: 'initialization',
    commandExecutionId: null,
    participants: [
      { kind: 'character', id: 'character_0c827005149d' },
      { kind: 'character', id: 'character_19236fb5f17f' },
      { kind: 'knowledge', id: 'shinobi-m6:knowledge-01' },
    ],
    payload: {
      knowledgeId: 'shinobi-m6:knowledge-01',
      origin: 'initial',
      inventorId: null,
      projectId: null,
      carrierIds: ['character_0c827005149d', 'character_19236fb5f17f'],
    },
  },
  month_advanced: {
    type: 'month_advanced',
    budgetClass: 'inherited_pipeline',
    commandExecutionId: 'cmd_30f7d18ce1f4',
    participants: [],
    payload: { year: 1, month: 2, pulse: 8685 },
  },
  nation_formed: {
    type: 'nation_formed',
    budgetClass: 'initialization',
    commandExecutionId: null,
    participants: [
      { kind: 'clan', id: 'shinobi-m3:clan-s1-s3' },
      { kind: 'nation', id: 'nation_000001' },
      { kind: 'settlement', id: 'shinobi-m3:settlement-s1' },
      { kind: 'settlement', id: 'shinobi-m3:settlement-s2' },
      { kind: 'settlement', id: 'shinobi-m3:settlement-s3' },
    ],
    payload: {
      nationId: 'nation_000001',
      capitalSettlementId: 'shinobi-m3:settlement-s1',
      rulingClanId: 'shinobi-m3:clan-s1-s3',
      memberSettlementIds: [
        'shinobi-m3:settlement-s1',
        'shinobi-m3:settlement-s2',
        'shinobi-m3:settlement-s3',
      ],
      reason: 'initial',
    },
  },
  settlement_month_settled: {
    type: 'settlement_month_settled',
    budgetClass: 'economy_monthly',
    commandExecutionId: 'cmd_30f7d18ce1f4',
    participants: [
      { kind: 'account', id: 'account_09ffa1f1f3b7' },
      { kind: 'account', id: 'account_5d7bfa36cd4b' },
      { kind: 'account', id: 'account_cff39028771f' },
      { kind: 'settlement', id: 'shinobi-m3:settlement-s1' },
    ],
    payload: {
      settlementId: 'shinobi-m3:settlement-s1',
      resources: [
        { resourceId: 'shinobi-m3:resource-currency', produced: 0, requested: 0, consumed: 0, shortfall: 0, balanceAfter: 24 },
        { resourceId: 'shinobi-m3:resource-food', produced: 14, requested: 7, consumed: 7, shortfall: 0, balanceAfter: 49 },
        { resourceId: 'shinobi-m3:resource-materials', produced: 1, requested: 2, consumed: 2, shortfall: 0, balanceAfter: 5 },
      ],
    },
  },
} satisfies Record<string, RetagTemplate>;

type RetagType = keyof typeof RETAG_TEMPLATES;
const NON_CATALOG_RETAG_TYPES = Object.keys(RETAG_TEMPLATES) as RetagType[];

function retagEventRaw(
  template: RetagTemplate,
  sequence: number,
  monthIndex: number,
  overrides: {
    readonly type?: string;
    readonly budgetClass?: string;
    readonly commandExecutionId?: string | null;
    readonly payload?: Record<string, unknown>;
  } = {},
): Record<string, unknown> {
  return {
    eventFormatVersion: M9Types.M9_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', sequence),
    monthIndex,
    sequence,
    participants: structuredClone(template.participants),
    causalRefs: [],
    visibility: 'objective',
    budgetClass: overrides.budgetClass ?? template.budgetClass,
    commandExecutionId: overrides.commandExecutionId === undefined
      ? template.commandExecutionId
      : overrides.commandExecutionId,
    type: overrides.type ?? template.type,
    payload: structuredClone(overrides.payload ?? template.payload),
  };
}

function withRetaggedEvent(
  state: M9WorldState,
  raw: Record<string, unknown>,
  options: { readonly parseArchive?: boolean } = {},
): M9WorldState {
  const next = clone(state);
  const monthIndex = raw.monthIndex as number;
  const sequence = raw.sequence as number;
  next.clock.monthIndex = monthIndex;
  next.tickCount = monthIndex;
  const event = options.parseArchive === false ? raw : M9Types.m9ArchiveEventSchema.parse(raw);
  (next.events as unknown[]).push(event);
  next.eventSequence = sequence;
  next.currentMonthEventCount = 1;
  next.currentMonthBirthCount = 0;
  const commandExecutionId = raw.commandExecutionId;
  const commandIds = typeof commandExecutionId === 'string' ? [commandExecutionId] : [];
  next.currentMonthCommandExecutionIds = commandIds as unknown as M9WorldState['currentMonthCommandExecutionIds'];
  return next;
}

describe('M9 world state fixture, hashing and identity (I-29)', () => {
  it('accepts fresh, historical, migrated and scenario fixtures and hashes deterministically', () => {
    expect(RulesTypes.m9RuleDefinitionSchema.safeParse(RULE_DATA).success).toBe(true);
    expectValid(BASE, 'BASE');
    expectValid(HISTORICAL_BASE, 'HISTORICAL_BASE');
    expectValid(MIGRATED_BASE, 'MIGRATED_BASE');
    expectValid(SCENARIO_BASE, 'SCENARIO_BASE');
    expect(checkM9WorldInvariants(BASE)).toEqual([]);
    expect(checkM9WorldInvariants(clone())).toEqual([]);
    expect(hashM9WorldState(BASE)).toMatch(/^sha256:[0-9a-f]{64}$/u);
    expect(hashM9WorldState(clone())).toBe(hashM9WorldState(BASE));
    expect(M9Types.M9_ENGINE_VERSION).toBe('0.11.0');
    expect(M9Types.M9_SCHEMA_VERSION).toBe(11);
    expect(m9StateObjectSchema).toBe(M9Types.m9WorldStateObjectSchema);
    expect(stateRulesSchema).toBe(M9Types.m9RulesStateSchema);
  });

  it('I-29 derives world and controller IDs from the M9 formula and origin', () => {
    for (const origin of [
      'new', 'historical:60', 'historical:120', 'historical:180', 'historical:240', MIGRATED_ORIGIN,
    ] as const) {
      const worldId = deriveM9WorldId({ contentHash: BASE_MANIFEST.hash, seed: SEED, origin });
      expect(worldId).toMatch(/^world_[0-9a-f]{12}$/u);
      if (origin !== 'new') {
        expect(worldId).not.toBe(deriveM9WorldId({ contentHash: BASE_MANIFEST.hash, seed: SEED, origin: 'new' }));
      }
      expect(deriveM9WorldId({ contentHash: BASE_MANIFEST.hash, seed: SEED, origin })).toBe(worldId);
      const controllerId = deriveM9ControllerId(worldId, SEED);
      expect(controllerId).toMatch(/^[a-z][a-z0-9]*_[a-z0-9]{3,32}$/u);
    }
    expect(HISTORICAL_BASE.worldId).not.toBe(BASE.worldId);
    expect(HISTORICAL_BASE.worldId).toBe(deriveM9WorldId({
      contentHash: BASE_MANIFEST.hash, seed: SEED, origin: 'historical:60',
    }));
    expect(SCENARIO_BASE.worldId).toBe(deriveM9WorldId({
      contentHash: MOD_MANIFEST.hash, seed: SEED, origin: SCENARIO_ORIGIN,
    }));
  });

  it('I-29 rejects tampered identity, bad versions, bad origins and impossible historical months', () => {
    const badWorld = clone();
    badWorld.worldId = 'world_000000000000' as never;
    expectInvalid(badWorld, 'tampered worldId', '[I-29]');

    const badController = clone();
    badController.controllerId = 'player_000000000000' as never;
    expectInvalid(badController, 'tampered controllerId', '[I-29]');

    const badSchema = clone() as unknown as Record<string, unknown>;
    badSchema.schemaVersion = 10;
    expectInvalid(badSchema, 'schemaVersion 10', '[I-29]');

    const badEngine = clone() as unknown as Record<string, unknown>;
    badEngine.engineVersion = '0.10.0';
    expectInvalid(badEngine, 'engineVersion 0.10.0', '[I-29]');

    const badOrigin = clone() as unknown as Record<string, unknown>;
    badOrigin.origin = 'historical:30';
    expectInvalid(badOrigin, 'origin historical:30', '[I-29]');

    const futureMonth = buildFixture({ origin: 'historical:120', monthIndex: 60 });
    expectInvalid(futureMonth, 'historical:120 at month 60', '[I-29]');
    expectValid(buildFixture({ origin: 'historical:120', monthIndex: 120 }), 'historical:120 at month 120');
  });

  it('I-29 ties scenario origins to the pinned content scenario definitions', () => {
    const missingDefinition = buildFixture({ origin: SCENARIO_ORIGIN, monthIndex: 1, manifest: BASE_MANIFEST });
    expectInvalid(missingDefinition, 'scenario missing from pinned content', '[I-29]');

    const orphan = buildFixture({ origin: 'scenario:m9-testmod/scenario-orphan', monthIndex: 1, manifest: MOD_MANIFEST });
    expectInvalid(orphan, 'scenario modIds mismatch', '[I-29]');

    const standardWithMods = buildFixture({ origin: 'new', manifest: MOD_MANIFEST });
    expectInvalid(standardWithMods, 'standard origin pinning mod packs', '[I-29]');

    const migratedWithMods = buildFixture({ origin: MIGRATED_ORIGIN, manifest: MOD_MANIFEST });
    expectInvalid(migratedWithMods, 'migrated origin pinning mod packs', '[I-29]');
  });

  it('I-29 holds across generated origin and month inputs (property)', () => {
    const origins = [
      'new', 'historical:60', 'historical:120', 'historical:180', 'historical:240',
      MIGRATED_ORIGIN, SCENARIO_ORIGIN, 'historical:30', 'scenario:m9-testmod/scenario-missing',
    ] as const;
    fc.assert(fc.property(
      fc.constantFrom(...origins),
      fc.integer({ min: 0, max: 240 }),
      (origin, monthIndex) => {
        if (!M9Types.m9OriginSchema.safeParse(origin).success) {
          const invalidOrigin = clone() as unknown as Record<string, unknown>;
          invalidOrigin.origin = origin;
          expect(SCHEMA.safeParse(invalidOrigin).success, origin).toBe(false);
          expect(issuesOf(invalidOrigin), origin).toContain('[I-29]');
          return;
        }
        const manifest = origin.startsWith('scenario:') ? MOD_MANIFEST : BASE_MANIFEST;
        const state = buildFixture({ origin, monthIndex, manifest });
        const startMonth = origin.startsWith('historical:') ? Number(origin.slice('historical:'.length)) : 0;
        const scenarioOk = origin.startsWith('scenario:') ? origin === SCENARIO_ORIGIN : true;
        const expected = scenarioOk && monthIndex >= startMonth;
        const parsed = SCHEMA.safeParse(state);
        expect(parsed.success, `${origin}@${monthIndex}`).toBe(expected);
        if (!expected) expect(issuesOf(state)).toContain('[I-29]');
      },
    ), { numRuns: 40 });
  });
});

describe('M9 format-9 boundary and v9 world_upgraded marker (I-30)', () => {
  it('I-30 accepts the single fixture marker and rejects duplicates, wrong-side events and bad payloads', () => {
    expectValid(BASE, 'BASE marker');

    const twoMarkers = clone();
    const firstMarker = markerOf(twoMarkers);
    const secondSequence = twoMarkers.eventSequence + 1;
    const second = M9Types.m9WorldUpgradedEventSchema.parse({
      ...(firstMarker as unknown as Record<string, unknown>),
      id: formatSequenceId('evt', secondSequence),
      sequence: secondSequence,
    });
    (twoMarkers.events as unknown[]).push(second);
    twoMarkers.eventSequence = secondSequence;
    twoMarkers.currentMonthEventCount = twoMarkers.events.filter((event) =>
      event.monthIndex === twoMarkers.clock.monthIndex).length;
    expectInvalid(twoMarkers, 'two v9 markers', '[I-30]');

    const lateV8 = clone();
    appendRawEvent(lateV8, {
      ...retaggedSelectionRaw(lateV8),
      eventFormatVersion: M8Types.M8_EVENT_FORMAT_VERSION,
    });
    expectInvalid(lateV8, 'format-8 event after v9 marker', '[I-30]');

    const earlyV9 = clone();
    const early = retaggedSelectionRaw(earlyV9, { sequence: 1 });
    (earlyV9.events as unknown[]).unshift(M9Types.m9ArchiveEventSchema.parse({
      ...early,
      id: formatSequenceId('evt', 1),
      sequence: 1,
    }));
    expectInvalid(earlyV9, 'v9 event before marker', '[I-30]');

    const wrongOrigin = clone();
    markerOf(wrongOrigin).payload.targetOrigin = 'historical:60';
    expectInvalid(wrongOrigin, 'marker targetOrigin', '[I-30]');

    const wrongHash = clone();
    markerOf(wrongHash).payload.targetContentHash = `sha256:${'d'.repeat(64)}`;
    expectInvalid(wrongHash, 'marker targetContentHash', '[I-30]');

    const wrongVersion = clone();
    markerOf(wrongVersion).payload.targetContentVersion = 'shinobi-m8@1.0.0';
    expectInvalid(wrongVersion, 'marker targetContentVersion', '[I-30]');

    const wrongSource = clone();
    markerOf(wrongSource).payload.sourceEngineVersion = '0.9.0';
    expectInvalid(wrongSource, 'marker source engine', '[I-30]');

    const wrongSequence = clone();
    wrongSequence.worldUpgradedSequence = wrongSequence.worldUpgradedSequence - 1;
    expectInvalid(wrongSequence, 'marker sequence points to another event', '[I-30]');
  });

  it('I-30 accepts only the pinned marker content version under generated payloads (property)', () => {
    fc.assert(fc.property(
      fc.string({ minLength: 0, maxLength: 60 }),
      (version) => {
        const candidate = clone();
        markerOf(candidate).payload.targetContentVersion = version;
        const success = SCHEMA.safeParse(candidate).success;
        expect(success).toBe(version === M9Types.M9_CONTENT_PACK_VERSION);
        if (!success) expect(issuesOf(candidate)).toContain('[I-30]');
      },
    ), { numRuns: 40 });
  });

  it('I-30 accepts only format-9 events after the marker under generated formats (property)', () => {
    fc.assert(fc.property(
      fc.constantFrom(1, 2, 5, 7, 8, 9, 10),
      (format) => {
        const state = clone();
        const raw = retaggedSelectionRaw(state, { format });
        (state.events as unknown[]).push(raw);
        state.eventSequence += 1;
        state.currentMonthEventCount = state.events.filter((event) =>
          event.monthIndex === state.clock.monthIndex).length;
        const success = SCHEMA.safeParse(state).success;
        expect(success, `format ${format}`).toBe(format === M9Types.M9_EVENT_FORMAT_VERSION);
        if (!success) expect(issuesOf(state)).toContain('[I-30]');
      },
    ), { numRuns: 30 });
  });

  it('I-30 validates rule_fired content references and rejects non-format-9 rule_fired', () => {
    expectValid(SCENARIO_BASE, 'SCENARIO_BASE before fires');
    const withFire = clone(SCENARIO_BASE);
    appendRuleFired(withFire);
    withFire.rules.ruleFireCounts[RULE_ID] = 1;
    expectValid(withFire, 'valid rule_fired');

    const unknownRule = clone(SCENARIO_BASE);
    appendRuleFired(unknownRule, { ruleId: 'm9-testmod:rule-missing' });
    unknownRule.rules.ruleFireCounts[RULE_ID] = 1;
    expectInvalid(unknownRule, 'rule_fired unknown ruleId', '[I-30]');

    const unknownCharacter = clone(SCENARIO_BASE);
    appendRuleFired(unknownCharacter, { characterId: 'character_zzzz' });
    unknownCharacter.rules.ruleFireCounts[RULE_ID] = 1;
    expectInvalid(unknownCharacter, 'rule_fired unknown characterId', '[I-30]');

    const unknownChoice = clone(SCENARIO_BASE);
    appendRuleFired(unknownChoice, { choiceId: 'missing' });
    unknownChoice.rules.ruleFireCounts[RULE_ID] = 1;
    expectInvalid(unknownChoice, 'rule_fired unknown choiceId', '[I-30]');

    const noRulesPinned = clone(BASE);
    noRulesPinned.clock.monthIndex = 1;
    noRulesPinned.tickCount = 1;
    noRulesPinned.currentMonthEventCount = 0;
    appendRuleFired(noRulesPinned);
    expectInvalid(noRulesPinned, 'rule_fired with no active rule definitions', '[I-30]');

    const v8RuleFired = clone(SCENARIO_BASE);
    (v8RuleFired.events as unknown[]).push(ruleFiredRaw(v8RuleFired, {
      eventFormatVersion: M8Types.M8_EVENT_FORMAT_VERSION,
    }));
    v8RuleFired.eventSequence += 1;
    v8RuleFired.currentMonthEventCount = 1;
    v8RuleFired.rules.ruleFireCounts[RULE_ID] = 1;
    expectInvalid(v8RuleFired, 'format-8 rule_fired', '[I-30]');
  });
});

describe('M9 rules slice shape (I-31)', () => {
  it('I-31 accepts a populated rules slice and rejects unknown state keys, bad traits, meters and counts', () => {
    const populated = clone(SCENARIO_BASE);
    const characterId = firstLivingId(populated);
    populated.rules.traitIdsByCharacterId[characterId] = [TRAIT_ID];
    populated.rules.metersByCharacterId[characterId] = { [METER_ID]: 2 };
    populated.rules.ruleFireCounts[RULE_ID] = 1;
    appendRuleFired(populated);
    expectValid(populated, 'populated rules slice');

    for (const forbiddenKey of ['mods', 'branchId', 'legends', 'snapshot', 'snapshots', 'm9', 'modClosure']) {
      const state = { ...clone(), [forbiddenKey]: null };
      expectInvalid(state, `extra key ${forbiddenKey}`, '[I-31]');
    }

    const unsortedTraits = clone(SCENARIO_BASE);
    unsortedTraits.rules.traitIdsByCharacterId[characterId] = [TRAIT_B_ID, TRAIT_ID];
    expectInvalid(unsortedTraits, 'unsorted trait ids', '[I-31]');

    const duplicateTraits = clone(SCENARIO_BASE);
    duplicateTraits.rules.traitIdsByCharacterId[characterId] = [TRAIT_ID, TRAIT_ID];
    expectInvalid(duplicateTraits, 'duplicate trait ids', '[I-31]');

    const emptyTraits = clone(SCENARIO_BASE);
    emptyTraits.rules.traitIdsByCharacterId[characterId] = [];
    expectInvalid(emptyTraits, 'empty trait list', '[I-31]');

    const undeclaredTrait = clone(SCENARIO_BASE);
    undeclaredTrait.rules.traitIdsByCharacterId[characterId] = ['m9-testmod:trait-missing'];
    expectInvalid(undeclaredTrait, 'undeclared trait id', '[I-31]');

    const unknownCharacterKey = clone(SCENARIO_BASE);
    unknownCharacterKey.rules.traitIdsByCharacterId.character_zzzz = [TRAIT_ID];
    expectInvalid(unknownCharacterKey, 'unknown character key', '[I-31]');

    const meterTooHigh = clone(SCENARIO_BASE);
    meterTooHigh.rules.metersByCharacterId[characterId] = { [METER_ID]: 1_001 };
    expectInvalid(meterTooHigh, 'meter value 1001', '[I-31]');

    const meterOverDefinition = clone(SCENARIO_BASE);
    meterOverDefinition.rules.metersByCharacterId[characterId] = { [METER_ID]: 11 };
    expectInvalid(meterOverDefinition, 'meter above definition max', '[I-31]');

    const meterNegative = clone(SCENARIO_BASE);
    meterNegative.rules.metersByCharacterId[characterId] = { [METER_ID]: -1 };
    expectInvalid(meterNegative, 'meter below definition min', '[I-31]');

    const unknownMeter = clone(SCENARIO_BASE);
    unknownMeter.rules.metersByCharacterId[characterId] = { 'm9-testmod:meter-missing': 1 };
    expectInvalid(unknownMeter, 'undeclared meter id', '[I-31]');

    const firesOverMax = clone(SCENARIO_BASE);
    firesOverMax.rules.ruleFireCounts[RULE_ID] = 1_001;
    expectInvalid(firesOverMax, 'ruleFireCounts over maxFiresPerWorld', '[I-31]');

    const undeclaredRule = clone(SCENARIO_BASE);
    undeclaredRule.rules.ruleFireCounts['m9-testmod:rule-missing'] = 0;
    expectInvalid(undeclaredRule, 'undeclared rule id', '[I-31]');
  });

  it('I-31 accepts generated trait/meter/count combinations iff every bound holds (property)', () => {
    const characterId = firstLivingId(SCENARIO_BASE);
    const traitVariants: Array<{ values: string[]; ok: boolean }> = [
      { values: [TRAIT_ID], ok: true },
      { values: [TRAIT_ID, TRAIT_B_ID], ok: true },
      { values: [TRAIT_B_ID, TRAIT_ID], ok: false },
      { values: [TRAIT_ID, TRAIT_ID], ok: false },
      { values: [], ok: false },
      { values: ['m9-testmod:trait-missing'], ok: false },
    ];
    const meterValues: Array<{ value: number; ok: boolean }> = [
      { value: 0, ok: true }, { value: 2, ok: true }, { value: 10, ok: true },
      { value: 11, ok: false }, { value: -1, ok: false }, { value: 1_001, ok: false },
    ];
    fc.assert(fc.property(
      fc.constantFrom(...traitVariants),
      fc.constantFrom(...meterValues),
      (traits, meter) => {
        const state = clone(SCENARIO_BASE);
        state.rules.traitIdsByCharacterId[characterId] = traits.values;
        state.rules.metersByCharacterId[characterId] = { [METER_ID]: meter.value };
        const expected = traits.ok && meter.ok;
        const parsed = SCHEMA.safeParse(state);
        expect(parsed.success, JSON.stringify({ traits, meter })).toBe(expected);
        if (!expected) expect(issuesOf(state)).toContain('[I-31]');
      },
    ), { numRuns: 60 });
  });
});

describe('M9 rule execution invariants (I-32)', () => {
  it('I-32 rejects the 33rd monthly rule_fired, misclassified rule_fired and count mismatches', () => {
    const thirtyTwo = clone(SCENARIO_BASE);
    for (let index = 0; index < 32; index += 1) appendRuleFired(thirtyTwo);
    thirtyTwo.rules.ruleFireCounts[RULE_ID] = 32;
    expectValid(thirtyTwo, '32 fires in one month');

    const thirtyThree = clone(thirtyTwo);
    appendRuleFired(thirtyThree);
    thirtyThree.rules.ruleFireCounts[RULE_ID] = 33;
    expectInvalid(thirtyThree, '33 fires in one month', '[I-32]');

    const publicClass = M9Types.ruleFiredEventSchema.safeParse({
      ...ruleFiredRaw(SCENARIO_BASE),
      budgetClass: 'public_command',
    });
    expect(publicClass.success).toBe(false);
    expect(issueText(publicClass.success ? [] : publicClass.error.issues)).toContain('[I-32]');

    const mismatch = clone(SCENARIO_BASE);
    appendRuleFired(mismatch);
    mismatch.rules.ruleFireCounts[RULE_ID] = 2;
    expectInvalid(mismatch, 'ruleFireCounts above retained fire count', '[I-32]');

    const missingCount = clone(SCENARIO_BASE);
    appendRuleFired(missingCount);
    expectInvalid(missingCount, 'ruleFireCounts missing a fire', '[I-32]');

    const outOfBoundsMeter = clone(SCENARIO_BASE);
    appendRuleFired(outOfBoundsMeter);
    outOfBoundsMeter.rules.ruleFireCounts[RULE_ID] = 1;
    outOfBoundsMeter.rules.metersByCharacterId[firstLivingId(outOfBoundsMeter)] = { [METER_ID]: 11 };
    expectInvalid(outOfBoundsMeter, 'meter out of bounds after a rule fire', '[I-31]');
  });

  it('I-32 holds across generated fire counts and counters (property)', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 33 }),
      fc.integer({ min: 0, max: 35 }),
      (fireCount, recordedCount) => {
        const state = clone(SCENARIO_BASE);
        for (let index = 0; index < fireCount; index += 1) appendRuleFired(state);
        state.rules.ruleFireCounts[RULE_ID] = recordedCount;
        const expected = fireCount <= 32 && recordedCount === fireCount;
        const parsed = SCHEMA.safeParse(state);
        expect(parsed.success, `fires=${fireCount} recorded=${recordedCount}`).toBe(expected);
        if (!expected) expect(issuesOf(state)).toContain('[I-32]');
      },
    ), { numRuns: 60 });
  });
});

describe('M9 budget catalog and month counters (I-33)', () => {
  it('I-33 rejects month-0 over-envelope counts, month-0 monthly classes and wrong class mappings', () => {
    const overEnvelope = clone();
    overEnvelope.currentMonthEventCount = 853;
    expectInvalid(overEnvelope, 'month-0 count 853', '[I-33]');

    const wrongClassMapping = clone();
    wrongClassMapping.clock.monthIndex = 1;
    wrongClassMapping.tickCount = 1;
    const wrongClassRaw = retaggedRuinOpenedRaw(wrongClassMapping, {
      monthIndex: 1,
      budgetClass: 'initialization',
      commandExecutionId: null,
    });
    (wrongClassMapping.events as unknown[]).push(wrongClassRaw);
    wrongClassMapping.eventSequence += 1;
    wrongClassMapping.currentMonthEventCount = 1;
    expectInvalid(wrongClassMapping, 'ruin_opened with initialization class', '[I-33]');

    const unknownClass = M9Types.m9ArchiveEventSchema.safeParse({
      ...retaggedRuinOpenedRaw(BASE),
      budgetClass: 'm9_monthly',
    });
    expect(unknownClass.success).toBe(false);

    const fireInMonthZero = clone(SCENARIO_BASE);
    fireInMonthZero.clock.monthIndex = 0;
    fireInMonthZero.tickCount = 0;
    for (const event of fireInMonthZero.events as { monthIndex?: number }[]) {
      if (event.monthIndex === 1) event.monthIndex = 0;
    }
    appendRuleFired(fireInMonthZero, { monthIndex: 0 });
    fireInMonthZero.rules.ruleFireCounts[RULE_ID] = 1;
    expectInvalid(fireInMonthZero, 'rule_fired in month 0', '[I-33]');

    const monthZeroCount = clone();
    monthZeroCount.currentMonthEventCount = 0;
    expectInvalid(monthZeroCount, 'currentMonthEventCount mismatch', '[I-33]');
  });

  it('I-33 rejects every month-0 count except the retained count within the 852 envelope (property)', () => {
    const retained = BASE.events.filter((event) => event.monthIndex === 0).length;
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 900 }),
      (count) => {
        const state = clone();
        state.currentMonthEventCount = count;
        const expected = count === retained && count <= 852;
        const parsed = SCHEMA.safeParse(state);
        expect(parsed.success, `count=${count}`).toBe(expected);
        if (!expected) expect(issuesOf(state)).toContain('[I-33]');
      },
    ), { numRuns: 60 });
  });

  it('I-33 accepts a v9 event only with a class assigned to its type (property)', () => {
    const classes = [...M9Types.M9_EVENT_BUDGET_CLASSES, 'm9_monthly', 'bogus'] as const;
    fc.assert(fc.property(
      fc.constantFrom(...classes),
      (budgetClass) => {
        const state = clone(BASE);
        state.clock.monthIndex = 1;
        state.tickCount = 1;
        state.currentMonthEventCount = 0;
        const raw = retaggedRuinOpenedRaw(state, {
          monthIndex: 1,
          budgetClass,
          commandExecutionId: budgetClass === 'initialization' || budgetClass === 'migration' ? null : 'cmd_rule_001',
        });
        (state.events as unknown[]).push(raw);
        state.eventSequence += 1;
        state.currentMonthEventCount = 1;
        const expected = budgetClass === 'public_command';
        const parsed = SCHEMA.safeParse(state);
        expect(parsed.success, String(budgetClass)).toBe(expected);
        if (!expected) expect(issuesOf(state)).toContain('[I-33]');
      },
    ), { numRuns: 40 });
  });

  it('pins the 25-entry budget catalog order, budget classes and per-type mapping verbatim', () => {
    const expectedTypes = [
      'ruin_discovered', 'ruin_opened', 'ruin_explored', 'ruin_collapsed',
      'artifact_recorded', 'artifact_moved', 'artifact_destroyed',
      'creature_sighted', 'creature_goal_changed', 'creature_encounter_resolved', 'creature_died',
      'pact_formed', 'pact_tithe_shortfall', 'pact_breached', 'pact_ended',
      'realm_gate_opened', 'realm_entered', 'realm_trial_resolved', 'realm_trapped', 'realm_exited',
      'breakthrough_achieved', 'breakthrough_weakened', 'breakthrough_ended',
      'historical_start_selected', 'rule_fired',
    ] as const;
    const expectedClasses = [
      'initialization', 'migration', 'inherited_pipeline', 'economy_monthly', 'contract_monthly',
      'politics_monthly', 'public_command', 'combat', 'captivity', 'health_monthly',
      'clan_leadership', 'sandbox', 'player_action', 'institution_monthly', 'village_monthly',
      'knowledge_monthly', 'nation_monthly', 'war_monthly', 'ruin_monthly', 'artifact_monthly',
      'creature_monthly', 'pact_monthly', 'realm_monthly', 'breakthrough_monthly', 'rule_monthly',
    ] as const;
    const expectedMapping: Readonly<Record<string, readonly string[]>> = {
      ruin_discovered: ['initialization', 'migration'],
      ruin_opened: ['public_command'],
      ruin_explored: ['public_command'],
      ruin_collapsed: ['ruin_monthly'],
      artifact_recorded: ['initialization', 'migration', 'public_command', 'realm_monthly'],
      artifact_moved: ['public_command', 'artifact_monthly'],
      artifact_destroyed: ['artifact_monthly'],
      creature_sighted: ['initialization', 'migration'],
      creature_goal_changed: ['creature_monthly'],
      creature_encounter_resolved: ['creature_monthly', 'public_command'],
      creature_died: ['public_command'],
      pact_formed: ['public_command', 'pact_monthly'],
      pact_tithe_shortfall: ['pact_monthly'],
      pact_breached: ['public_command', 'pact_monthly'],
      pact_ended: ['public_command', 'pact_monthly'],
      realm_gate_opened: ['public_command'],
      realm_entered: ['public_command'],
      realm_trial_resolved: ['realm_monthly'],
      realm_trapped: ['realm_monthly'],
      realm_exited: ['public_command', 'realm_monthly'],
      breakthrough_achieved: ['breakthrough_monthly'],
      breakthrough_weakened: ['breakthrough_monthly'],
      breakthrough_ended: ['breakthrough_monthly'],
      historical_start_selected: ['public_command'],
      rule_fired: ['rule_monthly'],
    };
    expect([...M9Types.M9_EVENT_TYPES]).toEqual([...expectedTypes]);
    expect([...M9Types.M9_EVENT_BUDGET_CLASSES]).toEqual([...expectedClasses]);
    expect(Object.keys(M9Types.M9_EVENT_BUDGET_CLASSES_BY_TYPE)).toEqual([...expectedTypes]);
    expect(Object.keys(expectedMapping)).toEqual([...expectedTypes]);
    for (const type of expectedTypes) {
      expect(M9Types.M9_EVENT_BUDGET_CLASSES_BY_TYPE[type], type).toEqual(expectedMapping[type]);
    }
  });
});

describe('M9 v9 retag events outside the 25-type budget catalog (I-30, C1 erratum t_1e2b3f57)', () => {
  it('I-30 accepts a valid v9 month_advanced inside a complete schema-11 world (fixed regression)', () => {
    const raw = retagEventRaw(RETAG_TEMPLATES.month_advanced, BASE.eventSequence + 1, 1);
    expect(M9Types.m9EmittedEventSchema.safeParse(raw).success, 'month_advanced emitted').toBe(true);
    const world = withRetaggedEvent(clone(), raw);
    expectValid(world, 'retagged month_advanced');
    expect(checkM9WorldInvariants(world)).toEqual([]);
  });

  it('I-30 accepts every non-catalog legacy pipeline event type as a valid v9 retag (fixed regression)', () => {
    expect(NON_CATALOG_RETAG_TYPES).toHaveLength(11);
    for (const type of NON_CATALOG_RETAG_TYPES) {
      expect(M9Types.M9_EVENT_TYPES as readonly string[], type).not.toContain(type);
      const template = RETAG_TEMPLATES[type];
      const raw = retagEventRaw(template, BASE.eventSequence + 1, 1);
      expect(M9Types.m9EmittedEventSchema.safeParse(raw).success, `${type} emitted`).toBe(true);
      expect(M9Types.m9ArchiveEventSchema.safeParse(raw).success, `${type} archive`).toBe(true);
      const world = withRetaggedEvent(clone(), raw);
      expectValid(world, `retagged ${type}`);
      expect(checkM9WorldInvariants(world), type).toEqual([]);
    }
  });

  it('I-30 accepts generated valid v9 retag worlds across seeds, types and legal fields (property)', () => {
    expect(NON_CATALOG_RETAG_TYPES).toHaveLength(11);
    for (const type of NON_CATALOG_RETAG_TYPES) {
      expect(M9Types.M9_EVENT_TYPES as readonly string[], type).not.toContain(type);
    }
    fc.assert(fc.property(
      fc.record({
        seed: fc.stringMatching(/^[a-z0-9-]{1,24}$/u),
        monthIndex: fc.integer({ min: 1, max: 6 }),
        type: fc.constantFrom(...NON_CATALOG_RETAG_TYPES),
        monthAdvancedPulse: fc.integer({ min: 0, max: 9999 }),
        goalScore: fc.integer({ min: 0, max: 10_000 }),
        goalReasonSet: fc.constantFrom('none', 'progress', 'urgency'),
        activityKind: fc.constantFrom<'train' | 'travel'>('train', 'travel'),
      }),
      ({ seed, monthIndex, type, monthAdvancedPulse, goalScore, goalReasonSet, activityKind }) => {
        const template = RETAG_TEMPLATES[type];
        let payload: Record<string, unknown> = template.payload;
        if (type === 'month_advanced') {
          payload = {
            ...template.payload,
            year: 1 + Math.floor((monthIndex - 1) / 12),
            month: (monthIndex % 12) + 1,
            pulse: monthAdvancedPulse,
          };
        } else if (type === 'goal_selected') {
          const reasonCodes = goalReasonSet === 'none'
            ? []
            : goalReasonSet === 'progress' ? ['GOAL_PROGRESS'] : ['GOAL_URGENCY', 'TIE_SEEDED'];
          payload = { ...template.payload, score: goalScore, reasonCodes };
        } else if (type === 'activity_started') {
          payload = {
            ...template.payload,
            kind: activityKind,
            targetId: activityKind === 'train' ? 'ninjutsu' : 'shinobi-m1:location-river-crossing',
          };
        }
        const base = buildFixture({ seed });
        const raw = retagEventRaw(template, base.eventSequence + 1, monthIndex, { payload });
        const world = withRetaggedEvent(base, raw);
        const label = `${type} seed=${seed} month=${monthIndex}`;
        const parsed = SCHEMA.safeParse(world);
        expect(parsed.success, `${label}: ${issuesOf(world)}`).toBe(true);
        expect(checkM9WorldInvariants(world), label).toEqual([]);
      },
    ), { numRuns: 50 });
  });

  it('I-30 rejects m9_unknown_event at emitted, archive and complete-world entry points', () => {
    const raw = retagEventRaw(RETAG_TEMPLATES.month_advanced, BASE.eventSequence + 1, 1, {
      type: 'm9_unknown_event',
    });
    expect(M9Types.M9_EVENT_TYPES as readonly string[]).not.toContain('m9_unknown_event');
    expect(M9Types.m9EmittedEventSchema.safeParse(raw).success, 'emitted').toBe(false);
    expect(M9Types.m9ArchiveEventSchema.safeParse(raw).success, 'archive').toBe(false);
    const world = withRetaggedEvent(clone(), raw, { parseArchive: false });
    expect(SCHEMA.safeParse(world).success, 'complete world').toBe(false);
    expect(checkM9WorldInvariants(world).length).toBeGreaterThan(0);
  });

  it('I-33 rejects invalid budget classes and catalog mapping mismatches at every entry point', () => {
    const invalidClass = retagEventRaw(RETAG_TEMPLATES.month_advanced, BASE.eventSequence + 1, 1, {
      budgetClass: 'bogus',
    });
    expect(M9Types.m9EmittedEventSchema.safeParse(invalidClass).success, 'invalid class emitted').toBe(false);
    expect(M9Types.m9ArchiveEventSchema.safeParse(invalidClass).success, 'invalid class archive').toBe(false);
    const invalidClassWorld = withRetaggedEvent(clone(), invalidClass, { parseArchive: false });
    expect(SCHEMA.safeParse(invalidClassWorld).success, 'invalid class world').toBe(false);
    expect(issuesOf(invalidClassWorld)).toContain('[I-33] Unknown M9 budget class: bogus');

    const characterId = firstLivingId(BASE);
    const mismatched = retagEventRaw(RETAG_TEMPLATES.month_advanced, BASE.eventSequence + 1, 1, {
      type: 'historical_start_selected',
      budgetClass: 'initialization',
      commandExecutionId: null,
      payload: { previousCharacterId: null, nextCharacterId: characterId, prehistoryMonths: 0 },
    });
    const mismatchedRaw = {
      ...mismatched,
      participants: [{ kind: 'character', id: characterId }],
    };
    expect(M9Types.m9EmittedEventSchema.safeParse(mismatchedRaw).success, 'mismatch emitted').toBe(false);
    expect(M9Types.m9ArchiveEventSchema.safeParse(mismatchedRaw).success, 'mismatch archive').toBe(false);
    const mismatchedWorld = withRetaggedEvent(clone(), mismatchedRaw, { parseArchive: false });
    expect(SCHEMA.safeParse(mismatchedWorld).success, 'mismatch world').toBe(false);
    expect(issuesOf(mismatchedWorld)).toContain('[I-33] Budget class initialization is not assigned to historical_start_selected');
  });

  it('I-30 rejects retagged old payloads with missing or extra fields at every entry point', () => {
    for (const [label, payload] of [
      ['missing pulse', { year: 1, month: 2 }],
      ['extra field', { year: 1, month: 2, pulse: 8685, extra: true }],
    ] as const) {
      const raw = retagEventRaw(RETAG_TEMPLATES.month_advanced, BASE.eventSequence + 1, 1, { payload });
      expect(M9Types.m9EmittedEventSchema.safeParse(raw).success, `${label} emitted`).toBe(false);
      expect(M9Types.m9ArchiveEventSchema.safeParse(raw).success, `${label} archive`).toBe(false);
      const world = withRetaggedEvent(clone(), raw, { parseArchive: false });
      expect(SCHEMA.safeParse(world).success, `${label} world`).toBe(false);
    }
  });

  it('I-30 keeps the marker boundary for retagged legacy events and the dedicated I-30/I-32 negatives', () => {
    const early = retagEventRaw(RETAG_TEMPLATES.month_advanced, 1, 0);
    const earlyWorld = clone();
    (earlyWorld.events as unknown[]).unshift(M9Types.m9ArchiveEventSchema.parse(early));
    expectInvalid(earlyWorld, 'v9 month_advanced before the marker', '[I-30]');

    const lateV8 = clone();
    const lateV8Raw = retagEventRaw(RETAG_TEMPLATES.month_advanced, lateV8.eventSequence + 1, 1);
    (lateV8.events as unknown[]).push(M9Types.m9ArchiveEventSchema.parse({
      ...lateV8Raw,
      eventFormatVersion: M8Types.M8_EVENT_FORMAT_VERSION,
    }));
    lateV8.eventSequence += 1;
    lateV8.clock.monthIndex = 1;
    lateV8.tickCount = 1;
    lateV8.currentMonthEventCount = 1;
    expectInvalid(lateV8, 'format-8 month_advanced after the marker', '[I-30]');

    const duplicateMarker = clone();
    const marker = markerOf(duplicateMarker);
    const secondSequence = duplicateMarker.eventSequence + 1;
    (duplicateMarker.events as unknown[]).push(M9Types.m9WorldUpgradedEventSchema.parse({
      ...(marker as unknown as Record<string, unknown>),
      id: formatSequenceId('evt', secondSequence),
      sequence: secondSequence,
    }));
    duplicateMarker.eventSequence = secondSequence;
    duplicateMarker.currentMonthEventCount = duplicateMarker.events.filter((event) =>
      event.monthIndex === duplicateMarker.clock.monthIndex).length;
    expectInvalid(duplicateMarker, 'duplicate v9 world_upgraded marker', '[I-30]');

    const wrongRuleClass = M9Types.ruleFiredEventSchema.safeParse({
      ...ruleFiredRaw(SCENARIO_BASE),
      budgetClass: 'public_command',
    });
    expect(wrongRuleClass.success).toBe(false);
    expect(issueText(wrongRuleClass.success ? [] : wrongRuleClass.error.issues)).toContain('[I-32]');

    const ruleCountMismatch = clone(SCENARIO_BASE);
    appendRuleFired(ruleCountMismatch);
    ruleCountMismatch.rules.ruleFireCounts[RULE_ID] = 2;
    expectInvalid(ruleCountMismatch, 'ruleFireCounts mismatch', '[I-32]');
  });
});
