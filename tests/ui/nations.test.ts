import { readFileSync } from 'node:fs';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { controlFor } from '../../tools/m11-smoke/action-ledger';
import type { DataStatus, PortResult } from '../../src/ui/adapters/port';
import type {
  DomainActionDto,
  DomainOptionDto,
  InstitutionDto,
  KnowledgeDto,
  NationDto,
  NationsDomainDto,
  ResearchDto,
  SettlementCivicsDto,
  WarDto,
} from '../../src/ui/domains';
import type { UiIntent } from '../../src/ui/intents';
import type {
  DashboardDto,
  IntentOutcome,
  OperationState,
  PersonSummaryDto,
  PreflightResult,
  SessionScope,
  UiSnapshot,
  UiSession,
} from '../../src/ui/model';
import { Button } from '../../src/ui/parts/button';
import { Dialog } from '../../src/ui/parts/dialog';
import {
  createIntentDialogController,
  formatPreflightOdds,
  intentDialogView,
} from '../../src/ui/parts/intent-dialog';
import NationsPage, {
  NATIONS_INSTITUTION_CONTROL,
  NATIONS_INSTITUTION_DIALOG_ID,
  NATIONS_PEACE_CONTROL,
  NATIONS_PEACE_DIALOG_ID,
  NATIONS_RESEARCH_CONTROL,
  NATIONS_RESEARCH_DIALOG_ID,
  NATIONS_VILLAGE_CONTROL,
  NATIONS_VILLAGE_DIALOG_ID,
  NATIONS_WAR_CONTROL,
  NATIONS_WAR_DIALOG_ID,
  WAR_NOT_COMBAT_NOTE,
  acceptNationsRead,
  beginNationsRead,
  buildDeclareWarRequest,
  buildFoundInstitutionRequest,
  buildFoundVillageRequest,
  buildProposePeaceRequest,
  buildStartResearchRequest,
  defaultNationsControls,
  initialNationsReadState,
  nationsQuery,
  nationsQueryKey,
  nationsView,
  selectNationsInstitutionBlueprint,
  selectNationsInstitutionSite,
  selectNationsVillageProvince,
  selectNationsVillageSite,
  type NationsControls,
  type NationsReadState,
} from '../../src/ui/pages/nations';

type ActiveSession = Exclude<UiSession, { readonly kind: 'none' }>;

const SCOPE: SessionScope = { engine: 'm6', worldId: 'world_a', branchId: 'main' };
const M9_SCOPE: SessionScope = { engine: 'm9', worldId: 'world_b', branchId: 'main' };

const CONTROLLED: PersonSummaryDto = {
  characterId: 'character_000001',
  name: '沈青',
  ageMonths: 240,
  lifeStatus: 'living',
  locationId: 'shinobi-m1:location-hidden-leaf',
  locationName: '隐叶村',
  professionId: 'shinobi-m5:profession-1',
  professionLabel: '剑客',
  health: { vitality: 700, energy: 500, injuryCount: 0, captive: false },
};

const NATIONS: readonly NationDto[] = [
  {
    nationId: 'nation_1',
    label: '隐叶国',
    capitalSettlementId: 'shinobi-m3:settlement-s1',
    memberSettlementIds: ['shinobi-m3:settlement-s1'],
    rulerCharacterId: 'character_000001',
    rulerLabel: '沈青',
    legitimacyBP: 6000,
    atWar: true,
    warId: 'war_1',
    warRole: 'aggressor',
    truceUntilMonthIndex: null,
  },
  {
    nationId: 'nation_2',
    label: '河畔国',
    capitalSettlementId: 'shinobi-m3:settlement-s2',
    memberSettlementIds: [],
    rulerCharacterId: 'character_000002',
    rulerLabel: '沈二',
    legitimacyBP: 4500,
    atWar: true,
    warId: 'war_1',
    warRole: 'defender',
    truceUntilMonthIndex: null,
  },
  {
    nationId: 'nation_3',
    label: '山岳国',
    capitalSettlementId: 'shinobi-m3:settlement-s3',
    memberSettlementIds: [],
    rulerCharacterId: null,
    rulerLabel: '空缺',
    legitimacyBP: 3000,
    atWar: false,
    warId: null,
    warRole: null,
    truceUntilMonthIndex: 14,
  },
];

const SETTLEMENTS: readonly SettlementCivicsDto[] = [
  {
    settlementId: 'shinobi-m3:settlement-s1',
    label: '隐叶村',
    provinceId: 'shinobi-m1:location-river',
    provinceLabel: '第1省',
    population: 800,
    nationId: 'nation_1',
    nationLabel: '隐叶国',
    isVillage: false,
    authorityHolderId: 'character_000001',
    authorityHolderLabel: '沈青',
    institutionIds: ['institution_1'],
  },
  {
    settlementId: 'shinobi-m3:settlement-s2',
    label: '河畔村',
    provinceId: 'shinobi-m3:province-p2',
    provinceLabel: '第2省',
    population: 200,
    nationId: 'nation_2',
    nationLabel: '河畔国',
    isVillage: true,
    authorityHolderId: null,
    authorityHolderLabel: null,
    institutionIds: [],
  },
];

const INSTITUTIONS: readonly InstitutionDto[] = [
  {
    institutionId: 'institution_1',
    label: '隐叶学院',
    blueprintId: 'academy',
    blueprintLabel: '学院',
    settlementId: 'shinobi-m3:settlement-s1',
    settlementLabel: '隐叶村',
    status: 'active',
    statusLabel: '运行中',
    roles: [
      { slotId: 'head', slotLabel: '院长', holderCharacterId: null, holderLabel: null },
      { slotId: 'scholar', slotLabel: '学者', holderCharacterId: 'character_000002', holderLabel: '沈二' },
    ],
    unpaidMonths: 0,
    vacantMonths: 0,
    decliningMonths: 0,
  },
];

const KNOWLEDGE: readonly KnowledgeDto[] = [
  {
    knowledgeId: 'knowledge_1',
    label: '农耕',
    status: 'known',
    statusLabel: '已知',
    carrierCount: 2,
    archivedInInstitutionId: 'institution_1',
    researchCostText: null,
    prerequisiteLabels: [],
  },
  {
    knowledgeId: 'knowledge_2',
    label: '冶铁',
    status: 'unknown',
    statusLabel: '未知',
    carrierCount: 0,
    archivedInInstitutionId: null,
    researchCostText: '研究成本：60 点、每月材料 4',
    prerequisiteLabels: ['农耕'],
  },
];

const RESEARCH: readonly ResearchDto[] = [
  {
    projectId: 'project_1',
    label: '研究项目 1',
    institutionId: 'institution_1',
    institutionLabel: '隐叶学院',
    knowledgeId: 'knowledge_2',
    knowledgeLabel: '冶铁',
    points: 10,
    requiredPoints: 60,
    stalledMonths: 0,
    materialsPerMonth: 4,
  },
];

