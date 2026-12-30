import { readFileSync } from 'node:fs';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { controlFor } from '../../tools/m11-smoke/action-ledger';
import type { DataStatus, PortResult } from '../../src/ui/adapters/port';
import type {
  ClanDto,
  DelegationDto,
  DomainActionDto,
  FamilyDomainDto,
  KinDto,
  SuccessionEntryDto,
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
import FamilyPage, {
  FAMILY_DELEGATION_DIALOG_ID,
  FAMILY_REVOKE_DIALOG_ID,
  FAMILY_REVOKE_DELEGATION_CONTROL,
  FAMILY_SET_DELEGATION_CONTROL,
  acceptFamilyRead,
  beginFamilyRead,
  buildRevokeDelegationRequest,
  buildSetDelegationRequest,
  defaultFamilyControls,
  familyQuery,
  familyQueryKey,
  familyView,
  initialFamilyReadState,
  selectFamilyDelegate,
  selectFamilyOffice,
  toggleFamilyPermission,
  type FamilyControls,
  type FamilyReadState,
} from '../../src/ui/pages/family';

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

const KIN: readonly KinDto[] = [
  { characterId: 'character_000002', label: '沈二', relation: '沈家', status: 'living' },
  { characterId: 'character_000003', label: '沈三', relation: '沈家', status: 'deceased' },
  { characterId: 'character_000004', label: '柳一', relation: '柳家', status: 'living' },
];

const SUCCESSION: readonly SuccessionEntryDto[] = [
  { characterId: 'character_000002', label: '沈二', order: 1, tier: '直属后代' },
  { characterId: 'character_000004', label: '柳一', order: 2, tier: '血亲' },
];

const CLANS: readonly ClanDto[] = [
  { clanId: 'clan_shen', label: '沈家', leaderCharacterId: 'character_000002', leaderLabel: '沈二', activeMemberCount: 2 },
  { clanId: 'clan_liu', label: '柳家', leaderCharacterId: null, leaderLabel: null, activeMemberCount: 1 },
];

const DELEGATIONS: readonly DelegationDto[] = [
  {
    delegationId: 'delegation_000001',
    officeId: 'office_s1',
    officeLabel: '隐叶村职权',
    delegateCharacterId: 'character_000002',
    delegateLabel: '沈二',
    permissions: ['account.spend:shinobi-m3:settlement-s1', 'contract.issue:shinobi-m3:settlement-s1'],
    permissionLabels: ['动用资金（隐叶村）', '发布合约（隐叶村）'],
    canRevoke: true,
    expiresMonthIndex: 12,
  },
  {
    delegationId: 'delegation_000002',
    officeId: 'office_s2',
    officeLabel: '河畔渡口职权',
    delegateCharacterId: 'character_000004',
    delegateLabel: '柳一',
    permissions: ['contract.issue:shinobi-m3:settlement-s2'],
    permissionLabels: ['发布合约（河畔渡口）'],
    canRevoke: false,
    expiresMonthIndex: 10,
  },
];

const SET_ENABLED: DomainActionDto = { kind: 'set_delegation', enabled: true, reason: null };
const REVOKE_ENABLED: DomainActionDto = { kind: 'revoke_delegation', enabled: true, reason: null };

function familyDtoOf(overrides: Partial<FamilyDomainDto> = {}): FamilyDomainDto {
  return {
    domain: 'family',
    scope: SCOPE,
    revision: 3,
    targets: DELEGATIONS.map((delegation) => ({
      kind: 'delegation',
      id: delegation.delegationId,
      label: `${delegation.officeLabel} → ${delegation.delegateLabel}`,
    })),
    actions: [SET_ENABLED, REVOKE_ENABLED],
    controlledCharacterId: CONTROLLED.characterId,
    kin: KIN,
    succession: SUCCESSION,
    clans: CLANS,
    delegations: DELEGATIONS,
    delegationOptions: {
      minExpiresMonthIndex: 10,
      offices: [
        {
          officeId: 'office_s1',
          label: '隐叶村职权',
          permissions: [
            { id: 'account.spend:shinobi-m3:settlement-s1', label: '动用资金（隐叶村）' },
            { id: 'contract.issue:shinobi-m3:settlement-s1', label: '发布合约（隐叶村）' },
          ],
        },
      ],
      delegates: [
        { kind: 'character', id: 'character_000002', label: '沈二' },
        { kind: 'character', id: 'character_000003', label: '沈三' },
      ],
    },
    ...overrides,
  };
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
    route: { id: 'family', params: {} },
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

const M9_READONLY_REASON = '「标准与传承」世界仅只读展示该资料，不提供此操作；请改用「生涯与天下」玩法。';

function m9FamilyDto(): FamilyDomainDto {
  return familyDtoOf({
    scope: M9_SCOPE,
    actions: [
      { kind: 'set_delegation', enabled: false, reason: M9_READONLY_REASON },
      { kind: 'revoke_delegation', enabled: false, reason: M9_READONLY_REASON },
    ],
    delegationOptions: { minExpiresMonthIndex: 10, offices: [], delegates: [] },
    delegations: DELEGATIONS.map((delegation) => ({ ...delegation, canRevoke: false })),
  });
}

function controlsOf(overrides: Partial<FamilyControls> = {}): FamilyControls {
  return { ...defaultFamilyControls(), ...overrides };
}

function validSetControls(overrides: Partial<FamilyControls> = {}): FamilyControls {
  return controlsOf({
    officeId: 'office_s1',
    delegateId: 'character_000002',
    permissions: [
      'account.spend:shinobi-m3:settlement-s1',
      'contract.issue:shinobi-m3:settlement-s1',
    ],
    expiresMonthIndex: '14',
    ...overrides,
  });
}

function okDto(value: FamilyDomainDto): PortResult<FamilyDomainDto> {
  return { ok: true, value };
}

function failed(code = 'READ_FAILED', dataStatus: DataStatus = 'unchanged'): PortResult<FamilyDomainDto> {
  return {
    ok: false,
    code,
    dataStatus,
    message: '读取家族与授权失败；未写入、未改变任何数据。',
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

describe('M11 family page: module boundaries and ledger controls', () => {
  it('default-exports a page component that only imports UI-layer modules', () => {
    expect(typeof FamilyPage).toBe('function');
    const source = readFileSync(new URL('../../src/ui/pages/family.tsx', import.meta.url), 'utf8');
    expect(source).not.toMatch(/from ['"][^'"]*\/(app|simulation|workers|persistence)\//);
    expect(source).not.toMatch(/import\(['"][^'"]*\/(app|simulation|workers|persistence)\//);
    expect(source).not.toMatch(/from ['"]three['"]/);
  });

  it('exposes the ledger control locators and dialog ids for both family intents', () => {
    expect(FAMILY_SET_DELEGATION_CONTROL).toBe(controlFor('set_delegation'));
    expect(FAMILY_REVOKE_DELEGATION_CONTROL).toBe(controlFor('revoke_delegation'));
    expect(FAMILY_DELEGATION_DIALOG_ID).not.toBe(FAMILY_REVOKE_DIALOG_ID);
  });
});

describe('M11 family page: form validation, query keys and read race handling', () => {
  it('defaults every delegation and revoke form field to blank', () => {
    expect(defaultFamilyControls()).toEqual({
      officeId: '',
      delegateId: '',
      permissions: [],
      expiresMonthIndex: '',
      revokeDelegationId: '',
    });
  });

  it('validates office, delegate, permissions and expiry without clamping the input', () => {
    const dto = familyDtoOf();
    const blank = buildSetDelegationRequest(familyView(snapshotOf(), dto, controlsOf()));
    expect(blank.ok).toBe(false);
    if (!blank.ok) {
      expect(blank.errors.officeId).toContain('职权');
      expect(blank.errors.delegateId).toContain('受托角色');
      expect(blank.errors.permissions).toContain('权限');
    }

    const unknownOffice = buildSetDelegationRequest(
      familyView(snapshotOf(), dto, validSetControls({ officeId: 'office_missing' })),
    );
    expect(unknownOffice.ok).toBe(false);
    if (!unknownOffice.ok) expect(unknownOffice.errors.officeId).toContain('职权');

    const unknownDelegate = buildSetDelegationRequest(
      familyView(snapshotOf(), dto, validSetControls({ delegateId: 'character_missing' })),
    );
    expect(unknownDelegate.ok).toBe(false);
    if (!unknownDelegate.ok) expect(unknownDelegate.errors.delegateId).toContain('受托角色');

    const outOfScopePermission = buildSetDelegationRequest(
      familyView(snapshotOf(), dto, validSetControls({ permissions: ['combat.command:shinobi-m3:province-p1'] })),
    );
    expect(outOfScopePermission.ok).toBe(false);
    if (!outOfScopePermission.ok) expect(outOfScopePermission.errors.permissions).toContain('权限');

    for (const badExpires of ['9', 'two', '1.5', '-2', '1e2']) {
      const build = buildSetDelegationRequest(
        familyView(snapshotOf(), dto, validSetControls({ expiresMonthIndex: badExpires })),
      );
      expect(build.ok, `expires=${badExpires}`).toBe(false);
      if (!build.ok) expect(build.errors.expiresMonthIndex).toContain('到期月');
    }

    const sameMonth = buildSetDelegationRequest(
      familyView(snapshotOf(), dto, validSetControls({ expiresMonthIndex: '10' })),
    );
    expect(sameMonth.ok).toBe(true);

    const blankExpiry = buildSetDelegationRequest(
      familyView(snapshotOf(), dto, validSetControls({ expiresMonthIndex: '' })),
    );
    expect(blankExpiry.ok).toBe(true);
    if (blankExpiry.ok && blankExpiry.request.intent.kind === 'set_delegation') {
      expect(blankExpiry.request.intent.expiresMonthIndex).toBeNull();
    }
  });

  it('builds session-bound queries and scope-bound keys that ignore revision', () => {
    const query = familyQuery(snapshotOf());
    expect(query).toEqual({ kind: 'family' });
    expect(familyQuery(snapshotOf({ session: { kind: 'none' } }))).toBeNull();
    const key = familyQueryKey(snapshotOf(), query!);
    expect(key).not.toBeNull();
    expect(familyQueryKey(snapshotOf({ session: sessionOf({ revision: 99 }) }), query!)).toBe(key);
    expect(familyQueryKey(snapshotOf({ session: sessionOf({ epoch: 2 }) }), query!)).not.toBe(key);
    expect(familyQueryKey(m9Snapshot(), query!)).not.toBe(key);
    expect(familyQueryKey(snapshotOf({ session: { kind: 'none' } }), query!)).toBeNull();
  });

  it('ignores out-of-order responses and keeps the old projection as not-latest on same-query failure', () => {
    let state: FamilyReadState = initialFamilyReadState();
    state = beginFamilyRead(state, { queryKey: 'q1', requestId: 1 });
    state = beginFamilyRead(state, { queryKey: 'q2', requestId: 2 });
    state = acceptFamilyRead(state, { requestId: 1, queryKey: 'q1', result: okDto(familyDtoOf({ revision: 9 })) });
    expect(state.dto).toBeNull();
    expect(state.phase).toBe('loading');
    state = acceptFamilyRead(state, { requestId: 2, queryKey: 'q2', result: okDto(familyDtoOf({ revision: 4 })) });
    expect(state.phase).toBe('ready');
    expect(state.dto?.revision).toBe(4);

    state = beginFamilyRead(state, { queryKey: 'q2', requestId: 3 });
    state = acceptFamilyRead(state, { requestId: 3, queryKey: 'q2', result: failed() });
    expect(state.phase).toBe('error');
    expect(state.dto?.revision).toBe(4);
    expect(state.stale).toBe(true);
    expect(state.error?.code).toBe('READ_FAILED');
  });

  it('property: late responses for another request id never land in the family state (fast-check)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 20 }), fc.integer({ min: 0, max: 40 }), (currentId, offset) => {
        let scoped = beginFamilyRead(initialFamilyReadState(), { queryKey: 'q', requestId: currentId });
        scoped = acceptFamilyRead(scoped, { requestId: currentId, queryKey: 'q', result: okDto(familyDtoOf({ revision: 2 })) });
        const before = scoped;
        const after = acceptFamilyRead(scoped, {
          requestId: currentId + offset + 1,
          queryKey: 'q',
          result: okDto(familyDtoOf({ revision: 8 })),
        });
        expect(after).toEqual(before);
        expect(after.dto?.revision).toBe(2);
      }),
      { seed: 20261229, numRuns: 40 },
    );
  });
});

describe('M11 family page: delegation intents', () => {
  it('set_delegation sets permissions and expiry', async () => {
    const dto = familyDtoOf();
    const snapshot = snapshotOf();
    // The user can tick permissions in any order; the page submits them in DTO order (id ascending).
    const reversed = validSetControls({
      permissions: [
        'contract.issue:shinobi-m3:settlement-s1',
        'account.spend:shinobi-m3:settlement-s1',
      ],
    });
    const view = familyView(snapshot, dto, reversed);
    expect(view.delegationForm.permissionsNote).toContain('发布合约');
    expect(view.delegationForm.permissionsNote).toContain('动用资源');
    expect(view.delegationForm.permissions.map((permission) => permission.id)).toEqual([
      'account.spend:shinobi-m3:settlement-s1',
      'contract.issue:shinobi-m3:settlement-s1',
    ]);
    expect(view.delegationForm.permissions.every((permission) => permission.checked)).toBe(true);

    const build = buildSetDelegationRequest(view);
    expect(build.ok).toBe(true);
    if (!build.ok) return;
    const request = build.request;
    expect(request.intent).toEqual({
      kind: 'set_delegation',
      officeId: 'office_s1',
      delegateId: 'character_000002',
      permissions: [
        'account.spend:shinobi-m3:settlement-s1',
        'contract.issue:shinobi-m3:settlement-s1',
      ],
      expiresMonthIndex: 14,
    });
    expect(request.action).toEqual({ kind: 'set_delegation', enabled: true, reason: null });
    expect(request.title).toContain('授权委托');
    expect(request.title).toContain('隐叶村职权');
    expect(request.title).toContain('沈二');
    expect(request.costText).toContain('动用资金（隐叶村）');
    expect(request.costText).toContain('发布合约（隐叶村）');
    expect(request.costText).toContain('第 14 月到期');
    expect(request.id).toContain(FAMILY_DELEGATION_DIALOG_ID);
    expect(request.id).not.toBe(FAMILY_DELEGATION_DIALOG_ID);

    // Changing the selected options changes the dialog id so the dialog re-preflights instead of reusing stale results.
    const otherDelegate = buildSetDelegationRequest(
      familyView(snapshot, dto, { ...reversed, delegateId: 'character_000003' }),
    );
    expect(otherDelegate.ok).toBe(true);
    if (otherDelegate.ok) expect(otherDelegate.request.id).not.toBe(request.id);

    // Confirm focus: preflight runs on open, shows basis + cost, and confirm is revision-guarded.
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
    const opened = await controller.open();
    expect(preflightCalls).toEqual([request.intent]);
    expect(opened.phase).toBe('ready');
    expect(opened.canConfirm).toBe(true);
    expect(opened.costText).toContain('到期：第 14 月到期');
    expect(opened.oddsText).toBe(formatPreflightOdds({ kind: 'none' }));
    const vnode = intentDialogView(opened);
    const text = textOf(vnode);
    expect(text).toContain('授权委托：隐叶村职权 → 沈二');
    expect(text).toContain('第 14 月到期');
    expect(text).toContain('确定（不显示概率）');
    expect(findAll(vnode, (node) => node.type === Dialog)).toHaveLength(1);
    expect(findAll(vnode, (node) => node.type === Button && node.props.id === `${request.id}-confirm`)).toHaveLength(1);

    expect(await controller.confirm(99)).toBeNull();
    expect(executeCalls).toHaveLength(0);
    expect(controller.model().failure?.code).toBe('STALE_REVISION');
    expect(controller.model().canRetry).toBe(true);
    const confirmed = await controller.confirm(3);
    expect(confirmed?.ok).toBe(true);
    expect(executeCalls).toEqual([request.intent]);
  });

  it('revoke_delegation removes an active delegation', () => {
    const dto = familyDtoOf();
    const snapshot = snapshotOf();
    const view = familyView(snapshot, dto, controlsOf({ revokeDelegationId: 'delegation_000001' }));
    expect(view.revokeForm.delegationOptions.map((option) => option.value)).toEqual([
      'delegation_000001',
      'delegation_000002',
    ]);
    expect(view.revokeForm.delegationOptions[0]?.canRevoke).toBe(true);
    expect(view.revokeForm.delegationOptions[1]?.canRevoke).toBe(false);
    expect(view.revokeForm.delegationOptions[1]?.reasonText).toContain('不能撤销');

    const build = buildRevokeDelegationRequest(view);
    expect(build.ok).toBe(true);
    if (!build.ok) return;
    expect(build.request.intent).toEqual({ kind: 'revoke_delegation', delegationId: 'delegation_000001' });
    expect(build.request.action).toEqual({ kind: 'revoke_delegation', enabled: true, reason: null });
    expect(build.request.title).toContain('撤销委托');
    expect(build.request.title).toContain('隐叶村职权 → 沈二');
    expect(build.request.costText).toContain('立即失去这些权限');
    expect(build.request.id).toContain(FAMILY_REVOKE_DIALOG_ID);

    const blank = buildRevokeDelegationRequest(familyView(snapshot, dto, controlsOf()));
    expect(blank.ok).toBe(false);
    if (!blank.ok) expect(blank.errors.revokeDelegationId).toContain('撤销');

    const forbidden = buildRevokeDelegationRequest(
      familyView(snapshot, dto, controlsOf({ revokeDelegationId: 'delegation_000002' })),
    );
    expect(forbidden.ok).toBe(false);
    if (!forbidden.ok) expect(forbidden.errors.revokeDelegationId).toContain('不能撤销');

    // A non-revocable row disables the submit action with the same explanation before any click.
    const otherView = familyView(snapshot, dto, controlsOf({ revokeDelegationId: 'delegation_000002' }));
    expect(otherView.revokeForm.submitAction.enabled).toBe(false);
    expect(otherView.revokeForm.submitAction.reasonText).toContain('不能撤销');

    // After the engine applies the revoke, a fresh read no longer lists that delegation.
    const afterDto = familyDtoOf({
      delegations: DELEGATIONS.filter((entry) => entry.delegationId !== 'delegation_000001'),
      targets: familyDtoOf().targets?.filter((target) => target.id !== 'delegation_000001'),
    });
    const afterView = familyView(snapshot, afterDto, controlsOf({ revokeDelegationId: 'delegation_000001' }));
    expect(afterView.delegations.some((row) => row.delegationId === 'delegation_000001')).toBe(false);
    expect(buildRevokeDelegationRequest(afterView).ok).toBe(false);
  });

  it('property: permissions are always submitted in DTO order for any selection subset (fast-check)', () => {
    const ids = [
      'account.spend:shinobi-m3:settlement-s1',
      'combat.command:shinobi-m3:province-p1',
      'contract.issue:shinobi-m3:settlement-s1',
    ];
    const dto = familyDtoOf({
      delegationOptions: {
        minExpiresMonthIndex: 10,
        offices: [
          {
            officeId: 'office_s1',
            label: '隐叶村职权',
            permissions: [
              { id: ids[0]!, label: '动用资金（隐叶村）' },
              { id: ids[2]!, label: '发布合约（隐叶村）' },
            ],
          },
        ],
        delegates: [{ kind: 'character', id: 'character_000002', label: '沈二' }],
      },
    });
    fc.assert(
      fc.property(fc.boolean(), fc.boolean(), fc.boolean(), (takeSpend, takeIssue, reverseInput) => {
        const allowedOrder = [ids[0]!, ids[2]!];
        const selected = allowedOrder.filter((id) =>
          (id === ids[0] && takeSpend) || (id === ids[2] && takeIssue));
        const input = reverseInput ? [...selected].reverse() : selected;
        const view = familyView(
          snapshotOf(),
          dto,
          controlsOf({ officeId: 'office_s1', delegateId: 'character_000002', permissions: input, expiresMonthIndex: '' }),
        );
        const build = buildSetDelegationRequest(view);
        expect(build.ok).toBe(selected.length > 0);
        if (build.ok && build.request.intent.kind === 'set_delegation') {
          expect(build.request.intent.permissions).toEqual(allowedOrder.filter((id) => input.includes(id)));
          expect(build.request.intent.permissions).toEqual([...build.request.intent.permissions].sort());
        }
      }),
      { seed: 20261229, numRuns: 40 },
    );
  });

  it('toggles permissions and selections only from DTO-provided options', () => {
    const officeIds = ['office_s1'];
    const delegateIds = ['character_000002', 'character_000003'];
    const allowed = ['account.spend:shinobi-m3:settlement-s1', 'contract.issue:shinobi-m3:settlement-s1'];

    const picked = selectFamilyOffice(controlsOf(), 'office_s1', officeIds);
    expect(picked.officeId).toBe('office_s1');
    expect(picked.permissions).toEqual([]);
    expect(selectFamilyOffice(controlsOf(), 'office_missing', officeIds)).toEqual(controlsOf());
    expect(selectFamilyOffice(picked, 'office_s1', officeIds)).toBe(picked);
    expect(selectFamilyOffice(picked, '', officeIds).officeId).toBe('');

    const on = toggleFamilyPermission(picked, allowed[0]!, allowed);
    expect(on.permissions).toEqual([allowed[0]]);
    const off = toggleFamilyPermission(on, allowed[0]!, allowed);
    expect(off.permissions).toEqual([]);
    expect(toggleFamilyPermission(picked, 'combat.command:shinobi-m3:province-p1', allowed)).toBe(picked);

    expect(selectFamilyDelegate(picked, 'character_000002', delegateIds).delegateId).toBe('character_000002');
    expect(selectFamilyDelegate(picked, 'character_missing', delegateIds)).toEqual(picked);
  });
});

describe('M11 family page: five states (normal / empty-or-disabled / error / in-progress / confirm focus)', () => {
  it('normal: shows kin text list equivalent to clan-grouped genealogy, succession order and delegation expiry reminders', () => {
    const dto = familyDtoOf({
      delegations: [
        ...DELEGATIONS,
        {
          delegationId: 'delegation_000003',
          officeId: 'office_s3',
          officeLabel: '旧村职权',
          delegateCharacterId: 'character_000003',
          delegateLabel: '沈三',
          permissions: ['contract.issue:shinobi-m3:settlement-s3'],
          permissionLabels: ['发布合约（旧村）'],
          canRevoke: true,
          expiresMonthIndex: 9,
        },
        {
          delegationId: 'delegation_000004',
          officeId: 'office_s1',
          officeLabel: '隐叶村职权',
          delegateCharacterId: 'character_000004',
          delegateLabel: '柳一',
          permissions: ['account.spend:shinobi-m3:settlement-s1'],
          permissionLabels: ['动用资金（隐叶村）'],
          canRevoke: true,
          expiresMonthIndex: null,
        },
      ],
    });
    const view = familyView(snapshotOf(), dto, controlsOf());
    expect(view.listState).toBe('ready');
    expect(view.controlledName).toBe('沈青');

    expect(view.kin.map((kin) => `${kin.label}:${kin.relation}:${kin.statusLabel}`)).toEqual([
      '沈二:沈家:在世',
      '沈三:沈家:已故',
      '柳一:柳家:在世',
    ]);

    // The genealogy grouping is text-equivalent to the flat kin list: every kin appears exactly once under its clan.
    const groupedIds = view.genealogy.flatMap((group) => group.members.map((member) => member.characterId)).sort();
    const kinIds = view.kin.map((kin) => kin.characterId).sort();
    expect(groupedIds).toEqual(kinIds);
    for (const group of view.genealogy) {
      expect(CLANS.map((clan) => clan.label)).toContain(group.clanLabel);
      for (const member of group.members) {
        const kin = view.kin.find((row) => row.characterId === member.characterId);
        expect(kin?.relation).toBe(group.clanLabel);
        expect(member.label).toBe(kin?.label);
      }
    }
    expect(view.genealogy.find((group) => group.clanLabel === '沈家')?.leaderLabel).toBe('沈二');
    expect(view.genealogy.find((group) => group.clanLabel === '沈家')?.activeMemberCount).toBe(2);

    expect(view.succession.map((row) => `${row.orderText}:${row.label}:${row.tier}`)).toEqual([
      '第 1 顺位:沈二:直属后代',
      '第 2 顺位:柳一:血亲',
    ]);
    expect(view.successionNote).toContain('引擎');

    const byId = new Map(view.delegations.map((row) => [row.delegationId, row]));
    expect(byId.get('delegation_000001')?.expiryState).toBe('active');
    expect(byId.get('delegation_000001')?.expiresText).toBe('有效至第 12 月');
    expect(byId.get('delegation_000001')?.expiryReminder).toBeNull();
    expect(byId.get('delegation_000002')?.expiryState).toBe('expiring_now');
    expect(byId.get('delegation_000002')?.expiryReminder).toContain('本月仍有效');
    expect(byId.get('delegation_000003')?.expiryState).toBe('expired');
    expect(byId.get('delegation_000003')?.expiryReminder).toContain('不再生效');
    expect(byId.get('delegation_000004')?.expiryState).toBe('none');
    expect(byId.get('delegation_000004')?.expiresText).toContain('长期有效');
    expect(byId.get('delegation_000004')?.expiryReminder).toBeNull();
    expect(byId.get('delegation_000001')?.permissionLabels).toEqual(['动用资金（隐叶村）', '发布合约（隐叶村）']);
    expect(byId.get('delegation_000002')?.canRevoke).toBe(false);
    expect(byId.get('delegation_000002')?.revokeAction.enabled).toBe(false);
  });

  it('empty-or-disabled: explains no kin, no heirs, no delegations and disabled options with DTO reasons while keeping form values', () => {
    const empty = familyView(
      snapshotOf(),
      familyDtoOf({
        kin: [],
        succession: [],
        clans: [],
        delegations: [],
        targets: [],
        delegationOptions: { minExpiresMonthIndex: 10, offices: [], delegates: [] },
      }),
      validSetControls(),
    );
    expect(empty.listState).toBe('empty');
    expect(empty.emptyTitle.length).toBeGreaterThan(0);
    expect(empty.emptyDescription.length).toBeGreaterThan(0);
    expect(empty.succession).toEqual([]);
    expect(empty.successionEmptyText).toBe('目前没有继承人，角色死亡后会进入旁观。');
    expect(empty.delegations).toEqual([]);
    expect(empty.delegationsEmptyText).toContain('没有授权');
    expect(empty.delegationForm.optionsReason).toContain('职权');
    expect(empty.delegationForm.values).toEqual(validSetControls());

    const noDelegateReason = '受控角色当前没有可授权的职权。';
    const disabled = familyView(
      snapshotOf(),
      familyDtoOf({
        actions: [
          { kind: 'set_delegation', enabled: false, reason: noDelegateReason },
          REVOKE_ENABLED,
        ],
      }),
      validSetControls(),
    );
    expect(disabled.delegationForm.submitAction.enabled).toBe(false);
    expect(disabled.delegationForm.submitAction.reasonText).toBe(noDelegateReason);
    // Rejected/disabled keeps the user's typed values intact.
    expect(disabled.delegationForm.values).toEqual(validSetControls());

    const noDelegates = familyView(
      snapshotOf(),
      familyDtoOf({
        delegationOptions: { ...familyDtoOf().delegationOptions, delegates: [] },
      }),
      validSetControls(),
    );
    expect(noDelegates.delegationForm.optionsReason).toContain('在世角色');
    expect(noDelegates.delegationForm.values).toEqual(validSetControls());

    const disabledRevoke = familyView(
      snapshotOf(),
      familyDtoOf({
        actions: [SET_ENABLED, { kind: 'revoke_delegation', enabled: false, reason: '当前没有可撤销的授权。' }],
      }),
      controlsOf({ revokeDelegationId: 'delegation_000001' }),
    );
    expect(disabledRevoke.revokeForm.submitAction.enabled).toBe(false);
    expect(disabledRevoke.revokeForm.submitAction.reasonText).toBe('当前没有可撤销的授权。');
  });

  it('property: delegation expiry reminders follow the engine month rule for any month pair (fast-check)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 120 }),
        fc.integer({ min: -4, max: 4 }),
        (currentMonth, delta) => {
          const expires = currentMonth + delta;
          if (expires < 0) return;
          const dto = familyDtoOf({
            delegationOptions: { ...familyDtoOf().delegationOptions, minExpiresMonthIndex: currentMonth },
            delegations: [{
              ...DELEGATIONS[0]!,
              expiresMonthIndex: expires,
            }],
          });
          const row = familyView(snapshotOf(), dto, controlsOf()).delegations[0]!;
          if (expires < currentMonth) {
            expect(row.expiryState).toBe('expired');
            expect(row.expiryReminder).toContain('不再生效');
          } else if (expires === currentMonth) {
            expect(row.expiryState).toBe('expiring_now');
            expect(row.expiryReminder).toContain('本月仍有效');
          } else if (expires === currentMonth + 1) {
            expect(row.expiryState).toBe('expiring');
            expect(row.expiryReminder).toContain('到期提醒');
          } else {
            expect(row.expiryState).toBe('active');
            expect(row.expiryReminder).toBeNull();
          }
        },
      ),
      { seed: 20261229, numRuns: 60 },
    );
  });

  it('error: reports no-session, scope mismatch, invalid DTO and a missing projection', () => {
    const noSession = familyView(snapshotOf({ session: { kind: 'none' } }), familyDtoOf(), controlsOf());
    expect(noSession.hasSession).toBe(false);
    expect(noSession.sessionError?.code).toBe('NOT_OPENED');
    expect(noSession.sessionError?.message).toContain('尚未打开世界');
    expect(noSession.sessionError?.dataStatusText.length).toBeGreaterThan(0);
    expect(noSession.sessionError?.nextStep.length).toBeGreaterThan(0);
    expect(noSession.listState).toBe('none');

    const mismatch = familyView(
      snapshotOf(),
      familyDtoOf({ scope: { engine: 'm6', worldId: 'world_other', branchId: 'main' } }),
      controlsOf(),
    );
    expect(mismatch.scopeRejected).toBe(true);

    const invalid = familyView(
      snapshotOf(),
      familyDtoOf({ kin: 'nope' as unknown as FamilyDomainDto['kin'] }),
      controlsOf(),
    );
    expect(invalid.invalidDto).not.toBeNull();

    const invalidOptions = familyView(
      snapshotOf(),
      familyDtoOf({ delegationOptions: null as unknown as FamilyDomainDto['delegationOptions'] }),
      controlsOf(),
    );
    expect(invalidOptions.invalidDto).not.toBeNull();

    const noProjection = familyView(snapshotOf(), null, controlsOf());
    expect(noProjection.listState).toBe('none');
    expect(noProjection.kin).toEqual([]);
  });

  it('in-progress: disables every write while an operation runs and explains read-only locks', () => {
    const running: OperationState = { status: 'running', id: 'op-3', label: '执行行动', cancelSupported: false };
    const view = familyView(snapshotOf({ operation: running }), familyDtoOf(), validSetControls());
    expect(view.operationRunning).toBe(true);
    expect(view.writeGateReason).toContain('执行行动');
    expect(view.delegationForm.submitAction.enabled).toBe(false);
    expect(view.delegationForm.submitAction.reasonText).toContain('执行行动');
    expect(view.delegations.every((row) => !row.revokeAction.enabled)).toBe(true);
    expect(view.revokeForm.submitAction.enabled).toBe(false);

    const readOnlyLock = familyView(snapshotOf({ session: sessionOf({ lock: 'read-only' }) }), familyDtoOf(), controlsOf());
    expect(readOnlyLock.delegationForm.submitAction.enabled).toBe(false);
    expect(readOnlyLock.delegationForm.submitAction.reasonText).toContain('只读');
  });

  it('property: any running operation disables both family writes with its label (fast-check)', () => {
    const labels = ['执行行动', '推进月份', '授权委托', '撤销委托'];
    fc.assert(
      fc.property(fc.constantFrom(...labels), (label) => {
        const running: OperationState = { status: 'running', id: 'op', label, cancelSupported: false };
        const view = familyView(snapshotOf({ operation: running }), familyDtoOf(), validSetControls());
        expect(view.delegationForm.submitAction.enabled).toBe(false);
        expect(view.delegationForm.submitAction.reasonText).toContain(label);
        expect(view.revokeForm.submitAction.enabled).toBe(false);
        expect(view.revokeForm.submitAction.reasonText).toContain(label);
        for (const row of view.delegations) {
          expect(row.revokeAction.enabled).toBe(false);
          expect(row.revokeAction.reasonText).toContain(label);
        }
      }),
      { seed: 20261229, numRuns: 20 },
    );
  });

  it('M9 read-only: explains the forbidden reason while the form keeps its values and disabled reasons', () => {
    const view = familyView(m9Snapshot(), m9FamilyDto(), validSetControls());
    expect(view.readOnly).not.toBeNull();
    expect(view.readOnly?.reason).toContain('标准与传承');
    expect(view.readOnly?.reason).toContain('只读');
    expect(view.listState).toBe('ready');
    expect(view.delegationForm.submitAction.enabled).toBe(false);
    expect(view.delegationForm.submitAction.reasonText).toBe(M9_READONLY_REASON);
    expect(view.delegationForm.values).toEqual(validSetControls());
    expect(view.delegations.every((row) => !row.revokeAction.enabled)).toBe(true);
    expect(view.delegations.every((row) => row.revokeAction.reasonText === M9_READONLY_REASON)).toBe(true);
  });
});
