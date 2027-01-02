import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { canonicalJson, hashCanonical } from '../../src/simulation/core/hash';
import { hashM9WorldState } from '../../src/simulation/core/m9State';
import { openM9SaveStore } from '../../src/persistence/m9Store';
import { M9EngineService } from '../../src/workers/m9EngineService';
import { UiM9EngineService } from '../../src/workers/uiM9EngineService';
import type { UiEngineResult } from '../../src/workers/uiEngineTransport';
import type { UiReadPreflightDto } from '../../src/workers/uiReadQueries';
import type {
  UiCatalogEntry,
  UiCatalogRegisterInput,
  UiCatalogStore,
} from '../../src/persistence/uiCatalog';
import type { WorldLockPort } from '../../src/persistence/worldLock';
import { DOMAIN_KINDS } from '../../src/ui/domains';
import { INTENT_CAPABILITY_TABLE, type UiIntent } from '../../src/ui/intents';
import {
  buildM9IntentCommand,
  createM9UiPort,
  uiM9IntentCommandId,
  type M9AdapterClientPort,
  type M9UiPort,
} from '../../src/ui/adapters/m9';
import { m9OutcomeLabel } from '../../src/ui/adapters/m9Domains';

const NOW = () => 7_000;
const SEED = 'm11-a2-m9-intents';

class MemoryCatalog implements UiCatalogStore {
  readonly entries = new Map<string, UiCatalogEntry>();
  async list(): Promise<readonly UiCatalogEntry[]> {
    return [...this.entries.values()];
  }
  async register(input: UiCatalogRegisterInput): Promise<UiCatalogEntry> {
    const entry: UiCatalogEntry = {
      key: `${input.engine}/${input.worldId}/${input.branchId}`,
      engine: input.engine,
      worldId: input.worldId,
      branchId: input.branchId,
      label: input.label,
      lastOpenedAt: input.lastOpenedAt,
      lastSavedAt: input.lastSavedAt,
      uiFormat: 1,
    };
    this.entries.set(entry.key, entry);
    return entry;
  }
  async remove(key: string): Promise<void> {
    this.entries.delete(key);
  }
  close(): void {
    // no-op
  }
}

const ownedLock: WorldLockPort = {
  async acquire() {
    return 'owned';
  },
  release(): void {
    // no-op
  },
};

interface Harness {
  readonly ui: UiM9EngineService;
  readonly service: M9EngineService;
  readonly store: ReturnType<typeof openM9SaveStore>;
  readonly client: M9AdapterClientPort;
  readonly port: M9UiPort;
  readonly counts: {
    create: number;
    command: number;
    preflight: number;
    query: number;
    read: number;
    advanceCommands: unknown[];
  };
  close: () => void;
}

