import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  M5_CONTROLLER_EVENT_TYPES,
  m5ActionGate,
  m5InteractionGated,
  m5LockAvailability,
  m5RelevantEvents,
  type M5ActionGateInput,
  type M5Availability,
  type M5LockPhase,
} from '../../src/app/m5App';
import { localizeM5Text } from '../../src/app/localization';
import type { M5ArchiveEvent } from '../../src/simulation/core/m5Types';

const LOCK_PHASES: readonly M5LockPhase[] = ['owned', 'locked', 'unavailable', 'pending'];

const AVAILABILITY_VARIANTS: readonly M5Availability[] = [
  { enabled: true, reason: '' },
  { enabled: false, reason: localizeM5Text('m5.reason.actorUnavailable') },
  { enabled: false, reason: localizeM5Text('m5.reason.noSkills') },
  { enabled: false, reason: localizeM5Text('m5.reason.noContract') },
  { enabled: false, reason: localizeM5Text('m5.reason.sandboxUnchanged') },
];

const CONTROLLER_TYPE_SET: ReadonlySet<string> = new Set(M5_CONTROLLER_EVENT_TYPES);

const GENERIC_EVENT_TYPES = [
  'activity_started',
  'character_born',
  'memory_created',
  'skill_progressed',
  'relationship_changed',
] as const;

const ALL_EVENT_TYPES: readonly string[] = [...M5_CONTROLLER_EVENT_TYPES, ...GENERIC_EVENT_TYPES];

const CONTROLLED_ID = 'character-controlled';
const NPC_IDS = ['character-npc-a', 'character-npc-b'] as const;

type MentionKind = 'none' | 'participant' | 'payload' | 'nested';

const MENTION_KINDS: readonly MentionKind[] = ['none', 'participant', 'payload', 'nested'];

interface EventSpec {
  readonly order: number;
  readonly type: string;
  readonly mention: MentionKind;
  readonly npcId: string;
  readonly duplicate: boolean;
}

function valueMentionsCharacter(value: unknown, characterId: string): boolean {
  if (typeof value === 'string') return value === characterId;
  if (Array.isArray(value)) return value.some((item) => valueMentionsCharacter(item, characterId));
  if (typeof value === 'object' && value !== null) {
    return Object.values(value).some((item) => valueMentionsCharacter(item, characterId));
  }
  return false;
}

function eventMentionsCharacter(event: M5ArchiveEvent, characterId: string): boolean {
  const participants = (event as { readonly participants?: unknown }).participants;
  if (Array.isArray(participants)) {
    const matched = participants.some((participant) => {
      if (typeof participant === 'string') return participant === characterId;
      if (typeof participant === 'object' && participant !== null && 'id' in participant) {
        return (participant as { readonly id?: unknown }).id === characterId;
      }
      return false;
    });
    if (matched) return true;
  }
  return valueMentionsCharacter((event as { readonly payload?: unknown }).payload, characterId);
}

function buildFeedEvent(
  spec: EventSpec,
  sequence: number,
  index: number,
  controlledCharacterId: string | null,
): M5ArchiveEvent {
  const mention: MentionKind = controlledCharacterId === null ? 'none' : spec.mention;
  const mentionedId = controlledCharacterId ?? spec.npcId;
  const participants: Array<{ readonly kind: string; readonly id: string }> = [
    { kind: 'character', id: spec.npcId },
  ];
  const payload: Record<string, unknown> = { activityId: `activity-${index}` };
  if (mention === 'participant') {
    participants.push({ kind: 'character', id: mentionedId });
  } else if (mention === 'payload') {
    payload.characterId = mentionedId;
  } else if (mention === 'nested') {
    payload.changes = [{ area: 'arm', characterId: mentionedId }];
  }
  return {
    eventFormatVersion: 5,
    id: `feed-event-${index}`,
    monthIndex: sequence,
    sequence,
    participants,
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'player_action',
    commandExecutionId: null,
    type: spec.type,
    payload,
  } as unknown as M5ArchiveEvent;
}

