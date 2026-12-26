import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { OperationState, UiSnapshot } from '../../src/ui/model';
import NewPage, {
  NEW_CAPABILITY_LABEL,
  NEW_NAME_MAX_LENGTH,
  NEW_SEED_MAX_LENGTH,
  newView,
  validateWorldName,
  validateWorldSeed,
} from '../../src/ui/pages/new';

function snapshotOf(overrides: Partial<UiSnapshot> = {}): UiSnapshot {
  return {
    route: { id: 'new', params: {} },
    session: { kind: 'none' },
    operation: { status: 'idle' },
    notices: [],
    prefs: { schemaVersion: 1, developer: false, motion: 'system', helpSeen: false },
    catalog: [],
    selection: { characterId: null },
    developer: false,
    ...overrides,
  };
}

const VALID_DRAFT = { name: '测试世界', seed: 'm10-ui-standard-1' };

describe('M10 new page: seed/name validation and create gating', () => {
  it('exports a page component and a pure view-model', () => {
    expect(typeof NewPage).toBe('function');
    expect(typeof newView).toBe('function');
    expect(NEW_SEED_MAX_LENGTH).toBe(128);
    expect(NEW_NAME_MAX_LENGTH).toBe(40);
  });

  it('blocks creation with a non-empty reason when the seed is empty', () => {
    const view = newView(snapshotOf(), { name: '测试世界', seed: '' });
    expect(view.seed.valid).toBe(false);
    expect(view.seed.error).not.toBeNull();
    expect((view.seed.error ?? '').length).toBeGreaterThan(0);
    expect(view.canCreate).toBe(false);
    expect(view.createDisabledReason).not.toBeNull();
    expect((view.createDisabledReason ?? '').length).toBeGreaterThan(0);
  });

  it('blocks creation with a non-empty reason at 129 seed characters', () => {
    const seed = 'x'.repeat(129);
    const view = newView(snapshotOf(), { name: '测试世界', seed });
    expect(view.seed.valid).toBe(false);
    expect(view.seed.error).toContain('129');
    expect(view.canCreate).toBe(false);
    expect(view.createDisabledReason).not.toBeNull();
  });

  it('allows creation at exactly 128 seed characters', () => {
    const seed = 'x'.repeat(128);
    const view = newView(snapshotOf(), { name: '测试世界', seed });
    expect(view.seed.valid).toBe(true);
    expect(view.seed.error).toBeNull();
    expect(view.canCreate).toBe(true);
    expect(view.createDisabledReason).toBeNull();
  });

  it('keeps the raw draft text and validates the world name against 1..40', () => {
    expect(validateWorldName('')).not.toBeNull();
    expect(validateWorldName('   ')).not.toBeNull();
    expect(validateWorldName('a')).toBeNull();
    expect(validateWorldName('a'.repeat(40))).toBeNull();
    expect(validateWorldName('a'.repeat(41))).toContain('41');
    expect(validateWorldSeed('')).not.toBeNull();
    expect(validateWorldSeed('x'.repeat(129))).toContain('129');
    expect(validateWorldSeed('x'.repeat(128))).toBeNull();
    const longName = '名'.repeat(41);
    const view = newView(snapshotOf(), { name: longName, seed: 'ok-seed' });
    expect(view.name.value).toBe(longName);
    expect(view.canCreate).toBe(false);
    expect(view.createDisabledReason).toContain('40');
  });

  it('shows pending text immediately while the create operation is running', () => {
    const running: OperationState = {
      status: 'running',
      id: 'ui-op-1',
      label: '创建世界',
      cancelSupported: false,
    };
    const view = newView(snapshotOf({ operation: running }), VALID_DRAFT);
    expect(view.pending).toBe(true);
    expect(view.pendingText).not.toBeNull();
    expect(view.pendingText).toContain('正在创建世界');
    expect(view.canCreate).toBe(false);
    expect(view.createDisabledReason).not.toBeNull();
    expect(view.createDisabledReason).toContain('正在创建世界');
  });

  it('keeps stage-1 fixed labels: month 0, standard scenario, only 标准与传承 as gameplay tag', () => {
    const view = newView(snapshotOf(), VALID_DRAFT);
    expect(view.capabilityLabel).toBe(NEW_CAPABILITY_LABEL);
    expect(view.capabilityLabel).toBe('标准与传承');
    expect(view.capabilityLabel).not.toContain('M9');
    expect(view.scenarioLabel).toBe('标准场景');
    expect(view.startMonthLabel).toContain('0');
    expect(view.stageTwoNote).toContain('阶段 2');
    expect(view.technicalNote).toContain('M9');
    expect(view.layout).toBe('stacked');
    expect(view.focusOrder).toEqual(['new-name', 'new-seed', 'new-create']);
  });

  it('keeps input on failure and exposes three-part error copy plus retry', () => {
    const failed: OperationState = {
      status: 'failed',
      code: 'M9_CREATE_FAILED',
      dataStatus: 'unchanged',
      message: '创建世界失败：引擎拒绝；未写入、未改变任何数据。',
      nextStep: '未发生持久变更；修正后重试即可。',
    };
    const draft = { name: '保留的名字', seed: '保留的种子' };
    const view = newView(snapshotOf({ operation: failed }), draft);
    expect(view.error).not.toBeNull();
    expect(view.error?.message).toBe(failed.message);
    expect(view.error?.dataStatus).toContain('未改变');
    expect(view.error?.nextStep).toBe(failed.nextStep);
    expect(view.error?.code).toBe('M9_CREATE_FAILED');
    expect(view.error?.retryLabel.length).toBeGreaterThan(0);
    expect(view.name.value).toBe(draft.name);
    expect(view.seed.value).toBe(draft.seed);
    expect(view.canCreate).toBe(true);
  });

  it('property: create is gated iff name/seed are valid and nothing is pending (fast-check)', () => {
    const operation = fc.oneof(
      fc.constant<OperationState>({ status: 'idle' }),
      fc.constant<OperationState>({ status: 'running', id: 'op', label: '创建世界', cancelSupported: false }),
    );
    fc.assert(
      fc.property(fc.string(), fc.string(), operation, (name, seed, op) => {
        const view = newView(snapshotOf({ operation: op }), { name, seed });
        const nameValid = name.trim().length >= 1 && name.trim().length <= NEW_NAME_MAX_LENGTH;
        const seedValid = seed.length >= 1 && seed.length <= NEW_SEED_MAX_LENGTH;
        const pending = op.status === 'running';
        expect(view.canCreate).toBe(nameValid && seedValid && !pending);
        if (view.canCreate) {
          expect(view.createDisabledReason).toBeNull();
        } else {
          expect((view.createDisabledReason ?? '').length).toBeGreaterThan(0);
        }
        expect(view.name.value).toBe(name);
        expect(view.seed.value).toBe(seed);
      }),
      { seed: 20261226 },
    );
  });
});