function makeClient(ui: UiM9EngineService, counts: Harness['counts']): M9AdapterClientPort {
  let seq = 0;
  const run = async <T>(fn: () => Promise<unknown>): Promise<UiEngineResult<T>> => {
    try {
      return { ok: true, value: await fn() as T };
    } catch (error) {
      const candidate = error as { code?: unknown; message?: unknown };
      return {
        ok: false,
        code: typeof candidate.code === 'string' ? candidate.code : 'ENGINE_ERROR',
        message: typeof candidate.message === 'string' ? candidate.message : String(error),
        dataStatus: 'unchanged',
      };
    }
  };
  return {
    createWorld(request) {
      counts.create += 1;
      return run(() => ui.handle({ type: 'create', ...request }));
    },
    load(worldId, branchId) {
      return run(() => ui.handle({ type: 'load', worldId, branchId }));
    },
    save() {
      return run(() => ui.handle({ type: 'save' }));
    },
    advance(command, onProgress) {
      counts.advanceCommands.push(command);
      return run(() => ui.handle({ type: 'advance', command }, onProgress as never));
    },
    cancel(commandId) {
      return run(() => ui.handle({ type: 'cancel', commandId }));
    },
    command(command) {
      counts.command += 1;
      return run(() => ui.handle({ type: 'command', command }));
    },
    query(query) {
      counts.query += 1;
      return run(() => ui.handle({ type: 'query', query }));
    },
    exportPortable(worldId, branchId) {
      return run(() => ui.handle({ type: 'export', worldId, branchId }));
    },
    importPortable(base64) {
      return run(() => ui.handle({ type: 'importPortable', base64 }));
    },
    createSnapshot(input) {
      return run(() => ui.handle({ type: 'createSnapshot', ...input }));
    },
    listSnapshots(input) {
      return run(() => ui.handle({ type: 'listSnapshots', ...input }));
    },
    deleteSnapshot(input) {
      return run(() => ui.handle({ type: 'deleteSnapshot', ...input }));
    },
    restoreSnapshot(input) {
      return run(() => ui.handle({ type: 'restoreSnapshot', ...input }));
    },
    createBranch(input) {
      return run(() => ui.handle({ type: 'createBranch', ...input }));
    },
    listBranches(worldId) {
      return run(() => ui.handle({ type: 'listBranches', worldId }));
    },
    renameBranch(input) {
      return run(() => ui.handle({ type: 'renameBranch', ...input }));
    },
    deleteBranch(input) {
      return run(() => ui.handle({ type: 'deleteBranch', ...input }));
    },
    validateMod(base64) {
      return run(() => ui.handle({ type: 'validateMod', base64 }));
    },
    installMod(base64, fileName) {
      return run(() => ui.handle({
        type: 'installMod',
        base64,
        ...(fileName === undefined ? {} : { fileName }),
      }));
    },
    listMods() {
      return run(() => ui.handle({ type: 'listMods' }));
    },
    removeMod(modId) {
      return run(() => ui.handle({ type: 'removeMod', modId }));
    },
    setModEnabled(modId, enabled) {
      return run(() => ui.handle({ type: 'setModEnabled', modId, enabled }));
    },
    exportMod(modId) {
      return run(() => ui.handle({ type: 'exportMod', modId }));
    },
    listScenarios() {
      return run(() => ui.handle({ type: 'listScenarios' }));
    },
    async read(kind, scope, payload, context) {
      counts.read += 1;
      const requestId = `intents-${++seq}`;
      const response = await ui.handleUiRead({
        protocol: 'ui.read.v1',
        requestId,
        scope,
        kind,
        ...(kind === 'dashboard' || kind === 'world' ? {} : { payload }),
      });
      if (!response.ok) {
        return { ok: false, code: response.error.code, message: response.error.message, dataStatus: 'unchanged' };
      }
      if (response.revision < context.revision) {
        return { ok: false, code: 'STALE', message: 'old revision', dataStatus: 'unchanged' };
      }
      return {
        ok: true,
        value: {
          requestId,
          kind: response.kind,
          scope: response.scope,
          revision: response.revision,
          value: response.value,
        },
      };
    },
    async preflight(command, scope, context) {
      counts.preflight += 1;
      const requestId = `intents-pf-${++seq}`;
      const response = await ui.handleUiRead({
        protocol: 'ui.read.v1',
        requestId,
        scope,
        kind: 'preflight',
        payload: { command },
      });
      if (!response.ok) {
        return { ok: false, code: response.error.code, message: response.error.message, dataStatus: 'unchanged' };
      }
      if (response.revision < context.revision) {
        return { ok: false, code: 'STALE', message: 'old revision', dataStatus: 'unchanged' };
      }
      return { ok: true, value: response.value as UiReadPreflightDto };
    },
    dispose() {
      // in-process client has no worker to terminate
    },
  };
}

function makeHarness(): Harness {
  const store = openM9SaveStore({ indexedDB: new IDBFactory(), now: NOW });
  const service = new M9EngineService({ store, now: NOW });
  const ui = new UiM9EngineService({ service });
  const counts = { create: 0, command: 0, preflight: 0, query: 0, read: 0, advanceCommands: [] as unknown[] };
  const client = makeClient(ui, counts);
  const port = createM9UiPort({ client, catalog: new MemoryCatalog(), worldLock: ownedLock });
  return { ui, service, store, client, port, counts, close: () => store.close() };
}

