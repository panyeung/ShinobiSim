import { MAX_MONTH_INDEX, monthIndexToCalendar } from './clock';
import { hashCanonical } from './hash';
import { deriveStableId, formatSequenceId } from './ids';
import { contentManifestSchema } from './registry';
import { rngSnapshotSchema } from './rng';
import {
  MAX_COMMAND_LOG,
  MAX_EVENTS,
  MAX_MONTHS_PER_COMMAND,
  type WorldState,
} from './types';

const HASH = /^sha256:[0-9a-f]{64}$/;

export class InvariantError extends Error {
  readonly code = 'INVARIANT_VIOLATION';
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`World invariant violation: ${problems.join('; ')}`);
    this.name = 'InvariantError';
    this.problems = problems;
  }
}

/**
 * Checks structural and causal invariants that the schema alone cannot
 * express. Returns every detected problem instead of just the first.
 */
export function checkWorldInvariants(state: WorldState): string[] {
  const problems: string[] = [];

  if (!Number.isInteger(state.revision) || state.revision < 0) {
    problems.push(`revision must be a non-negative integer (${String(state.revision)})`);
  }
  if (!Number.isInteger(state.tickCount) || state.tickCount < 0) {
    problems.push(`tickCount must be a non-negative integer (${String(state.tickCount)})`);
  }
  if (!Number.isInteger(state.clock.monthIndex) || state.clock.monthIndex < 0 || state.clock.monthIndex > MAX_MONTH_INDEX) {
    problems.push(`clock.monthIndex out of range (${String(state.clock.monthIndex)})`);
  }
  if (state.tickCount !== state.clock.monthIndex) {
    problems.push(`tickCount (${state.tickCount}) must equal clock.monthIndex (${state.clock.monthIndex})`);
  }
  if (state.eventSequence !== state.tickCount) {
    problems.push(`eventSequence (${state.eventSequence}) must equal tickCount (${state.tickCount})`);
  }
  if (state.events.length + state.diagnostics.eventsDropped !== state.tickCount) {
    problems.push(
      `events retained (${state.events.length}) + dropped (${state.diagnostics.eventsDropped}) must equal tickCount (${state.tickCount})`,
    );
  }
  if (state.events.length > MAX_EVENTS) {
    problems.push(`retained events exceed the M0 bound of ${MAX_EVENTS}`);
  }

  const firstRetainedSequence = state.eventSequence - state.events.length + 1;
  const firstRetainedMonth = state.clock.monthIndex - state.events.length + 1;
  const seenEventIds = new Set<string>();
  for (let index = 0; index < state.events.length; index += 1) {
    const event = state.events[index];
    if (event === undefined) continue;
    const expectedSequence = firstRetainedSequence + index;
    const expectedMonth = firstRetainedMonth + index;
    const label = `event ${event.id}`;

    if (seenEventIds.has(event.id)) problems.push(`duplicate ${label}`);
    seenEventIds.add(event.id);
    if (event.sequence !== expectedSequence) {
      problems.push(`${label} sequence ${event.sequence} must be ${expectedSequence}`);
    }
    if (event.monthIndex !== expectedMonth) {
      problems.push(`${label} month ${event.monthIndex} must be ${expectedMonth}`);
    }
    if (event.id !== formatSequenceId('evt', event.sequence)) {
      problems.push(`${label} does not match its sequence`);
    }
    try {
      const calendar = monthIndexToCalendar(event.monthIndex);
      if (event.payload.year !== calendar.year || event.payload.month !== calendar.month) {
        problems.push(`${label} payload calendar does not match its month index`);
      }
    } catch {
      problems.push(`${label} has an invalid month index`);
    }
    if (event.payload.pulse < 0 || event.payload.pulse > 9999) {
      problems.push(`${label} pulse out of range`);
    }
  }

  const seenCommands = new Set<string>();
  for (const entry of state.commandLog) {
    if (seenCommands.has(entry.commandId)) {
      problems.push(`duplicate command id in log: ${entry.commandId}`);
    }
    seenCommands.add(entry.commandId);
    if (!HASH.test(entry.fingerprint)) {
      problems.push(`command ${entry.commandId} has an invalid fingerprint`);
    }
    if (entry.revisionAfter > state.revision) {
      problems.push(`command ${entry.commandId} revisionAfter exceeds current revision`);
    }
    if (entry.monthsAdvanced < 1 || entry.monthsAdvanced > MAX_MONTHS_PER_COMMAND) {
      problems.push(`command ${entry.commandId} monthsAdvanced out of range`);
    }
  }
  if (state.commandLog.length > MAX_COMMAND_LOG) {
    problems.push(`command log exceeds the M0 bound of ${MAX_COMMAND_LOG}`);
  }

  // Identity is derived, not supplied: the same engine version, content and
  // seed must always produce the same world and controller ids. This also
  // catches imported archives that are self-consistent but mislabelled.
  const expectedWorldId = deriveStableId(
    'world',
    `${state.engineVersion}|${state.content.hash}|${state.seed}`,
  );
  if (state.worldId !== expectedWorldId) {
    problems.push(`worldId does not derive from the engine version, content hash and seed`);
  }
  const expectedControllerId = deriveStableId(
    'player',
    `${state.engineVersion}|${state.worldId}|controller|${state.seed}`,
  );
  if (state.controllerId !== expectedControllerId) {
    problems.push(`controllerId does not derive from the world id and seed`);
  }

  if (!contentManifestSchema.safeParse(state.content).success) {
    problems.push('content manifest is malformed');
  } else {
    const expectedHash = hashCanonical({ definitionFormat: 1, packs: state.content.packs });
    if (state.content.hash !== expectedHash) {
      problems.push('content manifest hash does not match its pack entries');
    }
  }

  if (!rngSnapshotSchema.safeParse(state.rng).success) {
    problems.push('RNG snapshot is malformed');
  }
  if (state.diagnostics.lastPulse < 0 || state.diagnostics.lastPulse > 9999) {
    problems.push('lastPulse out of range');
  }
  if (state.diagnostics.eventsDropped < 0) {
    problems.push('eventsDropped must not be negative');
  }

  return problems;
}

export function assertWorldInvariants(state: WorldState): void {
  const problems = checkWorldInvariants(state);
  if (problems.length > 0) {
    throw new InvariantError(problems);
  }
}
