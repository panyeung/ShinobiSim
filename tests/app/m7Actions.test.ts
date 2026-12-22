import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { formatSequenceId } from '../../src/simulation/core/ids';
import { m7CommandSchema } from '../../src/simulation/core/m7Commands';
import type { M7NonAdvanceCommand } from '../../src/workers/m7Protocol';
import { M6_RESOURCE_IDS } from '../../src/simulation/core/m6Types';
import {
  M7_BREAKTHROUGH_PATH_IDS,
  M7_REALM_BLUEPRINT_IDS,
} from '../../src/simulation/core/m7Content';
import {
  listArtifacts,
  listBreakthroughs,
  listCreatures,
  listPacts,
  listRealms,
  listRuins,
} from '../../src/simulation/core/m7Queries';
import type { M7ArchiveEvent, M7WorldState } from '../../src/simulation/core/m7Types';
import { M7_EVENT_TYPES } from '../../src/simulation/core/m7Types';
import { createM7World } from '../../src/simulation/core/m7WorldCreation';
import {
  buildM7AdvanceCommand,
  buildM7BreakPactCommand,
  buildM7ConfrontCreatureCommand,
  buildM7CreateBirthCommand,
  buildM7EnterRealmCommand,
  buildM7ExploreRuinCommand,
  buildM7LeaveRealmCommand,
  buildM7OfferPactCommand,
  buildM7TransferArtifactCommand,
  m7AdvanceAvailability,
  m7BirthTemplateOptions,
  m7BreakPactAvailability,
  m7CharacterInspector,
  m7CommandId,
  m7ConfrontCreatureAvailability,
  m7CreateBirthAvailability,
  m7EnterRealmAvailability,
  m7EventNamingFor,
  m7EventLine,
  m7EventSummary,
  m7EventTypeLabel,
  m7ExploreRuinAvailability,
  m7FetchViewData,
  m7LeaveRealmAvailability,
  m7OfferPactAvailability,
  m7ProvinceOptions,
  m7TransferArtifactAvailability,
  m7WorldActionAvailability,
  type M7ClientPort,
  type M7ViewData,
} from '../../src/app/m7App';
import {
  localizeM7ArtifactName,
  localizeM7EventType,
  localizeM7PactSerialName,
  localizeM7Rejection,
  localizeM7Text,
} from '../../src/app/m7Localization';

const CJK = /[\u3400-\u9fff]/u;

interface ClientBox {
  readonly client: M7ClientPort;
  setState(next: M7WorldState): void;
}

function clientFor(initial: M7WorldState, overrides: Partial<M7ClientPort> = {}): ClientBox {
  let state = initial;
  const client: M7ClientPort = {
    create: async () => state,
    load: async () => state,
    listStored: async () => [],
    migrateStored: async () => state,
    save: async () => ({
      worldId: state.worldId,
      revision: state.revision,
      checksum: '0'.repeat(64),
      savedAtEpochMs: 0,
      checkpointCreated: false,
    }),
    command: async (command) => ({
      status: 'applied',
      commandId: command.commandId,
      revision: state.revision,
      duplicate: false,
      events: [],
    }),
    advance: async (command) => ({
      status: 'applied',
      commandId: command.commandId,
      revision: state.revision,
      duplicate: false,
      events: [],
    }),
    cancel: async () => true,
    query: async (query) => {
      if (query.kind === 'list_ruins') return { kind: 'list_ruins', value: listRuins(state) };
      if (query.kind === 'list_artifacts') return { kind: 'list_artifacts', value: listArtifacts(state) };
      if (query.kind === 'list_creatures') return { kind: 'list_creatures', value: listCreatures(state) };
      if (query.kind === 'list_pacts') return { kind: 'list_pacts', value: listPacts(state) };
      if (query.kind === 'list_realms') return { kind: 'list_realms', value: listRealms(state) };
      return { kind: 'list_breakthroughs', value: listBreakthroughs(state) };
    },
    exportPortable: async () => '',
    importPortable: async () => state,
    ...overrides,
  };
  return {
    client,
    setState(next: M7WorldState) { state = next; },
  };
}

function cloneWorld(state: M7WorldState): M7WorldState {
  return structuredClone(state) as M7WorldState;
}

function controlledId(state: M7WorldState): string {
  const id = state.politics.controlledCharacterId;
  if (id === null) throw new Error('test world has no controlled character');
  return String(id);
}

function otherLivingId(state: M7WorldState, actorId: string): string {
  const other = state.characters.find((character) =>
    String(character.characterId) !== actorId && character.status === 'living');
  if (other === undefined) throw new Error('test world has no second living character');
  return String(other.characterId);
}

async function viewOf(state: M7WorldState): Promise<M7ViewData> {
  return m7FetchViewData(clientFor(state).client, state);
}

function expectReason(reason: string): void {
  expect(reason.trim().length).toBeGreaterThan(0);
  expect(CJK.test(reason), reason).toBe(true);
}

const SEED = 'm7-ui-actions';
const BASE = createM7World({ seed: SEED });