/** Fake client used only to feed one crafted D61 preflight DTO into the adapter. */
function preflightOnlyPort(preflight: UiReadPreflightDto, revision: number): M9UiPort {
  let served = false;
  const client = {
    async createWorld() {
      served = true;
      return { ok: true as const, value: { worldId: 'world_fake', revision } };
    },
    async load() {
      return { ok: true as const, value: { worldId: 'world_fake', revision } };
    },
    async read(kind: string, scope: { engine: string; worldId: string; branchId: string }) {
      if (kind === 'dashboard') {
        return {
          ok: true as const,
          value: {
            requestId: 'r',
            kind,
            scope,
            revision,
            value: {
              scope,
              revision,
              month: 0,
              controlledCharacterId: 'character_fake',
              controlledCharacter: null,
              controlledActivityLabel: null,
              population: { livingCharacters: 1, totalCharacters: 1, settlementPopulation: 0 },
              recentEvents: [],
              archiveGap: { archiveFloor: 1, legacyUnavailable: 0, complete: true },
            },
          },
        };
      }
      return { ok: false as const, code: 'UNUSED', message: 'unused', dataStatus: 'unchanged' as const };
    },
    async preflight(_command: unknown, scope: { engine: string; worldId: string; branchId: string }) {
      served = true;
      return {
        ok: true as const,
        value: { ...preflight, revision },
        scope,
      };
    },
    async dispose() {
      served = served || false;
    },
  } as unknown as M9AdapterClientPort;
  return createM9UiPort({ client, catalog: new MemoryCatalog(), worldLock: ownedLock });
}

const M9_ONLY_KINDS = INTENT_CAPABILITY_TABLE
  .filter((entry) => (entry.engines as readonly string[]).includes('m9'))
  .map((entry) => entry.kind)
  .sort();

const M6_ONLY_SAMPLES: readonly UiIntent[] = [
  { kind: 'start_free_travel', destinationProvinceId: 'shinobi-m3:province-p1' },
  { kind: 'start_travel', contractId: 'contract_1' },
  { kind: 'start_training', skillId: 'taijutsu' },
  { kind: 'start_teaching', teacherId: 'character_a', learnerId: 'character_b', skillId: 'taijutsu' },
  {
    kind: 'create_contract',
    issuerAccountId: 'account_a',
    objective: { kind: 'reach_province', targetProvinceId: 'shinobi-m3:province-p1' },
    deadlineMonthIndex: 12,
    rewardResourceId: 'shinobi-m5:resource-food',
    rewardQuantity: 1,
  },
  { kind: 'accept_contract', contractId: 'contract_1' },
  { kind: 'cancel_contract', contractId: 'contract_1' },
  {
    kind: 'transfer_resources',
    sourceAccountId: 'account_a',
    destinationAccountId: 'account_b',
    resourceId: 'shinobi-m5:resource-food',
    quantity: 1,
  },
  {
    kind: 'start_combat',
    arenaId: 'shinobi-m4:arena-p1',
    mode: 'sparring',
    objective: { kind: 'defeat' },
    allyIds: ['character_a'],
    opponentIds: ['character_b'],
    orders: [{ condition: { kind: 'always' }, actionId: 'guard', techniqueId: null }],
    interruptionPolicy: 'important-events',
  },
  { kind: 'avoid_conflict', opponentCharacterId: 'character_b' },
  { kind: 'attempt_escape', captiveCharacterId: 'character_a' },
  { kind: 'release_captive', captiveCharacterId: 'character_b' },
  {
    kind: 'set_delegation',
    officeId: 'office_1',
    delegateId: 'character_b',
    permissions: ['account.spend'],
    expiresMonthIndex: null,
  },
  { kind: 'revoke_delegation', delegationId: 'delegation_1' },
  {
    kind: 'found_village',
    parentSettlementId: 'settlement_1',
    provinceId: 'shinobi-m3:province-p1',
    governorCharacterId: 'character_a',
  },
  { kind: 'found_institution', settlementId: 'settlement_1', blueprintId: 'blueprint_1' },
  { kind: 'start_research', institutionId: 'institution_1', knowledgeId: 'knowledge_1' },
  { kind: 'declare_war', targetNationId: 'nation_1' },
  { kind: 'propose_peace', warId: 'war_1' },
  { kind: 'set_focus', characterId: 'character_b' },
  { kind: 'set_sandbox_settings', lifespanScaleBp: 9_000 },
];

