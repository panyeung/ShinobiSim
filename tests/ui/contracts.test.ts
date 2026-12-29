import { readFileSync } from 'node:fs';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { DataStatus, PortResult } from '../../src/ui/adapters/port';
import type { AccountDto, ContractDto, ContractsDomainDto, DomainActionDto } from '../../src/ui/domains';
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
  type IntentDialogModel,
} from '../../src/ui/parts/intent-dialog';
import ContractsPage, {
  CONTRACTS_ACCEPT_DIALOG_ID,
  CONTRACTS_CANCEL_DIALOG_ID,
  CONTRACTS_CREATE_DIALOG_ID,
  CONTRACTS_TRANSFER_DIALOG_ID,
  acceptContractsRead,
  beginContractsRead,
  buildAcceptContractRequest,
  buildCancelContractRequest,
  buildCreateContractRequest,
  buildTransferRequest,
  contractsQuery,
  contractsQueryKey,
  contractsView,
  defaultContractCreateControls,
  defaultContractTransferControls,
  defaultContractsControls,
  initialContractsReadState,
  type ContractsControls,
  type ContractsReadState,
  type ProvincesInput,
} from '../../src/ui/pages/contracts';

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

const ACCOUNTS: readonly AccountDto[] = [
  {
    accountId: 'account_hidden_leaf_food',
    label: '隐叶村 · 食物',
    balances: [
      { resourceId: 'food', label: '食物', quantity: 100 },
      { resourceId: 'materials', label: '材料', quantity: 50 },
    ],
  },
  {
    accountId: 'account_river_food',
    label: '河畔渡口 · 食物',
    balances: [{ resourceId: 'food', label: '食物', quantity: 20 }],
  },
  {
    accountId: 'account_escrow_1',
    label: '托管账户 contract_000001 · 食物',
    balances: [{ resourceId: 'food', label: '食物', quantity: 10 }],
  },
];

const CONTRACTS: readonly ContractDto[] = [
  {
    contractId: 'contract_000001',
    status: 'open',
    statusLabel: '待接受',
    objective: { kind: 'reach_province', targetProvinceId: 'shinobi-m3:province-p4' },
    objectiveLabel: '到达 第4省',
    deadlineMonthIndex: 12,
    rewardResourceId: 'food',
    rewardQuantity: 10,
    rewardLabel: '食物 ×10',
  },
  {
    contractId: 'contract_000002',
    status: 'accepted',
    statusLabel: '已接受',
    objective: { kind: 'deliver_resource', resourceId: 'food', quantity: 5, destinationAccountId: 'account_river_food' },
    objectiveLabel: '交付 食物 ×5 到 河畔渡口',
    deadlineMonthIndex: 18,
    rewardResourceId: 'materials',
    rewardQuantity: 2,
    rewardLabel: '材料 ×2',
  },
];

const CREATE_ENABLED: DomainActionDto = { kind: 'create_contract', enabled: true, reason: null };
const ACCEPT_ENABLED: DomainActionDto = { kind: 'accept_contract', enabled: true, reason: null };
const CANCEL_ENABLED: DomainActionDto = { kind: 'cancel_contract', enabled: true, reason: null };
const TRANSFER_ENABLED: DomainActionDto = { kind: 'transfer_resources', enabled: true, reason: null };

const PROVINCES: ProvincesInput = {
  provinces: [
    { id: 'shinobi-m3:province-p4', label: '第4省' },
    { id: 'shinobi-m1:location-river-crossing', label: '河畔渡口' },
  ],
  loading: false,
  error: null,
};

