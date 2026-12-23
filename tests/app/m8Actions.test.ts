import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { deriveStableId } from '../../src/simulation/core/ids';
import { M8_HISTORICAL_START_MONTHS, type M8WorldState } from '../../src/simulation/core/m8Types';
import { createM8World } from '../../src/simulation/core/m8WorldCreation';
import type { M8BranchListItem, M8SnapshotSummary } from '../../src/persistence/m8Store';
import {
  buildM8AdvanceCommand,
  buildM8SelectStartCharacterCommand,
  m8AdvanceAvailability,
  m8BranchCreateAvailability,
  m8BranchDeleteAvailability,
  m8BranchRenameAvailability,
  m8BranchSwitchAvailability,
  m8CharacterDisplayName,
  m8CharacterOptions,
  m8CommandId,
  m8CreateCommandId,
  m8CreateCancelAvailability,
  m8ExportAvailability,
  m8FormatTimestamp,
  m8HistoricalStartAvailability,
  m8HistoricalStartMonthsFromValue,
  m8HistoricalStartOptions,
  m8ImportAvailability,
  m8SelectStartCharacterAvailability,
  m8SnapshotCreateAvailability,
  m8SnapshotDeleteAvailability,
  m8SnapshotRestoreAvailability,
  type M8ActionFlags,
} from '../../src/app/m8App';
import { localizeM8Text } from '../../src/app/m8Localization';

const CJK = /[\u3400-\u9fff]/u;

const IDLE: M8ActionFlags = { busy: false, advancing: false, refreshing: false, lockState: 'owned' };

const BASE = createM8World({ seed: 'm8-actions-tab' });

function flags(overrides: Partial<M8ActionFlags> = {}): M8ActionFlags {
  return { ...IDLE, ...overrides };
}

function branch(
  id: string,
  label: string,
  parentBranchId: string | null = null,
): M8BranchListItem {
  return {
    worldKey: `${BASE.worldId}#${id}`,
    branchId: id,
    worldId: BASE.worldId,
    parentBranchId,
    forkRevision: parentBranchId === null ? null : 0,
    forkMonthIndex: parentBranchId === null ? null : 0,
    label,
    createdAtEpochMs: 1_735_000_000_000,
    createdBy: parentBranchId === null ? 'new' : 'branch',
    revision: 0,
    monthIndex: 0,
    savedAtEpochMs: 1_735_000_000_000,
    compatibility: 'current',
  };
}

const MAIN = branch('main', '主线');

function snapshot(index: number, label: string): M8SnapshotSummary {
  return {
    snapshotId: deriveStableId('snapshot', `${BASE.worldId}#main|${index}|${label}`),
    worldKey: `${BASE.worldId}#main`,
    worldId: BASE.worldId,
    branchId: 'main',
    label,
    createdAtEpochMs: 1_735_000_000_000 + index,
    revision: 0,
    monthIndex: 0,
    stateChecksum: `sha256:${'0'.repeat(64)}`,
  };
}

function expectReason(value: { readonly enabled: boolean; readonly reason: string }, label: string): void {
  expect(value.enabled, label).toBe(false);
  expect(value.reason.trim().length, label).toBeGreaterThan(0);
  expect(CJK.test(value.reason), `${label} -> ${value.reason}`).toBe(true);
}

