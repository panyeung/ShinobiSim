import { readFileSync } from 'node:fs';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { DataStatus, PortResult } from '../../src/ui/adapters/port';
import type {
  ContractDto,
  ContractsDomainDto,
  DomainActionDto,
  MapDomainDto,
  MapProvinceDto,
} from '../../src/ui/domains';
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
import type { UiIntent } from '../../src/ui/intents';
import { Button } from '../../src/ui/parts/button';
import { Dialog } from '../../src/ui/parts/dialog';
import {
  createIntentDialogController,
  formatPreflightOdds,
  intentDialogView,
  type IntentDialogModel,
} from '../../src/ui/parts/intent-dialog';
import MapPage, {
  MAP_SVG_HEIGHT,
  MAP_SVG_WIDTH,
  acceptMapRead,
  beginMapRead,
  buildMapContractTravelRequest,
  buildMapFreeTravelRequest,
  defaultMapControls,
  initialMapReadState,
  mapFreeTravelConfirmTarget,
  mapQuery,
  mapQueryKey,
  mapView,
  selectMapContract,
  selectMapProvince,
  type MapControls,
  type MapReadState,
} from '../../src/ui/pages/map';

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

const EIGHT_PROVINCES: readonly MapProvinceDto[] = [
  { id: 'shinobi-m1:location-hidden-leaf', label: '隐叶村', selected: true, controlledPresent: true, livingCharacters: 3, adjacentProvinceIds: ['shinobi-m1:location-river-crossing', 'shinobi-m1:location-training-ground'] },
  { id: 'shinobi-m1:location-river-crossing', label: '河畔渡口', selected: false, controlledPresent: false, livingCharacters: 1, adjacentProvinceIds: ['shinobi-m1:location-hidden-leaf', 'shinobi-m3:province-p4'] },
  { id: 'shinobi-m1:location-training-ground', label: '训练场', selected: false, controlledPresent: false, livingCharacters: 0, adjacentProvinceIds: ['shinobi-m1:location-hidden-leaf', 'shinobi-m3:province-p6'] },
  { id: 'shinobi-m3:province-p4', label: '第4省', selected: false, controlledPresent: false, livingCharacters: 2, adjacentProvinceIds: ['shinobi-m1:location-river-crossing', 'shinobi-m3:province-p5'] },
  { id: 'shinobi-m3:province-p5', label: '第5省', selected: false, controlledPresent: false, livingCharacters: 0, adjacentProvinceIds: ['shinobi-m3:province-p4', 'shinobi-m3:province-p7'] },
  { id: 'shinobi-m3:province-p6', label: '第6省', selected: false, controlledPresent: false, livingCharacters: 4, adjacentProvinceIds: ['shinobi-m1:location-training-ground', 'shinobi-m3:province-p7'] },
  { id: 'shinobi-m3:province-p7', label: '第7省', selected: false, controlledPresent: false, livingCharacters: 0, adjacentProvinceIds: ['shinobi-m3:province-p5', 'shinobi-m3:province-p6', 'shinobi-m3:province-p8'] },
  { id: 'shinobi-m3:province-p8', label: '第8省', selected: false, controlledPresent: false, livingCharacters: 0, adjacentProvinceIds: ['shinobi-m3:province-p7'] },
];

const FREE_ENABLED: DomainActionDto = { kind: 'start_free_travel', enabled: true, reason: null };
const FREE_DISABLED: DomainActionDto = { kind: 'start_free_travel', enabled: false, reason: '已在该目的地。' };
const CONTRACT_TRAVEL_ENABLED: DomainActionDto = { kind: 'start_travel', enabled: true, reason: null };
const CONTRACT_TRAVEL_DISABLED: DomainActionDto = { kind: 'start_travel', enabled: false, reason: '请选择已接受的合约。' };

