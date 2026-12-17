/**
 * M5-90 three-generation campaign harness (evidence script, not production code).
 * Drives the real M5 engine and archive tracker (`createM5World`,
 * `executeM5Command`, `advanceM5Month`, `M5RunArchiveTracker`) for a fixed seed.
 * Commands are the public M5 command surface with the controlled character as
 * actor. `create_birth` is used to create the heir because the M5 UI exposes no
 * birth control (documented by M5-22 and M5-19). Generation 1 accepts the single
 * NPC-issued genesis contract offered by a normally created world without
 * staging; additional contracts (and all contracts in generations 2/3, because
 * recurring NPC offers remain out of scope) use the real `create_contract`
 * command and then move the issuer attribution in the contract and its
 * `contract_created` event to a living NPC (same staging as
 * tests/integration/m5Engine.test.ts stageOpenOffer), which is disclosed per record.
 *
 * Early-generation checkpoint round trips use the real M5EngineService and
 * openM5SaveStore over fake-indexeddb (same pattern as M5-22 smoke staging).
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- evidence report renderer walks JSON-shaped campaign records */
import { createHash } from 'node:crypto';
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { IDBFactory } from 'fake-indexeddb';

import {
  localizeBloodlineId,
  localizeClanId,
  localizeContentKey,
  localizeProfessionId,
  localizeProvinceId,
  localizeSkillId,
  localizeTechniqueId,
} from '../../src/app/localization';
import { openM5SaveStore } from '../../src/persistence/m5Store';
import { compareStableIds, deriveStableId } from '../../src/simulation/core/ids';
import { advanceM5Month, executeM5Command } from '../../src/simulation/core/m5Engine';
import { createM5ContentRegistry, m5Content } from '../../src/simulation/core/m5Content';
import { checkM5WorldInvariants, hashM5WorldState } from '../../src/simulation/core/m5State';
import { M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP, type M5ArchiveEvent, type M5WorldState } from '../../src/simulation/core/m5Types';
import { createM5World } from '../../src/simulation/core/m5WorldCreation';
import { M5EngineService } from '../../src/workers/m5EngineService';
import { M5RunArchiveTracker, validateM5HistoryAgainstState } from '../../tools/m5-harness';

const REGISTRY = createM5ContentRegistry();
const M5 = m5Content(REGISTRY);
const M1 = REGISTRY.m1Content()!;
const RIVER_CROSSING = 'shinobi-m1:location-river-crossing';
const TRAINING_GROUND = 'shinobi-m1:location-training-ground';
const ARENA_P1 = 'shinobi-m4:arena-p1';
const CURRENCY = 'shinobi-m3:resource-currency';
const S1_CURRENCY_ACCOUNT = deriveStableId('account', `shinobi-m3:settlement-s1|${CURRENCY}`);
const HEIR_TEMPLATES = ['shinobi-m5:character-01', 'shinobi-m5:character-17', 'shinobi-m5:character-41'] as const;
const BASIC_M5_TECHNIQUE = 'shinobi-m5:technique-01';
const TEMPLATE_KEYS = new Map<string, string>();
for (const template of M1.characterTemplates) {
  if (template.displayNameKey !== undefined) TEMPLATE_KEYS.set(template.templateId, template.displayNameKey);
}
for (const template of M5.characterTemplates()) TEMPLATE_KEYS.set(template.templateId, template.displayNameKey);

interface Options {
  readonly seed: string;
  readonly mode: 'standard' | 'short';
  readonly professionId: string | null;
  readonly outDir: string;
  readonly progressDir: string;
  readonly maxGenerations: number;
  readonly stopAfterMonth: number | null;
  readonly roundTrip: boolean;
}

function parseOptions(args: readonly string[]): Options {
  let seed = '';
  let mode: 'standard' | 'short' = 'standard';
  let professionId: string | null = null;
  let outDir = '';
  let progressDir = '';
  let maxGenerations = 3;
  let stopAfterMonth: number | null = null;
  let roundTrip = true;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--seed') seed = args[++index] ?? '';
    else if (arg === '--mode') mode = (args[++index] as 'standard' | 'short') ?? 'standard';
    else if (arg === '--profession') professionId = args[++index] ?? null;
    else if (arg === '--out') outDir = args[++index] ?? '';
    else if (arg === '--progress') progressDir = args[++index] ?? '';
    else if (arg === '--max-generations') maxGenerations = Number(args[++index]);
    else if (arg === '--stop-after-month') stopAfterMonth = Number(args[++index]);
    else if (arg === '--no-roundtrip') roundTrip = false;
  }
  if (!seed || !outDir) throw new Error('Usage: campaign-harness.mts --seed <seed> --mode standard|short [--profession <id>] --out <dir> --progress <dir>');
  return { seed, mode, professionId, outDir, progressDir: progressDir || outDir, maxGenerations, stopAfterMonth, roundTrip };
}