describe('M8 UI actions and availability', () => {
  it('exposes the closed 0/5/10/15/20-year historical-start menu and validates the selection', () => {
    expect([...M8_HISTORICAL_START_MONTHS]).toEqual([0, 60, 120, 180, 240]);
    const options = m8HistoricalStartOptions();
    expect(options.map((option) => option.value)).toEqual(['0', '60', '120', '180', '240']);
    for (const years of ['0 年', '5 年', '10 年', '15 年', '20 年']) {
      expect(options.map((option) => option.label).join(' ')).toContain(years);
    }
    for (const months of M8_HISTORICAL_START_MONTHS) {
      expect(m8HistoricalStartMonthsFromValue(String(months))).toBe(months);
    }
    expect(m8HistoricalStartMonthsFromValue('30')).toBeNull();
    expect(m8HistoricalStartMonthsFromValue('')).toBeNull();
    expect(m8HistoricalStartAvailability('seed', 60, IDLE).enabled).toBe(true);
    expectReason(m8HistoricalStartAvailability('   ', 60, IDLE), 'empty seed');
    expectReason(m8HistoricalStartAvailability('seed', null, IDLE), 'invalid months');
    expectReason(m8HistoricalStartAvailability('seed', 60, flags({ busy: true })), 'busy');
    expectReason(m8HistoricalStartAvailability('seed', 60, flags({ lockState: 'locked' })), 'locked');
    expect(m8CreateCancelAvailability(true).enabled).toBe(true);
    expectReason(m8CreateCancelAvailability(false), 'cancel not running');
  });

  it('gates the select-start-character action by month, recorded event, origin and branch', () => {
    const state = BASE;
    const controlled = String(state.politics.controlledCharacterId);
    const other = m8CharacterOptions(state).find((option) => option.value !== controlled)!;
    expect(other).toBeDefined();
    expect(m8CharacterOptions(state)).toHaveLength(state.characters.filter((c) => c.status === 'living').length);
    expect(m8SelectStartCharacterAvailability(state, other.value, true, IDLE).enabled).toBe(true);
    expectReason(m8SelectStartCharacterAvailability(null, other.value, true, IDLE), 'no world');
    expectReason(m8SelectStartCharacterAvailability(state, '', true, IDLE), 'no candidate');
    expectReason(m8SelectStartCharacterAvailability(state, 'missing-character', true, IDLE), 'unavailable candidate');
    expectReason(m8SelectStartCharacterAvailability(state, other.value, false, IDLE), 'branch world');

    const advanced = structuredClone(state) as M8WorldState;
    advanced.clock = { ...advanced.clock, monthIndex: 1 } as M8WorldState['clock'];
    expectReason(m8SelectStartCharacterAvailability(advanced, other.value, true, IDLE), 'month advanced');

    const selected = structuredClone(state) as M8WorldState;
    selected.events.push({
      id: 'selection-event-fixture',
      type: 'historical_start_selected',
      monthIndex: 0,
      sequence: 999,
      eventFormatVersion: 8,
      visibility: 'objective',
      budgetClass: 'public_command',
      commandExecutionId: 'cmd-fixture',
      participants: [{ kind: 'character', id: other.value }],
      causalRefs: [],
      payload: { previousCharacterId: controlled, nextCharacterId: other.value, prehistoryMonths: 0 },
    } as unknown as M8WorldState['events'][number]);
    expectReason(m8SelectStartCharacterAvailability(selected, other.value, true, IDLE), 'already selected');

    const migrated = structuredClone(state) as M8WorldState;
    migrated.origin = `migrated:${'a'.repeat(64)}` as M8WorldState['origin'];
    expectReason(m8SelectStartCharacterAvailability(migrated, other.value, true, IDLE), 'migrated world');

    const dead = structuredClone(state) as M8WorldState;
    dead.characters[0] = { ...dead.characters[0]!, status: 'deceased' } as M8WorldState['characters'][number];
    expectReason(
      m8SelectStartCharacterAvailability(dead, String(dead.characters[0]!.characterId), true, IDLE),
      'deceased candidate',
    );

    // Historical origins open the window only in their own start month.
    const historical = structuredClone(state) as M8WorldState;
    historical.origin = 'historical:60';
    historical.clock = { ...historical.clock, monthIndex: 59 } as M8WorldState['clock'];
    expectReason(m8SelectStartCharacterAvailability(historical, other.value, true, IDLE), 'before start month');
    historical.clock = { ...historical.clock, monthIndex: 60 } as M8WorldState['clock'];
    expect(m8SelectStartCharacterAvailability(historical, other.value, true, IDLE).enabled).toBe(true);
  });

  it('gates snapshots by label, count limit, branch limit and duplicate names', () => {
    const snapshots = [1, 2, 3].map((index) => snapshot(index, `快照${index}`));
    expect(m8SnapshotCreateAvailability(snapshots, '新快照', IDLE).enabled).toBe(true);
    expectReason(m8SnapshotCreateAvailability(snapshots, '   ', IDLE), 'empty label');
    expectReason(m8SnapshotCreateAvailability(snapshots, 'x'.repeat(41), IDLE), 'long label');
    expect(m8SnapshotCreateAvailability(snapshots, 'x'.repeat(40), IDLE).enabled).toBe(true);
    expectReason(m8SnapshotCreateAvailability(
      [...snapshots, snapshot(4, '快照4')], '第五个', IDLE,
    ), 'snapshot limit');
    expectReason(m8SnapshotCreateAvailability(snapshots, '新快照', flags({ busy: true })), 'busy');
    expect(m8SnapshotDeleteAvailability(snapshots, snapshots[0]!.snapshotId, IDLE).enabled).toBe(true);
    expectReason(m8SnapshotDeleteAvailability(snapshots, 'missing-snapshot', IDLE), 'snapshot not found');

    const branches = [MAIN, branch('b1', '支线甲')];
    expect(m8SnapshotRestoreAvailability(
      branches, snapshots, snapshots[0]!.snapshotId, '回滚分支', IDLE,
    ).enabled).toBe(true);
    expectReason(m8SnapshotRestoreAvailability(
      branches, snapshots, snapshots[0]!.snapshotId, '支线甲', IDLE,
    ), 'restore name taken');
    expectReason(m8SnapshotRestoreAvailability(
      branches, snapshots, 'missing-snapshot', '回滚分支', IDLE,
    ), 'restore missing snapshot');
    const fullBranches = [MAIN, branch('b1', '甲'), branch('b2', '乙'), branch('b3', '丙')];
    expectReason(m8SnapshotRestoreAvailability(
      fullBranches, snapshots, snapshots[0]!.snapshotId, '回滚分支', IDLE,
    ), 'restore branch limit');
  });

  it('gates branches: create from head/snapshot, rename, delete main/children and switch', () => {
    const snapshots = [snapshot(1, '快照一')];
    const branches = [MAIN, branch('b1', '支线甲', 'main'), branch('b2', '支线乙', 'b1')];
    expect(m8BranchCreateAvailability(branches, '支线丙', null, snapshots, IDLE).enabled).toBe(true);
    expect(m8BranchCreateAvailability(branches, '支线丙', snapshots[0]!.snapshotId, snapshots, IDLE).enabled).toBe(true);
    expectReason(m8BranchCreateAvailability(branches, '  ', null, snapshots, IDLE), 'empty branch label');
    expectReason(m8BranchCreateAvailability(branches, '支线甲', null, snapshots, IDLE), 'duplicate branch label');
    expectReason(m8BranchCreateAvailability(branches, '支线丙', 'missing-snapshot', snapshots, IDLE), 'missing snapshot');
    const full = [MAIN, branch('b1', '甲'), branch('b2', '乙'), branch('b3', '丙')];
    expectReason(m8BranchCreateAvailability(full, '丁', null, snapshots, IDLE), 'branch limit');

    expect(m8BranchRenameAvailability(branches, 'b1', '支线改名', IDLE).enabled).toBe(true);
    expect(m8BranchRenameAvailability(branches, 'b1', '支线甲', IDLE).enabled).toBe(true);
    expectReason(m8BranchRenameAvailability(branches, 'b1', '支线乙', IDLE), 'rename duplicate');
    expectReason(m8BranchRenameAvailability(branches, 'b1', '', IDLE), 'rename empty');
    expectReason(m8BranchRenameAvailability(branches, 'missing', '新名', IDLE), 'rename missing');

    expectReason(m8BranchDeleteAvailability(branches, 'main', IDLE), 'delete main');
    expectReason(m8BranchDeleteAvailability(branches, 'b1', IDLE), 'delete parent with children');
    expect(m8BranchDeleteAvailability(branches, 'b2', IDLE).enabled).toBe(true);
    expectReason(m8BranchDeleteAvailability(branches, 'missing', IDLE), 'delete missing');

    expect(m8BranchSwitchAvailability(branches, 'b1', 'main', IDLE).enabled).toBe(true);
    expectReason(m8BranchSwitchAvailability(branches, 'b1', 'b1', IDLE), 'switch current');
    const broken = [{ ...branch('b3', '损坏'), compatibility: 'corrupt' as const }];
    expectReason(m8BranchSwitchAvailability(broken, 'b3', 'main', IDLE), 'switch corrupt');
  });

  it('gates world export/import and advance actions', () => {
    expect(m8ExportAvailability(BASE, IDLE).enabled).toBe(true);
    expectReason(m8ExportAvailability(null, IDLE), 'export no world');
    expectReason(m8ExportAvailability(BASE, flags({ advancing: true })), 'export advancing');
    expect(m8ImportAvailability(IDLE).enabled).toBe(true);
    expectReason(m8ImportAvailability(flags({ refreshing: true })), 'import refreshing');
    expect(m8AdvanceAvailability(BASE, 3, IDLE).enabled).toBe(true);
    expectReason(m8AdvanceAvailability(BASE, 3, flags({ lockState: 'locked' })), 'advance locked');
    expectReason(m8AdvanceAvailability(null, 3, IDLE), 'advance no world');
    const observer = structuredClone(BASE) as M8WorldState;
    observer.politics = { ...observer.politics, controlledCharacterId: null };
    expectReason(m8AdvanceAvailability(observer, 3, IDLE), 'advance observer');
  });

  it('builds advance and select_start_character commands with branch-scoped command ids', () => {
    const select = buildM8SelectStartCharacterCommand({
      commandId: 'cmd-select-1',
      characterId: 'character_fixture',
    });
    expect(select).toEqual({
      kind: 'select_start_character',
      commandId: 'cmd-select-1',
      actorId: 'player',
      characterId: 'character_fixture',
    });
    const advance = buildM8AdvanceCommand({
      commandId: 'cmd-advance-1',
      actorId: 'character_fixture',
      expectedRevision: 2,
      months: 3,
    });
    expect(advance).toEqual({
      kind: 'advance',
      commandId: 'cmd-advance-1',
      actorId: 'character_fixture',
      expectedRevision: 2,
      payload: { months: 3, interruptionPolicy: 'important-events' },
    });
    expect(m8CommandId('world_a', 'main', 0, 'advance', 1))
      .not.toBe(m8CommandId('world_a', 'branch_b', 0, 'advance', 1));
    expect(m8CommandId('world_a', 'main', 0, 'advance', 1).length).toBeLessThanOrEqual(160);
    expect(m8CreateCommandId('seed', 60, 1)).not.toBe(m8CreateCommandId('seed', 60, 2));
    expect(m8CreateCommandId('seed', 60, 1).length).toBeLessThanOrEqual(160);

    expect(m8CharacterDisplayName(BASE, BASE.politics.controlledCharacterId)).toMatch(CJK);
    expect(m8CharacterDisplayName(BASE, null)).toBe(localizeM8Text('m8.text.none'));
    expect(m8CharacterDisplayName(BASE, 'missing-character')).toBe(localizeM8Text('m8.character.unknown'));
    expect(m8FormatTimestamp(1_735_000_000_000)).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  });

  it('property: arbitrary branch labels are accepted only when trimmed 1..40 chars and unique', () => {
    const branches = [MAIN, branch('b1', '支线甲')];
    const snapshots = [snapshot(1, '快照一')];
    fc.assert(
      fc.property(
        fc.string({ minLength: 0, maxLength: 60 }),
        fc.boolean(),
        (raw, asSnapshot) => {
          const label = raw.trim();
          const result = m8BranchCreateAvailability(
            branches,
            raw,
            asSnapshot ? snapshots[0]!.snapshotId : null,
            snapshots,
            IDLE,
          );
          const validLabel = label.length >= 1 && label.length <= 40;
          const duplicate = branches.some((entry) => entry.label === label);
          const expected = validLabel && !duplicate;
          expect(result.enabled, JSON.stringify(raw)).toBe(expected);
          if (!expected) {
            expect(CJK.test(result.reason), JSON.stringify(raw)).toBe(true);
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it('property: command ids are injective over (worldId, branchId, revision, kind, sequence) and bounded', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Za-z0-9_-]{1,24}$/),
        fc.stringMatching(/^[A-Za-z0-9_-]{1,24}$/),
        fc.integer({ min: 0, max: 10_000 }),
        fc.integer({ min: 0, max: 10_000 }),
        (worldId, branchId, revision, sequence) => {
          const left = m8CommandId(worldId, branchId, revision, 'advance', sequence);
          const right = m8CommandId(worldId, branchId, revision, 'advance', sequence + 1);
          expect(left).not.toBe(right);
          expect(left.length).toBeLessThanOrEqual(160);
          const otherBranch = m8CommandId(worldId, `${branchId}x`, revision, 'advance', sequence);
          if (`${branchId}x` !== branchId) expect(left).not.toBe(otherBranch);
        },
      ),
      { numRuns: 150 },
    );
  });
});