const WARS: readonly WarDto[] = [
  {
    warId: 'war_1',
    label: '第 1 场战争',
    aggressorNationId: 'nation_1',
    aggressorLabel: '隐叶国',
    defenderNationId: 'nation_2',
    defenderLabel: '河畔国',
    declaredMonthIndex: 8,
    durationMonths: 2,
    score: 10,
    totalFood: 16,
    totalMaterials: 4,
    totalCasualties: 3,
    truceUntilMonthIndex: null,
    peace: { enabled: true, reason: null },
  },
];

const BLUEPRINTS: NationsDomainDto['blueprints'] = [
  {
    blueprintId: 'academy',
    label: '学院',
    costText: '建造成本：食物 20、材料 10',
    upkeepText: '月维护：食物 1、材料 0',
    slotLabels: ['院长', '学者'],
    requiredKnowledge: { label: '农耕', known: true },
  },
  {
    blueprintId: 'market',
    label: '集市',
    costText: '建造成本：食物 30、材料 5',
    upkeepText: '月维护：食物 0、材料 1',
    slotLabels: ['管事'],
    requiredKnowledge: { label: '冶铁', known: false },
  },
];

const SITE_S1 = 'shinobi-m3:settlement-s1';
const SITE_S2 = 'shinobi-m3:settlement-s2';

const VILLAGE_COST_TEXT = '建村成本：货币 12、食物 12、人口 200';

function nationsDtoOf(overrides: Partial<NationsDomainDto> = {}): NationsDomainDto {
  return {
    domain: 'nations',
    scope: SCOPE,
    revision: 3,
    targets: [
      ...NATIONS.map((nation) => ({ kind: 'nation', id: nation.nationId, label: nation.label })),
      ...SETTLEMENTS.map((settlement) => ({ kind: 'settlement', id: settlement.settlementId, label: settlement.label })),
    ],
    actions: [
      { kind: 'found_village', enabled: true, reason: null },
      { kind: 'found_institution', enabled: true, reason: null },
      { kind: 'start_research', enabled: true, reason: null },
      { kind: 'declare_war', enabled: true, reason: null },
      { kind: 'propose_peace', enabled: true, reason: null },
    ],
    nations: NATIONS,
    settlements: SETTLEMENTS,
    institutions: INSTITUTIONS,
    knowledge: KNOWLEDGE,
    research: RESEARCH,
    wars: WARS,
    blueprints: BLUEPRINTS,
    institutionSites: [
      {
        settlementId: SITE_S1,
        label: '隐叶村',
        blueprints: [
          { id: 'academy', label: '学院', enabled: true, reason: null },
          { id: 'market', label: '集市', enabled: false, reason: '该制度尚未解锁' },
        ],
      },
      {
        settlementId: SITE_S2,
        label: '河畔村',
        blueprints: [
          { id: 'academy', label: '学院', enabled: false, reason: '需要该定居点的职权' },
          { id: 'market', label: '集市', enabled: false, reason: '需要该定居点的职权' },
        ],
      },
    ],
    villageCostText: VILLAGE_COST_TEXT,
    villageSites: [
      {
        settlementId: SITE_S1,
        label: '隐叶村',
        provinces: [
          {
            id: 'shinobi-m3:province-p2',
            label: '第2省',
            enabled: true,
            reason: null,
            governors: [{ kind: 'character', id: 'character_000002', label: '沈二' }],
          },
          {
            id: 'shinobi-m3:province-p3',
            label: '第3省',
            enabled: false,
            reason: '没有合格的总督人选',
            governors: [],
          },
          {
            id: 'shinobi-m3:province-p4',
            label: '第4省',
            enabled: false,
            reason: '建村冷却中',
            governors: [{ kind: 'character', id: 'character_000004', label: '柳一' }],
          },
        ],
      },
      {
        settlementId: SITE_S2,
        label: '河畔村',
        provinces: [],
      },
    ],
    researchSites: [
      {
        institutionId: 'institution_1',
        label: '隐叶学院',
        knowledge: [
          { id: 'knowledge_2', label: '冶铁', enabled: true, reason: null },
          { id: 'knowledge_1', label: '农耕', enabled: false, reason: '该知识已经掌握' },
        ],
      },
    ],
    warTargets: [
      { id: 'nation_2', label: '河畔国', enabled: true, reason: null },
      { id: 'nation_3', label: '山岳国', enabled: false, reason: '休战期内不能宣战' },
    ],
    ...overrides,
  };
}

const M9_READONLY_REASON = '「标准与传承」世界仅只读展示该资料，不提供此操作；请改用「生涯与天下」玩法。';

function m9NationsDto(): NationsDomainDto {
  const disabled = (kind: string): DomainActionDto => ({ kind, enabled: false, reason: M9_READONLY_REASON });
  return nationsDtoOf({
    scope: M9_SCOPE,
    actions: [
      disabled('found_village'),
      disabled('found_institution'),
      disabled('start_research'),
      disabled('declare_war'),
      disabled('propose_peace'),
    ],
    institutionSites: [],
    villageSites: [],
    researchSites: [],
    warTargets: [],
    wars: WARS.map((war) => ({ ...war, peace: { enabled: false, reason: M9_READONLY_REASON } })),
  });
}

function dashboardOf(overrides: Partial<DashboardDto> = {}): DashboardDto {
  return {
    scope: SCOPE,
    revision: 3,
    month: 10,
    controlledCharacterId: CONTROLLED.characterId,
    controlledCharacter: CONTROLLED,
    controlledActivityLabel: null,
    population: { livingCharacters: 10, totalCharacters: 12, settlementPopulation: 800 },
    recentEvents: [],
    archiveGap: { archiveFloor: 1, legacyUnavailable: 0, complete: true },
    ...overrides,
  };
}

function sessionOf(overrides: Partial<ActiveSession> = {}): ActiveSession {
  return {
    kind: 'm6',
    epoch: 1,
    scope: SCOPE,
    capabilities: ['career-combat', 'civilization'],
    revision: 3,
    dashboard: dashboardOf(),
    lock: 'owned',
    ...overrides,
  };
}

function snapshotOf(overrides: Partial<UiSnapshot> = {}): UiSnapshot {
  return {
    route: { id: 'nations', params: {} },
    session: sessionOf(),
    operation: { status: 'idle' },
    notices: [],
    prefs: { schemaVersion: 1, developer: false, motion: 'system', helpSeen: false },
    catalog: [],
    selection: { characterId: null },
    developer: false,
    ...overrides,
  };
}