function contractOf(overrides: Partial<ContractDto> = {}): ContractDto {
  return {
    contractId: 'contract_000001',
    status: 'open',
    statusLabel: '待接受',
    objective: { kind: 'reach_province', targetProvinceId: 'shinobi-m3:province-p4' },
    objectiveLabel: '到达 第4省',
    deadlineMonthIndex: 12,
    rewardResourceId: 'shinobi-m5:resource-food',
    rewardQuantity: 10,
    rewardLabel: '食物 ×10',
    ...overrides,
  };
}

function mapDtoOf(overrides: Partial<MapDomainDto> = {}): MapDomainDto {
  return {
    domain: 'map',
    scope: SCOPE,
    revision: 3,
    targets: EIGHT_PROVINCES.map((province) => ({ kind: 'province', id: province.id, label: province.label })),
    actions: [FREE_ENABLED, CONTRACT_TRAVEL_ENABLED],
    provinces: EIGHT_PROVINCES,
    controlledProvinceId: CONTROLLED.locationId,
    activeTravel: null,
    ...overrides,
  };
}

function contractsDtoOf(overrides: Partial<ContractsDomainDto> = {}): ContractsDomainDto {
  return {
    domain: 'contracts',
    scope: SCOPE,
    revision: 3,
    targets: [],
    actions: [],
    controlledCharacterId: CONTROLLED.characterId,
    contracts: [
      contractOf(),
      contractOf({ contractId: 'contract_000002', status: 'accepted', statusLabel: '已接受', objectiveLabel: '到达 第6省' }),
    ],
    accounts: [],
    ...overrides,
  };
}