describe('M7 app view data', () => {
  it('fetches the six M7 read-only queries through the worker client', async () => {
    const box = clientFor(BASE);
    const view = await m7FetchViewData(box.client, BASE);
    expect(view.state).toBe(BASE);
    expect(view.ruins).toEqual(listRuins(BASE));
    expect(view.artifacts).toEqual(listArtifacts(BASE));
    expect(view.creatures).toEqual(listCreatures(BASE));
    expect(view.pacts).toEqual(listPacts(BASE));
    expect(view.realms).toEqual(listRealms(BASE));
    expect(view.breakthroughs).toEqual(listBreakthroughs(BASE));
    expect(view.ruins).toHaveLength(4);
    expect(view.artifacts).toHaveLength(4);
    expect(view.creatures).toHaveLength(4);
    expect(view.pacts).toHaveLength(0);
    expect(view.realms).toHaveLength(4);
    expect(view.breakthroughs.records).toHaveLength(0);
  });
});

describe('M7 action availability', () => {
  it('mirrors explore_ruin preconditions with zh-CN reasons', async () => {
    const actorId = controlledId(BASE);
    const draft = cloneWorld(BASE);
    const ruin = draft.supernatural.ruins[0]!;
    const actor = draft.characters.find((character) => String(character.characterId) === actorId)!;
    actor.locationId = ruin.provinceId;
    draft.supernatural.realms.forEach((realm) => { realm.visitorCharacterId = null; });
    const view = await viewOf(draft);

    expect(m7ExploreRuinAvailability(view, ruin.ruinId, 'cautious').enabled).toBe(true);
    expect(m7ExploreRuinAvailability(view, ruin.ruinId, 'bold').enabled).toBe(true);
    expect(m7ExploreRuinAvailability(view, ruin.ruinId, 'cautious').reason).toBe('');

    const far = cloneWorld(draft);
    far.characters.find((character) => String(character.characterId) === actorId)!.locationId = 'shinobi-m3:province-p8';
    if (String(ruin.provinceId) === 'shinobi-m3:province-p8') {
      far.characters.find((character) => String(character.characterId) === actorId)!.locationId = 'shinobi-m1:location-river-crossing';
    }
    const farView = await viewOf(far);
    const notThere = m7ExploreRuinAvailability(farView, ruin.ruinId, 'cautious');
    expect(notThere.enabled).toBe(false);
    expect(notThere.reason).toBe(localizeM7Text('m7.reason.notAtRuinProvince'));

    const collapsed = cloneWorld(draft);
    collapsed.supernatural.ruins[0]!.status = 'collapsed';
    const collapsedView = await viewOf(collapsed);
    const collapsedResult = m7ExploreRuinAvailability(collapsedView, ruin.ruinId, 'cautious');
    expect(collapsedResult.enabled).toBe(false);
    expect(collapsedResult.reason).toBe(localizeM7Text('m7.reason.ruinCollapsed'));

    const exhausted = cloneWorld(draft);
    exhausted.supernatural.ruins[0]!.explorationCount = 6;
    const exhaustedView = await viewOf(exhausted);
    const exhaustedResult = m7ExploreRuinAvailability(exhaustedView, ruin.ruinId, 'cautious');
    expect(exhaustedResult.enabled).toBe(false);
    expect(exhaustedResult.reason).toBe(localizeM7Text('m7.reason.ruinExplorationLimit'));

    const bound = cloneWorld(draft);
    bound.supernatural.realms[0]!.visitorCharacterId = actorId as never;
    const boundView = await viewOf(bound);
    const boundResult = m7ExploreRuinAvailability(boundView, ruin.ruinId, 'cautious');
    expect(boundResult.enabled).toBe(false);
    expect(boundResult.reason).toBe(localizeM7Text('m7.reason.actorRealmBound'));
  });

  it('mirrors confront_creature preconditions with zh-CN reasons', async () => {
    const actorId = controlledId(BASE);
    const draft = cloneWorld(BASE);
    const creature = draft.supernatural.creatures[0]!;
    const actor = draft.characters.find((character) => String(character.characterId) === actorId)!;
    actor.locationId = creature.provinceId;
    draft.supernatural.realms.forEach((realm) => { realm.visitorCharacterId = null; });
    const view = await viewOf(draft);
    expect(m7ConfrontCreatureAvailability(view, creature.creatureId, 'drive_off').enabled).toBe(true);
    expect(m7ConfrontCreatureAvailability(view, creature.creatureId, 'slay').enabled).toBe(true);

    const dead = cloneWorld(draft);
    dead.supernatural.creatures[0]!.status = 'dead';
    const deadResult = m7ConfrontCreatureAvailability(await viewOf(dead), creature.creatureId, 'drive_off');
    expect(deadResult.enabled).toBe(false);
    expect(deadResult.reason).toBe(localizeM7Text('m7.reason.creatureDead'));

    const elsewhere = cloneWorld(draft);
    const otherProvince = creature.provinceId === 'shinobi-m3:province-p8'
      ? 'shinobi-m1:location-hidden-leaf'
      : 'shinobi-m3:province-p8';
    elsewhere.characters.find((character) => String(character.characterId) === actorId)!.locationId = otherProvince;
    const elsewhereResult = m7ConfrontCreatureAvailability(await viewOf(elsewhere), creature.creatureId, 'drive_off');
    expect(elsewhereResult.enabled).toBe(false);
    expect(elsewhereResult.reason).toBe(localizeM7Text('m7.reason.notAtCreatureProvince'));
  });

  it('mirrors transfer_artifact preconditions with zh-CN reasons', async () => {
    const actorId = controlledId(BASE);
    const recipientId = otherLivingId(BASE, actorId);
    const draft = cloneWorld(BASE);
    const artifact = draft.supernatural.artifacts[0]!;
    artifact.holder = { kind: 'character', id: actorId as never };
    draft.supernatural.realms.forEach((realm) => { realm.visitorCharacterId = null; });
    const view = await viewOf(draft);
    expect(m7TransferArtifactAvailability(view, artifact.artifactId, recipientId).enabled).toBe(true);

    const selfGift = m7TransferArtifactAvailability(view, artifact.artifactId, actorId);
    expect(selfGift.enabled).toBe(false);
    expect(selfGift.reason).toBe(localizeM7Text('m7.reason.recipientUnavailable'));

    const notHeld = cloneWorld(draft);
    notHeld.supernatural.artifacts[0]!.holder = { kind: 'ruin', id: draft.supernatural.ruins[0]!.ruinId as never };
    const notHeldResult = m7TransferArtifactAvailability(await viewOf(notHeld), artifact.artifactId, recipientId);
    expect(notHeldResult.enabled).toBe(false);
    expect(notHeldResult.reason).toBe(localizeM7Text('m7.reason.artifactNotHeld'));

    const capped = cloneWorld(draft);
    for (const index of [1, 2, 3]) {
      capped.supernatural.artifacts[index]!.holder = { kind: 'character', id: recipientId as never };
    }
    const cappedResult = m7TransferArtifactAvailability(await viewOf(capped), artifact.artifactId, recipientId);
    expect(cappedResult.enabled).toBe(false);
    expect(cappedResult.reason).toBe(localizeM7Text('m7.reason.artifactHolderCap'));
  });

  it('mirrors offer_pact and break_pact preconditions with zh-CN reasons', async () => {
    const actorId = controlledId(BASE);
    const otherId = otherLivingId(BASE, actorId);
    const draft = cloneWorld(BASE);
    const ruin = draft.supernatural.ruins[0]!;
    const realm = draft.supernatural.realms[0]!;
    const creature = draft.supernatural.creatures[0]!;
    const s1 = draft.economy.settlements[0]!;
    const settlementId = String(s1.settlementId);
    const office = draft.politics.offices.find((entry) => String(entry.settlementId) === settlementId)!;
    office.holderId = actorId as never;
    const actor = draft.characters.find((character) => String(character.characterId) === actorId)!;
    actor.locationId = s1.provinceId;
    actor.activeActivityId = null;
    draft.contracts = draft.contracts.filter((contract) =>
      !(contract.status === 'accepted' && String(contract.recipientCharacterId) === actorId));
    draft.supernatural.realms.forEach((entry) => { entry.visitorCharacterId = null; });
    draft.supernatural.pacts = [];
    ruin.wardBroken = true;
    realm.status = 'open';
    realm.gateRuinId = ruin.ruinId;
    ruin.provinceId = s1.provinceId;
    creature.provinceId = s1.provinceId;
    creature.goals = [{
      goalId: 'goal_seek_pact_000001' as never,
      kind: 'seek_pact',
      targetRef: null,
      startedMonthIndex: 0,
      expiresMonthIndex: null,
    }];
    const view = await viewOf(draft);

    expect(m7OfferPactAvailability(view, 'spirit_covenant', { kind: 'ruin', id: ruin.ruinId }, settlementId).enabled).toBe(true);
    expect(m7OfferPactAvailability(view, 'forbidden_bargain', { kind: 'realm', id: realm.realmId }, settlementId).enabled).toBe(true);
    expect(m7OfferPactAvailability(view, 'beast_bond', { kind: 'creature', id: creature.creatureId }, settlementId).enabled).toBe(true);

    const mismatch = m7OfferPactAvailability(view, 'beast_bond', { kind: 'ruin', id: ruin.ruinId }, settlementId);
    expect(mismatch.enabled).toBe(false);
    expect(mismatch.reason).toBe(localizeM7Text('m7.reason.pactKindMismatch'));

    const noAuthority = m7OfferPactAvailability(view, 'spirit_covenant', { kind: 'ruin', id: ruin.ruinId }, 'shinobi-m6:settlement-v1');
    expect(noAuthority.enabled).toBe(false);
    expect(noAuthority.reason).toBe(localizeM7Text('m7.reason.noDebitAuthority'));

    const withOwnPact = cloneWorld(draft);
    withOwnPact.supernatural.pacts = [{
      pactId: formatSequenceId('pact', 1) as never,
      kind: 'spirit_covenant',
      patronRef: { kind: 'ruin', id: ruin.ruinId as never },
      partnerCharacterId: actorId as never,
      settlementId: settlementId as never,
      titheResourceId: 'materials',
      titheAmount: 2,
      startedMonthIndex: 0,
      termMonths: 12,
      breachCount: 0,
      trigger: 'player',
    }];
    const withOwnView = await viewOf(withOwnPact);
    const partnerLimit = m7OfferPactAvailability(withOwnView, 'beast_bond', { kind: 'creature', id: creature.creatureId }, settlementId);
    expect(partnerLimit.enabled).toBe(false);
    expect(partnerLimit.reason).toBe(localizeM7Text('m7.reason.pactPartnerLimit'));

    const saturated = cloneWorld(draft);
    saturated.supernatural.pacts = [1, 2].map((serial) => ({
      pactId: formatSequenceId('pact', serial) as never,
      kind: 'spirit_covenant' as const,
      patronRef: { kind: 'ruin' as const, id: ruin.ruinId as never },
      partnerCharacterId: otherId as never,
      settlementId: settlementId as never,
      titheResourceId: 'materials' as const,
      titheAmount: 2,
      startedMonthIndex: 0,
      termMonths: 12,
      breachCount: 0,
      trigger: 'npc' as const,
    }));
    const saturatedView = await viewOf(saturated);
    const patronLimit = m7OfferPactAvailability(saturatedView, 'spirit_covenant', { kind: 'ruin', id: ruin.ruinId }, settlementId);
    expect(patronLimit.enabled).toBe(false);
    expect(patronLimit.reason).toBe(localizeM7Text('m7.reason.pactPatronLimit'));

    const breakable = cloneWorld(withOwnPact);
    const breakableView = await viewOf(breakable);
    expect(m7BreakPactAvailability(breakableView, formatSequenceId('pact', 1)).enabled).toBe(true);
    const notPartner = m7BreakPactAvailability(view, formatSequenceId('pact', 1));
    expect(notPartner.enabled).toBe(false);
    expect(notPartner.reason).toBe(localizeM7Text('m7.reason.pactNotFound'));
  });

  it('mirrors enter_realm and leave_realm preconditions with zh-CN reasons', async () => {
    const actorId = controlledId(BASE);
    const otherId = otherLivingId(BASE, actorId);
    const draft = cloneWorld(BASE);
    const realm = draft.supernatural.realms[0]!;
    const gate = draft.supernatural.ruins.find((ruin) => ruin.ruinId === realm.gateRuinId)!;
    const s1 = draft.economy.settlements[0]!;
    const settlementId = String(s1.settlementId);
    const office = draft.politics.offices.find((entry) => String(entry.settlementId) === settlementId)!;
    office.holderId = actorId as never;
    const actor = draft.characters.find((character) => String(character.characterId) === actorId)!;
    actor.locationId = s1.provinceId;
    actor.activeActivityId = null;
    draft.contracts = draft.contracts.filter((contract) =>
      !(contract.status === 'accepted' && String(contract.recipientCharacterId) === actorId));
    draft.supernatural.pacts = [];
    draft.supernatural.realms.forEach((entry) => { entry.visitorCharacterId = null; entry.trapMonths = 0; });
    gate.provinceId = s1.provinceId;
    realm.status = 'open';
    const materialsResourceId = M6_RESOURCE_IDS[1];
    const account = draft.economy.accounts.find((entry) =>
      entry.kind === 'settlement' && String(entry.settlementId) === settlementId && entry.resourceId === materialsResourceId);
    if (account !== undefined && account.balance < 4) account.balance = 10;
    const view = await viewOf(draft);

    expect(m7EnterRealmAvailability(view, realm.realmId).enabled).toBe(true);

    const seeded = cloneWorld(draft);
    seeded.supernatural.realms[0]!.status = 'sealed';
    const sealed = m7EnterRealmAvailability(await viewOf(seeded), realm.realmId);
    expect(sealed.enabled).toBe(false);
    expect(sealed.reason).toBe(localizeM7Text('m7.reason.realmSealed'));

    const occupied = cloneWorld(draft);
    occupied.supernatural.realms[1]!.visitorCharacterId = otherId as never;
    const occupiedResult = m7EnterRealmAvailability(await viewOf(occupied), realm.realmId);
    expect(occupiedResult.enabled).toBe(false);
    expect(occupiedResult.reason).toBe(localizeM7Text('m7.reason.realmOccupied'));

    const away = cloneWorld(draft);
    away.characters.find((character) => String(character.characterId) === actorId)!.locationId = 'shinobi-m3:province-p8';
    if (String(s1.provinceId) === 'shinobi-m3:province-p8') {
      away.characters.find((character) => String(character.characterId) === actorId)!.locationId = 'shinobi-m1:location-river-crossing';
    }
    const awayResult = m7EnterRealmAvailability(await viewOf(away), realm.realmId);
    expect(awayResult.enabled).toBe(false);
    expect(awayResult.reason).toBe(localizeM7Text('m7.reason.notAtGateProvince'));

    const visiting = cloneWorld(draft);
    visiting.supernatural.realms[0]!.visitorCharacterId = actorId as never;
    visiting.supernatural.realms[0]!.trapMonths = 0;
    const visitingView = await viewOf(visiting);
    expect(m7LeaveRealmAvailability(visitingView, realm.realmId).enabled).toBe(true);
    const trapped = cloneWorld(visiting);
    trapped.supernatural.realms[0]!.trapMonths = 1;
    const trappedResult = m7LeaveRealmAvailability(await viewOf(trapped), realm.realmId);
    expect(trappedResult.enabled).toBe(false);
    expect(trappedResult.reason).toBe(localizeM7Text('m7.reason.realmTrapped'));
    const notVisitor = m7LeaveRealmAvailability(view, realm.realmId);
    expect(notVisitor.enabled).toBe(false);
    expect(notVisitor.reason).toBe(localizeM7Text('m7.reason.notRealmVisitor'));
  });

  it('gates advance and world actions on busy/advancing/refreshing/no-actor flags', async () => {
    const view = await viewOf(BASE);
    expect(m7AdvanceAvailability(view).enabled).toBe(true);
    expect(m7WorldActionAvailability(view).enabled).toBe(true);
    expect(m7AdvanceAvailability(view, { busy: false, advancing: true, refreshing: false }).reason)
      .toBe(localizeM7Text('m7.reason.busyAdvancing'));
    expect(m7WorldActionAvailability(view, { busy: true, advancing: false, refreshing: false }).reason)
      .toBe(localizeM7Text('m7.reason.busy'));
    expect(m7WorldActionAvailability(null).reason).toBe(localizeM7Text('m7.reason.noWorld'));
    expect(m7AdvanceAvailability(null).reason).toBe(localizeM7Text('m7.reason.noActor'));
  });

  it('mirrors create_birth availability with no-actor/busy reasons and template/location checks', async () => {
    const template = m7BirthTemplateOptions()[0]!;
    const locationId = template.locationIds[0]!;
    const view = await viewOf(BASE);
    const enabled = m7CreateBirthAvailability(view, template.templateId, locationId);
    expect(enabled.enabled).toBe(true);
    expect(enabled.reason).toBe('');
    for (const [flags, key] of [
      [{ busy: true, advancing: false, refreshing: false }, 'm7.reason.busy'],
      [{ busy: false, advancing: true, refreshing: false }, 'm7.reason.busyAdvancing'],
      [{ busy: false, advancing: false, refreshing: true }, 'm7.reason.refreshing'],
    ] as const) {
      const result = m7CreateBirthAvailability(view, template.templateId, locationId, flags);
      expect(result.enabled).toBe(false);
      expect(result.reason).toBe(localizeM7Text(key));
    }
    const noActor = cloneWorld(BASE);
    noActor.politics.controlledCharacterId = null;
    const noActorResult = m7CreateBirthAvailability(await viewOf(noActor), template.templateId, locationId);
    expect(noActorResult.enabled).toBe(false);
    expect(noActorResult.reason).toBe(localizeM7Text('m7.reason.noActor'));
    const missingTemplate = m7CreateBirthAvailability(view, 'not-a-template', locationId);
    expect(missingTemplate.enabled).toBe(false);
    expectReason(missingTemplate.reason);
    const missingLocation = m7CreateBirthAvailability(view, template.templateId, 'not-a-location');
    expect(missingLocation.enabled).toBe(false);
    expectReason(missingLocation.reason);
  });

  it('rejects arbitrary unknown ids with zh-CN reasons (fast-check)', async () => {
    const view = await viewOf(BASE);
    const raw = fc.oneof(
      fc.stringMatching(/^[A-Za-z0-9:_-]{1,40}$/),
      fc.constantFrom('toString', '__proto__', 'constructor'),
    );
    fc.assert(
      fc.property(raw, (id) => {
        if ((view.ruins as readonly { ruinId: string }[]).some((ruin) => ruin.ruinId === id)) return;
        if ((view.creatures as readonly { creatureId: string }[]).some((creature) => creature.creatureId === id)) return;
        if ((view.realms as readonly { realmId: string }[]).some((realm) => realm.realmId === id)) return;
        const reasons = [
          m7ExploreRuinAvailability(view, id, 'cautious'),
          m7ConfrontCreatureAvailability(view, id, 'slay'),
          m7TransferArtifactAvailability(view, id, id),
          m7LeaveRealmAvailability(view, id),
          m7EnterRealmAvailability(view, id),
          m7BreakPactAvailability(view, id),
          m7CreateBirthAvailability(view, id, id),
        ];
        for (const result of reasons) {
          expect(result.enabled).toBe(false);
          expectReason(result.reason);
          expect(result.reason).not.toContain(id);
        }
      }),
      { numRuns: 60 },
    );
  });
});

