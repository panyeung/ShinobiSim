import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { formatSequenceId } from '../../src/simulation/core/ids';
import { M7_ONLY_REJECTION_CODES, type M7RejectionCode } from '../../src/simulation/core/m7Commands';
import {
  M7_ARTIFACT_BLUEPRINT_IDS,
  M7_BREAKTHROUGH_PATH_IDS,
  M7_CREATURE_SPECIES_IDS,
  M7_REALM_BLUEPRINT_IDS,
  M7_RUIN_BLUEPRINT_IDS,
} from '../../src/simulation/core/m7Content';
import { M7_EVENT_TYPES } from '../../src/simulation/core/m7Types';
import {
  M7_ARTIFACT_CAPABILITIES,
  M7_ARTIFACT_HOLDER_KINDS,
  M7_ARTIFACT_STATUSES,
  M7_AWAKENED_END_REASONS,
  M7_AWAKENED_STATUSES,
  M7_CREATURE_GOAL_KINDS,
  M7_CREATURE_MEMORY_KINDS,
  M7_CREATURE_OBLIGATION_KINDS,
  M7_CREATURE_STATUSES,
  M7_PACT_KINDS,
  M7_PACT_TRIGGERS,
  M7_PATRON_KINDS,
  M7_PROVENANCE_KINDS,
  M7_REALM_STATUSES,
  M7_RUIN_STATUSES,
  M7_TITHE_RESOURCE_IDS,
} from '../../src/simulation/supernatural/types';
import { localizeM6EventType, localizeM6Rejection } from '../../src/app/m6Localization';
import {
  M7_UI_TEXT,
  M7_UI_TEXT_KEYS,
  describeM7Error,
  localizeM7Approach,
  localizeM7ArtifactMoveReason,
  localizeM7ArtifactName,
  localizeM7ArtifactOrigin,
  localizeM7ArtifactStatus,
  localizeM7AwakenedStatus,
  localizeM7BreakthroughSerialName,
  localizeM7CapabilityName,
  localizeM7ConfrontApproach,
  localizeM7CreatureName,
  localizeM7CreatureStatus,
  localizeM7EncounterOutcome,
  localizeM7EndReason,
  localizeM7EventType,
  localizeM7ExitReason,
  localizeM7GoalChangeReason,
  localizeM7GoalKind,
  localizeM7MemoryKind,
  localizeM7ObligationKind,
  localizeM7PactBreachReason,
  localizeM7PactEndReason,
  localizeM7PactKindName,
  localizeM7PactSerialName,
  localizeM7PathName,
  localizeM7PatronKind,
  localizeM7ProvenanceKind,
  localizeM7RealmName,
  localizeM7RealmStatus,
  localizeM7RefKind,
  localizeM7Rejection,
  localizeM7RuinName,
  localizeM7RuinOutcome,
  localizeM7RuinStatus,
  localizeM7Text,
  localizeM7TitheResource,
  localizeM7Trigger,
  localizeM7TrialOutcome,
  type M7UiTextKey,
} from '../../src/app/m7Localization';

const CJK = /[\u3400-\u9fff]/u;

function expectLocalized(value: string, label: string): void {
  expect(value.trim().length, label).toBeGreaterThan(0);
  expect(CJK.test(value), `${label} -> ${value}`).toBe(true);
}

function keyExists(key: string): boolean {
  return Object.hasOwn(M7_UI_TEXT, key);
}