function contractsDtoOf(overrides: Partial<ContractsDomainDto> = {}): ContractsDomainDto {
  return {
    domain: 'contracts',
    scope: SCOPE,
    revision: 3,
    targets: CONTRACTS.map((contract) => ({ kind: 'contract', id: contract.contractId, label: contract.objectiveLabel })),
    actions: [CREATE_ENABLED, ACCEPT_ENABLED, CANCEL_ENABLED, TRANSFER_ENABLED],
    controlledCharacterId: CONTROLLED.characterId,
    contracts: CONTRACTS,
    accounts: ACCOUNTS,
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
    route: { id: 'contracts', params: {} },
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

function m9ContractsDto(): ContractsDomainDto {
  const reason = '当前是「标准与传承」世界：合约与账目只读，不支持发布、接受、撤销合约与转移资源。';
  return contractsDtoOf({
    scope: M9_SCOPE,
    actions: [
      { kind: 'create_contract', enabled: false, reason },
      { kind: 'accept_contract', enabled: false, reason },
      { kind: 'cancel_contract', enabled: false, reason },
      { kind: 'transfer_resources', enabled: false, reason },
    ],
  });
}

function controlsOf(overrides: Partial<ContractsControls> = {}): ContractsControls {
  return {
    create: { ...defaultContractCreateControls(), ...(overrides.create ?? {}) },
    transfer: { ...defaultContractTransferControls(), ...(overrides.transfer ?? {}) },
  };
}

function validReachControls(overrides: Partial<ContractsControls['create']> = {}): ContractsControls {
  return controlsOf({
    create: {
      ...defaultContractCreateControls(),
      issuerAccountId: 'account_hidden_leaf_food',
      objectiveKind: 'reach_province',
      targetProvinceId: 'shinobi-m3:province-p4',
      deadlineMonthIndex: '16',
      rewardResourceId: 'food',
      rewardQuantity: '10',
      ...overrides,
    },
  });
}

function validDeliverControls(overrides: Partial<ContractsControls['create']> = {}): ContractsControls {
  return controlsOf({
    create: {
      ...defaultContractCreateControls(),
      issuerAccountId: 'account_hidden_leaf_food',
      objectiveKind: 'deliver_resource',
      resourceId: 'food',
      deliverQuantity: '5',
      destinationAccountId: 'account_river_food',
      deadlineMonthIndex: '20',
      rewardResourceId: 'materials',
      rewardQuantity: '2',
      ...overrides,
    },
  });
}

function validTransferControls(overrides: Partial<ContractsControls['transfer']> = {}): ContractsControls {
  return controlsOf({
    transfer: {
      sourceAccountId: 'account_hidden_leaf_food',
      destinationAccountId: 'account_river_food',
      resourceId: 'food',
      quantity: '5',
      ...overrides,
    },
  });
}

function okDto(value: ContractsDomainDto): PortResult<ContractsDomainDto> {
  return { ok: true, value };
}

function failed(code = 'READ_FAILED', dataStatus: DataStatus = 'unchanged'): PortResult<ContractsDomainDto> {
  return {
    ok: false,
    code,
    dataStatus,
    message: '读取合约与账目失败；未写入、未改变任何数据。',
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

describe('M11 contracts page: module boundaries', () => {
  it('default-exports a page component that only imports UI-layer modules', () => {
    expect(typeof ContractsPage).toBe('function');
    const source = readFileSync(new URL('../../src/ui/pages/contracts.tsx', import.meta.url), 'utf8');
    expect(source).not.toMatch(/from ['"][^'"]*\/(app|simulation|workers|persistence)\//);
    expect(source).not.toMatch(/import\(['"][^'"]*\/(app|simulation|workers|persistence)\//);
    expect(source).not.toMatch(/from ['"]three['"]/);
  });
});

describe('M11 contracts page: form validation, query keys and read race handling', () => {
  it('defaults all create/transfer form fields to blank and zeros', () => {
    expect(defaultContractsControls()).toEqual({
      create: {
        issuerAccountId: '',
        objectiveKind: 'reach_province',
        targetProvinceId: '',
        resourceId: '',
        deliverQuantity: '',
        destinationAccountId: '',
        deadlineMonthIndex: '',
        rewardResourceId: '',
        rewardQuantity: '',
      },
      transfer: {
        sourceAccountId: '',
        destinationAccountId: '',
        resourceId: '',
        quantity: '',
      },
    });
  });

  it('validates create-contract fields without clamping and builds both objective kinds', () => {
    const reachView = contractsView(snapshotOf(), contractsDtoOf(), PROVINCES, validReachControls());
    const reach = buildCreateContractRequest(reachView);
    expect(reach.ok).toBe(true);
    if (reach.ok) {
      expect(reach.request.id).toBe(CONTRACTS_CREATE_DIALOG_ID);
      expect(reach.request.intent).toEqual({
        kind: 'create_contract',
        issuerAccountId: 'account_hidden_leaf_food',
        objective: { kind: 'reach_province', targetProvinceId: 'shinobi-m3:province-p4' },
        deadlineMonthIndex: 16,
        rewardResourceId: 'food',
        rewardQuantity: 10,
      });
    }

    const deliverView = contractsView(snapshotOf(), contractsDtoOf(), PROVINCES, validDeliverControls());
    const deliver = buildCreateContractRequest(deliverView);
    expect(deliver.ok).toBe(true);
    if (deliver.ok) {
      expect(deliver.request.intent).toEqual({
        kind: 'create_contract',
        issuerAccountId: 'account_hidden_leaf_food',
        objective: {
          kind: 'deliver_resource',
          resourceId: 'food',
          quantity: 5,
          destinationAccountId: 'account_river_food',
        },
        deadlineMonthIndex: 20,
        rewardResourceId: 'materials',
        rewardQuantity: 2,
      });
    }

    const blank = buildCreateContractRequest(contractsView(snapshotOf(), contractsDtoOf(), PROVINCES, controlsOf()));
    expect(blank.ok).toBe(false);
    if (!blank.ok) {
      expect(blank.errors.issuerAccountId).toContain('发行账户');
      expect(blank.errors.targetProvinceId).toContain('目标省份');
      expect(blank.errors.deadlineMonthIndex).toContain('期限');
      expect(blank.errors.rewardResourceId).toContain('酬劳资源');
      expect(blank.errors.rewardQuantity).toContain('酬劳数量');
    }

    for (const badDeadline of ['-1', '1.5', 'abc', '1e2', '']) {
      const build = buildCreateContractRequest(contractsView(snapshotOf(), contractsDtoOf(), PROVINCES, validReachControls({ deadlineMonthIndex: badDeadline })));
      expect(build.ok, `deadline=${badDeadline}`).toBe(false);
      if (!build.ok) expect(build.errors.deadlineMonthIndex).toContain('期限');
    }
    for (const badQuantity of ['0', '-3', '2.5', 'many', '']) {
      const build = buildCreateContractRequest(contractsView(snapshotOf(), contractsDtoOf(), PROVINCES, validReachControls({ rewardQuantity: badQuantity })));
      expect(build.ok, `rewardQuantity=${badQuantity}`).toBe(false);
      if (!build.ok) expect(build.errors.rewardQuantity).toContain('酬劳数量');
    }
    const unknownIssuer = buildCreateContractRequest(contractsView(snapshotOf(), contractsDtoOf(), PROVINCES, validReachControls({ issuerAccountId: 'account_missing' })));
    expect(unknownIssuer.ok).toBe(false);
    if (!unknownIssuer.ok) expect(unknownIssuer.errors.issuerAccountId).toContain('发行账户');

    const badDeliver = buildCreateContractRequest(contractsView(snapshotOf(), contractsDtoOf(), PROVINCES, validDeliverControls({ deliverQuantity: '0', destinationAccountId: '' })));
    expect(badDeliver.ok).toBe(false);
    if (!badDeliver.ok) {
      expect(badDeliver.errors.deliverQuantity).toContain('交付数量');
      expect(badDeliver.errors.destinationAccountId).toContain('交付账户');
    }
  });

  it('validates transfer fields without clamping and builds the transfer intent', () => {
    const view = contractsView(snapshotOf(), contractsDtoOf(), PROVINCES, validTransferControls());
    const build = buildTransferRequest(view);
    expect(build.ok).toBe(true);
    if (build.ok) {
      expect(build.request.id).toBe(CONTRACTS_TRANSFER_DIALOG_ID);
      expect(build.request.intent).toEqual({
        kind: 'transfer_resources',
        sourceAccountId: 'account_hidden_leaf_food',
        destinationAccountId: 'account_river_food',
        resourceId: 'food',
        quantity: 5,
      });
    }
    const blank = buildTransferRequest(contractsView(snapshotOf(), contractsDtoOf(), PROVINCES, controlsOf()));
    expect(blank.ok).toBe(false);
    if (!blank.ok) {
      expect(blank.errors.sourceAccountId).toContain('转出账户');
      expect(blank.errors.destinationAccountId).toContain('转入账户');
      expect(blank.errors.resourceId).toContain('资源');
      expect(blank.errors.quantity).toContain('数量');
    }
    for (const badQuantity of ['0', '-1', '1.2', 'x']) {
      const bad = buildTransferRequest(contractsView(snapshotOf(), contractsDtoOf(), PROVINCES, validTransferControls({ quantity: badQuantity })));
      expect(bad.ok, `quantity=${badQuantity}`).toBe(false);
    }
  });

  it('builds session-bound queries and scope-bound keys that ignore revision', () => {
    const query = contractsQuery(snapshotOf());
    expect(query).toEqual({ kind: 'contracts' });
    expect(contractsQuery(snapshotOf({ session: { kind: 'none' } }))).toBeNull();
    const key = contractsQueryKey(snapshotOf(), query!);
    expect(key).not.toBeNull();
    expect(contractsQueryKey(snapshotOf({ session: sessionOf({ revision: 99 }) }), query!)).toBe(key);
    expect(contractsQueryKey(snapshotOf({ session: sessionOf({ epoch: 2 }) }), query!)).not.toBe(key);
    expect(contractsQueryKey(m9Snapshot(), query!)).not.toBe(key);
    expect(contractsQueryKey(snapshotOf({ session: { kind: 'none' } }), query!)).toBeNull();
  });

  it('ignores out-of-order responses and keeps the old projection as not-latest on same-query failure', () => {
    let state: ContractsReadState = initialContractsReadState();
    state = beginContractsRead(state, { queryKey: 'q1', requestId: 1 });
    state = beginContractsRead(state, { queryKey: 'q2', requestId: 2 });
    state = acceptContractsRead(state, { requestId: 1, queryKey: 'q1', result: okDto(contractsDtoOf({ revision: 9 })) });
    expect(state.dto).toBeNull();
    expect(state.phase).toBe('loading');
    state = acceptContractsRead(state, { requestId: 2, queryKey: 'q2', result: okDto(contractsDtoOf({ revision: 4 })) });
    expect(state.phase).toBe('ready');
    expect(state.dto?.revision).toBe(4);

    state = beginContractsRead(state, { queryKey: 'q2', requestId: 3 });
    state = acceptContractsRead(state, { requestId: 3, queryKey: 'q2', result: failed() });
    expect(state.phase).toBe('error');
    expect(state.dto?.revision).toBe(4);
    expect(state.stale).toBe(true);
    expect(state.error?.code).toBe('READ_FAILED');
  });

  it('property: late responses for another request id never land in the contracts state (fast-check)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 20 }), fc.integer({ min: 0, max: 40 }), (currentId, offset) => {
        let scoped = beginContractsRead(initialContractsReadState(), { queryKey: 'q', requestId: currentId });
        scoped = acceptContractsRead(scoped, { requestId: currentId, queryKey: 'q', result: okDto(contractsDtoOf({ revision: 2 })) });
        const before = scoped;
        const after = acceptContractsRead(scoped, {
          requestId: currentId + offset + 1,
          queryKey: 'q',
          result: okDto(contractsDtoOf({ revision: 8 })),
        });
        expect(after).toEqual(before);
        expect(after.dto?.revision).toBe(2);
      }),
      { seed: 20261229, numRuns: 40 },
    );
  });
});

describe('M11 contracts page: five states (normal / empty-or-disabled / error / in-progress / confirm focus)', () => {
  it('normal: shows contracts with status, deadline, reward, ledger balances and DTO-provided actions', () => {
    const view = contractsView(snapshotOf(), contractsDtoOf(), PROVINCES, controlsOf());
    expect(view.listState).toBe('ready');
    expect(view.contracts).toHaveLength(2);
    const open = view.contracts.find((contract) => contract.contractId === 'contract_000001');
    expect(open?.statusLabel).toBe('待接受');
    expect(open?.deadlineText).toBe('第 12 月');
    expect(open?.rewardLabel).toBe('食物 ×10');
    expect(open?.canAccept).toBe(true);
    expect(open?.canCancel).toBe(true);
    expect(open?.acceptAction.enabled).toBe(true);
    expect(open?.cancelAction.enabled).toBe(true);
    const accepted = view.contracts.find((contract) => contract.contractId === 'contract_000002');
    expect(accepted?.statusLabel).toBe('已接受');
    expect(accepted?.canAccept).toBe(false);
    expect(accepted?.canCancel).toBe(true);
    expect(accepted?.acceptAction.enabled).toBe(false);
    expect(accepted?.acceptAction.reasonText).toContain('不能接受');

    expect(view.accounts.map((account) => account.label)).toEqual([
      '隐叶村 · 食物',
      '河畔渡口 · 食物',
      '托管账户 contract_000001 · 食物',
    ]);
    expect(view.accounts[0]?.balances.map((balance) => `${balance.label}${balance.quantity}`)).toEqual(['食物100', '材料50']);
    expect(view.createForm.issuerOptions.map((option) => option.label)).toContain('隐叶村 · 食物');
    expect(view.createForm.resourceOptions.map((option) => option.label)).toContain('食物');
    expect(view.createForm.provinceOptions.map((option) => option.label)).toEqual(['第4省', '河畔渡口']);
    expect(view.createForm.submitAction.enabled).toBe(true);
    expect(view.transferForm.submitAction.enabled).toBe(true);

    // A DTO-disabled reason is shown verbatim; the page never re-derives availability.
    const disabledReason = '没有在世的受控角色';
    const disabled = contractsView(
      snapshotOf(),
      contractsDtoOf({
        actions: [
          { kind: 'create_contract', enabled: false, reason: disabledReason },
          { kind: 'accept_contract', enabled: false, reason: disabledReason },
          { kind: 'cancel_contract', enabled: false, reason: disabledReason },
          { kind: 'transfer_resources', enabled: false, reason: disabledReason },
        ],
      }),
      PROVINCES,
      controlsOf(),
    );
    expect(disabled.createForm.submitAction.enabled).toBe(false);
    expect(disabled.createForm.submitAction.reasonText).toBe(disabledReason);
    expect(disabled.transferForm.submitAction.reasonText).toBe(disabledReason);
    expect(disabled.contracts.every((contract) => contract.acceptAction.reasonText === disabledReason)).toBe(true);
  });

  it('empty-or-disabled: explains no contracts, empty ledger, missing provinces and keeps filled forms on a disabled action', () => {
    const empty = contractsView(
      snapshotOf(),
      contractsDtoOf({ contracts: [], accounts: [] }),
      { provinces: [], loading: false, error: null },
      validReachControls(),
    );
    expect(empty.listState).toBe('empty');
    expect(empty.emptyTitle.length).toBeGreaterThan(0);
    expect(empty.emptyDescription.length).toBeGreaterThan(0);
    expect(empty.accounts).toEqual([]);
    expect(empty.accountsEmptyText).toContain('暂无账户');
    expect(empty.createForm.provinceOptions).toEqual([]);
    expect(empty.createForm.provincesReason).toContain('没有可用省份');
    expect(empty.createForm.resourceOptions).toEqual([]);
    expect(empty.contracts).toEqual([]);

    const provinceError = contractsView(
      snapshotOf(),
      contractsDtoOf(),
      {
        provinces: [],
        loading: false,
        error: { code: 'READ_FAILED', dataStatus: 'unchanged', message: '读取地图失败；未写入、未改变任何数据。', nextStep: '重试。' },
      },
      controlsOf(),
    );
    expect(provinceError.createForm.provincesReason).toContain('读取省份列表失败');
    const provincesLoading = contractsView(snapshotOf(), contractsDtoOf(), { provinces: [], loading: true, error: null }, controlsOf());
    expect(provincesLoading.createForm.provincesReason).toContain('正在读取');

    // No write permission: the reason is visible while the user's form values stay intact.
    const noPermission = contractsView(
      snapshotOf(),
      contractsDtoOf({
        actions: [
          { kind: 'create_contract', enabled: false, reason: '没有在世的受控角色' },
          ACCEPT_ENABLED,
          CANCEL_ENABLED,
          TRANSFER_ENABLED,
        ],
      }),
      PROVINCES,
      validDeliverControls(),
    );
    expect(noPermission.createForm.submitAction.enabled).toBe(false);
    expect(noPermission.createForm.submitAction.reasonText).toBe('没有在世的受控角色');
    expect(noPermission.createForm.values).toEqual(validDeliverControls().create);
    expect(noPermission.createForm.values.deliverQuantity).toBe('5');
  });

  it('error: reports no-session, scope mismatch, invalid DTO and a missing projection', () => {
    const noSession = contractsView(snapshotOf({ session: { kind: 'none' } }), contractsDtoOf(), PROVINCES, controlsOf());
    expect(noSession.hasSession).toBe(false);
    expect(noSession.sessionError?.code).toBe('NOT_OPENED');
    expect(noSession.sessionError?.message).toContain('尚未打开世界');
    expect(noSession.sessionError?.dataStatusText.length).toBeGreaterThan(0);
    expect(noSession.sessionError?.nextStep.length).toBeGreaterThan(0);
    expect(noSession.listState).toBe('none');

    const mismatch = contractsView(
      snapshotOf(),
      contractsDtoOf({ scope: { engine: 'm6', worldId: 'world_other', branchId: 'main' } }),
      PROVINCES,
      controlsOf(),
    );
    expect(mismatch.scopeRejected).toBe(true);
    const invalid = contractsView(
      snapshotOf(),
      contractsDtoOf({ contracts: 'nope' as unknown as ContractsDomainDto['contracts'] }),
      PROVINCES,
      controlsOf(),
    );
    expect(invalid.invalidDto).not.toBeNull();
    const noProjection = contractsView(snapshotOf(), null, PROVINCES, controlsOf());
    expect(noProjection.listState).toBe('none');
    expect(noProjection.contracts).toEqual([]);
  });

  it('in-progress: disables every write while an operation runs and shows an accepted contract as in progress', () => {
    const running: OperationState = { status: 'running', id: 'op-3', label: '执行行动', cancelSupported: false };
    const view = contractsView(snapshotOf({ operation: running }), contractsDtoOf(), PROVINCES, {
      create: validReachControls().create,
      transfer: validTransferControls().transfer,
    });
    expect(view.operationRunning).toBe(true);
    expect(view.writeGateReason).toContain('执行行动');
    expect(view.createForm.submitAction.enabled).toBe(false);
    expect(view.createForm.submitAction.reasonText).toContain('执行行动');
    expect(view.transferForm.submitAction.enabled).toBe(false);
    expect(view.transferForm.submitAction.reasonText).toContain('执行行动');
    expect(view.contracts.every((contract) => !contract.acceptAction.enabled && !contract.cancelAction.enabled)).toBe(true);
    expect(view.contracts.find((contract) => contract.contractId === 'contract_000002')?.statusLabel).toBe('已接受');

    const readOnlyLock = contractsView(
      snapshotOf({ session: sessionOf({ lock: 'read-only' }) }),
      contractsDtoOf(),
      PROVINCES,
      controlsOf(),
    );
    expect(readOnlyLock.createForm.submitAction.enabled).toBe(false);
    expect(readOnlyLock.createForm.submitAction.reasonText).toContain('只读');
  });

  it('M9 read-only: explains the forbidden reason while forms keep their values and disabled reasons', () => {
    const view = contractsView(m9Snapshot(), m9ContractsDto(), PROVINCES, validReachControls());
    expect(view.readOnly).not.toBeNull();
    expect(view.readOnly?.reason).toContain('标准与传承');
    expect(view.readOnly?.reason).toContain('只读');
    expect(view.listState).toBe('ready');
    expect(view.createForm.submitAction.enabled).toBe(false);
    expect(view.createForm.submitAction.reasonText).toContain('标准与传承');
    expect(view.transferForm.submitAction.enabled).toBe(false);
    expect(view.transferForm.submitAction.reasonText).toContain('标准与传承');
    expect(view.contracts.every((contract) => !contract.acceptAction.enabled && !contract.cancelAction.enabled)).toBe(true);
    expect(view.createForm.values).toEqual(validReachControls().create);
    // Confirm state is not applicable for M9 writes; the disabled reason explains why.
    expect(view.contracts.every((contract) => contract.acceptAction.reasonText?.includes('标准与传承'))).toBe(true);
  });

  it('confirm focus: create contract shows deadline and cost before confirm and guards confirm by revision', async () => {
    const view = contractsView(snapshotOf(), contractsDtoOf(), PROVINCES, validReachControls());
    const build = buildCreateContractRequest(view);
    expect(build.ok).toBe(true);
    if (!build.ok) return;
    const request = build.request;
    expect(request.id).toBe(CONTRACTS_CREATE_DIALOG_ID);
    expect(request.title).toContain('发布合约');
    expect(request.title).toContain('到达 第4省');
    expect(request.costText).toContain('期限：第 16 月');
    expect(request.costText).toContain('酬劳：10 食物');
    expect(request.costText).toContain('发行账户：隐叶村 · 食物');

    const preflightCalls: UiIntent[] = [];
    const executeCalls: UiIntent[] = [];
    const preflight: PreflightResult = { revision: 3, allowed: true, reason: null, caution: null, odds: { kind: 'none' } };
    let executed = 0;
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
        executed += 1;
        const outcome: IntentOutcome = { revision: 4, dashboard: dashboardOf({ revision: 4 }), events: [] };
        return { ok: true, value: outcome };
      },
      onClose: () => undefined,
    });
    const opened = await controller.open();
    expect(preflightCalls).toEqual([request.intent]);
    expect(opened.phase).toBe('ready');
    expect(opened.canConfirm).toBe(true);
    expect(opened.costText).toContain('期限：第 16 月');
    expect(opened.oddsText).toBe(formatPreflightOdds({ kind: 'none' }));
    const vnode = intentDialogView(opened);
    const text = textOf(vnode);
    expect(text).toContain('发布合约：到达 第4省');
    expect(text).toContain('期限：第 16 月');
    expect(text).toContain('确定（不显示概率）');
    const dialogs = findAll(vnode, (node) => node.type === Dialog);
    expect(dialogs).toHaveLength(1);
    expect((dialogs[0]?.props as { open?: boolean }).open).toBe(true);
    expect((dialogs[0]?.props as { initialFocus?: string }).initialFocus).toBeUndefined();
    const confirm = findAll(vnode, (node) => node.type === Button && node.props.id === `${request.id}-confirm`);
    expect(confirm).toHaveLength(1);

    expect(await controller.confirm(99)).toBeNull();
    expect(executeCalls).toHaveLength(0);
    expect(controller.model().failure?.code).toBe('STALE_REVISION');
    expect(controller.model().canRetry).toBe(true);
    const staleView = intentDialogView(controller.model());
    const staleConfirm = findAll(staleView, (node) => node.type === Button && node.props.id === `${request.id}-confirm`);
    expect(staleConfirm[0]?.props.disabled).toBe(true);

    const confirmed = await controller.confirm(3);
    expect(confirmed?.ok).toBe(true);
    expect(executeCalls).toEqual([request.intent]);
    expect(executed).toBe(1);
  });

  it('confirm focus: accept, cancel and transfer build the right intents and keep the form on execute rejection', async () => {
    const view = contractsView(snapshotOf(), contractsDtoOf(), PROVINCES, validTransferControls());
    const accept = buildAcceptContractRequest(view, 'contract_000001');
    expect(accept?.id).toBe(CONTRACTS_ACCEPT_DIALOG_ID);
    expect(accept?.intent).toEqual({ kind: 'accept_contract', contractId: 'contract_000001' });
    expect(accept?.title).toContain('接受合约');
    expect(accept?.costText).toContain('期限：第 12 月');
    expect(accept?.costText).toContain('酬劳：食物 ×10');
    expect(buildAcceptContractRequest(view, 'contract_000002')).toBeNull();

    const cancel = buildCancelContractRequest(view, 'contract_000002');
    expect(cancel?.id).toBe(CONTRACTS_CANCEL_DIALOG_ID);
    expect(cancel?.intent).toEqual({ kind: 'cancel_contract', contractId: 'contract_000002' });
    expect(cancel?.title).toContain('撤销合约');
    expect(buildCancelContractRequest(view, 'missing')).toBeNull();

    const transferBuild = buildTransferRequest(view);
    expect(transferBuild.ok).toBe(true);
    if (!transferBuild.ok) return;
    const transfer = transferBuild.request;
    expect(transfer.costText).toContain('转出 5 食物');
    expect(transfer.costText).toContain('从 隐叶村 · 食物');
    expect(transfer.costText).toContain('至 河畔渡口 · 食物');

    // Execute rejection shows three-part failure while the page's form controls are untouched.
    const failing = createIntentDialogController({
      id: transfer.id,
      title: transfer.title,
      intent: transfer.intent,
      action: transfer.action,
      costText: transfer.costText,
      preflight: async () => ({ ok: true, value: { revision: 3, allowed: true, reason: null, caution: null, odds: { kind: 'none' } } }),
      execute: async () => ({
        ok: false,
        code: 'OFFICE_PERMISSION_DENIED',
        dataStatus: 'unchanged',
        message: '执行行动失败：当前角色没有该账户的支出权限；未写入、未改变任何数据。',
        nextStep: '未发生持久变更；修正后重试即可。',
      }),
      onClose: () => undefined,
    });
    await failing.open();
    const rejected = await failing.confirm(3);
    expect(rejected?.ok).toBe(false);
    const failedModel = failing.model();
    expect(failedModel.phase).toBe('failed');
    expect(failedModel.failure?.message).toContain('权限');
    expect(failedModel.failure?.message).toContain('未写入');
    expect(failedModel.canRetry).toBe(true);
    // The form values that produced the intent are still present for a retry.
    const retryView = contractsView(snapshotOf(), contractsDtoOf(), PROVINCES, controlsOf({
      transfer: validTransferControls().transfer,
    }));
    expect(retryView.transferForm.values).toEqual(validTransferControls().transfer);

    const disabled = contractsView(
      snapshotOf(),
      contractsDtoOf({ actions: [CREATE_ENABLED, ACCEPT_ENABLED, CANCEL_ENABLED, { kind: 'transfer_resources', enabled: false, reason: '没有在世的受控角色' }] }),
      PROVINCES,
      validTransferControls(),
    );
    const blockedRequest = buildTransferRequest(disabled);
    expect(blockedRequest.ok).toBe(true);
    if (blockedRequest.ok) {
      expect(blockedRequest.request.action.enabled).toBe(false);
      expect(blockedRequest.request.action.reason).toBe('没有在世的受控角色');
    }
  });

  it('property: create-contract validation echoes valid integers without clamping and rejects malformed input (fast-check)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 600 }),
        fc.integer({ min: 1, max: 1000 }),
        fc.constantFrom('shinobi-m3:province-p4', 'shinobi-m1:location-river-crossing'),
        (deadline, rewardQuantity, targetProvinceId) => {
          const view = contractsView(snapshotOf(), contractsDtoOf(), PROVINCES, validReachControls({
            deadlineMonthIndex: String(deadline),
            rewardQuantity: String(rewardQuantity),
            targetProvinceId,
          }));
          const build = buildCreateContractRequest(view);
          expect(build.ok).toBe(true);
          if (build.ok) {
            expect(build.request.intent.kind).toBe('create_contract');
            if (build.request.intent.kind === 'create_contract') {
              expect(build.request.intent.deadlineMonthIndex).toBe(deadline);
              expect(build.request.intent.rewardQuantity).toBe(rewardQuantity);
            }
          }
        },
      ),
      { seed: 20261229, numRuns: 40 },
    );

    fc.assert(
      fc.property(fc.string({ minLength: 0, maxLength: 6 }), (raw) => {
        const trimmed = raw.trim();
        const valid = /^\d+$/.test(trimmed) && Number.isSafeInteger(Number(trimmed));
        const view = contractsView(snapshotOf(), contractsDtoOf(), PROVINCES, validReachControls({ deadlineMonthIndex: raw }));
        const build = buildCreateContractRequest(view);
        expect(build.ok).toBe(valid);
        if (build.ok) {
          expect(build.request.intent.kind).toBe('create_contract');
          if (build.request.intent.kind === 'create_contract') {
            expect(build.request.intent.deadlineMonthIndex).toBe(Number(trimmed));
          }
        }
      }),
      { seed: 20261229, numRuns: 60 },
    );
  });

  it('property: any running operation disables all contract writes with its label (fast-check)', () => {
    const labels = ['执行行动', '推进月份', '发布合约', '转移资源'];
    fc.assert(
      fc.property(fc.constantFrom(...labels), (label) => {
        const running: OperationState = { status: 'running', id: 'op', label, cancelSupported: false };
        const view = contractsView(snapshotOf({ operation: running }), contractsDtoOf(), PROVINCES, {
          create: validReachControls().create,
          transfer: validTransferControls().transfer,
        });
        expect(view.createForm.submitAction.reasonText).toContain(label);
        expect(view.transferForm.submitAction.reasonText).toContain(label);
        for (const contract of view.contracts) {
          expect(contract.acceptAction.enabled).toBe(false);
          expect(contract.cancelAction.enabled).toBe(false);
          expect(contract.acceptAction.reasonText).toContain(label);
          expect(contract.cancelAction.reasonText).toContain(label);
        }
      }),
      { seed: 20261229, numRuns: 20 },
    );
  });

  it('property: preflight odds text is rendered verbatim in the contracts confirm dialog (fast-check)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 10_000 }), (chanceBP) => {
        const preflight: PreflightResult = {
          revision: 3,
          allowed: true,
          reason: null,
          caution: null,
          odds: { kind: 'chance', chanceBP },
        };
        const model: IntentDialogModel = {
          id: 'd',
          title: '转移资源：5 食物',
          intent: { kind: 'transfer_resources', sourceAccountId: 'a', destinationAccountId: 'b', resourceId: 'food', quantity: 5 },
          action: { kind: 'transfer_resources', enabled: true, reason: null },
          costText: '转出 5 食物',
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
        expect(model.oddsText).toBe(formatPreflightOdds({ kind: 'chance', chanceBP }));
        expect(textOf(intentDialogView(model))).toContain(model.oddsText);
      }),
      { seed: 20261229, numRuns: 25 },
    );
  });
});
