import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { M6_EVENT_TYPES } from '../../src/simulation/core/m6Types';
import { M7_EVENT_TYPES } from '../../src/simulation/core/m7Types';
import { M8_ONLY_REJECTION_CODES } from '../../src/simulation/core/m8Commands';
import {
  M8_EVENT_TYPES,
  M8_LEGENDS_EVENT_TYPES,
  M8_LEGENDS_HISTORY_GAP_MESSAGE_KEY,
  M8_LEGENDS_KINDS,
} from '../../src/simulation/core/m8Types';
import { LEGENDS_KINDS } from '../../src/simulation/history/types';
import { M8_WORKER_ERROR_CODES } from '../../src/workers/m8Protocol';
import { localizeM7EventType, localizeM7Text } from '../../src/app/m7Localization';
import {
  M8_UI_TEXT,
  M8_UI_TEXT_KEYS,
  describeM8Error,
  localizeM8EventType,
  localizeM8LegendsEventType,
  localizeM8LegendsKey,
  localizeM8LegendsKind,
  localizeM8Rejection,
  localizeM8Text,
  localizeM8WorkerError,
  type M8UiTextKey,
} from '../../src/app/m8Localization';

const CJK = /[\u3400-\u9fff]/u;

function expectLocalized(value: string, label: string): void {
  expect(value.trim().length, label).toBeGreaterThan(0);
  expect(CJK.test(value), `${label} -> ${value}`).toBe(true);
}

const LEGENDS_TITLE_KEYS = [
  'm8.legends.title.person',
  'm8.legends.title.family',
  'm8.legends.title.technique',
  'm8.legends.title.artifact',
  'm8.legends.title.place.province',
  'm8.legends.title.place.settlement',
  'm8.legends.title.place.realm',
] as const;

const LEGENDS_SUBTITLE_KEYS = [
  'm8.legends.subtitle.person.living',
  'm8.legends.subtitle.person.deceased',
  'm8.legends.subtitle.family',
  'm8.legends.subtitle.place.province',
  'm8.legends.subtitle.place.settlement',
  'm8.legends.subtitle.place.realm',
  'm8.legends.subtitle.technique.known',
  'm8.legends.subtitle.technique.unknown',
  'm8.legends.subtitle.technique.lost',
  'm8.legends.subtitle.artifact.intact',
  'm8.legends.subtitle.artifact.destroyed',
  'm8.legends.subtitle.event',
] as const;