const M9_INTENT_SAMPLES: Readonly<Record<string, UiIntent>> = {
  explore_ruin: { kind: 'explore_ruin', ruinId: 'ruin_1', approach: 'cautious' },
  confront_creature: { kind: 'confront_creature', creatureId: 'creature_1', approach: 'drive_off' },
  offer_pact: {
    kind: 'offer_pact',
    pactKind: 'beast_bond',
    patronRef: { kind: 'creature', id: 'creature_1' },
    settlementId: 'settlement_1',
  },
  break_pact: { kind: 'break_pact', pactId: 'pact_1' },
  transfer_artifact: { kind: 'transfer_artifact', artifactId: 'artifact_1', recipientCharacterId: 'character_b' },
  enter_realm: { kind: 'enter_realm', realmId: 'realm_1' },
  leave_realm: { kind: 'leave_realm', realmId: 'realm_1' },
  select_start_character: { kind: 'select_start_character', characterId: 'character_b' },
  create_birth: {
    kind: 'create_birth',
    templateId: 'shinobi-m1:character-ren',
    locationId: 'shinobi-m1:location-river-crossing',
    biologicalParentIds: ['character_a'],
    socialParentIds: [],
  },
};

describe('M9 adapter intents, preflight mapping and domains (A04/A05/D49/D61)', () => {
  it('covers every M9-carrying intent in the capability table with a native command builder', () => {
    const scope = { engine: 'm9' as const, worldId: 'world_a', branchId: 'main' };
    expect(M9_ONLY_KINDS).toEqual(Object.keys(M9_INTENT_SAMPLES).sort());
    for (const kind of M9_ONLY_KINDS) {
      const sample = M9_INTENT_SAMPLES[kind]!;
      const built = buildM9IntentCommand(sample, scope, 'character_a', 4);
      expect(built.ok, kind).toBe(true);
      if (!built.ok) continue;
      expect(built.command.commandId).toBe(uiM9IntentCommandId(scope, 4, sample));
      if (kind === 'select_start_character') {
        // Frozen M8 selection command: flat, actorId 'player', no expectedRevision.
        expect(built.command.actorId).toBe('player');
        expect('expectedRevision' in built.command).toBe(false);
      } else {
        expect(built.command.actorId).toBe('character_a');
        expect((built.command as { expectedRevision: number }).expectedRevision).toBe(4);
      }
    }
    // M6-only intents are rejected by the M9 builder before any worker call.
    for (const sample of M6_ONLY_SAMPLES) {
      const rejected = buildM9IntentCommand(sample, scope, 'character_a', 0);
      expect(rejected.ok, sample.kind).toBe(false);
      if (!rejected.ok) expect(rejected.code).toBe('UNSUPPORTED_INTENT');
    }
    // Malformed payloads and a missing actor fail closed.
    const badApproach = buildM9IntentCommand(
      { kind: 'explore_ruin', ruinId: 'ruin_1', approach: 'reckless' as never },
      scope, 'character_a', 0,
    );
    expect(badApproach.ok).toBe(false);
    if (!badApproach.ok) expect(badApproach.code).toBe('INVALID_REQUEST');
    const noActor = buildM9IntentCommand(M9_INTENT_SAMPLES.explore_ruin!, scope, null, 0);
    expect(noActor.ok).toBe(false);
    if (!noActor.ok) expect(noActor.code).toBe('NO_ACTOR');
    // select_start_character needs no controlled actor (it chooses one).
    const selectNoActor = buildM9IntentCommand(M9_INTENT_SAMPLES.select_start_character!, scope, null, 0);
    expect(selectNoActor.ok).toBe(true);
  });

  it('A04: out-of-capability intents make zero worker calls (property over M6-only kinds)', { timeout: 120_000 }, async () => {
    const h = makeHarness();
    const created = await h.port.createWorld({ engine: 'm9', name: '意图测试', seed: SEED, professionId: null });
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error(created.message);
    const scope = created.value.scope;

    await fc.assert(fc.asyncProperty(fc.constantFrom(...M6_ONLY_SAMPLES), async (sample) => {
      const executed = await h.port.execute(scope, sample);
      expect(executed.ok).toBe(false);
      if (!executed.ok) {
        expect(executed.code).toBe('UNSUPPORTED_INTENT');
        expect(executed.dataStatus).toBe('unchanged');
      }
      const preflighted = await h.port.preflight(scope, sample);
      expect(preflighted.ok).toBe(false);
      if (!preflighted.ok) expect(preflighted.code).toBe('UNSUPPORTED_INTENT');
    }), { numRuns: 12 });
    expect(h.counts.command).toBe(0);
    expect(h.counts.preflight).toBe(0);
    await h.port.dispose();
    h.close();
  });

  it('executes M9 intents end to end and maps rejection/preflight results (D61)', { timeout: 180_000 }, async () => {
    const h = makeHarness();
    const created = await h.port.createWorld({ engine: 'm9', name: '执行测试', seed: SEED, professionId: null });
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error(created.message);
    const scope = created.value.scope;
    const initialActor = created.value.dashboard.controlledCharacterId;
    expect(initialActor).not.toBeNull();

    // Preflight of a valid developer birth is allowed with no odds/caution.
    const birth: UiIntent = {
      kind: 'create_birth',
      templateId: 'shinobi-m1:character-ren',
      locationId: 'shinobi-m1:location-river-crossing',
      biologicalParentIds: [initialActor!],
      socialParentIds: [],
    };
    const birthPreflight = await h.port.preflight(scope, birth);
    expect(birthPreflight.ok).toBe(true);
    if (birthPreflight.ok) {
      expect(birthPreflight.value.allowed).toBe(true);
      expect(birthPreflight.value.reason).toBeNull();
      expect(birthPreflight.value.caution).toBeNull();
      expect(birthPreflight.value.odds).toEqual({ kind: 'none' });
      expect(birthPreflight.value.revision).toBe(0);
    }
    // Execute the birth intent: native command built inside the adapter.
    const born = await h.port.execute(scope, birth);
    expect(born.ok).toBe(true);
    if (born.ok) {
      expect(born.value.revision).toBe(1);
      expect(born.value.events.length).toBeGreaterThan(0);
      expect(born.value.events[0]?.title.length).toBeGreaterThan(0);
      expect(born.value.events[0]?.detail.length).toBeGreaterThan(0);
    }

    // Select a different start character (window is open at month 0 of a new world).
    const people = await h.port.readPeople(scope, { page: 0, pageSize: 50 });
    expect(people.ok).toBe(true);
    if (!people.ok) throw new Error(people.message);
    const candidate = people.value.items.find((person) =>
      person.lifeStatus === 'living' && person.characterId !== initialActor);
    expect(candidate).toBeDefined();
    const select: UiIntent = { kind: 'select_start_character', characterId: candidate!.characterId };
    const selected = await h.port.execute(scope, select);
    expect(selected.ok).toBe(true);
    if (selected.ok) {
      expect(selected.value.dashboard.controlledCharacterId).toBe(candidate!.characterId);
    }

    // Rejected preflight: unknown ruin → rejected + zh reason + no odds/caution.
    const rejected = await h.port.preflight(scope, { kind: 'explore_ruin', ruinId: 'ruin_missing', approach: 'cautious' });
    expect(rejected.ok).toBe(true);
    if (rejected.ok) {
      expect(rejected.value.allowed).toBe(false);
      expect(rejected.value.reason).not.toBeNull();
      expect((rejected.value.reason ?? '').length).toBeGreaterThan(0);
      expect(rejected.value.caution).toBeNull();
      expect(rejected.value.odds).toEqual({ kind: 'none' });
    }
    await h.port.dispose();
    h.close();
  });

  it('maps D61 preflight wire values to fixed caution text and outcome labels', { timeout: 60_000 }, async () => {
    const outcomes: UiReadPreflightDto = {
      revision: 0,
      status: 'allowed',
      code: null,
      caution: 'ARTIFACT_HOLDER_CAP',
      odds: {
        kind: 'outcomes',
        outcomes: [
          { outcome: 'loot', chanceBP: 2_500 },
          { outcome: 'lore', chanceBP: 2_500 },
          { outcome: 'open', chanceBP: 2_500 },
          { outcome: 'ward_strike', chanceBP: 2_500 },
        ],
      },
    };
    const port = preflightOnlyPort(outcomes, 0);
    const created = await port.createWorld({ engine: 'm9', name: '预检', seed: 'pf', professionId: null });
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error(created.message);
    const result = await port.preflight(created.value.scope, M9_INTENT_SAMPLES.explore_ruin!);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.allowed).toBe(true);
      expect(result.value.caution).toBe('满持有者：只有掷出遗物时才会因持有名额上限被拒绝；其余结果不受影响。');
      expect(result.value.odds).toEqual({
        kind: 'outcomes',
        outcomes: [
          { outcome: 'loot', label: '获得遗物', chanceBP: 2_500 },
          { outcome: 'lore', label: '发现传说', chanceBP: 2_500 },
          { outcome: 'open', label: '破解封印', chanceBP: 2_500 },
          { outcome: 'ward_strike', label: '护盾反噬', chanceBP: 2_500 },
        ],
      });
    }
    await port.dispose();

    const realmPort = preflightOnlyPort({
      revision: 0,
      status: 'allowed',
      code: null,
      caution: null,
      odds: {
        kind: 'outcomes',
        outcomes: [
          { outcome: 'realm_trapped', chanceBP: 800 },
          { outcome: 'realm_trial_passed', chanceBP: 4_100 },
        ],
      },
    }, 0);
    const realmCreated = await realmPort.createWorld({ engine: 'm9', name: '灵域', seed: 'pf2', professionId: null });
    if (!realmCreated.ok) throw new Error(realmCreated.message);
    const realm = await realmPort.preflight(realmCreated.value.scope, M9_INTENT_SAMPLES.enter_realm!);
    expect(realm.ok).toBe(true);
    if (realm.ok && realm.value.odds.kind === 'outcomes') {
      expect(realm.value.odds.outcomes.map((entry) => entry.label)).toEqual(['受困', '通过试炼']);
    }
    await realmPort.dispose();

    const chancePort = preflightOnlyPort({
      revision: 0, status: 'allowed', code: null, caution: null, odds: { kind: 'chance', chanceBP: 3_333 },
    }, 0);
    const c = await chancePort.createWorld({ engine: 'm9', name: '概率', seed: 'pf3', professionId: null });
    if (!c.ok) throw new Error(c.message);
    const chance = await chancePort.preflight(c.value.scope, M9_INTENT_SAMPLES.confront_creature!);
    expect(chance.ok && chance.value.odds).toEqual({ kind: 'chance', chanceBP: 3_333 });
    await chancePort.dispose();

    expect(m9OutcomeLabel('loot')).toBe('获得遗物');
    expect(m9OutcomeLabel('realm_trapped')).toBe('受困');
    expect(m9OutcomeLabel('realm_trial_passed')).toBe('通过试炼');
    expect(m9OutcomeLabel('unknown_id')).toBe('未知结果');
  });

  it('advances with important-events and forwards progress (G2/G3)', { timeout: 120_000 }, async () => {
    const h = makeHarness();
    const created = await h.port.createWorld({ engine: 'm9', name: '推进', seed: SEED, professionId: null });
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error(created.message);
    const progress: { readonly completed: number; readonly total: number }[] = [];
    const result = await h.port.advance(created.value.scope, 2, (entry) => {
      progress.push({ completed: entry.completed, total: entry.total });
    });
    expect(result.ok).toBe(true);
    expect(h.counts.advanceCommands).toHaveLength(1);
    const command = h.counts.advanceCommands[0] as {
      payload: { months: number; interruptionPolicy: string };
      actorId: string;
    };
    expect(command.payload).toEqual({ months: 2, interruptionPolicy: 'important-events' });
    expect(command.actorId).toBe(created.value.dashboard.controlledCharacterId);
    expect(progress.length).toBeGreaterThanOrEqual(1);
    expect(progress.at(-1)).toEqual({ completed: 2, total: 2 });
    if (result.ok) expect(result.value.dashboard.month).toBe(2);
    await h.port.dispose();
    h.close();
  });

  it('rejects historical start + scenario together (D49) with zero worker calls', { timeout: 60_000 }, async () => {
    const h = makeHarness();
    const created = await h.port.createWorld({
      engine: 'm9',
      name: '互斥',
      seed: 'exclusive',
      professionId: null,
      historicalStartMonths: 60,
      scenarioId: 'shinobi-m9:scenario-standard',
    } as never);
    expect(created.ok).toBe(false);
    if (!created.ok) {
      expect(created.code).toBe('INVALID_REQUEST');
      expect(created.dataStatus).toBe('unchanged');
    }
    expect(h.counts.create).toBe(0);
    const badMonths = await h.port.createWorld({
      engine: 'm9', name: '坏月数', seed: 'exclusive-2', professionId: null, historicalStartMonths: 7 as never,
    });
    expect(badMonths.ok).toBe(false);
    if (!badMonths.ok) expect(badMonths.code).toBe('INVALID_REQUEST');
    expect(h.counts.create).toBe(0);
    await h.port.dispose();
    h.close();
  });

  it('serves all thirteen domain DTOs with M9 read-only semantics (architect ruling #1176)', { timeout: 180_000 }, async () => {
    const h = makeHarness();
    const created = await h.port.createWorld({ engine: 'm9', name: '领域', seed: SEED, professionId: null });
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error(created.message);
    const scope = created.value.scope;

    for (const kind of DOMAIN_KINDS) {
      const domain = await h.port.readDomain(scope, { kind } as never);
      expect(domain.ok, kind).toBe(true);
      if (domain.ok) expect(domain.value.domain, kind).toBe(kind);
    }

    const combat = await h.port.readDomain(scope, { kind: 'combat' });
    if (!combat.ok) throw new Error(combat.message);
    expect(combat.value.arenaId).toBeNull();
    expect(combat.value.strikeTechniqueId).toBeNull();
    expect(combat.value.allies).toEqual([]);
    expect(combat.value.opponents).toEqual([]);
    expect(combat.value.captives).toEqual([]);
    expect(combat.value.actions.every((entry) => !entry.enabled && entry.reason !== null)).toBe(true);

    const family = await h.port.readDomain(scope, { kind: 'family' });
    if (!family.ok) throw new Error(family.message);
    expect(family.value.delegationOptions.offices).toEqual([]);
    expect(family.value.delegationOptions.delegates).toEqual([]);
    expect(family.value.delegations.every((entry) => entry.canRevoke === false)).toBe(true);
    expect(Array.isArray(family.value.succession)).toBe(true);
    expect(family.value.actions.every((entry) => !entry.enabled && entry.reason !== null)).toBe(true);

    const nations = await h.port.readDomain(scope, { kind: 'nations' });
    if (!nations.ok) throw new Error(nations.message);
    expect(nations.value.institutionSites).toEqual([]);
    expect(nations.value.villageSites).toEqual([]);
    expect(nations.value.researchSites).toEqual([]);
    expect(nations.value.warTargets).toEqual([]);
    expect(nations.value.wars.every((war) => war.peace.enabled === false && war.peace.reason !== null)).toBe(true);
    expect(nations.value.actions.every((entry) => !entry.enabled && entry.reason !== null)).toBe(true);

    const mystery = await h.port.readDomain(scope, { kind: 'mystery' });
    if (!mystery.ok) throw new Error(mystery.message);
    expect(mystery.value.ruins.length).toBeGreaterThan(0);
    expect(mystery.value.actions.map((entry) => entry.kind)).toEqual([
      'explore_ruin', 'confront_creature', 'offer_pact', 'break_pact',
      'transfer_artifact', 'enter_realm', 'leave_realm',
    ]);
    for (const entry of mystery.value.actions) {
      if (!entry.enabled) expect((entry.reason ?? '').length).toBeGreaterThan(0);
    }

    const legacy = await h.port.readDomain(scope, { kind: 'legacy' });
    if (!legacy.ok) throw new Error(legacy.message);
    expect(legacy.value.maxBranches).toBe(4);
    expect(legacy.value.maxSnapshotsPerBranch).toBe(4);
    expect(legacy.value.branches.some((branch) => branch.isMain)).toBe(true);
    expect(legacy.value.startWindow.latestMonth).toBe(0);
    expect(Array.isArray(legacy.value.snapshots)).toBe(true);
    expect(legacy.value.legends.page).toBe(0);

    const creation = await h.port.readDomain(null, { kind: 'creation' });
    if (!creation.ok) throw new Error(creation.message);
    expect(creation.value.defaultProfile).toBe('m9');
    expect(creation.value.professions).toHaveLength(4);
    expect(creation.value.historicalStarts.map((entry) => entry.months)).toEqual([0, 60, 120, 180, 240]);
    expect(creation.value.scenarios.some((entry) => entry.ready)).toBe(true);

    const mods = await h.port.readDomain(null, { kind: 'mods' });
    if (!mods.ok) throw new Error(mods.message);
    expect(mods.value.modManagementAllowed).toBe(true);
    expect(mods.value.modManagementReason).toBeNull();
    expect(mods.value.actions.find((entry) => entry.kind === 'mod.install')?.enabled).toBe(true);

    const developer = await h.port.readDomain(scope, { kind: 'developer' });
    if (!developer.ok) throw new Error(developer.message);
    expect(developer.value.lifespan.currentBp).toBeNull();
    expect(developer.value.actions.find((entry) => entry.kind === 'create_birth')?.enabled).toBe(true);
    expect(developer.value.actions.find((entry) => entry.kind === 'set_focus')?.enabled).toBe(false);
    expect(developer.value.actions.find((entry) => entry.kind === 'set_sandbox_settings')?.enabled).toBe(false);
    await h.port.dispose();
    h.close();
  });

  it('property: preflight + domain reads never change state, history or RNG (invariant 2)', { timeout: 180_000 }, async () => {
    const h = makeHarness();
    const created = await h.port.createWorld({ engine: 'm9', name: '只读性质', seed: SEED, professionId: null });
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error(created.message);
    const scope = created.value.scope;
    const before = await h.service.readPresentationSource();
    expect(before.status).toBe('ok');
    if (before.status !== 'ok') throw new Error('expected source');
    const stateHash = hashM9WorldState(before.state);
    const historyChecksum = hashCanonical(before.history);
    const eventBytes = canonicalJson(before.history);
    const commandsBefore = h.counts.command;
    const kinds = DOMAIN_KINDS;
    await fc.assert(fc.asyncProperty(
      fc.array(fc.constantFrom(...kinds), { minLength: 1, maxLength: 6 }),
      fc.constantFrom<UiIntent>(M9_INTENT_SAMPLES.create_birth!, M9_INTENT_SAMPLES.explore_ruin!, M9_INTENT_SAMPLES.enter_realm!),
      async (sequence, intent) => {
        for (const kind of sequence) {
          const domain = await h.port.readDomain(scope, { kind } as never);
          expect(domain.ok, kind).toBe(true);
        }
        const first = await h.port.preflight(scope, intent);
        const second = await h.port.preflight(scope, intent);
        expect(first.ok).toBe(true);
        expect(second.ok).toBe(true);
        if (first.ok && second.ok) {
          expect(second.value).toEqual(first.value);
        }
      },
    ), { numRuns: 6 });
    const after = await h.service.readPresentationSource();
    expect(after.status).toBe('ok');
    if (after.status === 'ok') {
      expect(hashM9WorldState(after.state)).toBe(stateHash);
      expect(hashCanonical(after.history)).toBe(historyChecksum);
      expect(canonicalJson(after.history)).toBe(eventBytes);
    }
    expect(h.counts.command).toBe(commandsBefore);
    await h.port.dispose();
    h.close();
  });

});