describe('M7 command builders', () => {
  it('builds strict, actor-bound commands for the seven M7 commands, create_birth and advance', () => {
    const actorId = controlledId(BASE);
    const ruin = BASE.supernatural.ruins[0]!;
    const creature = BASE.supernatural.creatures[0]!;
    const realm = BASE.supernatural.realms[0]!;
    const artifact = BASE.supernatural.artifacts[0]!;
    const recipientId = otherLivingId(BASE, actorId);
    const pactId = formatSequenceId('pact', 1);
    const template = m7BirthTemplateOptions()[0]!;
    const locationId = template.locationIds[0]!;
    const base = { expectedRevision: BASE.revision, actorId };
    const commands: Array<[string, M7NonAdvanceCommand | ReturnType<typeof buildM7AdvanceCommand>]> = [
      ['explore_ruin', buildM7ExploreRuinCommand({ ...base, commandId: m7CommandId(BASE.worldId, BASE.revision, 'explore_ruin', 1), ruinId: ruin.ruinId, approach: 'bold' })],
      ['confront_creature', buildM7ConfrontCreatureCommand({ ...base, commandId: m7CommandId(BASE.worldId, BASE.revision, 'confront_creature', 2), creatureId: creature.creatureId, approach: 'drive_off' })],
      ['offer_pact', buildM7OfferPactCommand({ ...base, commandId: m7CommandId(BASE.worldId, BASE.revision, 'offer_pact', 3), kind: 'spirit_covenant', patronRef: { kind: 'ruin', id: ruin.ruinId }, settlementId: 'shinobi-m3:settlement-s1' })],
      ['break_pact', buildM7BreakPactCommand({ ...base, commandId: m7CommandId(BASE.worldId, BASE.revision, 'break_pact', 4), pactId })],
      ['transfer_artifact', buildM7TransferArtifactCommand({ ...base, commandId: m7CommandId(BASE.worldId, BASE.revision, 'transfer_artifact', 5), artifactId: artifact.artifactId, recipientCharacterId: recipientId })],
      ['enter_realm', buildM7EnterRealmCommand({ ...base, commandId: m7CommandId(BASE.worldId, BASE.revision, 'enter_realm', 6), realmId: realm.realmId })],
      ['leave_realm', buildM7LeaveRealmCommand({ ...base, commandId: m7CommandId(BASE.worldId, BASE.revision, 'leave_realm', 7), realmId: realm.realmId })],
      ['advance', buildM7AdvanceCommand({ ...base, commandId: m7CommandId(BASE.worldId, BASE.revision, 'advance', 8), months: 1 })],
      ['create_birth', buildM7CreateBirthCommand({ ...base, commandId: m7CommandId(BASE.worldId, BASE.revision, 'create_birth', 9), templateId: template.templateId, locationId })],
    ];
    for (const [kind, command] of commands) {
      const parsed = m7CommandSchema.parse(command);
      expect(parsed.kind, kind).toBe(kind);
      expect(parsed.actorId, kind).toBe(actorId);
      if ('actingCharacterId' in parsed.payload) {
        expect(parsed.payload.actingCharacterId, kind).toBe(actorId);
      }
    }
    expect(commands[7]![1]).toMatchObject({ kind: 'advance', payload: { months: 1, interruptionPolicy: 'important-events' } });
    expect(commands[8]![1]).toMatchObject({
      kind: 'create_birth',
      payload: {
        templateId: template.templateId,
        locationId,
        biologicalParentIds: [actorId],
        socialParentIds: [],
      },
    });
    expect(() => m7CommandId('world', 0, 'explore_ruin', 1)).not.toThrow();
    expect(m7CommandId(BASE.worldId, BASE.revision, 'explore_ruin', 1))
      .not.toBe(m7CommandId(BASE.worldId, BASE.revision, 'explore_ruin', 2));
  });

  it('binds buildM7CreateBirthCommand to the actor as sole biological parent and rejects non-strict payloads', () => {
    const actorId = controlledId(BASE);
    const otherId = otherLivingId(BASE, actorId);
    const template = m7BirthTemplateOptions()[0]!;
    const locationId = template.locationIds[0]!;
    const command = buildM7CreateBirthCommand({
      commandId: m7CommandId(BASE.worldId, BASE.revision, 'create_birth', 1),
      actorId,
      expectedRevision: BASE.revision,
      templateId: template.templateId,
      locationId,
    });
    expect(command.kind).toBe('create_birth');
    if (command.kind !== 'create_birth') throw new Error('expected create_birth');
    expect(command.actorId).toBe(actorId);
    expect(command.expectedRevision).toBe(BASE.revision);
    expect(command.payload).toEqual({
      templateId: template.templateId,
      locationId,
      biologicalParentIds: [actorId],
      socialParentIds: [],
    });
    const rebound = buildM7CreateBirthCommand({
      commandId: m7CommandId(BASE.worldId, BASE.revision, 'create_birth', 2),
      actorId: otherId,
      expectedRevision: BASE.revision,
      templateId: template.templateId,
      locationId,
    });
    expect(rebound.actorId).toBe(otherId);
    if (rebound.kind !== 'create_birth') throw new Error('expected create_birth');
    expect(rebound.payload.biologicalParentIds).toEqual([otherId]);
    expect(m7CommandSchema.safeParse({
      ...command,
      payload: { ...command.payload, extra: true },
    }).success).toBe(false);
    expect(m7CommandSchema.safeParse({
      ...command,
      payload: { ...command.payload, actingCharacterId: actorId },
    }).success).toBe(false);
  });
});