describe('M7 zh-CN localization completeness', () => {
  it('[M7-AC-24] registers a zh-CN label for each of the 23 new event types and no stray event.m7 keys', () => {
    expect(M7_EVENT_TYPES).toHaveLength(23);
    const allowedKeys = new Set(['world_upgraded', ...M7_EVENT_TYPES]);
    for (const type of M7_EVENT_TYPES) {
      expect(keyExists(`event.m7.${type}`), type).toBe(true);
      const label = localizeM7EventType(type);
      expectLocalized(label, type);
      expect(label, type).not.toBe(localizeM7Text('m7.event.unknown'));
    }
    const eventKeys = Object.keys(M7_UI_TEXT).filter((key) => key.startsWith('event.m7.'));
    expect(eventKeys.sort()).toEqual([...allowedKeys].map((type) => `event.m7.${type}`).sort());
    expectLocalized(localizeM7EventType('world_upgraded'), 'world_upgraded');
    for (const type of M7_EVENT_TYPES) {
      expectLocalized(M7_UI_TEXT[`event.m7.${type}` as M7UiTextKey], type);
    }
  });

  it('[M7-AC-24] falls back to the frozen M6 event labels for pre-M7 events and to a zh-CN unknown label otherwise', () => {
    expect(localizeM7EventType('institution_founded')).toBe(localizeM6EventType('institution_founded'));
    expect(localizeM7EventType('character_born')).toBe(localizeM6EventType('character_born'));
    expect(localizeM7EventType('definitely_not_an_event')).toBe(localizeM7Text('m7.event.unknown'));
    expectLocalized(localizeM7Text('m7.event.unknown'), 'm7.event.unknown');
  });

  it('[M7-AC-24] maps every M7-only rejection code from the contract to a zh-CN label with no second copy', () => {
    expect(M7_ONLY_REJECTION_CODES.length).toBeGreaterThan(0);
    for (const code of M7_ONLY_REJECTION_CODES) {
      const key = `rejection.m7.${code}`;
      expect(keyExists(key), code).toBe(true);
      const label = localizeM7Rejection(code);
      expectLocalized(label, code);
      expect(label, code).toContain(`（${code}）`);
      expect(label).not.toContain(localizeM7Text('m7.error.generic'));
    }
    const rejectionKeys = Object.keys(M7_UI_TEXT).filter((key) => key.startsWith('rejection.m7.'));
    expect(rejectionKeys.sort()).toEqual(M7_ONLY_REJECTION_CODES.map((code) => `rejection.m7.${code}`).sort());
    const frozenCode = 'INSUFFICIENT_STOCK' as M7RejectionCode;
    expect(localizeM7Rejection(frozenCode)).toBe(localizeM6Rejection('INSUFFICIENT_STOCK'));
  });

  it('[M7-AC-24] has zh-CN names for all 4 ruins, 8 artifacts, 4 creatures, 4 pact kinds, 4 realms and 3 paths', () => {
    const groups: Array<{
      readonly label: string;
      readonly ids: readonly string[];
      readonly localize: (id: string) => string;
      readonly unknownKey: M7UiTextKey;
    }> = [
      { label: 'ruin', ids: M7_RUIN_BLUEPRINT_IDS, localize: localizeM7RuinName, unknownKey: 'm7.ruin.unknown' },
      { label: 'artifact', ids: M7_ARTIFACT_BLUEPRINT_IDS, localize: localizeM7ArtifactName, unknownKey: 'm7.artifact.unknown' },
      { label: 'creature', ids: M7_CREATURE_SPECIES_IDS, localize: localizeM7CreatureName, unknownKey: 'm7.creature.unknown' },
      { label: 'pact', ids: M7_PACT_KINDS, localize: localizeM7PactKindName, unknownKey: 'm7.pact.unknown' },
      { label: 'realm', ids: M7_REALM_BLUEPRINT_IDS, localize: localizeM7RealmName, unknownKey: 'm7.realm.unknown' },
      { label: 'path', ids: M7_BREAKTHROUGH_PATH_IDS, localize: localizeM7PathName, unknownKey: 'm7.path.unknown' },
    ];
    for (const group of groups) {
      const unknown = localizeM7Text(group.unknownKey);
      expectLocalized(unknown, `${group.label} unknown`);
      const labels = group.ids.map((id) => group.localize(id));
      labels.forEach((label, index) => {
        expectLocalized(label, `${group.label}:${group.ids[index]}`);
        expect(label, `${group.label}:${group.ids[index]}`).not.toBe(unknown);
        expect(label, `${group.label}:${group.ids[index]}`).not.toContain(group.ids[index]!);
      });
      expect(new Set(labels).size, `${group.label} labels unique`).toBe(labels.length);
    }
    expect(new Set(M7_RUIN_BLUEPRINT_IDS).size).toBe(4);
    expect(new Set(M7_ARTIFACT_BLUEPRINT_IDS).size).toBe(8);
    expect(new Set(M7_CREATURE_SPECIES_IDS).size).toBe(4);
    expect(new Set(M7_PACT_KINDS).size).toBe(4);
    expect(new Set(M7_REALM_BLUEPRINT_IDS).size).toBe(4);
    expect(new Set(M7_BREAKTHROUGH_PATH_IDS).size).toBe(3);
  });

  it('[M7-AC-24] has zh-CN labels for capabilities, statuses, goals, memories, obligations, provenance and event enums', () => {
    const enumChecks: Array<{ readonly label: string; readonly values: readonly string[]; readonly localize: (value: string) => string }> = [
      { label: 'capability', values: M7_ARTIFACT_CAPABILITIES, localize: localizeM7CapabilityName },
      { label: 'ruinStatus', values: M7_RUIN_STATUSES, localize: localizeM7RuinStatus },
      { label: 'artifactStatus', values: M7_ARTIFACT_STATUSES, localize: localizeM7ArtifactStatus },
      { label: 'creatureStatus', values: M7_CREATURE_STATUSES, localize: localizeM7CreatureStatus },
      { label: 'realmStatus', values: M7_REALM_STATUSES, localize: localizeM7RealmStatus },
      { label: 'awakenedStatus', values: M7_AWAKENED_STATUSES, localize: localizeM7AwakenedStatus },
      { label: 'endReason', values: M7_AWAKENED_END_REASONS, localize: localizeM7EndReason },
      { label: 'goalKind', values: M7_CREATURE_GOAL_KINDS, localize: localizeM7GoalKind },
      { label: 'memoryKind', values: M7_CREATURE_MEMORY_KINDS, localize: localizeM7MemoryKind },
      { label: 'obligationKind', values: M7_CREATURE_OBLIGATION_KINDS, localize: localizeM7ObligationKind },
      { label: 'provenanceKind', values: M7_PROVENANCE_KINDS, localize: localizeM7ProvenanceKind },
      { label: 'refKind', values: M7_ARTIFACT_HOLDER_KINDS, localize: localizeM7RefKind },
      { label: 'approach', values: ['cautious', 'bold'], localize: localizeM7Approach },
      { label: 'confrontApproach', values: ['drive_off', 'slay'], localize: localizeM7ConfrontApproach },
      { label: 'titheResource', values: M7_TITHE_RESOURCE_IDS, localize: localizeM7TitheResource },
      { label: 'trigger', values: M7_PACT_TRIGGERS, localize: localizeM7Trigger },
      { label: 'patronKind', values: M7_PATRON_KINDS, localize: localizeM7PatronKind },
      { label: 'ruinOutcome', values: ['loot', 'lore', 'open', 'ward_strike'], localize: localizeM7RuinOutcome },
      { label: 'encounterOutcome', values: ['mauled', 'sighted', 'driven_off'], localize: localizeM7EncounterOutcome },
      { label: 'trialOutcome', values: ['passed', 'failed', 'blessing'], localize: localizeM7TrialOutcome },
      { label: 'exitReason', values: ['player', 'timeout', 'ejected', 'visitor_died'], localize: localizeM7ExitReason },
      { label: 'pactEndReason', values: ['fulfilled', 'broken', 'partner_died'], localize: localizeM7PactEndReason },
      { label: 'pactBreachReason', values: ['tithe_shortfall', 'partner_break'], localize: localizeM7PactBreachReason },
      { label: 'goalChangeReason', values: ['decided', 'cooldown', 'expired', 'encounter'], localize: localizeM7GoalChangeReason },
      { label: 'artifactOrigin', values: ['initial', 'ruin_loot', 'realm_blessing'], localize: localizeM7ArtifactOrigin },
      { label: 'artifactMoveReason', values: ['inherited', 'gifted', 'lost'], localize: localizeM7ArtifactMoveReason },
    ];
    const unknownLabels = new Set([
      localizeM7Text('m7.status.unknown'),
      localizeM7Text('m7.capability.unknown'),
      localizeM7Text('m7.event.unknown'),
    ]);
    for (const check of enumChecks) {
      const labels = check.values.map((value) => check.localize(value));
      labels.forEach((label, index) => {
        expectLocalized(label, `${check.label}:${check.values[index]}`);
        expect(unknownLabels.has(label), `${check.label}:${check.values[index]}`).toBe(false);
        expect(label, `${check.label}:${check.values[index]}`).not.toContain(check.values[index]!);
      });
      expect(new Set(labels).size, `${check.label} unique`).toBe(labels.length);
    }
  });

  it('[M7-AC-24] formats sequence-derived pact and breakthrough labels without exposing raw IDs', () => {
    for (const serial of [1, 2, 7, 42, 1295]) {
      const pactLabel = localizeM7PactSerialName(formatSequenceId('pact', serial));
      expectLocalized(pactLabel, `pact ${serial}`);
      expect(pactLabel, `pact ${serial}`).toContain(String(serial));
      expect(pactLabel).not.toContain('pact_');
      const breakthroughLabel = localizeM7BreakthroughSerialName(formatSequenceId('breakthrough', serial));
      expectLocalized(breakthroughLabel, `breakthrough ${serial}`);
      expect(breakthroughLabel).toContain(String(serial));
      expect(breakthroughLabel).not.toContain('breakthrough_');
    }
    expectLocalized(localizeM7PactSerialName('not-a-pact'), 'bad pact id');
    expectLocalized(localizeM7BreakthroughSerialName('not-a-breakthrough'), 'bad breakthrough id');
  });

  it('substitutes placeholders, keeps unknown params and never resolves prototype keys', () => {
    expect(localizeM7Text('m7.character.nameDisambiguated', { name: '樱', index: 2 })).toContain('樱');
    expect(localizeM7Text('m7.character.nameDisambiguated', { name: '樱', index: 2 })).toContain('2');
    expect(localizeM7Text('m7.character.nameDisambiguated', { name: '樱' })).toContain('{index}');
    expect(localizeM7Text('toString' as M7UiTextKey)).toBe('toString');
    expect(localizeM7Text('constructor' as M7UiTextKey)).toBe('constructor');
    expect(M7_UI_TEXT_KEYS.length).toBe(Object.keys(M7_UI_TEXT).length);
    for (const key of M7_UI_TEXT_KEYS) {
      const value = M7_UI_TEXT[key];
      expect(typeof value, key).toBe('string');
      expect(value.trim().length, key).toBeGreaterThan(0);
    }
  });

  it('localizes worker errors with a zh-CN message', () => {
    expectLocalized(describeM7Error({ code: 'WORKER_FAILED', message: 'boom' }), 'worker error');
    expect(describeM7Error(new Error('boom'))).toBe('boom');
    expectLocalized(describeM7Error(null), 'null error');
  });

  it('never echoes raw-id-like strings (including prototype keys) from any lookup', () => {
    const lookups: ReadonlyArray<readonly [string, (value: string) => string]> = [
      ['ruin', localizeM7RuinName],
      ['artifact', localizeM7ArtifactName],
      ['creature', localizeM7CreatureName],
      ['pactKind', localizeM7PactKindName],
      ['realm', localizeM7RealmName],
      ['path', localizeM7PathName],
      ['capability', localizeM7CapabilityName],
      ['ruinStatus', localizeM7RuinStatus],
      ['artifactStatus', localizeM7ArtifactStatus],
      ['creatureStatus', localizeM7CreatureStatus],
      ['realmStatus', localizeM7RealmStatus],
      ['awakenedStatus', localizeM7AwakenedStatus],
      ['endReason', localizeM7EndReason],
      ['goalKind', localizeM7GoalKind],
      ['memoryKind', localizeM7MemoryKind],
      ['obligationKind', localizeM7ObligationKind],
      ['provenanceKind', localizeM7ProvenanceKind],
      ['refKind', localizeM7RefKind],
      ['approach', localizeM7Approach],
      ['confrontApproach', localizeM7ConfrontApproach],
      ['titheResource', localizeM7TitheResource],
      ['trigger', localizeM7Trigger],
      ['patronKind', localizeM7PatronKind],
      ['ruinOutcome', localizeM7RuinOutcome],
      ['encounterOutcome', localizeM7EncounterOutcome],
      ['trialOutcome', localizeM7TrialOutcome],
      ['exitReason', localizeM7ExitReason],
      ['pactEndReason', localizeM7PactEndReason],
      ['pactBreachReason', localizeM7PactBreachReason],
      ['goalChangeReason', localizeM7GoalChangeReason],
      ['artifactOrigin', localizeM7ArtifactOrigin],
      ['artifactMoveReason', localizeM7ArtifactMoveReason],
      ['pactSerial', localizeM7PactSerialName],
      ['breakthroughSerial', localizeM7BreakthroughSerialName],
      ['eventType', localizeM7EventType],
    ];
    const rawIdLike = fc.oneof(
      fc.stringMatching(/^[A-Za-z0-9:_-]{1,40}$/),
      fc.constantFrom('toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf', 'shinobi-m7:ruin-x'),
    );
    fc.assert(
      fc.property(rawIdLike, fc.integer({ min: 0, max: lookups.length - 1 }), (raw, index) => {
        const [name, lookup] = lookups[index]!;
        const output = lookup(raw);
        expectLocalized(output, `${name}(${raw})`);
        const isKnownEvent = name === 'eventType' && (M7_EVENT_TYPES as readonly string[]).includes(raw);
        if (!isKnownEvent && raw.length > 1) {
          expect(output, `${name}(${raw})`).not.toContain(raw);
        }
      }),
      { numRuns: 250 },
    );
  });
});