function nameOfTemplate(templateId: string): string {
  const key = TEMPLATE_KEYS.get(templateId);
  return key === undefined ? templateId : localizeContentKey(key);
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function eventPayload(event: M5ArchiveEvent): Record<string, unknown> {
  const payload = (event as { readonly payload?: unknown }).payload;
  return isRecord(payload) ? payload : {};
}

interface GenerationRecord {
  generation: number;
  player: Record<string, unknown>;
  start: Record<string, unknown>;
  actions: Record<string, unknown>;
  midCheckpoints: Record<string, unknown>[];
  death: Record<string, unknown> | null;
  succession: Record<string, unknown> | null;
  end: Record<string, unknown> | null;
  clanLeadershipChanges: Record<string, unknown>[];
  clanSnapshot: Record<string, unknown>;
  notExercised: string[];
  checkpoints: Record<string, unknown>[];
  screenshotFilenames: string[];
}

const options = parseOptions(process.argv.slice(2));
const seed = options.seed;
let state: M5WorldState = createM5World({ seed, registry: REGISTRY, professionId: options.professionId });
const tracker = new M5RunArchiveTracker(state);
const worldId = state.worldId;
let totalMonthsAdvanced = 0;
let totalTickMs = 0;
const progressFile = join(options.progressDir, `${seed}.progress.log`);
const startedAt = Date.now();

async function progress(message: string): Promise<void> {
  const line = `[${new Date().toISOString()}] ${message}\n`;
  process.stdout.write(line);
  await appendFile(progressFile, line);
}

function characterById(id: string) {
  return state.characters.find((character) => String(character.characterId) === id);
}

function characterName(id: string | null | undefined): string | null {
  if (id === null || id === undefined) return null;
  const character = characterById(id);
  return character === undefined ? id : nameOfTemplate(String(character.templateId));
}

function checkpoint(label: string): Record<string, unknown> {
  const problems = checkM5WorldInvariants(state);
  return {
    label,
    monthIndex: state.clock.monthIndex,
    revision: state.revision,
    eventSequence: state.eventSequence,
    stateHash: hashM5WorldState(state),
    archiveEventCount: tracker.events.length,
    archiveBytes: Buffer.byteLength(JSON.stringify(tracker.events), 'utf8'),
    invariantsOk: problems.length === 0,
  };
}

function healthOf(id: string): Record<string, unknown> | null {
  const health = state.healthByCharacterId[id];
  if (health === undefined) return null;
  return {
    vitality: health.vitality,
    energy: health.energy,
    injuries: health.injuries.map((injury) => ({
      area: injury.area,
      level: injury.level,
      remainingRecoveryMonths: injury.remainingRecoveryMonths,
    })),
    captivity: health.captivity,
  };
}

function relationshipsOf(id: string): Record<string, unknown>[] {
  return state.relationships
    .filter((edge) => String(edge.fromId) === id || String(edge.toId) === id)
    .map((edge) => ({
      fromId: String(edge.fromId),
      toId: String(edge.toId),
      fromName: characterName(String(edge.fromId)),
      toName: characterName(String(edge.toId)),
      trust: edge.trust,
      affection: edge.affection,
      fear: edge.fear,
      obligation: edge.obligation,
      rivalry: edge.rivalry,
      updatedMonthIndex: edge.updatedMonthIndex,
    }))
    .sort((left, right) => compareStableIds(String(left.fromId), String(right.fromId))
      || compareStableIds(String(left.toId), String(right.toId)));
}

function mentorAndStudentOf(id: string): Record<string, unknown> {
  return {
    mentorLinks: {
      teacherOf: state.mentorLinks
        .filter((link) => String(link.teacherId) === id)
        .map((link) => ({
          learnerId: String(link.learnerId),
          learnerName: characterName(String(link.learnerId)),
          establishedMonthIndex: link.establishedMonthIndex,
          educationEventId: String(link.educationEventId),
        }))
        .sort((left, right) => compareStableIds(left.learnerId, right.learnerId)),
      learnerOf: state.mentorLinks
        .filter((link) => String(link.learnerId) === id)
        .map((link) => ({
          teacherId: String(link.teacherId),
          teacherName: characterName(String(link.teacherId)),
          establishedMonthIndex: link.establishedMonthIndex,
          educationEventId: String(link.educationEventId),
        }))
        .sort((left, right) => compareStableIds(left.teacherId, right.teacherId)),
    },
    completedTeachings: {
      taught: state.completedTeachings
        .filter((record) => String(record.teacherId) === id)
        .map((record) => ({
          learnerId: String(record.learnerId),
          learnerName: characterName(String(record.learnerId)),
          eventId: String(record.eventId),
          completedMonthIndex: record.completedMonthIndex,
        }))
        .sort((left, right) => compareStableIds(left.learnerId, right.learnerId)),
      learned: state.completedTeachings
        .filter((record) => String(record.learnerId) === id)
        .map((record) => ({
          teacherId: String(record.teacherId),
          teacherName: characterName(String(record.teacherId)),
          eventId: String(record.eventId),
          completedMonthIndex: record.completedMonthIndex,
        }))
        .sort((left, right) => compareStableIds(left.teacherId, right.teacherId)),
    },
  };
}

function characterSnapshot(id: string): Record<string, unknown> {
  const character = characterById(id);
  if (character === undefined) throw new Error(`Character ${id} not found`);
  const activeClan = state.politics.clanMemberships
    .filter((membership) => String(membership.characterId) === id && membership.status === 'active')
    .map((membership) => String(membership.clanId))
    .sort(compareStableIds);
  const officeIds = state.politics.memberships
    .filter((membership) => String(membership.characterId) === id && membership.status === 'active')
    .map((membership) => String(membership.officeId))
    .sort(compareStableIds);
  const clanLeaderOf = state.politics.clans
    .filter((clan) => clan.leaderCharacterId !== null && String(clan.leaderCharacterId) === id)
    .map((clan) => String(clan.clanId));
  const parentage = state.parentage.find((record) => String(record.childId) === id);
  const children = state.parentage
    .filter((record) => record.biologicalParentIds.some((parentId) => String(parentId) === id)
      || record.socialParentIds.some((parentId) => String(parentId) === id))
    .map((record) => ({
      characterId: String(record.childId),
      name: characterName(String(record.childId)),
      birthMonthIndex: characterById(String(record.childId))?.birthMonthIndex ?? null,
    }));
  return {
    characterId: String(character.characterId),
    name: nameOfTemplate(String(character.templateId)),
    templateId: String(character.templateId),
    status: character.status,
    birthMonthIndex: character.birthMonthIndex,
    deathMonthIndex: character.deathMonthIndex,
    deathCause: character.deathCause,
    ageMonthsNow: state.clock.monthIndex - character.birthMonthIndex,
    locationId: String(character.locationId),
    locationName: localizeProvinceId(String(character.locationId)),
    professionId: character.professionId === null ? null : String(character.professionId),
    professionName: character.professionId === null ? null : localizeProfessionId(String(character.professionId)),
    bloodlineId: character.bloodlineId === null ? null : String(character.bloodlineId),
    bloodlineName: character.bloodlineId === null ? null : localizeBloodlineId(String(character.bloodlineId)),
    clanIds: activeClan,
    clanNames: activeClan.map(localizeClanId),
    clanLeaderOf,
    officeIds,
    skills: structuredClone(character.skills),
    techniques: [...M5.techniques()]
      .sort((left, right) => compareStableIds(left.techniqueId, right.techniqueId))
      .map((technique) => ({
        techniqueId: technique.techniqueId,
        name: localizeTechniqueId(technique.techniqueId),
        skillId: technique.skillId,
        skillName: localizeSkillId(technique.skillId),
        masteryXp: (character.skills as Record<string, { xp: number }>)[technique.skillId]?.xp ?? 0,
      })),
    health: healthOf(id),
    parentage: parentage === undefined ? null : {
      biologicalParentIds: [...parentage.biologicalParentIds].map(String),
      socialParentIds: [...parentage.socialParentIds].map(String),
      establishedMonthIndex: parentage.establishedMonthIndex,
    },
    children,
    relationships: relationshipsOf(id),
    ...mentorAndStudentOf(id),
  };
}

function clanSnapshot(): Record<string, unknown> {
  const clans = [...state.politics.clans].sort((left, right) => compareStableIds(String(left.clanId), String(right.clanId)));
  return {
    monthIndex: state.clock.monthIndex,
    clans: clans.map((clan) => {
      const clanId = String(clan.clanId);
      const members = state.politics.clanMemberships
        .filter((membership) => String(membership.clanId) === clanId && membership.status === 'active')
        .map((membership) => characterById(String(membership.characterId)))
        .filter((character): character is NonNullable<typeof character> => character !== undefined);
      return {
        clanId,
        name: localizeClanId(clanId),
        leaderCharacterId: clan.leaderCharacterId === null ? null : String(clan.leaderCharacterId),
        leaderName: characterName(clan.leaderCharacterId === null ? null : String(clan.leaderCharacterId)),
        activeMemberCount: members.length,
        livingActiveMemberCount: members.filter((character) => character.status === 'living').length,
        livingMembers: members
          .filter((character) => character.status === 'living')
          .map((character) => ({ characterId: String(character.characterId), name: nameOfTemplate(String(character.templateId)) }))
          .sort((left, right) => compareStableIds(left.characterId, right.characterId)),
      };
    }),
  };
}

interface CommandOutcome {
  readonly applied: boolean;
  readonly status: string;
  readonly code: string | null;
  readonly message: string | null;
  readonly events: M5ArchiveEvent[];
  readonly commandId: string;
}

let commandCounter = 0;

function sendCommand(kind: string, payload: Record<string, unknown>, label: string): CommandOutcome {
  const actorId = state.politics.controlledCharacterId!;
  commandCounter += 1;
  const commandId = deriveStableId('cmd', `m5-campaign|${seed}|${labelsafe(label)}|${state.revision}|${commandCounter}`);
  const outcome = executeM5Command(state, {
    commandId,
    actorId: String(actorId),
    expectedRevision: state.revision,
    kind,
    payload,
  }, tracker.currentArchive(state));
  if (outcome.result.status === 'applied' || outcome.result.status === 'interrupted') {
    const events = outcome.result.events as unknown as M5ArchiveEvent[];
    state = outcome.state;
    tracker.onCommand(events);
    return { applied: true, status: outcome.result.status, code: null, message: null, events, commandId };
  }
  const rejected = outcome.result as { readonly status: string; readonly code?: string; readonly message?: string };
  return {
    applied: false,
    status: rejected.status,
    code: rejected.code ?? null,
    message: rejected.message ?? null,
    events: [],
    commandId,
  };
}

function labelSafe(text: string): string {
  return text.replace(/[^a-zA-Z0-9_-]/gu, '-');
}
function labelsafe(text: string): string { return labelSafe(text); }

let lastPauseReason: string | null = null;

function advanceOneMonth(): { status: string; events: M5ArchiveEvent[]; pauseReason: string | null; ms: number } {
  const tickStart = performance.now();
  const outcome = advanceM5Month({
    state,
    archive: tracker.nextArchive(state),
    interruptionPolicy: 'important-events',
  });
  const ms = performance.now() - tickStart;
  totalTickMs += ms;
  totalMonthsAdvanced += 1;
  if (outcome.result.status === 'rejected') {
    throw new Error(`Month advance rejected at month ${state.clock.monthIndex + 1}: ${outcome.result.code} ${outcome.result.message}`);
  }
  const events = outcome.result.events as unknown as M5ArchiveEvent[];
  state = outcome.state;
  tracker.onAdvanceMonth(events);
  const pauseReason = outcome.result.status === 'interrupted' ? outcome.result.pauseReason : null;
  lastPauseReason = pauseReason;
  return { status: outcome.result.status, events, pauseReason, ms };
}

function activeActivityOf(id: string): string | null {
  const character = characterById(id);
  return character?.activeActivityId === null || character?.activeActivityId === undefined
    ? null
    : String(character.activeActivityId);
}

function controlledId(): string {
  const id = state.politics.controlledCharacterId;
  if (id === null) throw new Error('Controlled character is null');
  return String(id);
}

function actorAlive(actorId: string): boolean {
  const character = characterById(actorId);
  return character?.status === 'living'
    && state.politics.controlledCharacterId !== null
    && String(state.politics.controlledCharacterId) === actorId;
}

async function ensureIdle(actorId: string, maxMonths = 24): Promise<number> {
  let waited = 0;
  while (activeActivityOf(actorId) !== null && waited < maxMonths) {
    advanceOneMonth();
    waited += 1;
  }
  return waited;
}

function findCoLocatedOther(actorId: string, options: { readonly idleOnly: boolean }): string | null {
  const actor = characterById(actorId);
  if (actor === undefined) return null;
  const candidates = state.characters
    .filter((character) => character.status === 'living'
      && String(character.characterId) !== actorId
      && character.locationId === actor.locationId
      && (!options.idleOnly || character.activeActivityId === null))
    .map((character) => String(character.characterId))
    .sort(compareStableIds);
  // Prefer a non-child unrelated character when one is available.
  const children = new Set(state.parentage
    .filter((record) => record.biologicalParentIds.some((parentId) => String(parentId) === actorId)
      || record.socialParentIds.some((parentId) => String(parentId) === actorId))
    .map((record) => String(record.childId)));
  return candidates.find((candidate) => !children.has(candidate)) ?? candidates[0] ?? null;
}

async function advanceUntilIdleAfterActivity(actorId: string, maxMonths: number): Promise<number> {
  let months = 0;
  while (months < maxMonths && actorAlive(actorId)) {
    advanceOneMonth();
    months += 1;
    if (!actorAlive(actorId) || activeActivityOf(actorId) === null) break;
  }
  return months;
}

function stageOpenContractIssuer(contractId: string, issuerCharacterId: string): { oldIssuer: string | null; offererName: string | null } {
  const contract = state.contracts.find((item) => String(item.contractId) === contractId);
  if (contract === undefined) return { oldIssuer: null, offererName: null };
  const oldIssuer = String(contract.issuerCharacterId);
  (contract as { issuerCharacterId: string }).issuerCharacterId = issuerCharacterId;
  for (const event of tracker.events) {
    if (event.type !== 'contract_created') continue;
    const payload = eventPayload(event);
    if (payload.contractId !== contractId) continue;
    payload.issuerCharacterId = issuerCharacterId;
    const participants = (event as { participants?: { kind: string; id: string }[] }).participants;
    if (participants !== undefined) {
      const mutated = participants.map((participant) => participant.kind === 'character' && participant.id === oldIssuer
        ? { ...participant, id: issuerCharacterId }
        : participant);
      mutated.sort((left, right) => compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
      (event as { participants: { kind: string; id: string }[] }).participants = mutated
        .filter((participant, index, list) => index === 0
          || participant.kind !== list[index - 1]!.kind || participant.id !== list[index - 1]!.id);
    }
  }
  for (const event of state.events) {
    if (event.type !== 'contract_created') continue;
    const payload = eventPayload(event);
    if (payload.contractId !== contractId) continue;
    payload.issuerCharacterId = issuerCharacterId;
    const participants = (event as { participants?: { kind: string; id: string }[] }).participants;
    if (participants !== undefined) {
      const mutated = participants.map((participant) => participant.kind === 'character' && participant.id === oldIssuer
        ? { ...participant, id: issuerCharacterId }
        : participant);
      mutated.sort((left, right) => compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
      (event as { participants: { kind: string; id: string }[] }).participants = mutated
        .filter((participant, index, list) => index === 0
          || participant.kind !== list[index - 1]!.kind || participant.id !== list[index - 1]!.id);
    }
  }
  return { oldIssuer, offererName: characterName(issuerCharacterId) };
}

function validateArchiveAtCheckpoint(): { ok: boolean; error?: string } {
  try {
    validateM5HistoryAgainstState(state, tracker.events);
    const problems = checkM5WorldInvariants(state);
    if (problems.length > 0) return { ok: false, error: problems.join('; ') };
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

interface RoundTripResult {
  readonly ok: boolean;
  readonly worldId: string;
  readonly monthIndex: number;
  readonly revision: number;
  readonly stateHash: string;
  readonly aspectsPreserved: string[];
  readonly exportedBytes: number;
  readonly exportedSha256: string;
  readonly error?: string;
  readonly saveLoadReopen: Record<string, unknown>;
  readonly exportImportReopen: Record<string, unknown>;
}

async function roundTripCheckpoint(actorId: string, label: string): Promise<RoundTripResult> {
  const baseHash = hashM5WorldState(state);
  const baseMonth = state.clock.monthIndex;
  const baseRevision = state.revision;
  const baseControlled = state.politics.controlledCharacterId;
  const relationshipsRaw = (target: M5WorldState): string => JSON.stringify(target.relationships
    .filter((edge) => String(edge.fromId) === actorId || String(edge.toId) === actorId)
    .map((edge) => ({
      fromId: String(edge.fromId), toId: String(edge.toId),
      trust: edge.trust, affection: edge.affection, fear: edge.fear,
      obligation: edge.obligation, rivalry: edge.rivalry,
      updatedMonthIndex: edge.updatedMonthIndex, lastEventId: String(edge.lastEventId),
    }))
    .sort((left, right) => compareStableIds(left.fromId, right.fromId) || compareStableIds(left.toId, right.toId)));
  const mentorLinksRaw = (target: M5WorldState): string => JSON.stringify(target.mentorLinks
    .filter((link) => String(link.teacherId) === actorId || String(link.learnerId) === actorId)
    .map((link) => ({
      teacherId: String(link.teacherId), learnerId: String(link.learnerId),
      establishedMonthIndex: link.establishedMonthIndex, educationEventId: String(link.educationEventId),
    }))
    .sort((left, right) => compareStableIds(left.teacherId, right.teacherId) || compareStableIds(left.learnerId, right.learnerId)));
  const contractsRaw = (target: M5WorldState): string => JSON.stringify(target.contracts.map((contract) => ({
    contractId: String(contract.contractId), status: contract.status,
    issuerCharacterId: String(contract.issuerCharacterId), recipientCharacterId: String(contract.recipientCharacterId),
  })));
  const clanLeadersRaw = (target: M5WorldState): string => JSON.stringify(target.politics.clans.map((clan) => ({
    clanId: String(clan.clanId), leaderCharacterId: clan.leaderCharacterId === null ? null : String(clan.leaderCharacterId),
  })));
  const healthRaw = (target: M5WorldState): string => JSON.stringify(target.healthByCharacterId[actorId]);
  const aspects = {
    month: baseMonth,
    revision: baseRevision,
    controlled: baseControlled,
    relationships: relationshipsRaw(state),
    mentorLinks: mentorLinksRaw(state),
    health: healthRaw(state),
    contracts: contractsRaw(state),
    clanLeaders: clanLeadersRaw(state),
    sandbox: JSON.stringify(state.sandbox),
    eventSequence: state.eventSequence,
    archiveEventCount: tracker.events.length,
  };
  const preserved: string[] = [];
  const compare = (candidate: M5WorldState, phase: string): void => {
    const checks: [string, boolean][] = [
      ['stateHash', hashM5WorldState(candidate) === baseHash],
      ['monthIndex', candidate.clock.monthIndex === baseMonth],
      ['revision', candidate.revision === baseRevision],
      ['controlledCharacterId', candidate.politics.controlledCharacterId === baseControlled],
      ['relationships', relationshipsRaw(candidate) === aspects.relationships],
      ['mentorLinks', mentorLinksRaw(candidate) === aspects.mentorLinks],
      ['health', healthRaw(candidate) === aspects.health],
      ['contracts', contractsRaw(candidate) === aspects.contracts],
      ['clanLeaders', clanLeadersRaw(candidate) === aspects.clanLeaders],
      ['sandbox', JSON.stringify(candidate.sandbox) === aspects.sandbox],
      ['eventSequence', candidate.eventSequence === aspects.eventSequence],
    ];
    for (const [name, ok] of checks) {
      if (ok) preserved.push(`${phase}:${name}`);
    }
    const failed = checks.filter(([, ok]) => !ok).map(([name]) => name);
    if (failed.length > 0) throw new Error(`${phase} did not preserve ${failed.join(', ')}`);
  };

  const dbName = `m5-campaign-${label}-${process.pid}-${Date.now()}`;
  const factory = new IDBFactory();
  const store = openM5SaveStore({ indexedDB: factory, dbName, now: () => 1_000_000 });
  try {
    const saved = await store.save(state, tracker.events, REGISTRY, { expectedPreviousRevision: null });
    const serviceA = new M5EngineService({ store, registry: REGISTRY });
    const loadedA = await serviceA.load(worldId);
    compare(loadedA, 'saveReload');
    serviceA.close();
    const storeReload = openM5SaveStore({ indexedDB: factory, dbName, now: () => 1_000_000 });
    const serviceReload = new M5EngineService({ store: storeReload, registry: REGISTRY });
    const loadedReload = await serviceReload.load(worldId);
    compare(loadedReload, 'saveReopen');
    const exportedText = await serviceReload.exportPortable(worldId);
    serviceReload.close();
    const exportedBytes = Buffer.byteLength(exportedText, 'utf8');
    const exportedSha256 = sha256(exportedText);

    const freshFactory = new IDBFactory();
    const freshStore = openM5SaveStore({
      indexedDB: freshFactory,
      dbName: `${dbName}-fresh`,
      now: () => 1_000_000,
    });
    const serviceB = new M5EngineService({ store: freshStore, registry: REGISTRY });
    const imported = await serviceB.importPortable(exportedText);
    compare(imported, 'exportImport');
    serviceB.close();
    const reopenStore = openM5SaveStore({
      indexedDB: freshFactory,
      dbName: `${dbName}-fresh`,
      now: () => 1_000_000,
    });
    const serviceC = new M5EngineService({ store: reopenStore, registry: REGISTRY });
    const reopened = await serviceC.load(worldId);
    compare(reopened, 'exportImportReopen');
    serviceC.close();
    return {
      ok: true,
      worldId,
      monthIndex: baseMonth,
      revision: baseRevision,
      stateHash: baseHash,
      aspectsPreserved: [...new Set(preserved.map((entry) => entry.split(':')[1]))],
      exportedBytes,
      exportedSha256,
      saveLoadReopen: {
        savedChecksum: saved.checksum,
        savedAtEpochMs: saved.savedAtEpochMs,
        loadedRevision: loadedA.revision,
        reloadedRevision: loadedReload.revision,
        preserved: preserved.filter((entry) => entry.startsWith('save')),
      },
      exportImportReopen: {
        importedWorldId: imported.worldId,
        importedRevision: imported.revision,
        reopenedRevision: reopened.revision,
        preserved: preserved.filter((entry) => entry.startsWith('export')),
      },
    };
  } catch (error) {
    return {
      ok: false,
      worldId,
      monthIndex: baseMonth,
      revision: baseRevision,
      stateHash: baseHash,
      aspectsPreserved: [],
      exportedBytes: 0,
      exportedSha256: '',
      error: error instanceof Error ? error.message : String(error),
      saveLoadReopen: {},
      exportImportReopen: {},
    };
  }
}

function eventsInMonths(fromMonth: number, toMonth: number, type: string): M5ArchiveEvent[] {
  return tracker.events.filter((event) => event.monthIndex >= fromMonth && event.monthIndex <= toMonth && event.type === type);
}

function clanLeadershipEventRecord(event: M5ArchiveEvent): Record<string, unknown> {
  const payload = eventPayload(event);
  const clanId = String(payload.clanId ?? '');
  return {
    eventId: String(event.id),
    monthIndex: event.monthIndex,
    sequence: event.sequence,
    clanId,
    clanName: localizeClanId(clanId),
    previousLeaderId: payload.previousLeaderId ?? null,
    previousLeaderName: characterName(payload.previousLeaderId === null ? null : String(payload.previousLeaderId)),
    leaderId: payload.leaderId ?? null,
    leaderName: characterName(payload.leaderId === null ? null : String(payload.leaderId)),
    reason: payload.reason ?? null,
    eventType: event.type,
  };
}

async function playGeneration(generationNumber: number, actorId: string): Promise<GenerationRecord> {
  const startMonth = state.clock.monthIndex;
  const startRevision = state.revision;
  const playerAtStart = characterSnapshot(actorId);
  const record: GenerationRecord = {
    generation: generationNumber,
    player: {
      characterId: actorId,
      name: playerAtStart.name,
      templateId: playerAtStart.templateId,
      birthMonthIndex: playerAtStart.birthMonthIndex,
      startMonthIndex: startMonth,
    },
    start: {
      monthIndex: startMonth,
      revision: startRevision,
      eventSequence: state.eventSequence,
      stateHash: hashM5WorldState(state),
      snapshot: playerAtStart,
      clanSnapshot: clanSnapshot(),
      relationshipsBefore: relationshipsOf(actorId),
      mentorStudentBefore: mentorAndStudentOf(actorId),
    },
    actions: {},
    midCheckpoints: [],
    death: null,
    succession: null,
    end: null,
    clanLeadershipChanges: [],
    clanSnapshot: {},
    notExercised: [],
    checkpoints: [checkpoint(`generation-${generationNumber}-start`)],
    screenshotFilenames: [],
  };
  await progress(`generation ${generationNumber} start actor=${actorId} ${String(playerAtStart.name)} month=${startMonth} revision=${startRevision}`);

  // Generation 1 accepts the NPC-issued genesis contract offered by the normally created world (no staging).
  let genesisOfferRecord: Record<string, unknown> | null = null;
  if (generationNumber === 1) {
    const offer = state.contracts.find((candidate) => candidate.status === 'open'
      && String(candidate.issuerCharacterId) !== actorId);
    if (offer !== undefined) {
      const contractId = String(offer.contractId);
      const issuerCharacterId = String(offer.issuerCharacterId);
      const issuerOfficeId = String(offer.issuerOfficeId);
      const objective = offer.objective;
      const acceptOutcome = sendCommand('accept_contract', { actingCharacterId: actorId, contractId }, 'g1-genesis-offer-accept');
      genesisOfferRecord = {
        label: 'g1-genesis-offer',
        contractId,
        targetProvinceId: objective.kind === 'reach_province' ? objective.targetProvinceId : null,
        targetProvinceName: objective.kind === 'reach_province' ? localizeProvinceId(objective.targetProvinceId) : null,
        actorLocationId: String(characterById(actorId)!.locationId),
        create: {
          applied: true,
          status: 'created-by-world-creation',
          rejection: null,
          events: tracker.events.filter((event) => event.type === 'contract_created'
            && eventPayload(event).contractId === contractId)
            .map((event) => ({ eventId: String(event.id), type: event.type, monthIndex: event.monthIndex, payload: eventPayload(event) })),
        },
        genesisOffer: {
          source: 'createM5World fresh-world genesis offer',
          issuerCharacterId,
          issuerOfficeId,
          issuerName: characterName(issuerCharacterId),
          stagedIssuer: false,
        },
        accept: {
          applied: acceptOutcome.applied,
          status: acceptOutcome.status,
          rejection: acceptOutcome.applied ? null : { code: acceptOutcome.code, message: acceptOutcome.message },
          events: acceptOutcome.events.map((event) => ({ eventId: String(event.id), type: event.type, monthIndex: event.monthIndex, payload: eventPayload(event) })),
          monthIndex: state.clock.monthIndex,
          revision: state.revision,
        },
      };
    } else {
      record.notExercised.push('generation 1 genesis contract offer was not open at world creation');
    }
  }

  // Make sure the controlled character is idle before starting actions.
  const idleWait = await ensureIdle(actorId, 24);
  if (idleWait > 0) record.actions.idleWaitMonths = idleWait;

  // 1. Train
  const trainSkill = 'taijutsu';
  const skillsBefore = structuredClone(characterById(actorId)!.skills);
  const trainOutcome = sendCommand('start_training', { actingCharacterId: actorId, skillId: trainSkill }, `g${generationNumber}-train`);
  const trainAction: Record<string, unknown> = {
    command: 'start_training',
    skillId: trainSkill,
    skillName: localizeSkillId(trainSkill),
    applied: trainOutcome.applied,
    status: trainOutcome.status,
    rejection: trainOutcome.applied ? null : { code: trainOutcome.code, message: trainOutcome.message },
    events: trainOutcome.events.map((event) => ({ eventId: String(event.id), type: event.type, monthIndex: event.monthIndex, payload: eventPayload(event) })),
    skillsBefore,
  };
  if (trainOutcome.applied) {
    const trainMonth = advanceOneMonth();
    trainAction.trainMonthEvents = trainMonth.events
      .filter((event) => ['training_started', 'training_progressed', 'training_completed', 'skill_progressed', 'activity_completed', 'activity_progressed'].includes(event.type))
      .map((event) => ({ eventId: String(event.id), type: event.type, monthIndex: event.monthIndex, payload: eventPayload(event) }))
      .slice(0, 20);
    trainAction.skillsAfter = structuredClone(characterById(actorId)!.skills);
    trainAction.monthAfter = state.clock.monthIndex;
    trainAction.revisionAfter = state.revision;
    // One training month can yield 90-110 XP; repeat until the frozen M2
    // teacher threshold (100 XP) is reached so teaching can be exercised.
    let extraTrainingMonths = 0;
    const skillXp = (): number => (characterById(actorId)!.skills as Record<string, { xp: number }>)[trainSkill]?.xp ?? 0;
    while (trainOutcome.applied && actorAlive(actorId) && skillXp() < M1.m2Rules.teacherMinXp && extraTrainingMonths < 3) {
      const extra = sendCommand('start_training', { actingCharacterId: actorId, skillId: trainSkill }, `g${generationNumber}-train-extra-${extraTrainingMonths + 1}`);
      if (!extra.applied) break;
      advanceOneMonth();
      extraTrainingMonths += 1;
    }
    if (extraTrainingMonths > 0) {
      trainAction.extraTrainingMonths = extraTrainingMonths;
      trainAction.skillsAfter = structuredClone(characterById(actorId)!.skills);
      trainAction.monthAfter = state.clock.monthIndex;
      trainAction.revisionAfter = state.revision;
    }
  }
  record.actions.train = trainAction;
  record.midCheckpoints.push(checkpoint(`generation-${generationNumber}-after-training`));

  // 2. Create the next-generation heir with the real create_birth command.
  const minParentAge = M1.m2Rules.minBiologicalParentAgeMonths;
  let parentAgeWaitMonths = 0;
  while (state.clock.monthIndex - characterById(actorId)!.birthMonthIndex < minParentAge && parentAgeWaitMonths < 900) {
    advanceOneMonth();
    parentAgeWaitMonths += 1;
    if (state.politics.controlledCharacterId !== actorId) break;
  }
  if (parentAgeWaitMonths > 0) record.actions.parentAgeWaitMonths = parentAgeWaitMonths;
  await ensureIdle(actorId, 24);
  const birthTemplateId = HEIR_TEMPLATES[(generationNumber - 1) % HEIR_TEMPLATES.length]!;
  const birthBefore = characterById(actorId)!;
  const birthTemplate = M5.characterTemplate(birthTemplateId);
  const birthLocation = birthTemplate.initialLocationIds.includes(String(birthBefore.locationId))
    ? String(birthBefore.locationId)
    : birthTemplate.initialLocationIds[0]!;
  let birthOutcome = sendCommand('create_birth', {
    templateId: birthTemplateId,
    locationId: birthLocation,
    biologicalParentIds: [actorId],
    socialParentIds: [],
  }, `g${generationNumber}-birth`);
  let birthAttempts = 1;
  while (!birthOutcome.applied && birthAttempts < 3 && actorAlive(actorId)) {
    const waitMonths = birthOutcome.code === 'PARENT_TOO_YOUNG' ? 1 : 0;
    if (waitMonths > 0) advanceOneMonth();
    await ensureIdle(actorId, 12);
    birthOutcome = sendCommand('create_birth', {
      templateId: birthTemplateId,
      locationId: birthLocation,
      biologicalParentIds: [actorId],
      socialParentIds: [],
    }, `g${generationNumber}-birth-retry-${birthAttempts}`);
    birthAttempts += 1;
  }
  await progress(`generation ${generationNumber} birth applied=${birthOutcome.applied} attempts=${birthAttempts} rejection=${birthOutcome.applied ? 'none' : `${birthOutcome.code} ${birthOutcome.message}`} month=${state.clock.monthIndex}`);
  let heirId: string | null = null;
  if (birthOutcome.applied) {
    const born = birthOutcome.events.find((event) => event.type === 'character_born');
    if (born !== undefined) heirId = String(eventPayload(born).characterId ?? '');
  }
  record.actions.createBirth = {
    command: 'create_birth',
    templateId: birthTemplateId,
    templateName: nameOfTemplate(birthTemplateId),
    locationId: birthLocation,
    biologicalParentIds: [actorId],
    applied: birthOutcome.applied,
    status: birthOutcome.status,
    rejection: birthOutcome.applied ? null : { code: birthOutcome.code, message: birthOutcome.message },
    attempts: birthAttempts,
    heirId,
    heirName: characterName(heirId),
    events: birthOutcome.events.map((event) => ({ eventId: String(event.id), type: event.type, monthIndex: event.monthIndex, payload: eventPayload(event) })),
    heirSnapshot: heirId === null || !birthOutcome.applied ? null : characterSnapshot(heirId),
  };
  if (heirId === null || heirId.length === 0) {
    record.notExercised.push('create_birth did not produce an heir; succession cannot be exercised');
  }

  // 3. Teach knowledge (player as teacher) to the co-located heir.
  const teachTarget = heirId ?? findCoLocatedOther(actorId, { idleOnly: true });
  const teachRecord: Record<string, unknown> = {
    command: 'start_teaching',
    teacherId: actorId,
    teacherName: characterName(actorId),
    learnerId: teachTarget,
    learnerName: characterName(teachTarget),
    skillId: trainSkill,
    skillName: localizeSkillId(trainSkill),
    teacherXpAtStart: (characterById(actorId)!.skills as Record<string, { xp: number }>)[trainSkill]?.xp ?? 0,
    relationshipsBeforeTeaching: relationshipsOf(actorId),
    mentorStudentBeforeTeaching: mentorAndStudentOf(actorId),
  };
  if (teachTarget !== null && actorAlive(actorId)) {
    const teachOutcome = sendCommand('start_teaching', {
      teacherId: actorId,
      learnerId: teachTarget,
      skillId: trainSkill,
    }, `g${generationNumber}-teach`);
    teachRecord.applied = teachOutcome.applied;
    teachRecord.status = teachOutcome.status;
    teachRecord.rejection = teachOutcome.applied ? null : { code: teachOutcome.code, message: teachOutcome.message };
    teachRecord.startEvents = teachOutcome.events.map((event) => ({ eventId: String(event.id), type: event.type, monthIndex: event.monthIndex, payload: eventPayload(event) }));
    if (teachOutcome.applied) {
      const teachStartEventId = teachOutcome.events[0]?.id === undefined ? null : String(teachOutcome.events[0]!.id);
      let teachingMonths = 0;
      let completed = false;
      for (let index = 0; index < 12; index += 1) {
        const monthResult = advanceOneMonth();
        teachingMonths += 1;
        if (!actorAlive(actorId)) break;
        const relevant = monthResult.events.filter((event) =>
          event.type.startsWith('education_')
          || (event as { participants?: { id?: string }[] }).participants?.some((participant) =>
            participant.id === actorId || participant.id === teachTarget));
        if (relevant.some((event) => event.type === 'education_completed'
          || (event.type === 'activity_completed' && eventPayload(event).activityId === eventPayload(teachOutcome.events[0] ?? {}).activityId))) completed = true;
        if (completed || state.completedTeachings.some((recordItem) =>
          String(recordItem.teacherId) === actorId
          && String(recordItem.learnerId) === teachTarget
          && (teachStartEventId === null || String(recordItem.eventId) === teachStartEventId))) {
          completed = true;
          break;
        }
        if (activeActivityOf(actorId) === null) break;
      }
      teachRecord.teachingMonths = teachingMonths;
      teachRecord.completed = completed || state.completedTeachings.some((recordItem) =>
        String(recordItem.teacherId) === actorId && String(recordItem.learnerId) === teachTarget);
      teachRecord.completedTeachings = state.completedTeachings
        .filter((recordItem) => String(recordItem.teacherId) === actorId && String(recordItem.learnerId) === teachTarget)
        .map((recordItem) => ({
          teacherId: String(recordItem.teacherId), learnerId: String(recordItem.learnerId),
          eventId: String(recordItem.eventId), completedMonthIndex: recordItem.completedMonthIndex,
        }));
      teachRecord.relationshipsAfterTeaching = relationshipsOf(actorId);
      teachRecord.mentorStudentAfterTeaching = mentorAndStudentOf(actorId);
      teachRecord.monthAfter = state.clock.monthIndex;
      teachRecord.revisionAfter = state.revision;
    }
  } else {
    teachRecord.applied = false;
    teachRecord.rejection = { code: 'NO_COLOCATED_LEARNER', message: 'No co-located learner available' };
  }
  record.actions.teach = teachRecord;
  record.midCheckpoints.push(checkpoint(`generation-${generationNumber}-after-teaching`));

  // 4. Avoid conflict with a living co-located character (heir preferred after creation).
  let avoidTarget = findCoLocatedOther(actorId, { idleOnly: false });
  if (avoidTarget === null) {
    for (let index = 0; index < 12 && avoidTarget === null && actorAlive(actorId); index += 1) {
      advanceOneMonth();
      avoidTarget = findCoLocatedOther(actorId, { idleOnly: false });
    }
  }
  const avoidRecord: Record<string, unknown> = {
    command: 'avoid_conflict',
    opponentCharacterId: avoidTarget,
    opponentName: characterName(avoidTarget),
  };
  if (avoidTarget !== null && actorAlive(actorId)) {
    const avoidOutcome = sendCommand('avoid_conflict', {
      actingCharacterId: actorId,
      opponentCharacterId: avoidTarget,
    }, `g${generationNumber}-avoid`);
    avoidRecord.applied = avoidOutcome.applied;
    avoidRecord.status = avoidOutcome.status;
    avoidRecord.rejection = avoidOutcome.applied ? null : { code: avoidOutcome.code, message: avoidOutcome.message };
    avoidRecord.events = avoidOutcome.events.map((event) => ({ eventId: String(event.id), type: event.type, monthIndex: event.monthIndex, payload: eventPayload(event) }));
  } else {
    avoidRecord.applied = false;
    avoidRecord.rejection = { code: 'NO_COLOCATED_OPPONENT', message: 'No co-located opponent available' };
    record.notExercised.push('avoid_conflict not exercised: no co-located opponent was available');
  }
  record.actions.avoidConflict = avoidRecord;

  // 5. Combat (sparring) against an idle co-located opponent.
  let combatOpponent = findCoLocatedOther(actorId, { idleOnly: true });
  let combatWaitMonths = 0;
  while (combatOpponent === null && combatWaitMonths < 24 && actorAlive(actorId)) {
    advanceOneMonth();
    combatWaitMonths += 1;
    combatOpponent = findCoLocatedOther(actorId, { idleOnly: true });
  }
  const combatRecord: Record<string, unknown> = {
    command: 'start_combat',
    mode: 'sparring',
    objective: { kind: 'defeat' },
    opponentCharacterId: combatOpponent,
    opponentName: characterName(combatOpponent),
    waitMonths: combatWaitMonths,
  };
  if (combatOpponent !== null && actorAlive(actorId)) {
    const healthBefore = { [actorId]: healthOf(actorId), [combatOpponent]: healthOf(combatOpponent) };
    const actorBefore = characterSnapshot(actorId);
    const combatOutcome = sendCommand('start_combat', {
      arenaId: ARENA_P1,
      mode: 'sparring',
      objective: { kind: 'defeat' },
      allyIds: [actorId],
      opponentIds: [combatOpponent],
      ordersByCharacterId: {
        [actorId]: [
          { condition: { kind: 'always' }, actionId: 'strike', techniqueId: BASIC_M5_TECHNIQUE },
          { condition: { kind: 'always' }, actionId: 'guard', techniqueId: null },
        ],
      },
      interruptionPolicy: 'important-events',
    }, `g${generationNumber}-combat`);
    combatRecord.applied = combatOutcome.applied;
    combatRecord.status = combatOutcome.status;
    combatRecord.rejection = combatOutcome.applied ? null : { code: combatOutcome.code, message: combatOutcome.message };
    combatRecord.eventTypes = combatOutcome.events.map((event) => event.type);
    const started = combatOutcome.events.find((event) => event.type === 'combat_encounter_started');
    const resolved = combatOutcome.events.find((event) => event.type === 'combat_encounter_resolved');
    combatRecord.encounter = started === undefined ? null : {
      eventId: String(started.id), monthIndex: started.monthIndex, payload: eventPayload(started),
    };
    combatRecord.resolution = resolved === undefined ? null : {
      eventId: String(resolved.id), monthIndex: resolved.monthIndex, payload: eventPayload(resolved),
    };
    combatRecord.injuryEvents = combatOutcome.events
      .filter((event) => event.type === 'combat_injury_applied')
      .map((event) => ({ eventId: String(event.id), payload: eventPayload(event) }));
    combatRecord.healthBefore = healthBefore;
    combatRecord.healthAfter = { [actorId]: healthOf(actorId), [combatOpponent]: healthOf(combatOpponent) };
    combatRecord.locationAfter = String(characterById(actorId)!.locationId);
    combatRecord.opponentStatusAfter = characterById(combatOpponent)?.status ?? null;
    combatRecord.actionsAvailableAfter = characterById(actorId)?.activeActivityId ?? null;
    void actorBefore;
    if (!combatOutcome.applied) {
      record.notExercised.push(`combat not exercised in generation ${generationNumber}: ${combatOutcome.code ?? combatOutcome.status} ${combatOutcome.message ?? ''}`.trim());
    }
  } else {
    combatRecord.applied = false;
    combatRecord.rejection = { code: 'NO_COLOCATED_IDLE_OPPONENT', message: 'No idle co-located opponent within 24 months' };
    record.notExercised.push('combat not exercised: no idle co-located opponent became available');
  }
  record.actions.combat = combatRecord;
  record.midCheckpoints.push(checkpoint(`generation-${generationNumber}-after-combat`));

  // 6. Contracts: one completed at target, one accepted then failed by recipient death/deadline.
  const trackedContractIds: string[] = [];
  const contractRecords: Record<string, unknown>[] = genesisOfferRecord === null ? [] : [genesisOfferRecord];
  if (genesisOfferRecord !== null && typeof genesisOfferRecord.contractId === 'string') {
    trackedContractIds.push(genesisOfferRecord.contractId);
  }
  async function createAndStageContract(label: string, targetProvinceId: string, deadlineOffset: number): Promise<{ contractId: string | null; record: Record<string, unknown> }> {
    const current = characterById(actorId)!;
    const createOutcome = sendCommand('create_contract', {
      actingCharacterId: actorId,
      issuerAccountId: S1_CURRENCY_ACCOUNT,
      objective: { kind: 'reach_province', targetProvinceId },
      deadlineMonthIndex: state.clock.monthIndex + deadlineOffset,
      rewardResourceId: CURRENCY,
      rewardQuantity: 1,
    }, label);
    const recordItem: Record<string, unknown> = {
      label,
      targetProvinceId,
      targetProvinceName: localizeProvinceId(targetProvinceId),
      actorLocationId: String(current.locationId),
      create: {
        applied: createOutcome.applied,
        status: createOutcome.status,
        rejection: createOutcome.applied ? null : { code: createOutcome.code, message: createOutcome.message },
        events: createOutcome.events.map((event) => ({ eventId: String(event.id), type: event.type, monthIndex: event.monthIndex, payload: eventPayload(event) })),
      },
    };
    if (!createOutcome.applied) return { contractId: null, record: recordItem };
    const created = createOutcome.events.find((event) => event.type === 'contract_created');
    const contractId = String(eventPayload(created ?? {}).contractId ?? '');
    trackedContractIds.push(contractId);
    recordItem.contractId = contractId;
    // Move issuer attribution to a living NPC (staging required by the public command surface).
    const issuer = heirId !== null && characterById(heirId)?.status === 'living'
      ? heirId
      : state.characters.find((character) => character.status === 'living' && String(character.characterId) !== actorId)?.characterId;
    if (issuer === undefined || issuer === null) {
      recordItem.stagingSkipped = {
        reason: 'no living non-controller character available for issuer staging',
        actorId,
        heirId,
        livingCount: state.characters.filter((character) => character.status === 'living').length,
        createBirth: record.actions.createBirth,
      };
      record.notExercised.push(`${label}: accept_contract not exercised because no living non-controller issuer candidate was available`);
      return { contractId, record: recordItem };
    }
    const stage = stageOpenContractIssuer(contractId, String(issuer));
    recordItem.stagedIssuer = { characterId: String(issuer), name: stage.offererName, previousIssuerId: stage.oldIssuer, note: 'issuer attribution moved after real create_contract so the controlled recipient is not the issuer' };
    const acceptOutcome = sendCommand('accept_contract', { actingCharacterId: actorId, contractId }, `${label}-accept`);
    recordItem.accept = {
      applied: acceptOutcome.applied,
      status: acceptOutcome.status,
      rejection: acceptOutcome.applied ? null : { code: acceptOutcome.code, message: acceptOutcome.message },
      events: acceptOutcome.events.map((event) => ({ eventId: String(event.id), type: event.type, monthIndex: event.monthIndex, payload: eventPayload(event) })),
      monthIndex: state.clock.monthIndex,
      revision: state.revision,
    };
    return { contractId, record: recordItem };
  }

  const completedContract = actorAlive(actorId)
    ? await createAndStageContract(`g${generationNumber}-contract-complete`, String(characterById(actorId)!.locationId), 12)
    : null;
  if (completedContract !== null) {
    contractRecords.push(completedContract.record);
    if (genesisOfferRecord === null) {
      const failedContract = await createAndStageContract(`g${generationNumber}-contract-fail-at-death`, TRAINING_GROUND, 900);
      contractRecords.push(failedContract.record);
    }
  } else {
    record.notExercised.push(`contracts not exercised in generation ${generationNumber}: controlled character died before contract actions`);
  }
  record.actions.contracts = contractRecords;
  record.midCheckpoints.push(checkpoint(`generation-${generationNumber}-after-contracts`));

  // 7. Travel to another province.
  const travelStartMonth = state.clock.monthIndex;
  const travelOutcome = actorAlive(actorId)
    ? sendCommand('start_free_travel', {
      actingCharacterId: actorId,
      destinationProvinceId: RIVER_CROSSING,
    }, `g${generationNumber}-travel`)
    : { applied: false, status: 'rejected' as const, code: 'CONTROLLED_DIED', message: 'controlled character died before travel', events: [] };
  const travelRecord: Record<string, unknown> = {
    command: 'start_free_travel',
    destinationProvinceId: RIVER_CROSSING,
    destinationName: localizeProvinceId(RIVER_CROSSING),
    applied: travelOutcome.applied,
    status: travelOutcome.status,
    rejection: travelOutcome.applied ? null : { code: travelOutcome.code, message: travelOutcome.message },
    events: travelOutcome.events.map((event) => ({ eventId: String(event.id), type: event.type, monthIndex: event.monthIndex, payload: eventPayload(event) })),
  };
  if (travelOutcome.applied) {
    const months = await advanceUntilIdleAfterActivity(actorId, 12);
    travelRecord.travelMonths = months;
    travelRecord.locationAfter = String(characterById(actorId)!.locationId);
    travelRecord.locationNameAfter = localizeProvinceId(String(characterById(actorId)!.locationId));
    travelRecord.monthAfter = state.clock.monthIndex;
    travelRecord.revisionAfter = state.revision;
    travelRecord.arrived = String(characterById(actorId)!.locationId) === RIVER_CROSSING;
    travelRecord.arrivalEvents = tracker.events
      .filter((event) => event.monthIndex >= travelStartMonth && event.monthIndex <= state.clock.monthIndex
        && event.type === 'activity_completed'
        && (event as { participants?: { id?: string }[] }).participants?.some((participant) => participant.id === actorId))
      .map((event) => ({ eventId: String(event.id), type: event.type, monthIndex: event.monthIndex, payload: eventPayload(event) }))
      .slice(-6);
  } else {
    record.notExercised.push(`travel not exercised in generation ${generationNumber}: ${travelOutcome.code ?? travelOutcome.status}`);
  }
  record.actions.travel = travelRecord;
  record.midCheckpoints.push(checkpoint(`generation-${generationNumber}-after-travel`));

  // 8. Round trip checkpoint (early generation, while portable export is under 8 MiB).
  if (options.roundTrip && generationNumber === 1 && state.clock.monthIndex < 100) {
    const roundTrip = await roundTripCheckpoint(actorId, `g${generationNumber}`);
    record.actions.saveReloadExportImport = roundTrip;
    if (!roundTrip.ok) record.notExercised.push(`save/load/export/import round trip failed: ${roundTrip.error ?? 'unknown'}`);
    await progress(`generation ${generationNumber} round trip ok=${roundTrip.ok} ${roundTrip.error ?? ''}`);
  }

  // 9. Advance time until the controlled character ages and dies, observing succession.
  const dyingMonthLimit = options.stopAfterMonth !== null
    ? Math.min(options.stopAfterMonth, state.clock.monthIndex + (options.mode === 'short' ? 500 : 1300))
    : state.clock.monthIndex + (options.mode === 'short' ? 500 : 1300);
  let deathEvent: M5ArchiveEvent | null = tracker.events.find((event) => event.type === 'character_died'
    && String(eventPayload(event).characterId ?? '') === actorId) ?? null;
  let successionEvent: M5ArchiveEvent | null = tracker.events.find((event) => event.type === 'controlled_character_changed'
    && String(eventPayload(event).previousCharacterId ?? '') === actorId) ?? null;
  let deathMonth = deathEvent === null ? -1 : deathEvent.monthIndex;
  let monthsToDeath = 0;
  let lastProgressMonth = state.clock.monthIndex;
  while (deathEvent === null && actorAlive(actorId) && state.clock.monthIndex < dyingMonthLimit) {
    const result = advanceOneMonth();
    monthsToDeath += 1;
    const died = result.events.find((event) => event.type === 'character_died'
      && String(eventPayload(event).characterId ?? '') === actorId);
    if (died !== undefined) {
      deathMonth = state.clock.monthIndex;
      deathEvent = died;
    }
    const changed = result.events.find((event) => event.type === 'controlled_character_changed'
      && String(eventPayload(event).previousCharacterId ?? '') === actorId);
    if (changed !== undefined) {
      successionEvent = changed;
    }
    if (deathMonth >= 0 && (successionEvent !== null || state.politics.controlledCharacterId !== actorId)) break;
    if (state.politics.controlledCharacterId !== actorId) break;
    if (result.status === 'interrupted' && result.pauseReason === 'CONTROLLED_CHARACTER_DIED') {
      // The controlled character died in this month.
      if (deathEvent === null) {
        deathEvent = result.events.find((event) => event.type === 'character_died') ?? null;
        deathMonth = state.clock.monthIndex;
      }
      const changedInResult = result.events.find((event) => event.type === 'controlled_character_changed');
      if (changedInResult !== undefined) successionEvent = changedInResult;
      break;
    }
    if (result.events.some((event) => event.type === 'character_died' && eventPayload(event).characterId === actorId)) break;
    if (state.clock.monthIndex % 25 === 0 && state.clock.monthIndex !== lastProgressMonth) {
      lastProgressMonth = state.clock.monthIndex;
      await progress(`generation ${generationNumber} month=${state.clock.monthIndex} revision=${state.revision} actorAge=${state.clock.monthIndex - characterById(actorId)!.birthMonthIndex} monthsToDeath=${monthsToDeath} msTotal=${Math.round(totalTickMs)}`);
    }
    if (options.stopAfterMonth !== null && state.clock.monthIndex >= options.stopAfterMonth) break;
  }
  if (deathEvent !== null && monthsToDeath === 0) monthsToDeath = Math.max(0, deathMonth - startMonth);
  if (deathEvent !== null) {
    const payload = eventPayload(deathEvent);
    const character = characterById(actorId)!;
    record.death = {
      monthIndex: deathMonth,
      eventId: String(deathEvent.id),
      eventType: deathEvent.type,
      deathCause: character.deathCause,
      deathMonthIndex: character.deathMonthIndex,
      birthMonthIndex: character.birthMonthIndex,
      ageMonths: deathMonth - character.birthMonthIndex,
      ageYears: Math.round(((deathMonth - character.birthMonthIndex) / 12) * 100) / 100,
      payload,
      monthsFromGenerationStart: monthsToDeath,
      lastPauseReason,
    };
  } else {
    record.death = {
      monthIndex: state.clock.monthIndex,
      exercised: false,
      reason: options.stopAfterMonth !== null
        ? `stopped after month ${options.stopAfterMonth} before natural death`
        : `actor still living at month ${state.clock.monthIndex}`,
      birthMonthIndex: characterById(actorId)?.birthMonthIndex ?? null,
      ageMonths: state.clock.monthIndex - (characterById(actorId)?.birthMonthIndex ?? state.clock.monthIndex),
    };
    record.notExercised.push(`death/succession not reached in generation ${generationNumber} within ${options.mode === 'short' ? 500 : 1300} months`);
  }
  if (successionEvent !== null) {
    const payload = eventPayload(successionEvent);
    const nextId = state.politics.controlledCharacterId === null ? null : String(state.politics.controlledCharacterId);
    const next = nextId === null ? undefined : characterById(nextId);
    record.succession = {
      eventId: String(successionEvent.id),
      monthIndex: successionEvent.monthIndex,
      payload,
      previousCharacterId: String(payload.previousCharacterId ?? actorId),
      previousCharacterName: characterName(String(payload.previousCharacterId ?? actorId)),
      nextCharacterId: nextId,
      nextCharacterName: nextId === null ? null : characterName(nextId),
      nextCharacterTemplateId: next === undefined ? null : String(next.templateId),
      nextCharacterBirthMonthIndex: next === undefined ? null : next.birthMonthIndex,
      nextCharacterAgeMonthsAtSuccession: next === undefined || nextId === null ? null : successionEvent.monthIndex - next.birthMonthIndex,
      reason: payload.reason ?? null,
      heirRuleApplied: 'frozen M2 succession ranking via selectPoliticsSuccessionHeir (descendant tier 0; biological child created with real create_birth)',
    };
  } else {
    record.succession = {
      exercised: false,
      controlledAfter: state.politics.controlledCharacterId === null ? null : String(state.politics.controlledCharacterId),
      reason: 'no controlled_character_changed event emitted',
    };
  }

  // Clan leadership changes during this generation.
  const leadership = eventsInMonths(startMonth, state.clock.monthIndex, 'clan_leader_changed')
    .map(clanLeadershipEventRecord);
  record.clanLeadershipChanges = leadership;

  // Contracts outcomes in this generation.
  for (const contractRecord of contractRecords) {
    const contractId = typeof contractRecord.contractId === 'string' ? contractRecord.contractId : null;
    if (contractId === null) continue;
    const lifecycle = tracker.events
      .filter((event) => ['contract_created', 'contract_accepted', 'contract_completed', 'contract_failed', 'contract_cancelled', 'contract_settled'].includes(event.type)
        && (eventPayload(event).contractId === contractId
          || (event as { participants?: { kind?: string; id?: string }[] }).participants?.some((participant) => participant.kind === 'contract' && participant.id === contractId)))
      .map((event) => ({ eventId: String(event.id), type: event.type, monthIndex: event.monthIndex, payload: eventPayload(event) }));
    contractRecord.lifecycle = lifecycle;
  }

  // Relationship / mentor / student changes across the generation.
  const playerEnd = characterSnapshot(actorId);
  record.end = {
    monthIndex: state.clock.monthIndex,
    revision: state.revision,
    eventSequence: state.eventSequence,
    stateHash: hashM5WorldState(state),
    deathMonthIndex: characterById(actorId)?.deathMonthIndex ?? null,
    deathCause: characterById(actorId)?.deathCause ?? null,
    ageMonthsAtEnd: state.clock.monthIndex - characterById(actorId)!.birthMonthIndex,
    relationshipsAfter: relationshipsOf(actorId),
    mentorStudentAfter: mentorAndStudentOf(actorId),
    playerSnapshotAtEnd: playerEnd,
    livingCount: state.characters.filter((character) => character.status === 'living').length,
    totalCharacterRecords: state.characters.length,
    clanSnapshot: clanSnapshot(),
  };
  record.clanSnapshot = clanSnapshot();
  record.checkpoints.push(checkpoint(`generation-${generationNumber}-end`));

  // Full history validation at generation end.
  const validation = validateArchiveAtCheckpoint();
  record.actions.archiveValidation = validation;
  if (!validation.ok) record.notExercised.push(`archive validation failed at generation end: ${validation.error ?? 'unknown'}`);

  // Generation not-exercised notes.
  if (generationNumber === 1 && options.professionId !== null) {
    record.notExercised.push(`profession acquisition/progression: generation 1 controlled character was created with selected starting profession ${options.professionId} (M5-AC-10); no M5 command or UI assigns or changes a profession after creation (content-only metadata)`);
  } else {
    record.notExercised.push(`profession selection/acquisition: generation ${generationNumber} controlled character is an heir born in-world with professionId null (frozen contract: newborn professionId null); no M5 command or UI assigns or changes a profession after creation`);
  }
  record.notExercised.push(generationNumber === 1 && genesisOfferRecord !== null
    ? 'recurring NPC-originated contract offers remain out of scope: generation 1 accepted the single real fresh-world genesis NPC contract without staging; its additional completed contract still uses the real create_contract command with issuer attribution staged to a living NPC because the public command surface only acts as the controlled character'
    : 'NPC-issued contract via a public command: recurring NPC offers are out of scope; issuer attribution was staged on the real create_contract contracts and contract_created events after the real create_contract command because the public command surface only acts as the controlled character');
  if (record.actions.saveReloadExportImport === undefined) {
    record.notExercised.push('save/reload/reopen and export/import round trip not run in this generation (run once at generation 1 early checkpoint)');
  }
  record.midCheckpoints.push(checkpoint(`generation-${generationNumber}-succession`));
  await progress(`generation ${generationNumber} done actor=${actorId} deathMonth=${record.death?.monthIndex ?? 'none'} nextControlled=${state.politics.controlledCharacterId}`);

  // Record the number of ticks that happened this generation in the result.
  record.actions.tickStats = { totalMonthsAdvanced, totalTickMs: Math.round(totalTickMs), elapsedMs: Date.now() - startedAt };
  return record;
}

async function main(): Promise<void> {
  await mkdir(options.outDir, { recursive: true });
  await mkdir(options.progressDir, { recursive: true });
  const startedAtIso = new Date().toISOString();
  await progress(`campaign start seed=${seed} worldId=${worldId} mode=${options.mode} generations=${options.maxGenerations}`);
  const contentSummary = {
    namedNpcs: state.characters.filter((character) => character.status === 'living').length,
    clans: state.politics.clans.length,
    settlements: REGISTRY.m3Map().settlements.length,
    bloodlines: M5.bloodlines().length,
    techniques: M5.techniques().length,
    professions: M5.professions().length,
  };
  const initialControlled = controlledId();
  const initialSnapshot = characterSnapshot(initialControlled);
  const generations: GenerationRecord[] = [];
  const sandboxRecord: Record<string, unknown> = {
    standardValue: 10_000,
    initial: structuredClone(state.sandbox),
  };
  if (options.mode === 'short') {
    const shortOutcome = sendCommand('set_sandbox_settings', {
      actingCharacterId: initialControlled,
      lifespanScaleBp: M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP,
    }, 'short-sandbox');
    sandboxRecord.shortValue = M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP;
    sandboxRecord.applied = shortOutcome.applied;
    sandboxRecord.status = shortOutcome.status;
    sandboxRecord.rejection = shortOutcome.applied ? null : { code: shortOutcome.code, message: shortOutcome.message };
    sandboxRecord.after = structuredClone(state.sandbox);
    sandboxRecord.events = shortOutcome.events.map((event) => ({ eventId: String(event.id), type: event.type, monthIndex: event.monthIndex, payload: eventPayload(event) }));
    sandboxRecord.approvalSource = 'DECISIONS.md D25 sandbox settings contract + M5-11 DATA_SCHEMA.md M5 sandbox contract (lifespanScaleBp 1000..10000, default 10000; standard rules not modified)';
  }
  const startCheckpoint = checkpoint('campaign-start');

  let generationNumber = 1;
  while (generationNumber <= options.maxGenerations) {
    const actor = state.politics.controlledCharacterId;
    if (actor === null) {
      await progress(`controlled character is null at generation ${generationNumber}; observer fallback stops campaign`);
      break;
    }
    const genRecord = await playGeneration(generationNumber, String(actor));
    generations.push(genRecord);
    if (genRecord.death?.exercised === false && options.stopAfterMonth === null) break;
    if (state.politics.controlledCharacterId === null) break;
    if (genRecord.death?.exercised === false) break;
    generationNumber += 1;
  }

  const finalStateProblems = checkM5WorldInvariants(state);
  const finalValidation = validateArchiveAtCheckpoint();
  const allClanLeadership = eventsInMonths(0, state.clock.monthIndex, 'clan_leader_changed').map(clanLeadershipEventRecord);
  const controlledChain = [initialControlled, ...generations
    .map((generation) => generation.succession?.nextCharacterId)
    .filter((value): value is string => typeof value === 'string' && value.length > 0)];
  const successionRecords = generations
    .map((generation) => generation.succession)
    .filter((value) => value !== null && typeof value === 'object' && value.exercised !== false);
  const allContractEvents = tracker.events
    .filter((event) => ['contract_completed', 'contract_failed', 'contract_cancelled', 'contract_settled'].includes(event.type))
    .map((event) => ({ eventId: String(event.id), type: event.type, monthIndex: event.monthIndex, payload: eventPayload(event) }));
  const deaths = tracker.events
    .filter((event) => event.type === 'character_died')
    .map((event) => ({ eventId: String(event.id), monthIndex: event.monthIndex, payload: eventPayload(event) }));
  const finalState = {
    monthIndex: state.clock.monthIndex,
    revision: state.revision,
    eventSequence: state.eventSequence,
    stateHash: hashM5WorldState(state),
    controlledCharacterId: state.politics.controlledCharacterId === null ? null : String(state.politics.controlledCharacterId),
    controlledCharacterName: characterName(state.politics.controlledCharacterId === null ? null : String(state.politics.controlledCharacterId)),
    livingCount: state.characters.filter((character) => character.status === 'living').length,
    totalCharacterRecords: state.characters.length,
    sandbox: structuredClone(state.sandbox),
    clans: clanSnapshot(),
    finalStateProblems,
    finalValidation,
    archiveEventCount: tracker.events.length,
    archiveBytes: Buffer.byteLength(JSON.stringify(tracker.events), 'utf8'),
  };
  const campaign = {
    kind: 'm5-three-generation-campaign',
    seed,
    worldId,
    mode: options.mode,
    startingProfessionId: options.professionId,
    sandboxRecord,
    harness: {
      script: 'artifacts/m5-playtest-2026-12-16/campaign-harness.mts',
      engine: 'real M5 engine createM5World/executeM5Command/advanceM5Month + M5RunArchiveTracker (same primitives as tools/m5-long-run-report.ts)',
      note: 'Generation 1 controlled character is created with the optional starting profession selection (M5-AC-10, same createM5World/create command contract as the normal M5 entry) and accepts the single fresh-world NPC genesis contract without staging. Heirs are created with the real create_birth command because the M5 UI has no birth control. Additional contracts (and generation 2/3 contracts, recurring NPC offers being out of scope) stage the issuer attribution to a living NPC after a real create_contract command because public commands only act as the controlled character. Round-trip checkpoint uses real M5EngineService + openM5SaveStore over fake-indexeddb.',
    },
    dateHst: '2026-12-16',
    startedAt: startedAtIso,
    finishedAt: new Date().toISOString(),
    contentSummary,
    startCheckpoint,
    initialControlled: { characterId: initialControlled, ...initialSnapshot },
    generations,
    controlledChain,
    successionRecords,
    distinctHistory: {
      lifespans: generations.map((generation) => ({
        generation: generation.generation,
        characterId: generation.player.characterId,
        name: generation.player.name,
        birthMonthIndex: generation.player.birthMonthIndex,
        deathMonthIndex: generation.death?.monthIndex ?? null,
        ageMonthsAtDeath: generation.death?.ageMonths ?? null,
        deathCause: generation.death?.deathCause ?? null,
        exercise: generation.death?.exercised === false ? 'not exercised' : 'passed',
      })),
      keyEventCounts: Object.fromEntries([...new Set(tracker.events.map((event) => event.type))].sort().map((type) => [
        type,
        tracker.events.filter((event) => event.type === type).length,
      ])),
      deathCount: deaths.length,
      deathsByCause: Object.fromEntries([...new Set(deaths.map((death) => String(death.payload.cause ?? 'unknown')))].map((cause) => [
        cause,
        deaths.filter((death) => String(death.payload.cause ?? 'unknown') === cause).length,
      ])),
      allDeaths: deaths,
      clanLeadershipChangeCount: allClanLeadership.length,
      clanLeadershipChanges: allClanLeadership,
      contractTerminalEvents: allContractEvents,
      relationshipsEdges: {
        finalCount: state.relationships.length,
        finalEdges: state.relationships.map((edge) => ({
          fromId: String(edge.fromId), toId: String(edge.toId),
          trust: edge.trust, affection: edge.affection, fear: edge.fear, obligation: edge.obligation, rivalry: edge.rivalry,
        })),
      },
      mentorLinksCount: state.mentorLinks.length,
      completedTeachingsCount: state.completedTeachings.length,
      finalClans: clanSnapshot(),
      checkpoints: [
        startCheckpoint,
        ...generations.flatMap((generation) => [
          ...generation.checkpoints,
          ...(generation.midCheckpoints ?? []),
        ]),
      ],
    },
    finalState,
    unverified: [
      `Generation 1 controlled character selected starting profession ${options.professionId ?? 'null (default)'} at fresh creation (M5-AC-10); later-generation heirs have professionId null because newborn professionId is null by frozen contract and no acquisition/progression command exists. Bloodline inheritance at birth was not exercised unless recorded in the birth event.`,
      'Contract acceptance uses a staged NPC issuer attribution because the public command surface only acts as the controlled character and frozen acceptContract rejects self-issuance.',
      'Standard-lifespan campaigns advance real months through the real engine; browser UI rendering of late-generation states is captured separately (see docs/M5_PLAYTEST.md) and the portable export 8 MiB limit applies at late checkpoints.',
      'No autonomous NPC births, village founding, diplomacy or mods are part of M5 scope.',
    ],
    runtime: {
      totalMonthsAdvanced,
      totalTickMs: Math.round(totalTickMs),
      wallMs: Date.now() - startedAt,
    },
  };
  const jsonPath = join(options.outDir, `campaign-${seed}.json`);
  const mdPath = join(options.outDir, `campaign-${seed}.md`);
  await writeFile(jsonPath, `${JSON.stringify(campaign, null, 2)}\n`, 'utf8');
  await writeFile(mdPath, renderMarkdown(campaign), 'utf8');
  await progress(`campaign done seed=${seed} months=${totalMonthsAdvanced} revisions=${state.revision} living=${finalState.livingCount} successions=${successionRecords.length} clanLeadershipChanges=${allClanLeadership.length} wallMs=${Date.now() - startedAt}`);
}

function renderMarkdown(campaign: Record<string, any>): string {
  const lines: string[] = [];
  lines.push(`# M5 三代战役记录 — 种子 \`${campaign.seed}\``);
  lines.push('');
  lines.push(`- worldId：\`${campaign.worldId}\``);
  lines.push(`- 模式：${campaign.mode === 'short' ? '缩短测试场景（lifespanScaleBp=2500，仅沙盒设置）' : '标准寿命规则（lifespanScaleBp=10000）'}`);
  lines.push(`- 日期：${campaign.dateHst} HST`);
  lines.push(`- 执行：\`artifacts/m5-playtest-2026-12-16/campaign-harness.mts\`（真实 M5 engine + archive tracker；详见同目录 campaign JSON 的 harness 字段）`);
  lines.push(`- 起始职业选择：${campaign.startingProfessionId ?? '无（默认 null）'}（仅通过真实 createM5World 的起始职业选项，M5-AC-10；标准规则未改变）`);
  lines.push(`- 内容清单：${JSON.stringify(campaign.contentSummary)}`);
  lines.push(`- 最终状态：month ${campaign.finalState.monthIndex}，revision ${campaign.finalState.revision}，hash \`${campaign.finalState.stateHash}\`，在世 ${campaign.finalState.livingCount}，完整历史事件 ${campaign.finalState.archiveEventCount}，历史字节 ${campaign.finalState.archiveBytes}`);
  lines.push(`- 引擎真实时间：推进 ${campaign.runtime.totalMonthsAdvanced} 月，tick 合计 ${campaign.runtime.totalTickMs} ms，总墙钟 ${campaign.runtime.wallMs} ms`);
  if (campaign.mode === 'short') {
    lines.push('');
    lines.push('## 沙盒设置（与标准配置的差异）');
    lines.push('');
    lines.push(`- 设置名：\`lifespanScaleBp\``);
    lines.push(`- 标准值：${campaign.sandboxRecord.standardValue}`);
    lines.push(`- 缩短值：${campaign.sandboxRecord.shortValue}`);
    lines.push(`- 批准来源：${campaign.sandboxRecord.approvalSource}`);
    lines.push(`- 标准寿命规则未修改；变更通过真实 \`set_sandbox_settings\` 命令并产生 \`sandbox_settings_changed\` 事件`);
    lines.push(`- 命令结果：${JSON.stringify(campaign.sandboxRecord.applied)} / events: ${campaign.sandboxRecord.events?.map((event: any) => event.type).join(', ')}`);
  }
  lines.push('');
  lines.push('## 代际链');
  lines.push('');
  lines.push(`受控角色链：${campaign.controlledChain.map((id: string, index: number) => `第${index + 1}代 ${id}（${index < campaign.generations.length ? campaign.generations[index]?.player?.name ?? '' : characterNameFallback(campaign, id)}）`).join(' → ')}`);
  lines.push('');
  for (const generation of campaign.generations as any[]) {
    lines.push(`## 第 ${generation.generation} 代 — ${generation.player.name}（${generation.player.characterId}）`);
    lines.push('');
    lines.push(`- 出生月：${generation.player.birthMonthIndex}；起始检查点：month ${generation.start.monthIndex}，revision ${generation.start.revision}，hash \`${generation.start.stateHash}\``);
    const snapshot = generation.start.snapshot;
    lines.push(`- 起始职业/血脉：${snapshot.professionName ?? '无（null）'} / ${snapshot.bloodlineName ?? '无（null）'}；技能：${JSON.stringify(snapshot.skills)}`);
    lines.push(`- 起始位置：${snapshot.locationName}（${snapshot.locationId}）；家族：${snapshot.clanNames.join('、') || '无'}；家族首领：${snapshot.clanLeaderOf.join('、') || '无'}；办公室：${snapshot.officeIds.join('、') || '无'}`);
    if (generation.actions.train !== undefined) {
      lines.push(`- 训练：${JSON.stringify({ applied: generation.actions.train.applied, skill: generation.actions.train.skillId, rejection: generation.actions.train.rejection, monthAfter: generation.actions.train.monthAfter, revisionAfter: generation.actions.train.revisionAfter })}`);
      lines.push(`- 训练后技能：${JSON.stringify(generation.actions.train.skillsAfter ?? generation.actions.train.skillsBefore)}`);
    }
    if (generation.actions.createBirth !== undefined) {
      lines.push(`- 继承人生成（create_birth）：${JSON.stringify({ applied: generation.actions.createBirth.applied, heirId: generation.actions.createBirth.heirId, heirName: generation.actions.createBirth.heirName, templateId: generation.actions.createBirth.templateId, rejection: generation.actions.createBirth.rejection })}`);
    }
    if (generation.actions.teach !== undefined) {
      const teach = generation.actions.teach;
      lines.push(`- 教学（start_teaching，玩家为教师）：${JSON.stringify({ applied: teach.applied, learnerId: teach.learnerId, learnerName: teach.learnerName, skillId: teach.skillId, teachingMonths: teach.teachingMonths, completed: teach.completed, rejection: teach.rejection })}`);
      lines.push(`- 教学后导师/学生链接：${JSON.stringify(teach.mentorStudentAfterTeaching?.mentorLinks ?? null)}；完成教学：${JSON.stringify(teach.completedTeachings ?? null)}`);
      lines.push(`- 教学后关系：${JSON.stringify(teach.relationshipsAfterTeaching ?? null)}`);
    }
    if (generation.actions.avoidConflict !== undefined) {
      lines.push(`- 避免冲突（avoid_conflict）：${JSON.stringify({ applied: generation.actions.avoidConflict.applied, opponent: generation.actions.avoidConflict.opponentName, rejection: generation.actions.avoidConflict.rejection })}`);
    }
    if (generation.actions.combat !== undefined) {
      const combat = generation.actions.combat;
      lines.push(`- 战斗（start_combat，切磋）：${JSON.stringify({ applied: combat.applied, mode: combat.mode, opponent: combat.opponentName, waitMonths: combat.waitMonths, resolution: combat.resolution?.payload ?? null, rejection: combat.rejection })}`);
      lines.push(`- 战斗伤势事件：${JSON.stringify(combat.injuryEvents ?? [])}`);
      lines.push(`- 战斗前后健康：before=${JSON.stringify(combat.healthBefore ?? null)} after=${JSON.stringify(combat.healthAfter ?? null)}`);
    }
    for (const contract of (generation.actions.contracts ?? []) as any[]) {
      lines.push(`- 合约 ${contract.label}：contractId=${contract.contractId ?? '无'}，目标=${contract.targetProvinceName}，创建 applied=${contract.create?.applied}，接受 applied=${contract.accept?.applied}（${contract.accept?.status ?? ''} ${contract.accept?.rejection ? JSON.stringify(contract.accept.rejection) : ''}），stagedIssuer=${JSON.stringify(contract.stagedIssuer ?? null)}`);
      lines.push(`  - 生命周期事件：${(contract.lifecycle ?? []).map((event: any) => `${event.monthIndex}:${event.type}`).join(', ')}`);
      const terminal = (contract.lifecycle ?? []).filter((event: any) => ['contract_completed', 'contract_failed', 'contract_cancelled', 'contract_settled'].includes(event.type));
      if (terminal.length > 0) lines.push(`  - 终态/结算：${JSON.stringify(terminal.map((event: any) => ({ type: event.type, monthIndex: event.monthIndex, payload: event.payload })))}`);
    }
    if (generation.actions.travel !== undefined) {
      lines.push(`- 旅行（start_free_travel）：${JSON.stringify({ applied: generation.actions.travel.applied, destination: generation.actions.travel.destinationProvinceId, arrived: generation.actions.travel.arrived, travelMonths: generation.actions.travel.travelMonths, locationAfter: generation.actions.travel.locationAfter, rejection: generation.actions.travel.rejection })}`);
    }
    if (generation.death !== null) {
      lines.push(`- 死亡：${JSON.stringify(generation.death)}`);
    }
    lines.push(`- 继承：${JSON.stringify(generation.succession)}`);
    lines.push(`- 家族领导权变更（本代）：${JSON.stringify(generation.clanLeadershipChanges)}`);
    lines.push(`- 档案校验：${JSON.stringify(generation.actions.archiveValidation ?? null)}`);
    if (generation.actions.saveReloadExportImport !== undefined) {
      lines.push(`- 保存/刷新/重开与导出/导入/重开往返：${JSON.stringify(generation.actions.saveReloadExportImport)}`);
    }
    lines.push(`- 检查点：${JSON.stringify(generation.checkpoints)}`);
    lines.push(`- 未覆盖项：${JSON.stringify(generation.notExercised)}`);
    lines.push('');
  }
  lines.push('## 不同历史（本种子）');
  lines.push('');
  lines.push(`- 寿命：${JSON.stringify(campaign.distinctHistory.lifespans)}`);
  lines.push(`- 死亡总数：${campaign.distinctHistory.deathCount}；死因分布：${JSON.stringify(campaign.distinctHistory.deathsByCause)}`);
  lines.push(`- 家族领导权变更次数：${campaign.distinctHistory.clanLeadershipChangeCount}`);
  lines.push(`- 家族领导权变更：${JSON.stringify(campaign.distinctHistory.clanLeadershipChanges)}`);
  lines.push(`- 合约终态事件（全部，含 NPC）：${campaign.distinctHistory.contractTerminalEvents.length}`);
  lines.push(`- 关系边总数：${campaign.distinctHistory.relationshipsEdges.finalCount}；导师链接：${campaign.distinctHistory.mentorLinksCount}；完成教学：${campaign.distinctHistory.completedTeachingsCount}`);
  lines.push(`- 最终家族：${JSON.stringify(campaign.distinctHistory.finalClans)}`);
  lines.push('');
  lines.push('## 未验证/未覆盖');
  lines.push('');
  for (const item of campaign.unverified as string[]) lines.push(`- ${item}`);
  lines.push('');
  return lines.join('\n');
}

function characterNameFallback(campaign: Record<string, any>, id: string): string {
  for (const generation of campaign.generations as any[]) {
    if (generation.player.characterId === id) return generation.player.name;
    if (generation.succession?.nextCharacterId === id) return generation.succession.nextCharacterName ?? id;
  }
  return id;
}

main().catch(async (error) => {
  await progress(`campaign FAILED seed=${seed}: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  process.exitCode = 1;
});