function m9Snapshot(): UiSnapshot {
  return snapshotOf({
    session: sessionOf({
      kind: 'm9',
      scope: M9_SCOPE,
      capabilities: ['standard-legacy'],
      dashboard: dashboardOf({ scope: M9_SCOPE, controlledCharacterId: null, controlledCharacter: null }),
    }),
  });
}

function controlsOf(overrides: Partial<NationsControls> = {}): NationsControls {
  return { ...defaultNationsControls(), ...overrides };
}

function validVillageControls(overrides: Partial<NationsControls> = {}): NationsControls {
  return controlsOf({
    villageSettlementId: SITE_S1,
    villageProvinceId: 'shinobi-m3:province-p2',
    villageGovernorId: 'character_000002',
    ...overrides,
  });
}

function validInstitutionControls(overrides: Partial<NationsControls> = {}): NationsControls {
  return controlsOf({
    institutionSettlementId: SITE_S1,
    institutionBlueprintId: 'academy',
    ...overrides,
  });
}

function validResearchControls(overrides: Partial<NationsControls> = {}): NationsControls {
  return controlsOf({
    researchInstitutionId: 'institution_1',
    researchKnowledgeId: 'knowledge_2',
    ...overrides,
  });
}

function validWarControls(overrides: Partial<NationsControls> = {}): NationsControls {
  return controlsOf({ warTargetNationId: 'nation_2', ...overrides });
}

function validPeaceControls(overrides: Partial<NationsControls> = {}): NationsControls {
  return controlsOf({ peaceWarId: 'war_1', ...overrides });
}

function okDto(value: NationsDomainDto): PortResult<NationsDomainDto> {
  return { ok: true, value };
}

function failed(code = 'READ_FAILED', dataStatus: DataStatus = 'unchanged'): PortResult<NationsDomainDto> {
  return {
    ok: false,
    code,
    dataStatus,
    message: '读取天下资料失败；未写入、未改变任何数据。',
    nextStep: '未发生持久变更；修正后重试即可。',
  };
}

interface VNodeLike {
  readonly type: unknown;
  readonly props: Record<string, unknown>;
}

function isVNode(value: unknown): value is VNodeLike {
  return typeof value === 'object' && value !== null && 'type' in value && 'props' in value;
}

function findAll(node: unknown, predicate: (vnode: VNodeLike) => boolean, out: VNodeLike[] = []): VNodeLike[] {
  if (Array.isArray(node)) {
    for (const item of node) findAll(item, predicate, out);
    return out;
  }
  if (!isVNode(node)) return out;
  if (predicate(node)) out.push(node);
  const children = (node.props as { children?: unknown }).children;
  if (children !== undefined) findAll(children, predicate, out);
  return out;
}

function textOf(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isVNode(node)) return textOf(node.props.children);
  return '';
}

