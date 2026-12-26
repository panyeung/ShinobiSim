import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  M9_RULE_CAPABILITIES,
  M9_RULE_COMPARISON_OPS,
  M9_RULE_EFFECT_KINDS,
  M9_RULE_PREDICATE_KINDS,
  M9_RULE_TRIGGER_EVENT_TYPES,
} from '../../src/simulation/rules/types';
import { M9_EVENT_TYPES, M9_MOD_ERROR_CODES } from '../../src/simulation/core/m9Types';
import { M9_WORKER_ERROR_CODES } from '../../src/workers/m9Protocol';
import { M8_WORKER_ERROR_CODES } from '../../src/workers/m8Protocol';
import {
  M9_UI_TEXT,
  M9_UI_TEXT_KEYS,
  describeM9Error,
  localizeM9ErrorCode,
  localizeM9EventType,
  localizeM9ModError,
  localizeM9Text,
  localizeM9WorkerError,
  type M9UiTextKey,
} from '../../src/app/m9Localization';

const CJK = /[\u3400-\u9fff]/u;
const NON_CJK_KEYS = new Set<string>(['m9.text.listSeparator', 'm9.editor.listSeparator']);
const DYNAMIC_KEY_PREFIXES = [
  'm9.errorCode.',
  'm9.editor.trigger.event.',
  'm9.editor.op.',
  'm9.editor.capabilityLabel.',
  'm9.editor.baseRules.',
  'm9.editor.appliesTo.',
  'm9.editor.predicateLabel.',
  'm9.editor.effectLabel.',
  'm9.mods.mode.',
  'm9.scenarios.baseRules.',
] as const;

const SOURCE_URLS = [
  new URL('../../src/app/m9App.ts', import.meta.url),
  new URL('../../src/app/m9Editor.ts', import.meta.url),
  new URL('../../src/app/m9View.ts', import.meta.url),
  new URL('../../src/app/main.ts', import.meta.url),
];

function expectLocalized(value: string, label: string): void {
  expect(value.trim().length, label).toBeGreaterThan(0);
  expect(CJK.test(value), `${label} -> ${value}`).toBe(true);
}

