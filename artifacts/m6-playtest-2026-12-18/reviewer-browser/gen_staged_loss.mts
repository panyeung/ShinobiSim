// Reviewer scratch: build a staged M6 knowledge-loss state (carriers_dead) and serialize it as a portable archive.
// Mirrors the S-C staged knowledge fixture setup in tools/m6-scenario-report.mts (reviewer QA fixture, not committed).
import { compareStableIds, formatSequenceId } from '/Users/panyeung/Projects/ShinobiSim/.worktrees/t_82574c28/src/simulation/core/ids';
import { RngStreams } from '/Users/panyeung/Projects/ShinobiSim/.worktrees/t_82574c28/src/simulation/core/rng';
import { createM6World } from '/Users/panyeung/Projects/ShinobiSim/.worktrees/t_82574c28/src/simulation/core/m6WorldCreation';
import { createM6ContentRegistry } from '/Users/panyeung/Projects/ShinobiSim/.worktrees/t_82574c28/src/simulation/core/m6Content';
import { createM6WorldStateSchema } from '/Users/panyeung/Projects/ShinobiSim/.worktrees/t_82574c28/src/simulation/core/m6State';
import { M5_OFFICE_PROVINCE_BY_ID } from '/Users/panyeung/Projects/ShinobiSim/.worktrees/t_82574c28/src/simulation/core/m5State';
import { createM6PortableArchive, serializeM6PortableArchive } from '/Users/panyeung/Projects/ShinobiSim/.worktrees/t_82574c28/src/persistence/m6Archive';
import type { M6WorldState } from '/Users/panyeung/Projects/ShinobiSim/.worktrees/t_82574c28/src/simulation/core/m6Types';

const S1 = 'shinobi-m3:settlement-s1';
const BLUEPRINT_GRANARY = 'shinobi-m6:blueprint-granary';
const BLUEPRINT_WORKSHOP = 'shinobi-m6:blueprint-workshop';
const BLUEPRINT_ACADEMY = 'shinobi-m6:blueprint-academy';
const KNOWLEDGE_05 = 'shinobi-m6:knowledge-05';
const S1_PROVINCE = 'shinobi-m1:location-hidden-leaf';

const registry = createM6ContentRegistry();
const seed = process.argv[2] ?? 'm6-know-1';
const baseWorld = createM6World({ seed, registry });
const controlledId = String(baseWorld.politics.controlledCharacterId);
const rolePool = baseWorld.characters
  .filter((c) => c.status === 'living' && String(c.characterId) !== controlledId)
  .sort((a, b) => compareStableIds(String(a.characterId), String(b.characterId)));
const granarySteward = String(rolePool[0]!.characterId);
const workshopSteward = String(rolePool[1]!.characterId);
const scholarA = String(rolePool[2]!.characterId);
const scholarB = String(rolePool[3]!.characterId);
const stayInS1 = new Set([controlledId, granarySteward, workshopSteward, scholarA, scholarB]);

function pickAgedCarrier(state: M6WorldState, excluded: Set<string>) {
  const candidates = state.characters
    .filter((c) => c.status === 'living' && !excluded.has(String(c.characterId))
      && state.politics.offices.every((o) => String(o.holderId) !== String(c.characterId))
      && state.politics.clans.every((cl) => String(cl.leaderCharacterId) !== String(c.characterId)))
    .map((c) => String(c.characterId)).sort(compareStableIds);
  const streams = RngStreams.fromSnapshot(state.rng);
  let best: { characterId: string; deathMonth: number } | null = null;
  for (const characterId of candidates) {
    for (let month = 1; month <= 36; month += 1) {
      const roll = streams.nextInt(`character.life.${characterId}`, 10_000);
      if (roll < 500) {
        if (best === null || month < best.deathMonth) best = { characterId, deathMonth: month };
        break;
      }
    }
  }
  return best ?? { characterId: candidates[0]!, deathMonth: 36 };
}
const carrier = pickAgedCarrier(baseWorld, new Set([controlledId, granarySteward, workshopSteward, scholarA, scholarB]));

const draft = structuredClone(baseWorld) as M6WorldState;
const actor = draft.characters.find((c) => String(c.characterId) === controlledId)!;
actor.skills.taijutsu = { xp: 600 };
actor.skills.ninjutsu = { xp: 0 };
actor.skills.genjutsu = { xp: 0 };
for (const id of [scholarA, scholarB]) {
  const c = draft.characters.find((x) => String(x.characterId) === id)!;
  c.skills.taijutsu = { xp: 600 }; c.skills.ninjutsu = { xp: 0 }; c.skills.genjutsu = { xp: 0 };
}
for (const id of stayInS1) {
  const c = draft.characters.find((x) => String(x.characterId) === id)!;
  c.locationId = S1_PROVINCE as typeof c.locationId;
}
const carrierChar = draft.characters.find((c) => String(c.characterId) === carrier.characterId)!;
carrierChar.birthMonthIndex = -1_200 as typeof carrierChar.birthMonthIndex;
carrierChar.ageMonths = draft.clock.monthIndex - carrierChar.birthMonthIndex;
const target = draft.civics.knowledge.find((k) => k.knowledgeId === KNOWLEDGE_05)!;
Object.assign(target, { status: 'known', inventedMonthIndex: 0, inventorId: controlledId, carrierIds: [carrier.characterId], archivedInInstitutionId: null });
draft.civics.institutions.push({
  institutionId: formatSequenceId('institution', 1), blueprintId: BLUEPRINT_GRANARY, settlementId: S1,
  status: 'active', foundedMonthIndex: 0, roles: { steward: granarySteward }, unpaidMonths: 0, vacantMonths: 0, decliningMonths: 0,
} as unknown as (typeof draft.civics.institutions)[number]);
draft.civics.institutions.push({
  institutionId: formatSequenceId('institution', 2), blueprintId: BLUEPRINT_WORKSHOP, settlementId: S1,
  status: 'active', foundedMonthIndex: 0, roles: { steward: workshopSteward }, unpaidMonths: 0, vacantMonths: 0, decliningMonths: 0,
} as unknown as (typeof draft.civics.institutions)[number]);
draft.civics.institutions.push({
  institutionId: formatSequenceId('institution', 3), blueprintId: BLUEPRINT_ACADEMY, settlementId: S1,
  status: 'active', foundedMonthIndex: 0, roles: { 'scholar-1': controlledId, 'scholar-2': scholarA }, unpaidMonths: 0, vacantMonths: 0, decliningMonths: 0,
} as unknown as (typeof draft.civics.institutions)[number]);
draft.civics.nextInstitutionSerial = 4 as typeof draft.civics.nextInstitutionSerial;

const schema = createM6WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID);
const parsed = schema.safeParse(draft);
if (!parsed.success) {
  console.error('STAGED STATE SCHEMA FAIL', parsed.error.issues.slice(0, 5));
  process.exit(1);
}
const archive = createM6PortableArchive(draft, Date.now(), draft.events as unknown[], {});
const text = serializeM6PortableArchive(archive);
const out = '/Users/panyeung/.hermes/profiles/reviewer/cache/scratch/staged-knowledge-loss.json';
const { writeFileSync } = await import('node:fs');
writeFileSync(out, text);
console.log(JSON.stringify({ out, bytes: Buffer.byteLength(text, 'utf8'), worldId: draft.worldId, seed, controlledId, carrier: carrier.characterId, expectedDeathMonth: carrier.deathMonth, granarySteward, workshopSteward, scholarA, scholarB, institutions: draft.civics.institutions.length, events: draft.events.length }, null, 2));