describe('M11 nations page: module boundaries and ledger controls', () => {
  it('default-exports a page component that only imports UI-layer modules', () => {
    expect(typeof NationsPage).toBe('function');
    const source = readFileSync(new URL('../../src/ui/pages/nations.tsx', import.meta.url), 'utf8');
    expect(source).not.toMatch(/from ['"][^'"]*\/(app|simulation|workers|persistence)\//);
    expect(source).not.toMatch(/import\(['"][^'"]*\/(app|simulation|workers|persistence)\//);
    expect(source).not.toMatch(/from ['"]three['"]/);
  });

  it('exposes the ledger control locators and dialog ids for all five nations intents', () => {
    expect(NATIONS_VILLAGE_CONTROL).toBe(controlFor('found_village'));
    expect(NATIONS_INSTITUTION_CONTROL).toBe(controlFor('found_institution'));
    expect(NATIONS_RESEARCH_CONTROL).toBe(controlFor('start_research'));
    expect(NATIONS_WAR_CONTROL).toBe(controlFor('declare_war'));
    expect(NATIONS_PEACE_CONTROL).toBe(controlFor('propose_peace'));
    const ids = new Set([
      NATIONS_VILLAGE_DIALOG_ID,
      NATIONS_INSTITUTION_DIALOG_ID,
      NATIONS_RESEARCH_DIALOG_ID,
      NATIONS_WAR_DIALOG_ID,
      NATIONS_PEACE_DIALOG_ID,
    ]);
    expect(ids.size).toBe(5);
  });
});

describe('M11 nations page: form validation, query keys and read race handling', () => {
  it('defaults every civic form field to blank', () => {
    expect(defaultNationsControls()).toEqual({
      villageSettlementId: '',
      villageProvinceId: '',
      villageGovernorId: '',
      institutionSettlementId: '',
      institutionBlueprintId: '',
      researchInstitutionId: '',
      researchKnowledgeId: '',
      warTargetNationId: '',
      peaceWarId: '',
    });
  });

  it('builds session-bound queries and scope-bound keys that ignore revision', () => {
    const query = nationsQuery(snapshotOf());
    expect(query).toEqual({ kind: 'nations' });
    expect(nationsQuery(snapshotOf({ session: { kind: 'none' } }))).toBeNull();
    const key = nationsQueryKey(snapshotOf(), query!);
    expect(key).not.toBeNull();
    expect(nationsQueryKey(snapshotOf({ session: sessionOf({ revision: 99 }) }), query!)).toBe(key);
    expect(nationsQueryKey(snapshotOf({ session: sessionOf({ epoch: 2 }) }), query!)).not.toBe(key);
    expect(nationsQueryKey(m9Snapshot(), query!)).not.toBe(key);
    expect(nationsQueryKey(snapshotOf({ session: { kind: 'none' } }), query!)).toBeNull();
  });

  it('ignores out-of-order responses and keeps the old projection as not-latest on same-query failure', () => {
    let state: NationsReadState = initialNationsReadState();
    state = beginNationsRead(state, { queryKey: 'q1', requestId: 1 });
    state = beginNationsRead(state, { queryKey: 'q2', requestId: 2 });
    state = acceptNationsRead(state, { requestId: 1, queryKey: 'q1', result: okDto(nationsDtoOf({ revision: 9 })) });
    expect(state.dto).toBeNull();
    expect(state.phase).toBe('loading');
    state = acceptNationsRead(state, { requestId: 2, queryKey: 'q2', result: okDto(nationsDtoOf({ revision: 4 })) });
    expect(state.phase).toBe('ready');
    expect(state.dto?.revision).toBe(4);

    state = beginNationsRead(state, { queryKey: 'q2', requestId: 3 });
    state = acceptNationsRead(state, { requestId: 3, queryKey: 'q2', result: failed() });
    expect(state.phase).toBe('error');
    expect(state.dto?.revision).toBe(4);
    expect(state.stale).toBe(true);
    expect(state.error?.code).toBe('READ_FAILED');
  });

  it('property: late responses for another request id never land in the nations state (fast-check)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 20 }), fc.integer({ min: 0, max: 40 }), (currentId, offset) => {
        let scoped = beginNationsRead(initialNationsReadState(), { queryKey: 'q', requestId: currentId });
        scoped = acceptNationsRead(scoped, { requestId: currentId, queryKey: 'q', result: okDto(nationsDtoOf({ revision: 2 })) });
        const before = scoped;
        const after = acceptNationsRead(scoped, {
          requestId: currentId + offset + 1,
          queryKey: 'q',
          result: okDto(nationsDtoOf({ revision: 8 })),
        });
        expect(after).toEqual(before);
        expect(after.dto?.revision).toBe(2);
      }),
      { seed: 20261229, numRuns: 40 },
    );
  });

  it('updates cascading selections only from DTO option ids', () => {
    const siteIds = [SITE_S1, SITE_S2];
    const provinceIds = ['shinobi-m3:province-p2', 'shinobi-m3:province-p3'];
    const picked = selectNationsVillageSite(controlsOf(), SITE_S1, siteIds);
    expect(picked.villageSettlementId).toBe(SITE_S1);
    expect(selectNationsVillageSite(controlsOf(), 'missing', siteIds)).toEqual(controlsOf());
    const province = selectNationsVillageProvince({ ...picked, villageGovernorId: 'character_000002' }, provinceIds[1]!, provinceIds);
    expect(province.villageProvinceId).toBe(provinceIds[1]);
    expect(province.villageGovernorId).toBe('');
    expect(selectNationsVillageProvince(province, 'missing', provinceIds)).toBe(province);

    const institution = selectNationsInstitutionSite(controlsOf(), SITE_S1, siteIds);
    expect(institution.institutionSettlementId).toBe(SITE_S1);
    const blueprint = selectNationsInstitutionBlueprint(institution, 'academy', ['academy', 'market']);
    expect(blueprint.institutionBlueprintId).toBe('academy');
    expect(selectNationsInstitutionBlueprint(blueprint, 'missing', ['academy'])).toBe(blueprint);
  });
});

describe('M11 nations page: civic and war intents', () => {
  it('found_village submits parent province and governor', () => {
    const dto = nationsDtoOf();
    const snapshot = snapshotOf();
    const view = nationsView(snapshot, dto, validVillageControls());
    expect(view.villageForm.costText).toBe(VILLAGE_COST_TEXT);
    expect(view.villageForm.siteOptions.map((option) => option.label)).toEqual(['隐叶村', '河畔村']);
    expect(view.villageForm.provinceOptions.map((option) => option.id)).toEqual([
      'shinobi-m3:province-p2',
      'shinobi-m3:province-p3',
      'shinobi-m3:province-p4',
    ]);
    expect(view.villageForm.governorOptions.map((option) => option.label)).toEqual(['沈二']);
    expect(view.villageForm.submitAction.enabled).toBe(true);

    const build = buildFoundVillageRequest(view);
    expect(build.ok).toBe(true);
    if (!build.ok) return;
    const request = build.request;
    expect(request.intent).toEqual({
      kind: 'found_village',
      parentSettlementId: SITE_S1,
      provinceId: 'shinobi-m3:province-p2',
      governorCharacterId: 'character_000002',
    });
    expect(request.action).toEqual({ kind: 'found_village', enabled: true, reason: null });
    expect(request.title).toContain('建立村庄');
    expect(request.title).toContain('隐叶村');
    expect(request.costText).toContain(VILLAGE_COST_TEXT);
    expect(request.costText).toContain('第2省');
    expect(request.costText).toContain('沈二');
    expect(request.id).toContain(NATIONS_VILLAGE_DIALOG_ID);
    expect(request.id).not.toBe(NATIONS_VILLAGE_DIALOG_ID);

    // Blank form reports per-field errors and keeps the user's values.
    const blank = buildFoundVillageRequest(nationsView(snapshot, dto, controlsOf()));
    expect(blank.ok).toBe(false);
    if (!blank.ok) {
      expect(blank.errors.villageSettlementId).toContain('父定居点');
      expect(blank.errors.villageProvinceId).toContain('目标省份');
      expect(blank.errors.villageGovernorId).toContain('总督');
    }

    // A disabled province without eligible governors fails with the DTO reason and keeps the form.
    const noGovernor = nationsView(snapshot, dto, validVillageControls({ villageProvinceId: 'shinobi-m3:province-p3', villageGovernorId: '' }));
    const noGovernorBuild = buildFoundVillageRequest(noGovernor);
    expect(noGovernorBuild.ok).toBe(false);
    if (!noGovernorBuild.ok) expect(noGovernorBuild.errors.villageGovernorId).toBe('没有合格的总督人选');
    expect(noGovernor.villageForm.values.villageProvinceId).toBe('shinobi-m3:province-p3');

    // A disabled province with an eligible governor builds a request whose action carries the DTO reason.
    const cooldown = buildFoundVillageRequest(nationsView(snapshot, dto, validVillageControls({
      villageProvinceId: 'shinobi-m3:province-p4',
      villageGovernorId: 'character_000004',
    })));
    expect(cooldown.ok).toBe(true);
    if (cooldown.ok) {
      expect(cooldown.request.action).toEqual({ kind: 'found_village', enabled: false, reason: '建村冷却中' });
      expect(cooldown.request.costText).toContain('柳一');
    }
  });

  it('found_institution lists blueprint cost and slots', () => {
    const dto = nationsDtoOf();
    const snapshot = snapshotOf();
    const view = nationsView(snapshot, dto, validInstitutionControls());

    // All 6 blueprint records from the DTO carry cost, upkeep, slots and required knowledge text.
    expect(view.institutionForm.blueprints.map((row) => row.blueprintId)).toEqual(['academy', 'market']);
    const academy = view.institutionForm.blueprints.find((row) => row.blueprintId === 'academy');
    expect(academy?.costText).toBe('建造成本：食物 20、材料 10');
    expect(academy?.upkeepText).toBe('月维护：食物 1、材料 0');
    expect(academy?.slotText).toContain('院长');
    expect(academy?.slotText).toContain('学者');
    expect(academy?.requiredKnowledgeText).toContain('农耕');
    expect(academy?.requiredKnowledgeText).toContain('已掌握');
    const market = view.institutionForm.blueprints.find((row) => row.blueprintId === 'market');
    expect(market?.requiredKnowledgeText).toContain('冶铁');
    expect(market?.requiredKnowledgeText).toContain('未掌握');
    expect(view.institutionForm.selectedBlueprint?.blueprintId).toBe('academy');
    expect(view.institutionForm.blueprintOptions.map((option) => option.id)).toEqual(['academy', 'market']);
    expect(view.institutionForm.blueprintOptions[1]?.reasonText).toBe('该制度尚未解锁');

    const build = buildFoundInstitutionRequest(view);
    expect(build.ok).toBe(true);
    if (!build.ok) return;
    const request = build.request;
    expect(request.intent).toEqual({
      kind: 'found_institution',
      settlementId: SITE_S1,
      blueprintId: 'academy',
    });
    expect(request.action).toEqual({ kind: 'found_institution', enabled: true, reason: null });
    expect(request.costText).toContain('建造成本：食物 20、材料 10');
    expect(request.costText).toContain('月维护：食物 1、材料 0');
    expect(request.costText).toContain('院长');
    expect(request.costText).toContain('学者');
    expect(request.costText).toContain('农耕');
    expect(request.title).toContain('建立机构');
    expect(request.title).toContain('学院');
    expect(request.id).toContain(NATIONS_INSTITUTION_DIALOG_ID);

    // Locked blueprint: the request keeps the DTO option reason and the form keeps its values.
    const lockedView = nationsView(snapshot, dto, validInstitutionControls({ institutionBlueprintId: 'market' }));
    const locked = buildFoundInstitutionRequest(lockedView);
    expect(locked.ok).toBe(true);
    if (locked.ok) {
      expect(locked.request.action).toEqual({ kind: 'found_institution', enabled: false, reason: '该制度尚未解锁' });
      expect(locked.request.costText).toContain('冶铁');
      expect(locked.request.costText).toContain('未掌握');
      expect(locked.request.costText).toContain('管事');
    }
    expect(lockedView.institutionForm.values.institutionBlueprintId).toBe('market');

    const blank = buildFoundInstitutionRequest(nationsView(snapshot, dto, controlsOf()));
    expect(blank.ok).toBe(false);
    if (!blank.ok) {
      expect(blank.errors.institutionSettlementId).toContain('定居点');
      expect(blank.errors.institutionBlueprintId).toContain('蓝图');
    }
  });

  it('start_research submits institution and knowledge', () => {
    const dto = nationsDtoOf();
    const snapshot = snapshotOf();
    const view = nationsView(snapshot, dto, validResearchControls());
    expect(view.researchForm.siteOptions.map((option) => option.label)).toEqual(['隐叶学院']);
    expect(view.researchForm.knowledgeOptions.map((option) => option.id)).toEqual(['knowledge_2', 'knowledge_1']);
    expect(view.researchForm.selectedKnowledgeDetail).toContain('研究成本：60 点、每月材料 4');
    expect(view.researchForm.selectedKnowledgeDetail).toContain('前置知识：农耕');
    expect(view.researchForm.submitAction.enabled).toBe(true);

    const build = buildStartResearchRequest(view);
    expect(build.ok).toBe(true);
    if (!build.ok) return;
    const request = build.request;
    expect(request.intent).toEqual({
      kind: 'start_research',
      institutionId: 'institution_1',
      knowledgeId: 'knowledge_2',
    });
    expect(request.action).toEqual({ kind: 'start_research', enabled: true, reason: null });
    expect(request.title).toContain('开始研究');
    expect(request.title).toContain('冶铁');
    expect(request.costText).toContain('研究成本：60 点、每月材料 4');
    expect(request.costText).toContain('前置知识：农耕');
    expect(request.id).toContain(NATIONS_RESEARCH_DIALOG_ID);

    // Already-known knowledge: built request carries the DTO option reason.
    const known = buildStartResearchRequest(nationsView(snapshot, dto, validResearchControls({ researchKnowledgeId: 'knowledge_1' })));
    expect(known.ok).toBe(true);
    if (known.ok) {
      expect(known.request.action).toEqual({ kind: 'start_research', enabled: false, reason: '该知识已经掌握' });
      expect(known.request.costText).toContain('不可研究');
    }

    // No running academy: the form is disabled with the DTO action reason and keeps values.
    const noAcademyDto = nationsDtoOf({
      researchSites: [],
      actions: [
        { kind: 'found_village', enabled: true, reason: null },
        { kind: 'found_institution', enabled: true, reason: null },
        { kind: 'start_research', enabled: false, reason: '尚无运行中的学院' },
        { kind: 'declare_war', enabled: true, reason: null },
        { kind: 'propose_peace', enabled: true, reason: null },
      ],
    });
    const noAcademy = nationsView(snapshot, noAcademyDto, validResearchControls());
    expect(noAcademy.researchForm.optionsReason).toBe('尚无运行中的学院');
    expect(noAcademy.researchForm.submitAction.enabled).toBe(false);
    expect(noAcademy.researchForm.submitAction.reasonText).toBe('尚无运行中的学院');
    expect(noAcademy.researchForm.values).toEqual(validResearchControls());

    const blank = buildStartResearchRequest(nationsView(snapshot, dto, controlsOf()));
    expect(blank.ok).toBe(false);
    if (!blank.ok) {
      expect(blank.errors.researchInstitutionId).toContain('学院');
      expect(blank.errors.researchKnowledgeId).toContain('知识');
    }
  });

  it('declare_war requires second confirmation', async () => {
    const dto = nationsDtoOf();
    const snapshot = snapshotOf();
    const view = nationsView(snapshot, dto, validWarControls());
    expect(view.warNote).toBe(WAR_NOT_COMBAT_NOTE);
    expect(view.warNote).toContain('不是交锋');
    expect(view.warNote).toContain('不走小队交锋');
    expect(view.warForm.targets.map((option) => option.id)).toEqual(['nation_2', 'nation_3']);
    expect(view.warForm.targets[1]?.enabled).toBe(false);
    expect(view.warForm.targets[1]?.reasonText).toBe('休战期内不能宣战');
    expect(view.warForm.submitAction.enabled).toBe(true);

    const build = buildDeclareWarRequest(view);
    expect(build.ok).toBe(true);
    if (!build.ok) return;
    const request = build.request;
    expect(request.intent).toEqual({ kind: 'declare_war', targetNationId: 'nation_2' });
    expect(request.action).toEqual({ kind: 'declare_war', enabled: true, reason: null });
    expect(request.title).toContain('宣战');
    expect(request.title).toContain('河畔国');
    // Declaring war must carry a non-null cost text: both sides consume supplies every month, and war is not combat.
    expect(request.costText).not.toBeNull();
    expect(request.costText).toContain('军需');
    expect(request.costText).toContain('不是交锋');
    expect(request.costText).toContain('不走小队交锋');
    expect(request.id).toContain(NATIONS_WAR_DIALOG_ID);
    expect(request.id).not.toBe(NATIONS_WAR_DIALOG_ID);

    // Second confirmation: building the request executes nothing; only the dialog confirm does.
    const preflightCalls: UiIntent[] = [];
    const executeCalls: UiIntent[] = [];
    const preflight: PreflightResult = { revision: 3, allowed: true, reason: null, caution: null, odds: { kind: 'none' } };
    const controller = createIntentDialogController({
      id: request.id,
      title: request.title,
      intent: request.intent,
      action: request.action,
      costText: request.costText,
      preflight: async (intent) => {
        preflightCalls.push(intent);
        return { ok: true, value: preflight };
      },
      execute: async (intent) => {
        executeCalls.push(intent);
        const outcome: IntentOutcome = { revision: 4, dashboard: dashboardOf({ revision: 4 }), events: [] };
        return { ok: true, value: outcome };
      },
      onClose: () => undefined,
    });
    expect(executeCalls).toHaveLength(0);
    const opened = await controller.open();
    expect(preflightCalls).toEqual([request.intent]);
    expect(executeCalls).toHaveLength(0);
    expect(opened.phase).toBe('ready');
    expect(opened.canConfirm).toBe(true);
    expect(opened.oddsText).toBe(formatPreflightOdds({ kind: 'none' }));
    const vnode = intentDialogView(opened);
    const text = textOf(vnode);
    expect(text).toContain('宣战：河畔国');
    expect(text).toContain('军需');
    expect(text).toContain('确定（不显示概率）');
    expect(findAll(vnode, (node) => node.type === Dialog)).toHaveLength(1);
    const confirmButtons = findAll(vnode, (node) => node.type === Button && node.props.id === `${request.id}-confirm`);
    expect(confirmButtons).toHaveLength(1);
    expect(findAll(vnode, (node) => node.type === Button && node.props.id === `${request.id}-confirm`)[0]?.props.disabled).toBeUndefined();

    // Stale revision cannot execute; a matching revision executes exactly once.
    expect(await controller.confirm(99)).toBeNull();
    expect(executeCalls).toHaveLength(0);
    expect(controller.model().failure?.code).toBe('STALE_REVISION');
    const confirmed = await controller.confirm(3);
    expect(confirmed?.ok).toBe(true);
    expect(executeCalls).toEqual([request.intent]);

    // Truce-blocked target: the request action carries the DTO reason verbatim.
    const truceView = nationsView(snapshot, dto, validWarControls({ warTargetNationId: 'nation_3' }));
    expect(truceView.warForm.submitAction.enabled).toBe(false);
    expect(truceView.warForm.submitAction.reasonText).toBe('休战期内不能宣战');
    const truce = buildDeclareWarRequest(truceView);
    expect(truce.ok).toBe(true);
    if (truce.ok) {
      expect(truce.request.action).toEqual({ kind: 'declare_war', enabled: false, reason: '休战期内不能宣战' });
      expect(truce.request.costText).toContain('军需');
    }

    const blank = buildDeclareWarRequest(nationsView(snapshot, dto, controlsOf()));
    expect(blank.ok).toBe(false);
    if (!blank.ok) expect(blank.errors.warTargetNationId).toContain('目标国家');
  });

  it('propose_peace explains truce block', () => {
    const dto = nationsDtoOf();
    const snapshot = snapshotOf();
    const view = nationsView(snapshot, dto, validPeaceControls());
    expect(view.peaceForm.options.map((option) => option.value)).toEqual(['war_1']);
    expect(view.peaceForm.options[0]?.reasonText).toBeNull();
    expect(view.peaceForm.submitAction.enabled).toBe(true);

    const build = buildProposePeaceRequest(view);
    expect(build.ok).toBe(true);
    if (!build.ok) return;
    const request = build.request;
    expect(request.intent).toEqual({ kind: 'propose_peace', warId: 'war_1' });
    expect(request.action).toEqual({ kind: 'propose_peace', enabled: true, reason: null });
    expect(request.title).toContain('议和');
    expect(request.title).toContain('隐叶国');
    expect(request.title).toContain('河畔国');
    expect(request.costText).toContain('休战');
    expect(request.id).toContain(NATIONS_PEACE_DIALOG_ID);

    // After peace, the same nation is disabled in warTargets by the truce; the page explains that block.
    const postPeaceDto = nationsDtoOf({
      nations: NATIONS.map((nation) => nation.nationId === 'nation_2' ? { ...nation, atWar: false, warId: null, warRole: null, truceUntilMonthIndex: 14 } : nation),
      wars: WARS.map((war) => ({ ...war, truceUntilMonthIndex: 14, peace: { enabled: false, reason: '休战期内不能宣战' } })),
      warTargets: [
        { id: 'nation_2', label: '河畔国', enabled: false, reason: '休战期内不能宣战' },
        { id: 'nation_3', label: '山岳国', enabled: true, reason: null },
      ],
    });
    const postPeace = nationsView(snapshot, postPeaceDto, validWarControls({ warTargetNationId: 'nation_2' }));
    const blockedTarget = postPeace.warForm.targets.find((option) => option.id === 'nation_2');
    expect(blockedTarget?.enabled).toBe(false);
    expect(blockedTarget?.reasonText).toBe('休战期内不能宣战');
    expect(postPeace.warForm.submitAction.enabled).toBe(false);
    expect(postPeace.warForm.submitAction.reasonText).toBe('休战期内不能宣战');
    const blockedWar = buildDeclareWarRequest(postPeace);
    expect(blockedWar.ok).toBe(true);
    if (blockedWar.ok) {
      expect(blockedWar.request.action).toEqual({ kind: 'declare_war', enabled: false, reason: '休战期内不能宣战' });
    }
    expect(postPeace.nations.find((row) => row.nationId === 'nation_2')?.warText).toBe('休战至第 14 月');

    const blockedPeace = buildProposePeaceRequest(nationsView(snapshot, postPeaceDto, validPeaceControls()));
    expect(blockedPeace.ok).toBe(true);
    if (blockedPeace.ok) {
      expect(blockedPeace.request.action).toEqual({ kind: 'propose_peace', enabled: false, reason: '休战期内不能宣战' });
    }
    expect(nationsView(snapshot, postPeaceDto, validPeaceControls()).peaceForm.submitAction.enabled).toBe(false);
    expect(nationsView(snapshot, postPeaceDto, validPeaceControls()).peaceForm.submitAction.reasonText).toBe('休战期内不能宣战');

    const blank = buildProposePeaceRequest(nationsView(snapshot, dto, controlsOf()));
    expect(blank.ok).toBe(false);
    if (!blank.ok) expect(blank.errors.peaceWarId).toContain('战争');
  });

  it('property: the selected option enabled/reason is carried verbatim into actions without recomputation (fast-check)', () => {
    const optionArb = fc.record({
      enabled: fc.boolean(),
      reason: fc.oneof(fc.constant(null), fc.constantFrom('休战期内不能宣战', '该制度尚未解锁', '需要该定居点的职权')),
    });
    fc.assert(
      fc.property(optionArb, (option) => {
        const normalized: DomainOptionDto = {
          id: 'nation_2',
          label: '河畔国',
          enabled: option.enabled,
          reason: option.enabled ? null : (option.reason ?? '当前不可用'),
        };
        const dto = nationsDtoOf({ warTargets: [normalized] });
        const view = nationsView(snapshotOf(), dto, validWarControls());
        expect(view.warForm.submitAction.enabled).toBe(normalized.enabled);
        if (!normalized.enabled) {
          expect(view.warForm.submitAction.reasonText).toBe(normalized.reason);
        }
        const build = buildDeclareWarRequest(view);
        expect(build.ok).toBe(true);
        if (build.ok) {
          expect(build.request.action.enabled).toBe(normalized.enabled);
          expect(build.request.action.reason).toBe(normalized.enabled ? null : normalized.reason);
        }
      }),
      { seed: 20261229, numRuns: 40 },
    );
  });

  it('property: declare_war always carries a non-null cost text about supplies for any generated target label (fast-check)', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 12 }).filter((label) => label.trim().length > 0), (label) => {
        const dto = nationsDtoOf({
          warTargets: [{ id: 'nation_9', label, enabled: true, reason: null }],
        });
        const view = nationsView(snapshotOf(), dto, validWarControls({ warTargetNationId: 'nation_9' }));
        const build = buildDeclareWarRequest(view);
        expect(build.ok).toBe(true);
        if (build.ok) {
          expect(typeof build.request.costText).toBe('string');
          expect(build.request.costText.length).toBeGreaterThan(0);
          expect(build.request.costText).toContain('军需');
          expect(build.request.costText).toContain('不是交锋');
          expect(build.request.title).toContain('宣战');
        }
      }),
      { seed: 20261229, numRuns: 40 },
    );
  });
});