describe('M8 zh-CN localization completeness', () => {
  it('defines a non-empty zh-CN key table with unique keys', () => {
    expect(M8_UI_TEXT_KEYS.length).toBe(Object.keys(M8_UI_TEXT).length);
    expect(new Set(M8_UI_TEXT_KEYS).size).toBe(M8_UI_TEXT_KEYS.length);
    for (const key of M8_UI_TEXT_KEYS) {
      const value = M8_UI_TEXT[key];
      expect(typeof value, key).toBe('string');
      expect(value.trim().length, key).toBeGreaterThan(0);
      if (key === 'm8.text.listSeparator') expect(value).toBe('、');
      else expectLocalized(value, key);
    }
  });

  it('covers the historical-start menu labels for 0/5/10/15/20 years', () => {
    for (const months of [0, 60, 120, 180, 240] as const) {
      const key = `m8.historicalStart.${months}` as M8UiTextKey;
      expect(Object.hasOwn(M8_UI_TEXT, key), key).toBe(true);
      expectLocalized(localizeM8Text(key), key);
    }
    expect(localizeM8Text('m8.historicalStart.0')).toContain('0 年');
    expect(localizeM8Text('m8.historicalStart.60')).toContain('5 年');
    expect(localizeM8Text('m8.historicalStart.120')).toContain('10 年');
    expect(localizeM8Text('m8.historicalStart.180')).toContain('15 年');
    expect(localizeM8Text('m8.historicalStart.240')).toContain('20 年');
  });

  it('[M8-AC-12] registers a zh-CN label for every M8 event type (including historical_start_selected)', () => {
    expect(M8_EVENT_TYPES).toHaveLength(24);
    expect(M8_EVENT_TYPES).toContain('historical_start_selected');
    expect(Object.hasOwn(M8_UI_TEXT, 'event.m8.historical_start_selected')).toBe(true);
    expectLocalized(M8_UI_TEXT['event.m8.historical_start_selected' as M8UiTextKey], 'historical_start_selected');
    for (const type of M8_EVENT_TYPES) {
      const label = localizeM8EventType(type);
      expectLocalized(label, type);
      expect(label, type).not.toBe(localizeM8Text('m8.event.unknown'));
    }
    expect(localizeM8EventType('definitely_not_an_event')).toBe(localizeM8Text('m8.event.unknown'));
    expectLocalized(localizeM8EventType('toString'), 'prototype event type');
  });

  // Frozen M1–M5 event catalog from src/app/localization.ts eventTypeLabels.
  const FROZEN_M1_M5_EVENT_TYPES = [
    'month_advanced', 'character_initialized', 'goal_selected', 'activity_started',
    'skill_progressed', 'travel_edge_arrived', 'activity_completed', 'goal_cycle_completed',
    'world_migrated', 'world_upgraded', 'character_born', 'parentage_established',
    'relationship_changed', 'relationship_effect_skipped', 'education_started',
    'education_progressed', 'education_completed', 'mentor_link_skipped', 'character_died',
    'activity_interrupted', 'legacy_focus_changed', 'contract_created', 'contract_accepted',
    'contract_completed', 'contract_cancelled', 'contract_failed', 'contract_settled',
    'contract_delivery_progressed', 'settlement_month_settled', 'resources_transferred',
    'controlled_character_changed', 'office_vacated', 'office_filled', 'delegation_granted',
    'delegation_revoked', 'combat_encounter_started', 'combat_round_resolved',
    'combat_injury_applied', 'combat_capture_created', 'combat_encounter_resolved',
    'injury_recovered', 'captive_escape_succeeded', 'captive_escape_failed',
    'captive_released', 'clan_leader_changed', 'conflict_avoided',
    'sandbox_settings_changed', 'training_started', 'free_travel_started',
  ] as const;

  it('regression: timeline labels for frozen M1–M7 engine event types (M8-C11-D1)', () => {
    const expected: ReadonlyArray<readonly [string, string]> = [
      ['goal_selected', '目标选择'],
      ['month_advanced', '月份推进'],
      ['settlement_month_settled', '聚落月度结算'],
      ['character_born', '角色诞生'],
      ['institution_founded', '制度建立'],
      ['ruin_discovered', '遗迹发现'],
    ];
    for (const [type, label] of expected) {
      expect(localizeM8EventType(type), type).toBe(label);
    }
    expect(localizeM8EventType('historical_start_selected')).toBe(
      localizeM8Text('event.m8.historical_start_selected'),
    );
    for (const unknown of [
      'definitely_not_an_event', 'toString', 'constructor', '__proto__', 'hasOwnProperty', '',
    ]) {
      expect(localizeM8EventType(unknown), JSON.stringify(unknown)).toBe(localizeM8Text('m8.event.unknown'));
    }
  });

  it('property: localizeM8EventType delegates arbitrary strings to the frozen M7 chain (M8-C11-D1)', () => {
    const m8Unknown = localizeM8Text('m8.event.unknown');
    const m7Unknown = localizeM7Text('m7.event.unknown');
    const historicalLabel = localizeM8Text('event.m8.historical_start_selected');
    const candidate = fc.oneof(
      fc.string(),
      fc.constantFrom(
        'historical_start_selected', 'toString', '__proto__', 'constructor',
        'definitely_not_an_event', 'month_advanced', 'goal_selected',
      ),
    );
    fc.assert(
      fc.property(candidate, (type) => {
        let label = '';
        expect(() => { label = localizeM8EventType(type); }, type).not.toThrow();
        expect(typeof label, type).toBe('string');
        expect(label.trim().length, `empty label for ${JSON.stringify(type)}`).toBeGreaterThan(0);
        if (type === 'historical_start_selected') {
          expect(label, type).toBe(historicalLabel);
          return;
        }
        const m7 = localizeM7EventType(type);
        expect(label, type).toBe(m7 === m7Unknown ? m8Unknown : m7);
      }),
      {
        seed: -1976906113,
        numRuns: 300,
        examples: [['month_advanced'], ['goal_selected'], ['historical_start_selected']],
      },
    );
  });

  it('property: every frozen M1–M7 engine event type keeps its zh-CN timeline label (M8-C11-D1)', () => {
    const catalog = [...new Set<string>([
      ...M6_EVENT_TYPES,
      ...M7_EVENT_TYPES,
      'world_upgraded',
      ...FROZEN_M1_M5_EVENT_TYPES,
    ])];
    const unknown = localizeM8Text('m8.event.unknown');
    fc.assert(
      fc.property(fc.constantFrom(...catalog), (type) => {
        const label = localizeM8EventType(type);
        expectLocalized(label, type);
        expect(label, type).not.toBe(unknown);
        expect(label, type).toBe(localizeM7EventType(type));
      }),
      {
        seed: 409133345,
        numRuns: 400,
        examples: [['injury_recovered'], ['goal_selected'], ['month_advanced']],
      },
    );
  });

  it('[M8-AC-12] maps every M8-only rejection code to a zh-CN label and delegates frozen codes', () => {
    expect([...M8_ONLY_REJECTION_CODES]).toEqual(['HISTORICAL_SELECTION_CLOSED', 'CHARACTER_UNAVAILABLE']);
    for (const code of M8_ONLY_REJECTION_CODES) {
      const key = `rejection.m8.${code}`;
      expect(Object.hasOwn(M8_UI_TEXT, key), code).toBe(true);
      const label = localizeM8Rejection(code);
      expectLocalized(label, code);
      expect(label, code).toContain(`（${code}）`);
    }
    const rejectionKeys = Object.keys(M8_UI_TEXT).filter((key) => key.startsWith('rejection.m8.'));
    expect(rejectionKeys.sort()).toEqual(M8_ONLY_REJECTION_CODES.map((code) => `rejection.m8.${code}`).sort());
    // Frozen M7/M6 rejection codes keep their existing zh-CN labels.
    expectLocalized(localizeM8Rejection('INVALID_COMMAND'), 'INVALID_COMMAND');
    expect(localizeM8Rejection('INVALID_COMMAND')).toContain('INVALID_COMMAND');
    expectLocalized(localizeM8Rejection('RUIN_NOT_FOUND'), 'RUIN_NOT_FOUND');
    expectLocalized(localizeM8Rejection('not_a_code'), 'unknown rejection');
  });

  it('[M8-AC-12] maps every M8 worker/store/archive error code to a zh-CN label', () => {
    const required = [
      'EXPORT_TOO_LARGE', 'IMPORT_TOO_LARGE', 'IMPORT_INVALID_JSON', 'IMPORT_INVALID_FORMAT',
      'IMPORT_INVALID_STATE', 'IMPORT_INCOMPATIBLE', 'IMPORT_CHECKSUM_MISMATCH',
      'IMPORT_INVALID_ARCHIVE', 'IMPORT_UNSUPPORTED_VERSION',
      'INVALID_HISTORICAL_START', 'WORLD_ALREADY_EXISTS', 'BRANCH_NAME_TAKEN', 'BRANCH_LIMIT',
      'BRANCH_CANNOT_DELETE_MAIN', 'BRANCH_HAS_CHILDREN', 'SNAPSHOT_LIMIT', 'SNAPSHOT_NOT_FOUND',
      'SNAPSHOT_CORRUPT', 'BRANCH_SOURCE_INVALID', 'LEGENDS_PAGE_OUT_OF_RANGE',
      'LEGENDS_ENTRY_NOT_FOUND', 'LEGENDS_KIND_INVALID', 'LEGENDS_LIMITS_INVALID',
    ] as const;
    for (const code of required) {
      expect(M8_WORKER_ERROR_CODES as readonly string[], code).toContain(code);
    }
    for (const code of M8_WORKER_ERROR_CODES) {
      const key = `m8.errorCode.${code}`;
      expect(Object.hasOwn(M8_UI_TEXT, key), code).toBe(true);
      const label = localizeM8WorkerError(code);
      expectLocalized(label, code);
      expect(label, code).toContain(`（${code}）`);
      expect(label, code).not.toContain(localizeM8Text('m8.error.generic'));
    }
    const errorKeys = Object.keys(M8_UI_TEXT).filter((key) => key.startsWith('m8.errorCode.'));
    expect(errorKeys.sort()).toEqual(M8_WORKER_ERROR_CODES.map((code) => `m8.errorCode.${code}`).sort());
    expectLocalized(localizeM8WorkerError('not_a_code'), 'unknown worker code');
  });

  it('[M8-AC-12] carries every Legends localization key emitted by C4 with zh-CN copy', () => {
    for (const key of LEGENDS_TITLE_KEYS) {
      expect(Object.hasOwn(M8_UI_TEXT, key), key).toBe(true);
      expectLocalized(localizeM8LegendsKey(key), key);
    }
    for (const key of LEGENDS_SUBTITLE_KEYS) {
      expect(Object.hasOwn(M8_UI_TEXT, key), key).toBe(true);
      expectLocalized(localizeM8LegendsKey(key), key);
    }
    expect(M8_LEGENDS_HISTORY_GAP_MESSAGE_KEY).toBe('m8.legends.historyGap');
    expect(Object.hasOwn(M8_UI_TEXT, M8_LEGENDS_HISTORY_GAP_MESSAGE_KEY)).toBe(true);
    expectLocalized(localizeM8LegendsKey('m8.legends.historyGap'), 'historyGap');
    expectLocalized(localizeM8Text('m8.legends.historyGap'), 'historyGap text');

    for (const type of M8_LEGENDS_EVENT_TYPES) {
      const key = `m8.legends.eventType.${type}`;
      expect(Object.hasOwn(M8_UI_TEXT, key), type).toBe(true);
      expectLocalized(localizeM8LegendsEventType(type), type);
      expect(localizeM8LegendsEventType(type)).not.toBe(localizeM8Text('m8.legends.eventType.unknown'));
    }
    expectLocalized(localizeM8LegendsEventType('not_an_event'), 'unknown legends event');
  });

  it('has zh-CN kind labels for all six Legends kinds and no stray keys', () => {
    expect([...M8_LEGENDS_KINDS]).toEqual([...LEGENDS_KINDS]);
    for (const kind of M8_LEGENDS_KINDS) {
      const label = localizeM8LegendsKind(kind);
      expectLocalized(label, kind);
      expect(label, kind).not.toContain(kind === 'event' ? '\u0000' : kind);
    }
    expectLocalized(localizeM8LegendsKind('toString'), 'prototype kind');
  });

  it('resolves content-backed Legends title keys and hides unknown raw keys', () => {
    expectLocalized(localizeM8LegendsKey('knowledge.m6.crop-rotation'), 'knowledge key');
    expectLocalized(localizeM8LegendsKey('m8.legends.place.province.shinobi-m1:location-hidden-leaf'), 'province key');
    expectLocalized(localizeM8LegendsKey('character.m5.01'), 'character key');
    expectLocalized(localizeM8LegendsKey('clan.m5.1'), 'clan key');
    const unknown = localizeM8LegendsKey('m8.legends.never.existed');
    expectLocalized(unknown, 'unknown legends key');
    expect(unknown).not.toContain('m8.legends.');
    expectLocalized(localizeM8LegendsKey('knowledge.m6.not-real'), 'unknown knowledge key');
  });

  it('substitutes placeholders, keeps unknown params and never resolves prototype keys', () => {
    const text = localizeM8Text('m8.snapshots.row', {
      label: '检查点一', month: 3, revision: 4, createdAt: '2026-12-22 12:00',
    });
    expect(text).toContain('检查点一');
    expect(text).toContain('3');
    expect(text).toContain('4');
    expect(text).toContain('2026-12-22 12:00');
    expect(localizeM8Text('m8.snapshots.row', { label: '甲' })).toContain('{month}');
    expect(localizeM8Text('toString' as M8UiTextKey)).toBe('toString');
    expect(localizeM8Text('constructor' as M8UiTextKey)).toBe('constructor');
    expect(localizeM8Text('__proto__' as M8UiTextKey)).toBe('__proto__');
  });

  it('localizes worker errors with a zh-CN message and preserves plain error messages', () => {
    const alreadyExists = describeM8Error({ code: 'WORLD_ALREADY_EXISTS', message: 'exists' });
    expectLocalized(alreadyExists, 'WORLD_ALREADY_EXISTS');
    expect(alreadyExists).toContain('WORLD_ALREADY_EXISTS');
    expectLocalized(describeM8Error({ code: 'EXPORT_TOO_LARGE', message: 'too large' }), 'EXPORT_TOO_LARGE');
    expectLocalized(
      describeM8Error({ code: 'HISTORICAL_SELECTION_CLOSED', message: 'closed' }),
      'HISTORICAL_SELECTION_CLOSED',
    );
    expect(describeM8Error(new Error('boom'))).toBe('boom');
    expectLocalized(describeM8Error(null), 'null error');
    expectLocalized(describeM8Error({ code: 'WORKER_FAILED', message: 'boom' }), 'worker error');
  });

  it('property: unknown raw-id-like keys never echo through any lookup', () => {
    const lookups: ReadonlyArray<readonly [string, (value: string) => string]> = [
      ['legendsKey', localizeM8LegendsKey],
      ['legendsEventType', localizeM8LegendsEventType],
      ['legendsKind', localizeM8LegendsKind],
    ];
    const rawIdLike = fc.oneof(
      fc.stringMatching(/^[A-Za-z0-9:_.-]{1,48}$/),
      fc.constantFrom(
        'toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf',
        'm8.legends.title.unknown', 'shinobi-m1:location-hidden-leaf', 'character_0668d6edeaeb',
        'evt_abc123', 'world_dfd500803d26',
      ),
    );
    fc.assert(
      fc.property(rawIdLike, fc.integer({ min: 0, max: lookups.length - 1 }), (raw, index) => {
        const [name, lookup] = lookups[index]!;
        const output = lookup(raw);
        expectLocalized(output, `${name}(${raw})`);
        expect(output, `${name}(${raw})`).not.toContain(raw);
      }),
      { numRuns: 200 },
    );
  });
});