describe('M9 zh-CN localization completeness', () => {
  it('defines a non-empty zh-CN table with unique keys', () => {
    expect(M9_UI_TEXT_KEYS.length).toBe(Object.keys(M9_UI_TEXT).length);
    expect(new Set(M9_UI_TEXT_KEYS).size).toBe(M9_UI_TEXT_KEYS.length);
    for (const key of M9_UI_TEXT_KEYS) {
      const value = M9_UI_TEXT[key];
      expect(typeof value, key).toBe('string');
      expect(value.trim().length, key).toBeGreaterThan(0);
      if (NON_CJK_KEYS.has(key)) continue;
      expectLocalized(value, key);
    }
  });

  it('covers all four contract key prefixes (editor/mods/scenarios/rules)', () => {
    const counts = {
      'm9.editor.': 0,
      'm9.mods.': 0,
      'm9.scenarios.': 0,
      'm9.rules.': 0,
    };
    for (const key of M9_UI_TEXT_KEYS) {
      for (const prefix of Object.keys(counts) as Array<keyof typeof counts>) {
        if (key.startsWith(prefix)) counts[prefix] += 1;
      }
    }
    expect(counts['m9.editor.']).toBeGreaterThanOrEqual(50);
    expect(counts['m9.mods.']).toBeGreaterThanOrEqual(15);
    expect(counts['m9.scenarios.']).toBeGreaterThanOrEqual(8);
    expect(counts['m9.rules.']).toBeGreaterThanOrEqual(10);
  });

  it('labels every closed DSL enum value with zh-CN dropdown/template copy', () => {
    for (const kind of M9_RULE_PREDICATE_KINDS) {
      const labelKey = `m9.editor.predicateLabel.${kind}` as M9UiTextKey;
      const templateKey = `m9.editor.predicate.${kind}` as M9UiTextKey;
      expect(Object.hasOwn(M9_UI_TEXT, labelKey), labelKey).toBe(true);
      expect(Object.hasOwn(M9_UI_TEXT, templateKey), templateKey).toBe(true);
      expectLocalized(localizeM9Text(labelKey), labelKey);
      expectLocalized(localizeM9Text(templateKey), templateKey);
    }
    for (const kind of M9_RULE_EFFECT_KINDS) {
      const labelKey = `m9.editor.effectLabel.${kind}` as M9UiTextKey;
      const templateKey = `m9.editor.effect.${kind}` as M9UiTextKey;
      expect(Object.hasOwn(M9_UI_TEXT, labelKey), labelKey).toBe(true);
      expect(Object.hasOwn(M9_UI_TEXT, templateKey), templateKey).toBe(true);
    }
    for (const capability of M9_RULE_CAPABILITIES) {
      const key = `m9.editor.capabilityLabel.${capability}` as M9UiTextKey;
      expect(Object.hasOwn(M9_UI_TEXT, key), key).toBe(true);
    }
    for (const op of M9_RULE_COMPARISON_OPS) {
      const key = `m9.editor.op.${op}` as M9UiTextKey;
      expect(Object.hasOwn(M9_UI_TEXT, key), key).toBe(true);
    }
    for (const eventType of M9_RULE_TRIGGER_EVENT_TYPES) {
      const key = `m9.editor.trigger.event.${eventType}` as M9UiTextKey;
      expect(Object.hasOwn(M9_UI_TEXT, key), key).toBe(true);
    }
    for (const key of [
      'm9.editor.trigger.monthly',
      'm9.editor.appliesTo.living_characters',
      'm9.editor.appliesTo.controlled_character',
      'm9.editor.mode.content',
      'm9.editor.mode.scenario',
      'm9.editor.mode.total-conversion',
      'm9.editor.baseRules.include',
      'm9.editor.baseRules.exclude',
    ] as const) {
      expect(Object.hasOwn(M9_UI_TEXT, key), key).toBe(true);
      expectLocalized(localizeM9Text(key), key);
    }
  });

  it('defines own zh-CN copy for every M9 mod error code and delegates M8 worker codes', () => {
    for (const code of M9_MOD_ERROR_CODES) {
      const key = `m9.errorCode.${code}` as M9UiTextKey;
      expect(Object.hasOwn(M9_UI_TEXT, key), code).toBe(true);
      const label = localizeM9ModError(code);
      expect(label, code).toContain(code);
      expectLabelCJK(label, code);
    }
    const m8Set = new Set<string>(M8_WORKER_ERROR_CODES);
    for (const code of M9_WORKER_ERROR_CODES) {
      const label = localizeM9WorkerError(code);
      expectLabelCJK(label, code);
      if (!m8Set.has(code)) expect(label, code).toContain(code);
    }
    expectLabelCJK(localizeM9WorkerError('SOMETHING_UNKNOWN'), 'unknown');
    expect(localizeM9WorkerError('SOMETHING_UNKNOWN')).not.toContain('SOMETHING_UNKNOWN');
  });

  it('localizes every M9 event type, including rule_fired, and an unknown fallback', () => {
    expect(M9_EVENT_TYPES).toContain('rule_fired');
    for (const type of M9_EVENT_TYPES) {
      const label = localizeM9EventType(type);
      expectLocalized(label, type);
      expect(label, type).not.toBe(localizeM9Text('m9.event.unknown'));
    }
    expect(localizeM9Text('m9.event.rule_fired')).toContain('规则');
    expect(localizeM9EventType('definitely_not_an_event')).toBe(localizeM9Text('m9.event.unknown'));
    expectLocalized(localizeM9EventType('toString'), 'prototype event type');
  });

  it('describes M9 errors without leaking raw English details', () => {
    const modInUse = describeM9Error({ code: 'MOD_IN_USE', message: 'raw english detail' });
    expect(modInUse).toContain('MOD_IN_USE');
    expect(modInUse).not.toContain('raw english detail');
    expectLabelCJK(modInUse, 'MOD_IN_USE');
    const modMissing = describeM9Error({ code: 'MOD_MISSING', message: 'missing raw' });
    expect(modMissing).toContain('MOD_MISSING');
    expectLabelCJK(modMissing, 'MOD_MISSING');
    const scenario = describeM9Error({ code: 'SCENARIO_HISTORICAL_UNSUPPORTED', message: 'raw' });
    expect(scenario).toContain('SCENARIO_HISTORICAL_UNSUPPORTED');
    expectLabelCJK(scenario, 'SCENARIO_HISTORICAL_UNSUPPORTED');
    const m8Code = describeM9Error({ code: 'INVALID_REQUEST', message: 'raw english' });
    expectLabelCJK(m8Code, 'INVALID_REQUEST');
    expect(m8Code).not.toContain('raw english');
    expect(describeM9Error(new Error('本地化错误'))).toBe('本地化错误');
    expect(describeM9Error({})).toBe(localizeM9Text('m9.error.generic'));
    expect(describeM9Error({ code: 'SOMETHING_NEW', message: 'raw' })).not.toContain('raw');
  });

  it('interpolates placeholders and never echoes unknown codes', () => {
    expect(localizeM9Text('m9.rules.fireRow', { rule: '规则甲', fires: 2, max: 6 }))
      .toBe('规则甲：已触发 2 / 上限 6 次');
    expect(localizeM9Text('m9.rules.fireRow', { rule: '规则甲' })).toContain('{fires}');
    const known = new Set<string>([
      ...M9_MOD_ERROR_CODES,
      ...M9_WORKER_ERROR_CODES,
    ]);
    fc.assert(fc.property(
      fc.string({ minLength: 1, maxLength: 24 }).filter((code) => !known.has(code)),
      (code) => {
        const label = localizeM9ErrorCode(code);
        expect(label).toBe(localizeM9Text('m9.error.generic'));
        expect(label).not.toContain(code);
        expect(CJK.test(label)).toBe(true);
      },
    ), { numRuns: 150 });
  });

  it('every M9 key referenced by the M9 app sources exists in M9_UI_TEXT', () => {
    const literal = /'(m9\.[A-Za-z0-9_.:-]+)'/g;
    for (const url of SOURCE_URLS) {
      const source = readFileSync(url, 'utf8');
      for (const match of source.matchAll(literal)) {
        const key = match[1]!;
        if (DYNAMIC_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))) continue;
        if (key === 'm9.') continue;
        expect(Object.hasOwn(M9_UI_TEXT, key), `${url.pathname}: ${key}`).toBe(true);
      }
    }
  });
});

function expectLabelCJK(value: string, label: string): void {
  expect(value.trim().length, label).toBeGreaterThan(0);
  expect(CJK.test(value), `${label} -> ${value}`).toBe(true);
}