describe('M11 nations page: five states (normal / empty-or-disabled / error / in-progress / confirm focus)', () => {
  it('normal: shows nations, settlements, institutions, knowledge, research and wars from DTO labels only', () => {
    const view = nationsView(snapshotOf(), nationsDtoOf(), controlsOf());
    expect(view.listState).toBe('ready');

    const own = view.nations.find((row) => row.nationId === 'nation_1');
    expect(own?.label).toBe('隐叶国');
    expect(own?.rulerText).toBe('统治者：沈青');
    expect(own?.legitimacyText).toBe('合法性：6000');
    expect(own?.warText).toContain('交战中');
    expect(own?.warText).toContain('进攻方');
    const truceNation = view.nations.find((row) => row.nationId === 'nation_3');
    expect(truceNation?.warText).toBe('休战至第 14 月');
    expect(truceNation?.rulerText).toBe('统治者：空缺');

    expect(view.settlements.map((row) => `${row.label}:${row.kindLabel}:${row.populationText}`)).toEqual([
      '隐叶村:定居点:人口：800',
      '河畔村:村庄:人口：200',
    ]);
    expect(view.settlements[1]?.authorityText).toBe('空缺');
    expect(view.settlements[1]?.nationText).toBe('河畔国');

    const institution = view.institutions[0];
    expect(institution?.label).toBe('隐叶学院');
    expect(institution?.statusLabel).toBe('运行中');
    expect(institution?.roles.map((role) => `${role.slotLabel}:${role.holderLabel ?? '空缺'}`)).toEqual([
      '院长:空缺',
      '学者:沈二',
    ]);
    expect(institution?.lapseText).toContain('欠薪 0 月');

    const known = view.knowledge.find((row) => row.knowledgeId === 'knowledge_1');
    expect(known?.statusLabel).toBe('已知');
    expect(known?.researchCostText).toBe('不可研究');
    expect(known?.prerequisiteText).toBe('无前置知识');
    expect(known?.archivedText).toBe('已存档');
    const unknown = view.knowledge.find((row) => row.knowledgeId === 'knowledge_2');
    expect(unknown?.statusLabel).toBe('未知');
    expect(unknown?.researchCostText).toBe('研究成本：60 点、每月材料 4');
    expect(unknown?.prerequisiteText).toBe('前置知识：农耕');
    expect(unknown?.archivedText).toBe('未存档');
    for (const row of view.knowledge) {
      expect(row.statusLabel).not.toBe(row.knowledgeId.includes('1') ? 'known' : 'unknown');
    }

    const research = view.research[0];
    expect(research?.progressText).toBe('进度：10/60 点');
    expect(research?.materialsText).toBe('每月材料：4');
    expect(research?.stalledText).toBe('已停滞 0 月');

    const war = view.wars[0];
    expect(war?.sidesText).toBe('隐叶国 对 河畔国');
    expect(war?.durationText).toBe('已进行 2 月');
    expect(war?.scoreText).toBe('战况：10');
    expect(war?.totalsText).toBe('累计：食物 16、材料 4、伤亡 3');
    expect(war?.truceText).toBeNull();
    expect(war?.peace.enabled).toBe(true);
    expect(view.warNote).toContain('不是交锋');
    expect(view.warNote).toContain('不走小队交锋');
    expect(view.villageCostText).toBe(VILLAGE_COST_TEXT);
    expect(view.blueprints.map((row) => row.blueprintId)).toEqual(['academy', 'market']);
  });

  it('empty-or-disabled: explains empty lists, missing academies and site-less forms while keeping user values', () => {
    const emptyActions: DomainActionDto[] = [
      { kind: 'found_village', enabled: false, reason: '没有相邻可选省份' },
      { kind: 'found_institution', enabled: false, reason: '建村地点无效' },
      { kind: 'start_research', enabled: false, reason: '尚无运行中的学院' },
      { kind: 'declare_war', enabled: false, reason: '暂无可宣战国家' },
      { kind: 'propose_peace', enabled: false, reason: '当前没有战争。' },
    ];
    const emptyDto = nationsDtoOf({
      nations: [],
      settlements: [],
      institutions: [],
      knowledge: [],
      research: [],
      wars: [],
      blueprints: [],
      institutionSites: [],
      villageSites: [],
      researchSites: [],
      warTargets: [],
      targets: [],
      actions: emptyActions,
    });
    const controls = {
      ...validVillageControls(),
      institutionSettlementId: SITE_S1,
      institutionBlueprintId: 'academy',
      researchInstitutionId: 'institution_1',
      researchKnowledgeId: 'knowledge_2',
      warTargetNationId: 'nation_2',
      peaceWarId: 'war_1',
    };
    const view = nationsView(snapshotOf(), emptyDto, controls);
    expect(view.listState).toBe('empty');
    expect(view.emptyTitle.length).toBeGreaterThan(0);
    expect(view.emptyDescription.length).toBeGreaterThan(0);
    expect(view.nations).toEqual([]);
    expect(view.settlements).toEqual([]);
    expect(view.institutions).toEqual([]);
    expect(view.knowledge).toEqual([]);
    expect(view.research).toEqual([]);
    expect(view.wars).toEqual([]);

    expect(view.villageForm.optionsReason).toContain('建村');
    expect(view.villageForm.submitAction.enabled).toBe(false);
    expect(view.villageForm.submitAction.reasonText).toBe('没有相邻可选省份');
    expect(view.institutionForm.optionsReason).toContain('机构');
    expect(view.institutionForm.submitAction.reasonText).toBe('建村地点无效');
    expect(view.researchForm.optionsReason).toBe('尚无运行中的学院');
    expect(view.researchForm.submitAction.reasonText).toBe('尚无运行中的学院');
    expect(view.warForm.optionsReason).toBe('暂无可宣战国家');
    expect(view.warForm.submitAction.reasonText).toBe('暂无可宣战国家');
    expect(view.peaceForm.optionsReason).toBe('当前没有战争。');
    expect(view.peaceForm.submitAction.reasonText).toBe('当前没有战争。');
    // Rejected/disabled keeps every typed value intact.
    expect(view.villageForm.values).toEqual(controls);
    expect(view.institutionForm.values).toEqual(controls);
    expect(view.researchForm.values).toEqual(controls);
    expect(view.warForm.values).toEqual(controls);
    expect(view.peaceForm.values).toEqual(controls);
  });

  it('error: reports no-session, scope mismatch, invalid DTO and a missing projection', () => {
    const noSession = nationsView(snapshotOf({ session: { kind: 'none' } }), nationsDtoOf(), controlsOf());
    expect(noSession.hasSession).toBe(false);
    expect(noSession.sessionError?.code).toBe('NOT_OPENED');
    expect(noSession.sessionError?.message).toContain('尚未打开世界');
    expect(noSession.sessionError?.dataStatusText.length).toBeGreaterThan(0);
    expect(noSession.sessionError?.nextStep.length).toBeGreaterThan(0);
    expect(noSession.listState).toBe('none');

    const mismatch = nationsView(
      snapshotOf(),
      nationsDtoOf({ scope: { engine: 'm6', worldId: 'world_other', branchId: 'main' } }),
      controlsOf(),
    );
    expect(mismatch.scopeRejected).toBe(true);

    const invalid = nationsView(
      snapshotOf(),
      nationsDtoOf({ nations: 'nope' as unknown as NationsDomainDto['nations'] }),
      controlsOf(),
    );
    expect(invalid.invalidDto).not.toBeNull();

    const invalidSites = nationsView(
      snapshotOf(),
      nationsDtoOf({ villageSites: null as unknown as NationsDomainDto['villageSites'] }),
      controlsOf(),
    );
    expect(invalidSites.invalidDto).not.toBeNull();

    const noProjection = nationsView(snapshotOf(), null, controlsOf());
    expect(noProjection.listState).toBe('none');
    expect(noProjection.nations).toEqual([]);
  });

  it('in-progress: disables all five writes while an operation runs and explains read-only locks', () => {
    const running: OperationState = { status: 'running', id: 'op-3', label: '执行行动', cancelSupported: false };
    const controls = {
      ...validVillageControls(),
      institutionSettlementId: SITE_S1,
      institutionBlueprintId: 'academy',
      researchInstitutionId: 'institution_1',
      researchKnowledgeId: 'knowledge_2',
      warTargetNationId: 'nation_2',
      peaceWarId: 'war_1',
    };
    const view = nationsView(snapshotOf({ operation: running }), nationsDtoOf(), controls);
    expect(view.operationRunning).toBe(true);
    expect(view.writeGateReason).toContain('执行行动');
    for (const form of [view.villageForm, view.institutionForm, view.researchForm, view.warForm, view.peaceForm]) {
      expect(form.submitAction.enabled).toBe(false);
      expect(form.submitAction.reasonText).toContain('执行行动');
    }
    expect(view.wars.every((war) => !war.peace.enabled && war.peace.reasonText?.includes('执行行动'))).toBe(true);

    const readOnlyLock = nationsView(snapshotOf({ session: sessionOf({ lock: 'read-only' }) }), nationsDtoOf(), controls);
    expect(readOnlyLock.warForm.submitAction.enabled).toBe(false);
    expect(readOnlyLock.warForm.submitAction.reasonText).toContain('只读');
  });

  it('property: any running operation disables every nations write with its label (fast-check)', () => {
    const labels = ['执行行动', '推进月份', '建立机构', '宣战'];
    const controls = {
      ...validVillageControls(),
      institutionSettlementId: SITE_S1,
      institutionBlueprintId: 'academy',
      researchInstitutionId: 'institution_1',
      researchKnowledgeId: 'knowledge_2',
      warTargetNationId: 'nation_2',
      peaceWarId: 'war_1',
    };
    fc.assert(
      fc.property(fc.constantFrom(...labels), (label) => {
        const running: OperationState = { status: 'running', id: 'op', label, cancelSupported: false };
        const view = nationsView(snapshotOf({ operation: running }), nationsDtoOf(), controls);
        for (const form of [view.villageForm, view.institutionForm, view.researchForm, view.warForm, view.peaceForm]) {
          expect(form.submitAction.enabled).toBe(false);
          expect(form.submitAction.reasonText).toContain(label);
        }
        for (const war of view.wars) {
          expect(war.peace.enabled).toBe(false);
          expect(war.peace.reasonText).toContain(label);
        }
      }),
      { seed: 20261229, numRuns: 20 },
    );
  });

  it('M9 read-only: explains the forbidden reason while every form keeps its values and disabled reasons', () => {
    const controls = {
      ...validVillageControls(),
      institutionSettlementId: SITE_S1,
      institutionBlueprintId: 'academy',
      researchInstitutionId: 'institution_1',
      researchKnowledgeId: 'knowledge_2',
      warTargetNationId: 'nation_2',
      peaceWarId: 'war_1',
    };
    const view = nationsView(m9Snapshot(), m9NationsDto(), controls);
    expect(view.readOnly).not.toBeNull();
    expect(view.readOnly?.reason).toContain('标准与传承');
    expect(view.readOnly?.reason).toContain('只读');
    expect(view.listState).toBe('ready');
    for (const form of [view.villageForm, view.institutionForm, view.researchForm, view.warForm, view.peaceForm]) {
      expect(form.submitAction.enabled).toBe(false);
      expect(form.submitAction.reasonText).toBe(M9_READONLY_REASON);
    }
    expect(view.wars.every((war) => !war.peace.enabled && war.peace.reasonText === M9_READONLY_REASON)).toBe(true);
    expect(view.villageForm.values).toEqual(controls);
    expect(view.institutionForm.values).toEqual(controls);
    expect(view.researchForm.values).toEqual(controls);
    expect(view.warForm.values).toEqual(controls);
    expect(view.peaceForm.values).toEqual(controls);
  });
});