describe('M5 action gate properties', () => {
  it('gates every action under lock, busy, advancing or refresh without raw keys', () => {
    const coverage = {
      enabled: 0,
      locked: 0,
      unavailable: 0,
      pending: 0,
      busy: 0,
      advancing: 0,
      refreshing: 0,
      availabilityDisabled: 0,
    };
    const lockReasons = {
      locked: m5LockAvailability('locked').reason,
      unavailable: m5LockAvailability('unavailable').reason,
      pending: m5LockAvailability('pending').reason,
    };
    const busyReason = localizeM5Text('m5.reason.busy');
    const advancingReason = localizeM5Text('m5.reason.busyAdvancing');
    const refreshingReason = localizeM5Text('m5.reason.refreshing');

    fc.assert(fc.property(
      fc.constantFrom(...LOCK_PHASES),
      fc.boolean(),
      fc.boolean(),
      fc.boolean(),
      fc.constantFrom(...AVAILABILITY_VARIANTS),
      (lockState, busy, advancing, refreshing, availability) => {
        const flags = { busy, advancing, refreshing };
        const input: M5ActionGateInput = { availability, lockState, busy, advancing, refreshing };
        const result = m5ActionGate(input);
        const expectedEnabled = availability.enabled
          && lockState === 'owned'
          && !busy
          && !advancing
          && !refreshing;

        expect(result.enabled).toBe(expectedEnabled);
        if (lockState !== 'owned') {
          expect(result).toEqual(m5LockAvailability(lockState));
        }
        if (!result.enabled) {
          expect(result.reason.length).toBeGreaterThan(0);
          expect(result.reason).toMatch(/[\u3400-\u9fff]/);
          expect(result.reason.startsWith('m5.')).toBe(false);
        }
        const gated = m5InteractionGated(flags);
        expect(gated).toBe(busy || advancing || refreshing);
        if (result.enabled) {
          expect(gated).toBe(false);
          expect(lockState).toBe('owned');
        }

        if (result.enabled) {
          coverage.enabled += 1;
        } else if (lockState === 'locked') {
          expect(result.reason).toBe(lockReasons.locked);
          coverage.locked += 1;
        } else if (lockState === 'unavailable') {
          expect(result.reason).toBe(lockReasons.unavailable);
          coverage.unavailable += 1;
        } else if (lockState === 'pending') {
          expect(result.reason).toBe(lockReasons.pending);
          coverage.pending += 1;
        } else if (busy) {
          expect(result.reason).toBe(busyReason);
          coverage.busy += 1;
        } else if (advancing) {
          expect(result.reason).toBe(advancingReason);
          coverage.advancing += 1;
        } else if (refreshing) {
          expect(result.reason).toBe(refreshingReason);
          coverage.refreshing += 1;
        } else if (!availability.enabled) {
          expect(result).toEqual(availability);
          coverage.availabilityDisabled += 1;
        } else {
          throw new Error('disabled gate result was not classified');
        }
      },
    ), { seed: 20261216, numRuns: 500 });

    expect(coverage.enabled).toBeGreaterThan(0);
    expect(coverage.locked).toBeGreaterThan(0);
    expect(coverage.unavailable).toBeGreaterThan(0);
    expect(coverage.pending).toBeGreaterThan(0);
    expect(coverage.busy).toBeGreaterThan(0);
    expect(coverage.advancing).toBeGreaterThan(0);
    expect(coverage.refreshing).toBeGreaterThan(0);
    expect(coverage.availabilityDisabled).toBeGreaterThan(0);
  });
});

describe('M5 controller event feed properties', () => {
  it('deduplicates, sorts newest-first, keeps controller and controlled mentions, drops generic NPC noise and truncates', () => {
    const eventSpecArb = fc.record({
      order: fc.nat({ max: 1_000_000 }),
      type: fc.constantFrom(...ALL_EVENT_TYPES),
      mention: fc.constantFrom(...MENTION_KINDS),
      npcId: fc.constantFrom(...NPC_IDS),
      duplicate: fc.boolean(),
    });
    const coverage = {
      droppedGenericNpc: 0,
      truncated: 0,
      retainedMentionOnly: 0,
      nullControlled: 0,
      samples: 0,
    };

    fc.assert(fc.property(
      fc.array(eventSpecArb, { maxLength: 50 }),
      fc.constantFrom<string | null>(CONTROLLED_ID, null),
      fc.integer({ min: 1, max: 40 }),
      (specs, controlledCharacterId, limit) => {
        coverage.samples += 1;
        if (controlledCharacterId === null) coverage.nullControlled += 1;

        const built = specs.map((spec, index) => ({
          order: spec.order,
          duplicate: spec.duplicate,
          event: buildFeedEvent(spec, index + 1, index, controlledCharacterId),
        }));
        built.sort((left, right) => left.order - right.order);
        const events: M5ArchiveEvent[] = [];
        for (const entry of built) {
          events.push(entry.event);
          if (entry.duplicate) events.push({ ...entry.event } as M5ArchiveEvent);
        }

        const deduped = new Map<string, M5ArchiveEvent>();
        for (const event of events) deduped.set(event.id, event);
        const dedupedEvents = [...deduped.values()];
        const qualifies = (event: M5ArchiveEvent): boolean => CONTROLLER_TYPE_SET.has(event.type)
          || (controlledCharacterId !== null && eventMentionsCharacter(event, controlledCharacterId));
        const qualifying = dedupedEvents.filter(qualifies);
        const expected = [...qualifying]
          .sort((left, right) => right.sequence - left.sequence)
          .slice(0, limit);

        const result = m5RelevantEvents(events, controlledCharacterId, limit);
        expect(result.length).toBeLessThanOrEqual(limit);
        expect(result.length).toBe(Math.min(limit, qualifying.length));
        for (const event of result) {
          expect(events).toContain(event);
          if (!CONTROLLER_TYPE_SET.has(event.type)) {
            expect(controlledCharacterId).not.toBeNull();
            expect(eventMentionsCharacter(event, controlledCharacterId!)).toBe(true);
          }
          if (controlledCharacterId === null) {
            expect(CONTROLLER_TYPE_SET.has(event.type)).toBe(true);
          }
        }
        expect(new Set(result.map((event) => event.id)).size).toBe(result.length);
        for (let index = 1; index < result.length; index += 1) {
          expect(result[index - 1]!.sequence).toBeGreaterThan(result[index]!.sequence);
        }
        expect(result.map((event) => event.id)).toEqual(expected.map((event) => event.id));
        expect(result.map((event) => event.sequence)).toEqual(expected.map((event) => event.sequence));

        if (dedupedEvents.length > qualifying.length) coverage.droppedGenericNpc += 1;
        if (qualifying.length > limit) coverage.truncated += 1;
        if (result.some((event) => !CONTROLLER_TYPE_SET.has(event.type)
          && controlledCharacterId !== null
          && eventMentionsCharacter(event, controlledCharacterId))) {
          coverage.retainedMentionOnly += 1;
        }
      },
    ), { seed: 20261216, numRuns: 150 });

    expect(coverage.samples).toBeGreaterThan(0);
    expect(coverage.nullControlled).toBeGreaterThan(0);
    expect(coverage.droppedGenericNpc).toBeGreaterThan(0);
    expect(coverage.truncated).toBeGreaterThan(0);
    expect(coverage.retainedMentionOnly).toBeGreaterThan(0);
  });
});