describe('M7 event and rejection presentation', () => {
  const actorId = controlledId(BASE);
  const ruin = BASE.supernatural.ruins[0]!;
  const artifact = BASE.supernatural.artifacts[0]!;
  const creature = BASE.supernatural.creatures[0]!;
  const realm = BASE.supernatural.realms[0]!;
  const settlementId = String(BASE.economy.settlements[0]!.settlementId);
  const pactId = formatSequenceId('pact', 1);
  const breakthroughId = formatSequenceId('breakthrough', 1);

  const payloads: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
    ['ruin_discovered', { ruinId: ruin.ruinId, blueprintId: ruin.blueprintId, provinceId: ruin.provinceId }],
    ['ruin_opened', { ruinId: ruin.ruinId, provinceId: ruin.provinceId, explorerCharacterId: actorId }],
    ['ruin_explored', { ruinId: ruin.ruinId, explorerCharacterId: actorId, approach: 'cautious', rollBP: 120, outcome: 'lore', vitalityAfter: 100 }],
    ['ruin_collapsed', { ruinId: ruin.ruinId, provinceId: ruin.provinceId, destroyedArtifactIds: [] }],
    ['artifact_recorded', { artifactId: artifact.artifactId, blueprintId: artifact.blueprintId, origin: 'initial', holderRef: { kind: 'ruin', id: ruin.ruinId }, bandBP: 300, capability: 'sealing' }],
    ['artifact_moved', { artifactId: artifact.artifactId, fromRef: { kind: 'ruin', id: ruin.ruinId }, toRef: { kind: 'character', id: actorId }, reason: 'gifted' }],
    ['artifact_destroyed', { artifactId: artifact.artifactId, reason: 'ruin_collapsed' }],
    ['creature_sighted', { creatureId: creature.creatureId, speciesId: creature.speciesId, provinceId: creature.provinceId }],
    ['creature_goal_changed', { creatureId: creature.creatureId, fromKind: 'wander', toKind: 'guard', reason: 'decided' }],
    ['creature_encounter_resolved', { creatureId: creature.creatureId, characterId: actorId, source: 'confront', approach: 'drive_off', outcome: 'driven_off', vitalityAfter: 100 }],
    ['creature_died', { creatureId: creature.creatureId, killerCharacterId: actorId, approach: 'slay' }],
    ['pact_formed', { pactId, kind: 'spirit_covenant', patronRef: { kind: 'ruin', id: ruin.ruinId }, partnerCharacterId: actorId, settlementId, titheResourceId: 'materials', titheAmount: 2, termMonths: 12, trigger: 'player' }],
    ['pact_tithe_shortfall', { pactId, settlementId, resourceId: 'materials', required: 2, available: 0, breachCount: 1 }],
    ['pact_breached', { pactId, reason: 'tithe_shortfall', breachCount: 1 }],
    ['pact_ended', { pactId, reason: 'fulfilled', endedMonthIndex: 12 }],
    ['realm_gate_opened', { realmId: realm.realmId, gateRuinId: ruin.ruinId, provinceId: ruin.provinceId }],
    ['realm_entered', { realmId: realm.realmId, visitorCharacterId: actorId, settlementId, costMaterials: 4 }],
    ['realm_trial_resolved', { realmId: realm.realmId, visitorCharacterId: actorId, outcome: 'passed', trialPasses: 1, fails: 0 }],
    ['realm_trapped', { realmId: realm.realmId, visitorCharacterId: actorId, trapMonths: 1 }],
    ['realm_exited', { realmId: realm.realmId, visitorCharacterId: actorId, reason: 'player' }],
    ['breakthrough_achieved', { breakthroughId, characterId: actorId, pathId: M7_BREAKTHROUGH_PATH_IDS[0], achievedMonthIndex: 0 }],
    ['breakthrough_weakened', { breakthroughId, characterId: actorId, wearMonths: 60, effectiveTierBP: 0 }],
    ['breakthrough_ended', { breakthroughId, characterId: actorId, reason: 'aged', endedMonthIndex: 120 }],
  ];

  function syntheticEvent(type: string, payload: Record<string, unknown>, sequence: number): M7ArchiveEvent {
    return {
      type,
      payload,
      sequence,
      monthIndex: 0,
    } as unknown as M7ArchiveEvent;
  }

  it('renders all 23 M7 event types in zh-CN without leaking raw ids', () => {
    const naming = m7EventNamingFor(BASE);
    const rawIds = [
      String(ruin.ruinId), String(artifact.artifactId), String(creature.creatureId),
      String(realm.realmId), actorId, settlementId, pactId, breakthroughId, 'shinobi-m7:',
    ];
    expect(payloads).toHaveLength(23);
    for (const [index, [type, payload]] of payloads.entries()) {
      const event = syntheticEvent(type, payload, index + 1);
      const summary = m7EventSummary(event, naming);
      expect(CJK.test(summary), `${type} -> ${summary}`).toBe(true);
      expect(summary, type).toContain(localizeM7EventType(type));
      for (const raw of rawIds) {
        expect(summary, `${type} leaks ${raw}`).not.toContain(raw);
      }
    }
    const upgraded = m7EventSummary(syntheticEvent('world_upgraded', { targetEngineVersion: '0.9.0' }, 1), naming);
    expect(upgraded).toContain(localizeM7Text('event.m7.world_upgraded'));
  });

  it('keeps pre-M7 event summaries zh-CN through the M6 formatter', () => {
    const naming = m7EventNamingFor(BASE);
    const preM7 = BASE.events.find((event) =>
      !(M7_EVENT_TYPES as readonly string[]).includes(event.type) && event.type !== 'world_upgraded');
    expect(preM7).toBeDefined();
    const summary = m7EventSummary(preM7 as unknown as M7ArchiveEvent, naming);
    expect(CJK.test(summary), summary).toBe(true);
  });

  it('localizes M7 rejections for status messages', () => {
    const message = localizeM7Rejection('NOT_AT_RUIN_PROVINCE');
    expect(CJK.test(message)).toBe(true);
    expect(message).toContain('NOT_AT_RUIN_PROVINCE');
  });

  it('formats event lines and province options in zh-CN', () => {
    const naming = m7EventNamingFor(BASE);
    const event = syntheticEvent('ruin_discovered', {
      ruinId: ruin.ruinId,
      blueprintId: ruin.blueprintId,
      provinceId: ruin.provinceId,
    }, 7);
    expect(m7EventTypeLabel(event)).toBe(localizeM7EventType('ruin_discovered'));
    const line = m7EventLine(event, naming);
    expect(CJK.test(line), line).toBe(true);
    expect(line).toContain('#7');
    expect(line).toContain(localizeM7EventType('ruin_discovered'));
    const provinces = m7ProvinceOptions();
    expect(provinces).toHaveLength(8);
    for (const option of provinces) {
      expect(option.label.trim().length).toBeGreaterThan(0);
      expect(CJK.test(option.label), option.label).toBe(true);
      expect(option.label).not.toBe(option.value);
    }
  });

  it('describes a character inspector from the six queries', async () => {
    const actorIdForInspector = controlledId(BASE);
    const fresh = await viewOf(BASE);
    const plain = m7CharacterInspector(fresh, actorIdForInspector);
    expect(plain.isAwakened).toBe(false);
    expect(plain.isRealmVisitor).toBe(false);
    expect(plain.isPactPartner).toBe(false);
    expect(plain.artifactCount).toBe(0);
    expect(CJK.test(plain.artifacts)).toBe(true);

    const staged = cloneWorld(BASE);
    const actor = staged.characters.find((character) => String(character.characterId) === actorIdForInspector)!;
    actor.locationId = staged.supernatural.ruins[0]!.provinceId;
    staged.supernatural.artifacts[0]!.holder = { kind: 'character', id: actorIdForInspector as never };
    staged.supernatural.pacts = [{
      pactId: formatSequenceId('pact', 1) as never,
      kind: 'spirit_covenant',
      patronRef: { kind: 'ruin', id: staged.supernatural.ruins[0]!.ruinId as never },
      partnerCharacterId: actorIdForInspector as never,
      settlementId: String(staged.economy.settlements[0]!.settlementId) as never,
      titheResourceId: 'materials',
      titheAmount: 2,
      startedMonthIndex: 0,
      termMonths: 12,
      breachCount: 0,
      trigger: 'player',
    }];
    staged.supernatural.nextPactSerial = 2;
    staged.supernatural.awakened = [{
      breakthroughId: formatSequenceId('breakthrough', 1) as never,
      characterId: actorIdForInspector as never,
      pathId: M7_BREAKTHROUGH_PATH_IDS[0] as never,
      tier: 1,
      achievedMonthIndex: 0,
      wearMonths: 1,
      status: 'active',
      endedMonthIndex: null,
      endReason: null,
    }];
    staged.supernatural.realms.find((realm) => realm.blueprintId === M7_REALM_BLUEPRINT_IDS[0])!.visitorCharacterId = actorIdForInspector as never;
    const stagedView = await viewOf(staged);
    const inspection = m7CharacterInspector(stagedView, actorIdForInspector);
    expect(inspection.isAwakened).toBe(true);
    expect(inspection.isRealmVisitor).toBe(true);
    expect(inspection.isPactPartner).toBe(true);
    expect(inspection.artifactCount).toBe(1);
    expect(inspection.artifacts).toContain(localizeM7ArtifactName(staged.supernatural.artifacts[0]!.blueprintId));
    expect(inspection.pactPartner).toContain(localizeM7PactSerialName(formatSequenceId('pact', 1)));
    expect(inspection.realmVisitor).toContain('余烬之护');
  });
});
