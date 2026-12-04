import { describe, expect, it } from 'vitest';

import { createM3World } from '../../../src/simulation/core/state';
import { m3WorldStateSchema } from '../../../src/simulation/core/types';
import { resolvePoliticsMonth } from '../../../src/simulation/politics/monthly';
import type {
  PoliticsControlledCharacterChangedEvent,
  PoliticsOfficeFilledEvent,
  PoliticsOfficeVacatedEvent,
} from '../../../src/simulation/politics/types';

const isOfficeVacated = (event: { type: string }): event is PoliticsOfficeVacatedEvent =>
  event.type === 'office_vacated';
const isOfficeFilled = (event: { type: string }): event is PoliticsOfficeFilledEvent =>
  event.type === 'office_filled';
const isControlledChanged = (event: { type: string }): event is PoliticsControlledCharacterChangedEvent =>
  event.type === 'controlled_character_changed';

describe('M3 politics monthly output against the frozen world schema', () => {
  it('keeps a real createM3World state schema-valid through vacancy, fill and control transfer', () => {
    const world = createM3World({ seed: 'm3-politics-schema' });
    // createM3World already parses its own bootstrap state; keep that as the
    // control so a failure below is attributable to the politics reducer.
    expect(m3WorldStateSchema.safeParse(world).success).toBe(true);

    const vacatedOffice = world.politics.offices[0]!;
    const releasedOffice = world.politics.offices[5]!;
    const deceasedId = vacatedOffice.holderId!;
    const heirId = releasedOffice.holderId!;

    const characters = world.characters.map((character) => character.characterId === deceasedId
      ? { ...character, status: 'deceased' as const, goalIds: [], activeActivityId: null }
      : character);
    const goals = world.goals.map((goal) => goal.actorId === deceasedId
      ? { ...goal, status: 'completed' as const }
      : goal);
    // A living incumbent of one office becomes the M2-ranked social heir of the
    // other office, after that incumbent's own office is released, so the
    // reducer must both pick it and activate its new office membership.
    const parentage = [{
      childId: heirId,
      biologicalParentIds: [],
      socialParentIds: [deceasedId],
      establishedMonthIndex: world.clock.monthIndex,
    }];
    const politics = {
      ...world.politics,
      offices: world.politics.offices.map((office) => office.officeId === releasedOffice.officeId
        ? { ...office, holderId: null }
        : office),
    };
    const before = structuredClone(politics);

    const result = resolvePoliticsMonth({
      politics,
      characters,
      parentage,
      completedTeachings: world.completedTeachings,
      monthIndex: world.clock.monthIndex,
      affectedCharacterIds: [deceasedId],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(politics).toEqual(before);
    expect(result.events.filter(isOfficeVacated).map((event) => event.payload.officeId))
      .toEqual([vacatedOffice.officeId]);
    expect(result.events.filter(isOfficeFilled).map((event) => event.payload)).toEqual([
      { officeId: vacatedOffice.officeId, nextHolderId: heirId, reason: 'succession' },
    ]);
    expect(result.events.filter(isControlledChanged).map((event) => event.payload)).toEqual([
      { previousCharacterId: deceasedId, nextCharacterId: heirId, reason: 'succession' },
    ]);
    expect(result.politics.controlledCharacterId).toBe(heirId);
    expect(result.politics.offices.find((office) => office.officeId === releasedOffice.officeId)?.holderId)
      .toBeNull();
    expect(result.politics.memberships).toContainEqual({
      officeId: vacatedOffice.officeId,
      characterId: heirId,
      status: 'active',
    });

    const parsed = m3WorldStateSchema.safeParse({
      ...world,
      characters,
      goals,
      parentage,
      politics: result.politics,
    });
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
  });
});