function dashboardOf(overrides: Partial<DashboardDto> = {}): DashboardDto {
  return {
    scope: SCOPE,
    revision: 3,
    month: 12,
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
    route: { id: 'map', params: {} },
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

function m9MapDto(): MapDomainDto {
  const reason = '当前是「标准与传承」世界：地图只读，不支持自由旅行与合约行程。';
  return mapDtoOf({
    scope: M9_SCOPE,
    actions: [
      { kind: 'start_free_travel', enabled: false, reason },
      { kind: 'start_travel', enabled: false, reason },
    ],
  });
}

function controlsOf(overrides: Partial<MapControls> = {}): MapControls {
  return { ...defaultMapControls(), ...overrides };
}

function okDto(value: MapDomainDto): PortResult<MapDomainDto> {
  return { ok: true, value };
}

function failed(code = 'READ_FAILED', dataStatus: DataStatus = 'unchanged'): PortResult<MapDomainDto> {
  return {
    ok: false,
    code,
    dataStatus,
    message: '读取地图失败；未写入、未改变任何数据。',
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

describe('M11 map page: module boundaries and no three.js', () => {
  it('default-exports a page component and an SVG map that never imports three.js or legacy renderers', () => {
    expect(typeof MapPage).toBe('function');
    const source = readFileSync(new URL('../../src/ui/pages/map.tsx', import.meta.url), 'utf8');
    expect(source).not.toMatch(/from ['"]three['"]/);
    expect(source).not.toMatch(/import\(['"]three['"]\)/);
    expect(source).not.toMatch(/mapRenderer/);
    expect(source).not.toMatch(/WebGLRenderer/);
    expect(source).not.toMatch(/from ['"][^'"]*\/(app|simulation|workers|persistence)\//);
    expect(source).not.toMatch(/import\(['"][^'"]*\/(app|simulation|workers|persistence)\//);
    expect(MAP_SVG_WIDTH).toBeGreaterThan(0);
    expect(MAP_SVG_HEIGHT).toBeGreaterThan(0);
  });
});

describe('M11 map page: SVG selection and keyboard-equivalent list stay in sync', () => {
  it('defaults with no selection and accepts only provinces/contracts present in the DTOs', () => {
    expect(defaultMapControls()).toEqual({ selectedProvinceId: null, selectedContractId: null });
    const provinces = EIGHT_PROVINCES;
    const contracts = [contractOf(), contractOf({ contractId: 'contract_000002', status: 'accepted' })];

    const picked = selectMapProvince(controlsOf(), 'shinobi-m3:province-p4', provinces);
    expect(picked.selectedProvinceId).toBe('shinobi-m3:province-p4');
    expect(selectMapProvince(picked, 'unknown-province', provinces).selectedProvinceId).toBe('shinobi-m3:province-p4');
    expect(selectMapProvince(picked, null, provinces).selectedProvinceId).toBeNull();

    const contractPicked = selectMapContract(picked, 'contract_000002', contracts);
    expect(contractPicked.selectedContractId).toBe('contract_000002');
    expect(contractPicked.selectedProvinceId).toBe('shinobi-m3:province-p4');
    expect(selectMapContract(picked, 'contract_000001', contracts).selectedContractId).toBeNull();
    expect(selectMapContract(picked, null, contracts).selectedContractId).toBeNull();
  });

  it('syncs the selected province across SVG nodes and the keyboard list options', () => {
    const view = mapView(snapshotOf(), mapDtoOf(), { dto: contractsDtoOf(), error: null }, controlsOf({ selectedProvinceId: 'shinobi-m1:location-river-crossing' }));
    expect(view.listState).toBe('ready');
    expect(view.provinces).toHaveLength(8);
    const selected = view.provinces.filter((province) => province.selected);
    expect(selected.map((province) => province.id)).toEqual(['shinobi-m1:location-river-crossing']);
    expect(view.selectedProvinceId).toBe('shinobi-m1:location-river-crossing');
    expect(view.selectedProvince?.label).toBe('河畔渡口');
    // Every province has a distinct non-overlapping SVG position.
    const positions = new Set(view.provinces.map((province) => `${province.x},${province.y}`));
    expect(positions.size).toBe(8);
    for (const province of view.provinces) {
      expect(province.x).toBeGreaterThanOrEqual(0);
      expect(province.x).toBeLessThanOrEqual(MAP_SVG_WIDTH);
      expect(province.y).toBeGreaterThanOrEqual(0);
      expect(province.y).toBeLessThanOrEqual(MAP_SVG_HEIGHT);
    }
    // Routes come from adjacency and are deduplicated/undirected.
    const routeKeys = view.routes.map((route) => route.id);
    expect(new Set(routeKeys).size).toBe(routeKeys.length);
    expect(view.routes.length).toBeGreaterThan(0);
    for (const route of view.routes) {
      const forward = `${route.from}->${route.to}`;
      const backward = `${route.to}->${route.from}`;
      expect(routeKeys.includes(forward) && routeKeys.includes(backward)).toBe(false);
    }
  });

  it('property: any selected province is marked selected exactly once and adjacent routes stay consistent (fast-check)', () => {
    fc.assert(
      fc.property(fc.constantFrom(...EIGHT_PROVINCES.map((province) => province.id)), (provinceId) => {
        const view = mapView(snapshotOf(), mapDtoOf(), { dto: contractsDtoOf(), error: null }, controlsOf({ selectedProvinceId: provinceId }));
        const selected = view.provinces.filter((province) => province.selected);
        expect(selected).toHaveLength(1);
        expect(selected[0]?.id).toBe(provinceId);
        for (const province of view.provinces) {
          for (const neighbour of province.adjacentProvinceIds) {
            const route = view.routes.find((entry) =>
              (entry.from === province.id && entry.to === neighbour) || (entry.from === neighbour && entry.to === province.id));
            expect(route, `${province.id} ~ ${neighbour}`).toBeDefined();
          }
        }
      }),
      { seed: 20261229, numRuns: 40 },
    );
  });
});

describe('M11 map page: query keys, read race handling and state adoption', () => {
  it('builds session-bound map queries with the selected target and scope-bound query keys', () => {
    const query = mapQuery(snapshotOf(), controlsOf({ selectedProvinceId: 'shinobi-m3:province-p4' }));
    expect(query).toEqual({ kind: 'map', targetId: 'shinobi-m3:province-p4' });
    expect(mapQuery(snapshotOf({ session: { kind: 'none' } }), controlsOf())).toBeNull();

    const key = mapQueryKey(snapshotOf(), query!);
    expect(key).not.toBeNull();
    expect(mapQueryKey(snapshotOf({ session: sessionOf({ revision: 99 }) }), query!)).toBe(key);
    expect(mapQueryKey(snapshotOf(), { kind: 'map' })).not.toBe(key);
    expect(mapQueryKey(snapshotOf({ session: sessionOf({ epoch: 2 }) }), query!)).not.toBe(key);
    expect(mapQueryKey(m9Snapshot(), query!)).not.toBe(key);
    expect(mapQueryKey(snapshotOf({ session: { kind: 'none' } }), query!)).toBeNull();
  });

  it('ignores out-of-order responses and keeps the old map as not-latest on same-query failure', () => {
    let state: MapReadState = initialMapReadState();
    state = beginMapRead(state, { queryKey: 'q1', requestId: 1 });
    state = beginMapRead(state, { queryKey: 'q2', requestId: 2 });
    state = acceptMapRead(state, { requestId: 1, queryKey: 'q1', result: okDto(mapDtoOf({ revision: 9 })) });
    expect(state.dto).toBeNull();
    expect(state.phase).toBe('loading');
    state = acceptMapRead(state, { requestId: 2, queryKey: 'q2', result: okDto(mapDtoOf({ revision: 4 })) });
    expect(state.phase).toBe('ready');
    expect(state.dto?.revision).toBe(4);

    state = beginMapRead(state, { queryKey: 'q2', requestId: 3 });
    state = acceptMapRead(state, { requestId: 3, queryKey: 'q2', result: failed() });
    expect(state.phase).toBe('error');
    expect(state.dto?.revision).toBe(4);
    expect(state.stale).toBe(true);
    expect(state.error).toEqual({
      code: 'READ_FAILED',
      dataStatus: 'unchanged',
      message: '读取地图失败；未写入、未改变任何数据。',
      nextStep: '未发生持久变更；修正后重试即可。',
    });
    state = acceptMapRead(state, {
      requestId: 3,
      queryKey: 'q2',
      result: { ok: false, code: 'STALE', dataStatus: 'unchanged', message: '已过期', nextStep: '重新读取' },
    });
    expect(state.phase).toBe('error');
    expect(state.dto?.revision).toBe(4);
  });

  it('property: responses for a non-current request id never change map state (fast-check)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 20 }), fc.integer({ min: 0, max: 40 }), (currentId, offset) => {
        let scoped = beginMapRead(initialMapReadState(), { queryKey: 'q', requestId: currentId });
        scoped = acceptMapRead(scoped, { requestId: currentId, queryKey: 'q', result: okDto(mapDtoOf({ revision: 2 })) });
        const before = scoped;
        const after = acceptMapRead(scoped, {
          requestId: currentId + offset + 1,
          queryKey: 'q',
          result: okDto(mapDtoOf({ revision: 8 })),
        });
        expect(after).toEqual(before);
        expect(after.dto?.revision).toBe(2);
      }),
      { seed: 20261229, numRuns: 40 },
    );
  });
});

describe('M11 map page: five states (normal / empty-or-disabled / error / in-progress / confirm focus)', () => {
  it('normal: renders provinces, routes, accepted-contract options and DTO-provided action reasons without recomputing availability', () => {
    const view = mapView(
      snapshotOf(),
      mapDtoOf({ actions: [FREE_ENABLED, CONTRACT_TRAVEL_ENABLED] }),
      { dto: contractsDtoOf(), error: null },
      controlsOf({ selectedProvinceId: 'shinobi-m3:province-p4', selectedContractId: 'contract_000002' }),
    );
    expect(view.listState).toBe('ready');
    expect(view.freeTravelAction).toEqual({ kind: 'start_free_travel', enabled: true, reason: null, reasonText: null });
    expect(view.contractTravelAction).toEqual({ kind: 'start_travel', enabled: true, reason: null, reasonText: null });
    expect(view.acceptedContracts.map((contract) => contract.contractId)).toEqual(['contract_000002']);
    expect(view.acceptedContracts[0]?.objectiveLabel).toBe('到达 第6省');
    expect(view.selectedContract?.contractId).toBe('contract_000002');
    expect(view.contractOptionsReason).toBeNull();
    expect(view.controlledProvinceLabel).toBe('隐叶村');

    // A DTO disabled reason is displayed as-is; the page never re-enables an engine-disabled action.
    const dtoReason = '受控角色正在进行其他活动';
    const disabled = mapView(
      snapshotOf(),
      mapDtoOf({ actions: [{ kind: 'start_free_travel', enabled: false, reason: dtoReason }, CONTRACT_TRAVEL_ENABLED] }),
      { dto: contractsDtoOf(), error: null },
      controlsOf({ selectedProvinceId: 'shinobi-m3:province-p4' }),
    );
    expect(disabled.freeTravelAction.enabled).toBe(false);
    expect(disabled.freeTravelAction.reason).toBe(dtoReason);
    expect(disabled.freeTravelAction.reasonText).toBe(dtoReason);

    // Even a DTO-enabled travel is gated visibly when no destination is selected (selection completeness only).
    const noSelection = mapView(
      snapshotOf(),
      mapDtoOf({ actions: [FREE_ENABLED, CONTRACT_TRAVEL_ENABLED] }),
      { dto: contractsDtoOf(), error: null },
      controlsOf(),
    );
    expect(noSelection.freeTravelAction.enabled).toBe(false);
    expect(noSelection.freeTravelAction.reasonText).toContain('请选择');
  });

  it('empty-or-disabled: explains an empty map and missing accepted contracts instead of faking an empty success', () => {
    const emptyMap = mapView(
      snapshotOf(),
      mapDtoOf({ provinces: [], controlledProvinceId: null, actions: [{ kind: 'start_free_travel', enabled: false, reason: '请选择目的地省份。' }, CONTRACT_TRAVEL_DISABLED] }),
      { dto: contractsDtoOf({ contracts: [] }), error: null },
      controlsOf(),
    );
    expect(emptyMap.listState).toBe('empty');
    expect(emptyMap.emptyTitle.length).toBeGreaterThan(0);
    expect(emptyMap.emptyDescription.length).toBeGreaterThan(0);
    expect(emptyMap.freeTravelAction.reasonText).toContain('请选择');
    expect(emptyMap.acceptedContracts).toEqual([]);
    expect(emptyMap.contractOptionsReason).toContain('没有已接受的合约');

    const noContractsRead = mapView(snapshotOf(), mapDtoOf(), { dto: null, error: null }, controlsOf());
    expect(noContractsRead.acceptedContracts).toEqual([]);
    expect(noContractsRead.contractOptionsReason).toContain('读取');
    const contractsError = mapView(
      snapshotOf(),
      mapDtoOf(),
      {
        dto: null,
        error: { code: 'READ_FAILED', dataStatus: 'unchanged', message: '读取合约失败；未写入、未改变任何数据。', nextStep: '重试。' },
      },
      controlsOf(),
    );
    expect(contractsError.contractOptionsReason).toContain('读取合约列表失败');
  });

  it('error: reports no-session, scope mismatch, invalid DTO and read failures as three-part errors', () => {
    const noSession = mapView(snapshotOf({ session: { kind: 'none' } }), mapDtoOf(), { dto: null, error: null }, controlsOf());
    expect(noSession.hasSession).toBe(false);
    expect(noSession.sessionError).not.toBeNull();
    expect(noSession.sessionError?.code).toBe('NOT_OPENED');
    expect(noSession.sessionError?.message).toContain('尚未打开世界');
    expect(noSession.sessionError?.dataStatusText.length).toBeGreaterThan(0);
    expect(noSession.sessionError?.nextStep.length).toBeGreaterThan(0);
    expect(noSession.listState).toBe('none');

    const mismatch = mapView(
      snapshotOf(),
      mapDtoOf({ scope: { engine: 'm6', worldId: 'world_other', branchId: 'main' } }),
      { dto: null, error: null },
      controlsOf(),
    );
    expect(mismatch.scopeRejected).toBe(true);
    expect(mismatch.listState).toBe('none');

    const invalid = mapView(
      snapshotOf(),
      mapDtoOf({ provinces: 'nope' as unknown as readonly MapProvinceDto[] }),
      { dto: null, error: null },
      controlsOf(),
    );
    expect(invalid.invalidDto).not.toBeNull();
    expect(invalid.listState).toBe('none');

    const noProjection = mapView(snapshotOf(), null, { dto: null, error: null }, controlsOf());
    expect(noProjection.listState).toBe('none');
    expect(noProjection.provinces).toEqual([]);
  });

  it('in-progress: disables both travel actions while an operation runs and shows active travel with its remaining months', () => {
    const running: OperationState = { status: 'running', id: 'op-1', label: '执行行动', cancelSupported: false };
    const view = mapView(
      snapshotOf({ operation: running }),
      mapDtoOf({
        actions: [FREE_ENABLED, CONTRACT_TRAVEL_ENABLED],
        activeTravel: {
          kind: 'contract',
          destinationProvinceId: 'shinobi-m3:province-p6',
          destinationLabel: '第6省',
          contractId: 'contract_000002',
          remainingMonths: 2,
        },
      }),
      { dto: contractsDtoOf(), error: null },
      controlsOf({ selectedProvinceId: 'shinobi-m3:province-p4', selectedContractId: 'contract_000002' }),
    );
    expect(view.operationRunning).toBe(true);
    expect(view.writeGateReason).toContain('执行行动');
    expect(view.freeTravelAction.enabled).toBe(false);
    expect(view.freeTravelAction.reasonText).toContain('执行行动');
    expect(view.contractTravelAction.enabled).toBe(false);
    expect(view.contractTravelAction.reasonText).toBe(view.writeGateReason);
    expect(view.activeTravel).not.toBeNull();
    expect(view.activeTravel?.kindLabel).toBe('合约行程');
    expect(view.activeTravel?.destinationLabel).toBe('第6省');
    expect(view.activeTravel?.remainingText).toContain('2');

    const readOnlyLock = mapView(
      snapshotOf({ session: sessionOf({ lock: 'read-only' }) }),
      mapDtoOf(),
      { dto: contractsDtoOf(), error: null },
      controlsOf({ selectedProvinceId: 'shinobi-m3:province-p4' }),
    );
    expect(readOnlyLock.freeTravelAction.enabled).toBe(false);
    expect(readOnlyLock.freeTravelAction.reasonText).toContain('只读');
  });

  it('M9 read-only: explains the forbidden reason and keeps DTO-disabled actions disabled (not-applicable confirm explained)', () => {
    const view = mapView(m9Snapshot(), m9MapDto(), { dto: null, error: null }, controlsOf({ selectedProvinceId: 'shinobi-m3:province-p4' }));
    expect(view.readOnly).not.toBeNull();
    expect(view.readOnly?.title).toBe('只读');
    expect(view.readOnly?.reason).toContain('标准与传承');
    expect(view.readOnly?.reason).toContain('只读');
    expect(view.listState).toBe('ready');
    expect(view.freeTravelAction.enabled).toBe(false);
    expect(view.freeTravelAction.reasonText).toContain('标准与传承');
    expect(view.contractTravelAction.enabled).toBe(false);
    expect(view.contractTravelAction.reasonText).toContain('标准与传承');
    // The write-confirm state does not apply in a read-only world, so no executable confirm request is offered.
    const request = buildMapFreeTravelRequest(view);
    expect(request).not.toBeNull();
    expect(request?.action.enabled).toBe(false);
    expect(request?.action.reason).toContain('标准与传承');
  });

  it('confirm focus: free travel opens the shared intent dialog with cost/reason/odds and revision-checked confirm', async () => {
    const destination = 'shinobi-m3:province-p4';
    const view = mapView(
      snapshotOf(),
      mapDtoOf(),
      { dto: contractsDtoOf(), error: null },
      controlsOf({ selectedProvinceId: destination }),
    );
    const request = buildMapFreeTravelRequest(view);
    expect(request).not.toBeNull();
    expect(request?.id).toBe(mapFreeTravelConfirmTarget());
    expect(request?.intent).toEqual({ kind: 'start_free_travel', destinationProvinceId: destination });
    expect(request?.title).toContain('自由旅行');
    expect(request?.title).toContain('第4省');
    expect(request?.costText).toContain('占用行动');
    expect(request?.costText).not.toContain('%');

    const preflightCalls: UiIntent[] = [];
    const executeCalls: UiIntent[] = [];
    const preflight: PreflightResult = {
      revision: 3,
      allowed: true,
      reason: null,
      caution: null,
      odds: { kind: 'chance', chanceBP: 6250 },
    };
    let outcome: IntentOutcome | null = null;
    const controller = createIntentDialogController({
      id: request!.id,
      title: request!.title,
      intent: request!.intent,
      action: { kind: request!.action.kind, enabled: request!.action.enabled, reason: request!.action.reason },
      costText: request!.costText,
      preflight: async (intent) => {
        preflightCalls.push(intent);
        return { ok: true, value: preflight };
      },
      execute: async (intent) => {
        executeCalls.push(intent);
        outcome = { revision: 4, dashboard: dashboardOf({ revision: 4 }), events: [] };
        return { ok: true, value: outcome };
      },
      onClose: () => undefined,
    });
    const loading = controller.model();
    expect(loading.phase).toBe('loading');
    expect(loading.canConfirm).toBe(false);
    const opened = await controller.open();
    expect(preflightCalls).toEqual([request!.intent]);
    expect(opened.phase).toBe('ready');
    expect(opened.canConfirm).toBe(true);
    expect(opened.costText).toBe(request!.costText);
    expect(opened.reasonText).toBe('引擎预检通过。');
    expect(opened.oddsText).toBe(formatPreflightOdds(preflight.odds));

    const vnode = intentDialogView(opened);
    const text = textOf(vnode);
    expect(text).toContain('自由旅行：第4省');
    expect(text).toContain('占用行动');
    expect(text).toContain('引擎预检通过。');
    expect(text).toContain(formatPreflightOdds(preflight.odds));
    const dialogs = findAll(vnode, (node) => node.type === Dialog);
    expect(dialogs).toHaveLength(1);
    expect((dialogs[0]?.props as { open?: boolean }).open).toBe(true);
    // Focus enters the shared modal dialog on its safe cancel action by default.
    expect((dialogs[0]?.props as { initialFocus?: string }).initialFocus).toBeUndefined();
    const confirmButton = findAll(vnode, (node) => node.type === Button && node.props.id === `${request!.id}-confirm`);
    expect(confirmButton).toHaveLength(1);
    expect(confirmButton[0]?.props.disabled).not.toBe(true);

    // Stale revision refuses execution and marks the dialog failed with a retry path.
    expect(await controller.confirm(99)).toBeNull();
    expect(executeCalls).toHaveLength(0);
    const stale = controller.model();
    expect(stale.phase).toBe('failed');
    expect(stale.failure?.code).toBe('STALE_REVISION');
    expect(stale.canRetry).toBe(true);
    const staleView = intentDialogView(stale);
    const staleConfirm = findAll(staleView, (node) => node.type === Button && node.props.id === `${request!.id}-confirm`);
    expect(staleConfirm[0]?.props.disabled).toBe(true);

    const confirmed = await controller.confirm(3);
    expect(confirmed?.ok).toBe(true);
    expect(executeCalls).toEqual([request!.intent]);
    expect(controller.model().phase).toBe('submitted');
    expect(outcome).not.toBeNull();
  });

  it('confirm focus: disabled DTO actions cannot be confirmed and contract travel builds the contract intent', async () => {
    const disabledView = mapView(
      snapshotOf(),
      mapDtoOf({ actions: [FREE_DISABLED, CONTRACT_TRAVEL_DISABLED] }),
      { dto: contractsDtoOf(), error: null },
      controlsOf({ selectedProvinceId: 'shinobi-m3:province-p4' }),
    );
    const blockedRequest = buildMapFreeTravelRequest(disabledView)!;
    const controller = createIntentDialogController({
      id: blockedRequest.id,
      title: blockedRequest.title,
      intent: blockedRequest.intent,
      action: blockedRequest.action,
      costText: blockedRequest.costText,
      preflight: async () => ({ ok: true, value: { revision: 3, allowed: true, reason: null, caution: null, odds: { kind: 'none' } } }),
      execute: async () => {
        throw new Error('disabled action must never execute');
      },
      onClose: () => undefined,
    });
    const opened = await controller.open();
    expect(opened.canConfirm).toBe(false);
    expect(opened.reasonText).toBe('已在该目的地。');
    const vnode = intentDialogView(opened);
    const confirm = findAll(vnode, (node) => node.type === Button && node.props.id === `${blockedRequest.id}-confirm`);
    expect(confirm[0]?.props.disabled).toBe(true);
    expect(await controller.confirm(3)).toBeNull();

    const contractView = mapView(
      snapshotOf(),
      mapDtoOf(),
      { dto: contractsDtoOf(), error: null },
      controlsOf({ selectedProvinceId: 'shinobi-m3:province-p4', selectedContractId: 'contract_000002' }),
    );
    const contractRequest = buildMapContractTravelRequest(contractView);
    expect(contractRequest?.intent).toEqual({ kind: 'start_travel', contractId: 'contract_000002' });
    expect(contractRequest?.title).toContain('合约行程');
    expect(contractRequest?.costText).toContain('第 12 月');

    const missingContract = mapView(
      snapshotOf(),
      mapDtoOf(),
      { dto: contractsDtoOf(), error: null },
      controlsOf({ selectedProvinceId: 'shinobi-m3:province-p4' }),
    );
    expect(buildMapContractTravelRequest(missingContract)).toBeNull();
    expect(missingContract.contractTravelAction.enabled).toBe(false);
    expect(missingContract.contractTravelAction.reasonText).toContain('请选择已接受的合约');
  });

  it('property: odds shown by the map confirm are the engine preflight odds verbatim (fast-check)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 10_000 }), fc.integer({ min: 0, max: 40 }), (chanceBP, revision) => {
        const preflight: PreflightResult = {
          revision,
          allowed: true,
          reason: null,
          caution: null,
          odds: { kind: 'chance', chanceBP },
        };
        const model: IntentDialogModel = {
          id: 'd',
          title: '自由旅行：第4省',
          intent: { kind: 'start_free_travel', destinationProvinceId: 'shinobi-m3:province-p4' },
          action: { kind: 'start_free_travel', enabled: true, reason: null },
          costText: '占用行动',
          phase: 'ready',
          preflight,
          oddsText: formatPreflightOdds(preflight.odds),
          reasonText: '引擎预检通过。',
          cautionText: preflight.caution,
          failure: null,
          canConfirm: true,
          canRetry: false,
          onClose: () => undefined,
          onConfirm: () => undefined,
          onRetry: () => undefined,
        };
        const text = textOf(intentDialogView(model));
        expect(text).toContain(formatPreflightOdds({ kind: 'chance', chanceBP }));
        expect(model.oddsText).toBe(formatPreflightOdds({ kind: 'chance', chanceBP }));
      }),
      { seed: 20261229, numRuns: 30 },
    );
  });
});
