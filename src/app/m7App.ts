import { M6_RESOURCE_IDS, type M6ArchiveEvent } from '../simulation/core/m6Types';
import type { M7RejectionCode } from '../simulation/core/m7Commands';
import { compareStableIds, deriveStableId } from '../simulation/core/ids';
import { createM7ContentRegistry, m7Content } from '../simulation/core/m7Content';
import { m5Content } from '../simulation/core/m5Content';
import type {
  M7ArtifactQueryRow,
  M7BreakthroughQueryResult,
  M7CreatureQueryRow,
  M7PactQueryRow,
  M7RealmQueryRow,
  M7RuinQueryRow,
} from '../simulation/core/m7Queries';
import {
  M7_ENGINE_VERSION,
  M7_EVENT_TYPES,
  M7_MAX_ACTIVE_PACTS,
  M7_MAX_ACTIVE_PACTS_PER_PATRON_REALM,
  M7_MAX_ACTIVE_PACTS_PER_PATRON_RUIN,
  M7_MAX_ARTIFACTS_PER_CHARACTER,
  M7_MAX_PACTS_PER_CHARACTER,
  M7_MAX_PACTS_PER_CREATURE,
  M7_REALM_ENTRY_COST_MATERIALS,
  type M7WorldState,
} from '../simulation/core/m7Types';
import type { M7AdvanceCommand, M7NonAdvanceCommand } from '../workers/m7Protocol';
import type { M7SaveOutcome, M7WorldListItem } from '../persistence/m7Store';
import { derivePoliticsAuthority } from '../simulation/politics/authority';
import {
  M7_PACT_KINDS,
  type M7PactKind,
  type M7PatronKind,
  type M7SupernaturalRefView,
} from '../simulation/supernatural/types';
import { m7CommandSchema } from '../simulation/core/m7Commands';
import { m6EventSummary } from './m6App';
import {
  localizeM6CharacterTemplateName,
  localizeM6ClanId,
  localizeM6ProvinceId,
  localizeM6SettlementId,
} from './m6Localization';
import {
  localizeM7Approach,
  localizeM7ArtifactMoveReason,
  localizeM7ArtifactName,
  localizeM7ArtifactOrigin,
  localizeM7BreakthroughSerialName,
  localizeM7CapabilityName,
  localizeM7ConfrontApproach,
  localizeM7CreatureName,
  localizeM7EncounterOutcome,
  localizeM7EndReason,
  localizeM7EventType,
  localizeM7ExitReason,
  localizeM7GoalChangeReason,
  localizeM7GoalKind,
  localizeM7PactBreachReason,
  localizeM7PactEndReason,
  localizeM7PactKindName,
  localizeM7PactSerialName,
  localizeM7PathName,
  localizeM7RealmName,
  localizeM7RefKind,
  localizeM7Rejection,
  localizeM7RuinName,
  localizeM7RuinOutcome,
  localizeM7Text,
  localizeM7TitheResource,
  localizeM7Trigger,
  localizeM7TrialOutcome,
  type M7UiTextKey,
} from './m7Localization';

/* ------------------------------------------------------------------------- */
/* Client port and view data                                                 */
/* ------------------------------------------------------------------------- */

/** D59 structural widening: only the fields these helpers read. */
type M7ArchiveEventLike = {
  readonly type: string;
  readonly sequence: number;
  readonly monthIndex: number;
  readonly payload?: unknown;
};

type M7CharacterNameSource = {
  readonly characters: readonly {
    readonly characterId: string;
    readonly templateId: string;
  }[];
};

type M7LabelState = M7CharacterNameSource & {
  readonly supernatural: {
    readonly ruins: readonly { readonly ruinId: string; readonly blueprintId: string }[];
    readonly artifacts: readonly { readonly artifactId: string; readonly blueprintId: string }[];
    readonly creatures: readonly { readonly creatureId: string; readonly speciesId: string }[];
    readonly realms: readonly { readonly realmId: string; readonly blueprintId: string }[];
  };
};

export interface M7ClientPort {
  create(seed: string, professionId?: string | null): Promise<M7WorldState>;
  load(worldId: string): Promise<M7WorldState>;
  listStored(): Promise<M7WorldListItem[]>;
  migrateStored(sourceWorldId: string): Promise<M7WorldState>;
  save(): Promise<M7SaveOutcome>;
  command(command: M7NonAdvanceCommand): Promise<M7CommandResultPort>;
  advance(
    command: M7AdvanceCommand,
    onProgress?: (progress: {
      readonly completedMonths: number;
      readonly totalMonths: number;
      readonly revision: number;
      readonly monthIndex: number;
    }) => void,
  ): Promise<M7AdvanceResultPort>;
  cancel(commandId: string): Promise<boolean>;
  query(query: M7EngineQueryPort): Promise<M7EngineQueryResultPort>;
  exportPortable(worldId: string): Promise<string>;
  importPortable(text: string): Promise<M7WorldState>;
}

/** Structural slices of the worker protocol types kept local to avoid app-wide cycles. */
export type M7CommandResultPort =
  | { readonly status: 'applied'; readonly commandId: string; readonly revision: number; readonly duplicate: false; readonly events: readonly unknown[] }
  | {
    readonly status: 'interrupted';
    readonly commandId: string;
    readonly revision: number;
    readonly duplicate: false;
    readonly events: readonly unknown[];
    readonly pauseReason: 'CONTROLLED_CHARACTER_DIED' | 'FOCUSED_CHARACTER_DIED';
    readonly eventId: string;
  }
  | { readonly status: 'duplicate'; readonly commandId: string; readonly revision: number; readonly duplicate: true }
  | { readonly status: 'rejected'; readonly commandId: string; readonly revision: number; readonly code: M7RejectionCode; readonly message: string };

export type M7AdvanceResultPort =
  | M7CommandResultPort
  | {
    readonly status: 'cancelled';
    readonly commandId: string;
    readonly revision: number;
    readonly monthsCompleted: number;
    readonly monthsRequested: number;
  };

export type M7EngineQueryPort =
  | { readonly kind: 'list_ruins' }
  | { readonly kind: 'list_artifacts' }
  | { readonly kind: 'list_creatures' }
  | { readonly kind: 'list_pacts' }
  | { readonly kind: 'list_realms' }
  | { readonly kind: 'list_breakthroughs' };

export type M7EngineQueryResultPort =
  | { readonly kind: 'list_ruins'; readonly value: readonly M7RuinQueryRow[] }
  | { readonly kind: 'list_artifacts'; readonly value: readonly M7ArtifactQueryRow[] }
  | { readonly kind: 'list_creatures'; readonly value: readonly M7CreatureQueryRow[] }
  | { readonly kind: 'list_pacts'; readonly value: readonly M7PactQueryRow[] }
  | { readonly kind: 'list_realms'; readonly value: readonly M7RealmQueryRow[] }
  | { readonly kind: 'list_breakthroughs'; readonly value: M7BreakthroughQueryResult };

export interface M7ViewData {
  readonly state: M7WorldState;
  readonly ruins: readonly M7RuinQueryRow[];
  readonly artifacts: readonly M7ArtifactQueryRow[];
  readonly creatures: readonly M7CreatureQueryRow[];
  readonly pacts: readonly M7PactQueryRow[];
  readonly realms: readonly M7RealmQueryRow[];
  readonly breakthroughs: M7BreakthroughQueryResult;
}

/** The six read-only M7 queries are the only data source for the supernatural panels. */
export async function m7FetchViewData(client: M7ClientPort, state: M7WorldState): Promise<M7ViewData> {
  const ruins = await client.query({ kind: 'list_ruins' });
  if (ruins.kind !== 'list_ruins') throw new Error(localizeM7Text('m7.error.generic'));
  const artifacts = await client.query({ kind: 'list_artifacts' });
  if (artifacts.kind !== 'list_artifacts') throw new Error(localizeM7Text('m7.error.generic'));
  const creatures = await client.query({ kind: 'list_creatures' });
  if (creatures.kind !== 'list_creatures') throw new Error(localizeM7Text('m7.error.generic'));
  const pacts = await client.query({ kind: 'list_pacts' });
  if (pacts.kind !== 'list_pacts') throw new Error(localizeM7Text('m7.error.generic'));
  const realms = await client.query({ kind: 'list_realms' });
  if (realms.kind !== 'list_realms') throw new Error(localizeM7Text('m7.error.generic'));
  const breakthroughs = await client.query({ kind: 'list_breakthroughs' });
  if (breakthroughs.kind !== 'list_breakthroughs') throw new Error(localizeM7Text('m7.error.generic'));
  return {
    state,
    ruins: ruins.value,
    artifacts: artifacts.value,
    creatures: creatures.value,
    pacts: pacts.value,
    realms: realms.value,
    breakthroughs: breakthroughs.value,
  };
}

/* ------------------------------------------------------------------------- */
/* Content, geography and naming helpers                                     */
/* ------------------------------------------------------------------------- */

const M7_CONTENT_REGISTRY = createM7ContentRegistry();
const M7_PACK = m7Content(M7_CONTENT_REGISTRY);
const M7_M3_MAP = M7_CONTENT_REGISTRY.m3Map();
const M7_PROVINCE_ID_SET: ReadonlySet<string> = new Set(M7_M3_MAP.provinceIds);
const M7_SETTLEMENT_PROVINCE: ReadonlyMap<string, string> = new Map(
  M7_M3_MAP.settlements.map((settlement) => [String(settlement.settlementId), String(settlement.provinceId)]),
);

function m7ProvinceOfLocation(locationId: string): string | null {
  if (M7_PROVINCE_ID_SET.has(locationId)) return locationId;
  return M7_SETTLEMENT_PROVINCE.get(locationId) ?? null;
}

export interface M7BirthTemplateOption {
  readonly templateId: string;
  readonly label: string;
  readonly locationIds: readonly string[];
}

/**
 * Pinned-content birth templates in the frozen M6 `planBirth` lookup order:
 * first the M1 character templates, then the M5 pack templates.
 */
export function m7BirthTemplateOptions(): readonly M7BirthTemplateOption[] {
  const m1 = M7_CONTENT_REGISTRY.m1Content();
  const m5 = m5Content(M7_CONTENT_REGISTRY);
  return [
    ...(m1?.characterTemplates ?? []).map((template) => ({
      templateId: template.templateId,
      label: localizeM6CharacterTemplateName(template.templateId),
      locationIds: [...template.initialLocationIds],
    })),
    ...m5.characterTemplates().map((template) => ({
      templateId: template.templateId,
      label: localizeM6CharacterTemplateName(template.templateId),
      locationIds: [...template.initialLocationIds],
    })),
  ];
}

export function m7BirthLocationOptions(templateId: string): readonly M7OptionSpec[] {
  const template = m7BirthTemplateOptions().find((entry) => entry.templateId === templateId);
  return (template?.locationIds ?? []).map((locationId) => ({
    value: locationId,
    label: localizeM6ProvinceId(locationId),
  }));
}

export function m7CommandId(worldId: string, revision: number, kind: string, sequence: number): string {
  return deriveStableId('cmd', `m7-ui|${worldId}|${revision}|${kind}|${sequence}`);
}

export function m7CharacterDisplayName(state: M7CharacterNameSource, characterId: string | null | undefined): string {
  if (characterId === null || characterId === undefined) return localizeM7Text('m7.text.none');
  const character = state.characters.find((entry) => String(entry.characterId) === characterId);
  if (!character) return localizeM7Text('m7.character.unknown');
  const base = localizeM6CharacterTemplateName(character.templateId);
  const peers = state.characters
    .filter((entry) => localizeM6CharacterTemplateName(entry.templateId) === base)
    .sort((left, right) => compareStableIds(String(left.characterId), String(right.characterId)));
  if (peers.length <= 1) return base;
  const index = peers.findIndex((entry) => String(entry.characterId) === characterId) + 1;
  return localizeM7Text('m7.character.nameDisambiguated', { name: base, index });
}

function ruinLabelOf(state: M7LabelState, ruinId: string): string {
  const ruin = state.supernatural.ruins.find((entry) => String(entry.ruinId) === ruinId);
  return ruin === undefined ? localizeM7Text('m7.ruin.unknown') : localizeM7RuinName(ruin.blueprintId);
}

function artifactLabelOf(state: M7LabelState, artifactId: string): string {
  const artifact = state.supernatural.artifacts.find((entry) => String(entry.artifactId) === artifactId);
  return artifact === undefined ? localizeM7Text('m7.artifact.unknown') : localizeM7ArtifactName(artifact.blueprintId);
}

function creatureLabelOf(state: M7LabelState, creatureId: string): string {
  const creature = state.supernatural.creatures.find((entry) => String(entry.creatureId) === creatureId);
  return creature === undefined ? localizeM7Text('m7.creature.unknown') : localizeM7CreatureName(creature.speciesId);
}

function realmLabelOf(state: M7LabelState, realmId: string): string {
  const realm = state.supernatural.realms.find((entry) => String(entry.realmId) === realmId);
  return realm === undefined ? localizeM7Text('m7.realm.unknown') : localizeM7RealmName(realm.blueprintId);
}

export function m7RefLabel(state: M7LabelState, ref: M7SupernaturalRefView): string {
  const id = ref.id === null ? null : String(ref.id);
  if (ref.kind === 'none' || id === null) return localizeM7RefKind('none');
  if (ref.kind === 'character') return m7CharacterDisplayName(state, id);
  if (ref.kind === 'settlement') return localizeM6SettlementId(id);
  if (ref.kind === 'ruin') return ruinLabelOf(state, id);
  if (ref.kind === 'creature') return creatureLabelOf(state, id);
  return localizeM7Text('m7.unknown');
}

export function m7PatronLabel(state: M7LabelState, patronRef: { readonly kind: M7PatronKind; readonly id: string }): string {
  const id = String(patronRef.id);
  if (patronRef.kind === 'creature') return creatureLabelOf(state, id);
  if (patronRef.kind === 'ruin') return ruinLabelOf(state, id);
  return realmLabelOf(state, id);
}

function actorOf(view: M7ViewData): M7WorldState['characters'][number] | null {
  const characterId = view.state.politics.controlledCharacterId;
  if (characterId === null) return null;
  const character = view.state.characters.find((entry) => String(entry.characterId) === String(characterId));
  return character !== undefined && character.status === 'living' ? character : null;
}

function isRealmBound(state: M7WorldState, characterId: string): boolean {
  return state.supernatural.realms.some((realm) => realm.visitorCharacterId !== null
    && String(realm.visitorCharacterId) === characterId);
}

function isCaptive(state: M7WorldState, characterId: string): boolean {
  return Boolean(state.healthByCharacterId[characterId]?.captivity);
}

function hasAcceptedContract(state: M7WorldState, characterId: string): boolean {
  return state.contracts.some((contract) =>
    contract.status === 'accepted' && String(contract.recipientCharacterId) === characterId);
}

function authorityPermissions(state: M7WorldState, characterId: string): readonly string[] {
  return derivePoliticsAuthority({
    politics: state.politics,
    characters: state.characters.map((character) => ({
      characterId: character.characterId,
      status: character.status,
      birthMonthIndex: character.birthMonthIndex,
    })),
    characterId: characterId as Parameters<typeof derivePoliticsAuthority>[0]['characterId'],
    monthIndex: state.clock.monthIndex,
  }).permissions;
}

function canSpend(state: M7WorldState, characterId: string, settlementId: string): boolean {
  return authorityPermissions(state, characterId).includes(`account.spend:${settlementId}`);
}

function isPactPartner(view: M7ViewData, characterId: string): boolean {
  return view.pacts.some((pact) => String(pact.partnerCharacterId) === characterId);
}

function selectedRealmSettlement(view: M7ViewData, provinceId: string): string | null {
  const candidates = view.state.economy.settlements
    .filter((settlement) => String(settlement.provinceId) === provinceId)
    .slice()
    .sort((left, right) => right.population - left.population || compareStableIds(String(left.settlementId), String(right.settlementId)));
  const settlement = candidates[0];
  return settlement === undefined ? null : String(settlement.settlementId);
}

function settlementAccountBalance(state: M7WorldState, settlementId: string, resourceId: string): number {
  const account = state.economy.accounts.find((entry) =>
    entry.kind === 'settlement' && String(entry.settlementId) === settlementId && entry.resourceId === resourceId);
  return account?.balance ?? 0;
}

function patronCap(kind: M7PatronKind): number {
  if (kind === 'creature') return M7_MAX_PACTS_PER_CREATURE;
  if (kind === 'ruin') return M7_MAX_ACTIVE_PACTS_PER_PATRON_RUIN;
  return M7_MAX_ACTIVE_PACTS_PER_PATRON_REALM;
}

function patronCount(pacts: readonly M7PactQueryRow[], patronRef: { readonly kind: M7PatronKind; readonly id: string }): number {
  return pacts.filter((pact) => pact.patronRef.kind === patronRef.kind && String(pact.patronRef.id) === String(patronRef.id)).length;
}

/* ------------------------------------------------------------------------- */
/* Availability                                                              */
/* ------------------------------------------------------------------------- */

export interface M7Availability {
  readonly enabled: boolean;
  readonly reason: string;
}

export interface M7ActionFlags {
  readonly busy: boolean;
  readonly advancing: boolean;
  readonly refreshing: boolean;
}

const IDLE_FLAGS: M7ActionFlags = { busy: false, advancing: false, refreshing: false };
export const M7_ADVANCE_MONTH_OPTIONS = [1, 12, 60] as const;

function allowed(): M7Availability {
  return { enabled: true, reason: '' };
}

function blocked(key: M7UiTextKey): M7Availability {
  return { enabled: false, reason: localizeM7Text(key) };
}

function busyGate(flags: M7ActionFlags): M7Availability | null {
  if (flags.busy) return blocked('m7.reason.busy');
  if (flags.advancing) return blocked('m7.reason.busyAdvancing');
  if (flags.refreshing) return blocked('m7.reason.refreshing');
  return null;
}

function commonGate(view: M7ViewData | null, flags: M7ActionFlags): M7Availability | null {
  const busy = busyGate(flags);
  if (busy) return busy;
  if (view === null || actorOf(view) === null) return blocked('m7.reason.noActor');
  return null;
}

export function m7AdvanceAvailability(view: M7ViewData | null, flags: M7ActionFlags = IDLE_FLAGS): M7Availability {
  return commonGate(view, flags) ?? allowed();
}

export function m7WorldActionAvailability(view: M7ViewData | null, flags: M7ActionFlags = IDLE_FLAGS): M7Availability {
  const busy = busyGate(flags);
  if (busy) return busy;
  if (view === null) return blocked('m7.reason.noWorld');
  return allowed();
}

export function m7ExploreRuinAvailability(
  view: M7ViewData | null,
  ruinId: string,
  approach: string,
  flags: M7ActionFlags = IDLE_FLAGS,
): M7Availability {
  const gate = commonGate(view, flags);
  if (gate) return gate;
  const data = view!;
  const actor = actorOf(data)!;
  const actorId = String(actor.characterId);
  if (approach !== 'cautious' && approach !== 'bold') return blocked('m7.reason.invalidApproach');
  if (isCaptive(data.state, actorId)) return blocked('m7.reason.actorCaptive');
  if (isRealmBound(data.state, actorId)) return blocked('m7.reason.actorRealmBound');
  const ruin = data.ruins.find((entry) => String(entry.ruinId) === ruinId);
  if (ruin === undefined) return blocked('m7.reason.ruinNotFound');
  if (String(actor.locationId) !== String(ruin.provinceId)) return blocked('m7.reason.notAtRuinProvince');
  if (ruin.status === 'collapsed') return blocked('m7.reason.ruinCollapsed');
  if (ruin.explorationCount >= ruin.maxExplorations) return blocked('m7.reason.ruinExplorationLimit');
  return allowed();
}

export function m7ConfrontCreatureAvailability(
  view: M7ViewData | null,
  creatureId: string,
  approach: string,
  flags: M7ActionFlags = IDLE_FLAGS,
): M7Availability {
  const gate = commonGate(view, flags);
  if (gate) return gate;
  const data = view!;
  const actor = actorOf(data)!;
  const actorId = String(actor.characterId);
  if (approach !== 'drive_off' && approach !== 'slay') return blocked('m7.reason.invalidApproach');
  if (isCaptive(data.state, actorId)) return blocked('m7.reason.actorCaptive');
  if (isRealmBound(data.state, actorId)) return blocked('m7.reason.actorRealmBound');
  const creature = data.creatures.find((entry) => String(entry.creatureId) === creatureId);
  if (creature === undefined) return blocked('m7.reason.creatureNotFound');
  if (creature.status !== 'active') return blocked('m7.reason.creatureDead');
  const actorProvince = m7ProvinceOfLocation(String(actor.locationId)) ?? String(actor.locationId);
  if (actorProvince !== String(creature.provinceId)) return blocked('m7.reason.notAtCreatureProvince');
  return allowed();
}

export function m7TransferArtifactAvailability(
  view: M7ViewData | null,
  artifactId: string,
  recipientCharacterId: string,
  flags: M7ActionFlags = IDLE_FLAGS,
): M7Availability {
  const gate = commonGate(view, flags);
  if (gate) return gate;
  const data = view!;
  const actor = actorOf(data)!;
  const actorId = String(actor.characterId);
  const artifact = data.artifacts.find((entry) => String(entry.artifactId) === artifactId);
  if (artifact === undefined) return blocked('m7.reason.artifactNotFound');
  if (artifact.status !== 'intact' || artifact.holder.kind !== 'character' || String(artifact.holder.id) !== actorId) {
    return blocked('m7.reason.artifactNotHeld');
  }
  if (recipientCharacterId === actorId) return blocked('m7.reason.recipientUnavailable');
  const recipient = data.state.characters.find((entry) =>
    String(entry.characterId) === recipientCharacterId && entry.status === 'living');
  if (recipient === undefined || isRealmBound(data.state, recipientCharacterId)) {
    return blocked('m7.reason.recipientUnavailable');
  }
  const held = data.state.supernatural.artifacts.filter((entry) =>
    entry.status === 'intact' && entry.holder.kind === 'character' && String(entry.holder.id) === recipientCharacterId).length;
  if (held >= M7_MAX_ARTIFACTS_PER_CHARACTER) return blocked('m7.reason.artifactHolderCap');
  return allowed();
}

export function m7OfferPactAvailability(
  view: M7ViewData | null,
  kind: M7PactKind | string,
  patronRef: { readonly kind: M7PatronKind; readonly id: string },
  settlementId: string,
  flags: M7ActionFlags = IDLE_FLAGS,
): M7Availability {
  const gate = commonGate(view, flags);
  if (gate) return gate;
  const data = view!;
  const actor = actorOf(data)!;
  const actorId = String(actor.characterId);
  if (!(M7_PACT_KINDS as readonly string[]).includes(kind)) return blocked('m7.reason.pactKindMismatch');
  const pactKind = kind as M7PactKind;
  if (isCaptive(data.state, actorId)) return blocked('m7.reason.actorCaptive');
  if (isRealmBound(data.state, actorId)) return blocked('m7.reason.actorRealmBound');
  if (!canSpend(data.state, actorId, settlementId)) return blocked('m7.reason.noDebitAuthority');
  const rule = M7_PACK.pactRule(pactKind);
  if (patronRef.kind !== rule.patronKind) return blocked('m7.reason.pactKindMismatch');
  if (data.pacts.filter((pact) => String(pact.partnerCharacterId) === actorId).length >= M7_MAX_PACTS_PER_CHARACTER) {
    return blocked('m7.reason.pactPartnerLimit');
  }
  if (data.pacts.length >= M7_MAX_ACTIVE_PACTS) return blocked('m7.reason.pactPatronLimit');
  if (patronCount(data.pacts, patronRef) >= patronCap(patronRef.kind)) return blocked('m7.reason.pactPatronLimit');
  const actorProvince = m7ProvinceOfLocation(String(actor.locationId));
  if (patronRef.kind === 'creature') {
    const creature = data.creatures.find((entry) => String(entry.creatureId) === String(patronRef.id));
    if (creature === undefined || creature.status !== 'active') return blocked('m7.reason.patronUnavailable');
    if (actorProvince === null || actorProvince !== String(creature.provinceId)) return blocked('m7.reason.patronUnavailable');
    if (!creature.goals.some((goal) => goal.kind === 'seek_pact')) return blocked('m7.reason.patronUnavailable');
    return allowed();
  }
  if (patronRef.kind === 'ruin') {
    const ruin = data.ruins.find((entry) => String(entry.ruinId) === String(patronRef.id));
    if (ruin === undefined || !ruin.wardBroken) return blocked('m7.reason.patronUnavailable');
    return allowed();
  }
  const realm = data.realms.find((entry) => String(entry.realmId) === String(patronRef.id));
  if (realm === undefined || realm.status !== 'open') return blocked('m7.reason.patronUnavailable');
  const gateRuin = data.ruins.find((entry) => String(entry.ruinId) === String(realm.gateRuinId));
  if (gateRuin === undefined || actorProvince === null || actorProvince !== String(gateRuin.provinceId)) {
    return blocked('m7.reason.patronUnavailable');
  }
  return allowed();
}

export function m7BreakPactAvailability(
  view: M7ViewData | null,
  pactId: string,
  flags: M7ActionFlags = IDLE_FLAGS,
): M7Availability {
  const gate = commonGate(view, flags);
  if (gate) return gate;
  const data = view!;
  const actor = actorOf(data)!;
  const actorId = String(actor.characterId);
  if (isCaptive(data.state, actorId)) return blocked('m7.reason.actorCaptive');
  if (isRealmBound(data.state, actorId)) return blocked('m7.reason.actorRealmBound');
  const pact = data.pacts.find((entry) => String(entry.pactId) === pactId);
  if (pact === undefined) return blocked('m7.reason.pactNotFound');
  if (String(pact.partnerCharacterId) !== actorId) return blocked('m7.reason.notPactPartner');
  return allowed();
}

export function m7EnterRealmAvailability(
  view: M7ViewData | null,
  realmId: string,
  flags: M7ActionFlags = IDLE_FLAGS,
): M7Availability {
  const gate = commonGate(view, flags);
  if (gate) return gate;
  const data = view!;
  const actor = actorOf(data)!;
  const actorId = String(actor.characterId);
  if (isCaptive(data.state, actorId)) return blocked('m7.reason.actorCaptive');
  if (actor.activeActivityId !== null || hasAcceptedContract(data.state, actorId)) {
    return blocked('m7.reason.characterUnavailable');
  }
  if (isRealmBound(data.state, actorId)) return blocked('m7.reason.actorRealmBound');
  const realm = data.realms.find((entry) => String(entry.realmId) === realmId);
  if (realm === undefined) return blocked('m7.reason.realmNotFound');
  if (realm.status !== 'open') return blocked('m7.reason.realmSealed');
  if (data.realms.some((entry) => entry.visitorCharacterId !== null)) return blocked('m7.reason.realmOccupied');
  const gateRuin = data.ruins.find((entry) => String(entry.ruinId) === String(realm.gateRuinId));
  if (gateRuin === undefined) return blocked('m7.reason.realmGateAhead');
  const actorProvince = m7ProvinceOfLocation(String(actor.locationId));
  if (actorProvince === null || actorProvince !== String(gateRuin.provinceId)) return blocked('m7.reason.notAtGateProvince');
  const settlementId = selectedRealmSettlement(data, actorProvince);
  if (settlementId === null) return blocked('m7.reason.realmGateAhead');
  const balance = settlementAccountBalance(data.state, settlementId, M6_RESOURCE_IDS[1]);
  if (!data.state.economy.accounts.some((account) =>
    account.kind === 'settlement' && String(account.settlementId) === settlementId && account.resourceId === M6_RESOURCE_IDS[1])) {
    return blocked('m7.reason.realmGateAhead');
  }
  if (!canSpend(data.state, actorId, settlementId)) return blocked('m7.reason.noDebitAuthority');
  if (balance < M7_REALM_ENTRY_COST_MATERIALS) return blocked('m7.reason.insufficientStock');
  if (isPactPartner(data, actorId)) return blocked('m7.reason.characterUnavailable');
  return allowed();
}

export function m7LeaveRealmAvailability(
  view: M7ViewData | null,
  realmId: string,
  flags: M7ActionFlags = IDLE_FLAGS,
): M7Availability {
  const gate = commonGate(view, flags);
  if (gate) return gate;
  const data = view!;
  const actor = actorOf(data)!;
  const actorId = String(actor.characterId);
  const realm = data.realms.find((entry) => String(entry.realmId) === realmId);
  if (realm === undefined) return blocked('m7.reason.realmNotFound');
  if (realm.visitorCharacterId === null || String(realm.visitorCharacterId) !== actorId) {
    return blocked('m7.reason.notRealmVisitor');
  }
  if (realm.trapMonths > 0) return blocked('m7.reason.realmTrapped');
  return allowed();
}

export function m7CreateBirthAvailability(
  view: M7ViewData | null,
  templateId: string,
  locationId: string,
  flags: M7ActionFlags = IDLE_FLAGS,
): M7Availability {
  const gate = commonGate(view, flags);
  if (gate) return gate;
  const template = m7BirthTemplateOptions().find((entry) => entry.templateId === templateId);
  if (template === undefined) return blocked('m7.reason.birthTemplateUnavailable');
  if (!template.locationIds.includes(locationId)) return blocked('m7.reason.birthLocationNotAllowed');
  return allowed();
}

/* ------------------------------------------------------------------------- */
/* Command builders                                                          */
/* ------------------------------------------------------------------------- */

interface M7CommandInput {
  readonly commandId: string;
  readonly actorId: string;
  readonly expectedRevision: number;
}

export function buildM7ExploreRuinCommand(input: M7CommandInput & {
  readonly ruinId: string;
  readonly approach: 'cautious' | 'bold';
}): M7NonAdvanceCommand {
  const parsed = m7CommandSchema.parse({
    commandId: input.commandId,
    actorId: input.actorId,
    expectedRevision: input.expectedRevision,
    kind: 'explore_ruin',
    payload: { actingCharacterId: input.actorId, ruinId: input.ruinId, approach: input.approach },
  });
  if (parsed.kind !== 'explore_ruin') throw new Error(localizeM7Text('m7.error.generic'));
  return parsed;
}

export function buildM7ConfrontCreatureCommand(input: M7CommandInput & {
  readonly creatureId: string;
  readonly approach: 'drive_off' | 'slay';
}): M7NonAdvanceCommand {
  const parsed = m7CommandSchema.parse({
    commandId: input.commandId,
    actorId: input.actorId,
    expectedRevision: input.expectedRevision,
    kind: 'confront_creature',
    payload: { actingCharacterId: input.actorId, creatureId: input.creatureId, approach: input.approach },
  });
  if (parsed.kind !== 'confront_creature') throw new Error(localizeM7Text('m7.error.generic'));
  return parsed;
}

export function buildM7OfferPactCommand(input: M7CommandInput & {
  readonly kind: M7PactKind;
  readonly patronRef: { readonly kind: M7PatronKind; readonly id: string };
  readonly settlementId: string;
}): M7NonAdvanceCommand {
  const parsed = m7CommandSchema.parse({
    commandId: input.commandId,
    actorId: input.actorId,
    expectedRevision: input.expectedRevision,
    kind: 'offer_pact',
    payload: {
      actingCharacterId: input.actorId,
      kind: input.kind,
      patronRef: { kind: input.patronRef.kind, id: input.patronRef.id },
      settlementId: input.settlementId,
    },
  });
  if (parsed.kind !== 'offer_pact') throw new Error(localizeM7Text('m7.error.generic'));
  return parsed;
}

export function buildM7BreakPactCommand(input: M7CommandInput & { readonly pactId: string }): M7NonAdvanceCommand {
  const parsed = m7CommandSchema.parse({
    commandId: input.commandId,
    actorId: input.actorId,
    expectedRevision: input.expectedRevision,
    kind: 'break_pact',
    payload: { actingCharacterId: input.actorId, pactId: input.pactId },
  });
  if (parsed.kind !== 'break_pact') throw new Error(localizeM7Text('m7.error.generic'));
  return parsed;
}

export function buildM7TransferArtifactCommand(input: M7CommandInput & {
  readonly artifactId: string;
  readonly recipientCharacterId: string;
}): M7NonAdvanceCommand {
  const parsed = m7CommandSchema.parse({
    commandId: input.commandId,
    actorId: input.actorId,
    expectedRevision: input.expectedRevision,
    kind: 'transfer_artifact',
    payload: {
      actingCharacterId: input.actorId,
      artifactId: input.artifactId,
      recipientCharacterId: input.recipientCharacterId,
    },
  });
  if (parsed.kind !== 'transfer_artifact') throw new Error(localizeM7Text('m7.error.generic'));
  return parsed;
}

export function buildM7EnterRealmCommand(input: M7CommandInput & { readonly realmId: string }): M7NonAdvanceCommand {
  const parsed = m7CommandSchema.parse({
    commandId: input.commandId,
    actorId: input.actorId,
    expectedRevision: input.expectedRevision,
    kind: 'enter_realm',
    payload: { actingCharacterId: input.actorId, realmId: input.realmId },
  });
  if (parsed.kind !== 'enter_realm') throw new Error(localizeM7Text('m7.error.generic'));
  return parsed;
}

export function buildM7LeaveRealmCommand(input: M7CommandInput & { readonly realmId: string }): M7NonAdvanceCommand {
  const parsed = m7CommandSchema.parse({
    commandId: input.commandId,
    actorId: input.actorId,
    expectedRevision: input.expectedRevision,
    kind: 'leave_realm',
    payload: { actingCharacterId: input.actorId, realmId: input.realmId },
  });
  if (parsed.kind !== 'leave_realm') throw new Error(localizeM7Text('m7.error.generic'));
  return parsed;
}

export function buildM7AdvanceCommand(input: M7CommandInput & { readonly months: number }): M7AdvanceCommand {
  const parsed = m7CommandSchema.parse({
    commandId: input.commandId,
    actorId: input.actorId,
    expectedRevision: input.expectedRevision,
    kind: 'advance',
    payload: { months: input.months, interruptionPolicy: 'important-events' },
  });
  if (parsed.kind !== 'advance') throw new Error(localizeM7Text('m7.error.generic'));
  return parsed;
}

export function buildM7CreateBirthCommand(input: M7CommandInput & {
  readonly templateId: string;
  readonly locationId: string;
}): M7NonAdvanceCommand {
  const parsed = m7CommandSchema.parse({
    commandId: input.commandId,
    actorId: input.actorId,
    expectedRevision: input.expectedRevision,
    kind: 'create_birth',
    payload: {
      templateId: input.templateId,
      locationId: input.locationId,
      biologicalParentIds: [input.actorId],
      socialParentIds: [],
    },
  });
  if (parsed.kind !== 'create_birth') throw new Error(localizeM7Text('m7.error.generic'));
  return parsed;
}

/* ------------------------------------------------------------------------- */
/* Character inspector                                                       */
/* ------------------------------------------------------------------------- */

export interface M7CharacterInspection {
  readonly artifacts: string;
  readonly awakened: string;
  readonly realmVisitor: string;
  readonly pactPartner: string;
  readonly artifactCount: number;
  readonly isAwakened: boolean;
  readonly isRealmVisitor: boolean;
  readonly isPactPartner: boolean;
}

export function m7CharacterInspector(view: M7ViewData, characterId: string): M7CharacterInspection {
  const held = view.artifacts.filter((artifact) =>
    artifact.status === 'intact' && artifact.holder.kind === 'character' && String(artifact.holder.id) === characterId);
  const awakenedRecords = view.breakthroughs.records.filter((record) => String(record.characterId) === characterId);
  const activeAwakened = awakenedRecords.find((record) => record.status === 'active') ?? awakenedRecords[0];
  const visitorRealm = view.realms.find((realm) =>
    realm.visitorCharacterId !== null && String(realm.visitorCharacterId) === characterId);
  const pacts = view.pacts.filter((pact) => String(pact.partnerCharacterId) === characterId);
  const separator = localizeM7Text('m7.text.listSeparator');
  const artifacts = held.length > 0
    ? held.map((artifact) => localizeM7ArtifactName(artifact.blueprintId)).join(separator)
    : localizeM7Text('m7.text.none');
  const awakened = activeAwakened === undefined
    ? localizeM7Text('m7.text.no')
    : localizeM7Text('m7.character.yesWith', { detail: localizeM7PathName(activeAwakened.pathId) });
  const realmVisitor = visitorRealm === undefined
    ? localizeM7Text('m7.text.no')
    : localizeM7Text('m7.character.yesWith', { detail: localizeM7RealmName(visitorRealm.blueprintId) });
  const pactPartner = pacts.length > 0
    ? localizeM7Text('m7.character.yesWith', {
      detail: pacts.map((pact) => localizeM7PactSerialName(pact.pactId)).join(separator),
    })
    : localizeM7Text('m7.text.no');
  return {
    artifacts,
    awakened,
    realmVisitor,
    pactPartner,
    artifactCount: held.length,
    isAwakened: activeAwakened !== undefined,
    isRealmVisitor: visitorRealm !== undefined,
    isPactPartner: pacts.length > 0,
  };
}

/* ------------------------------------------------------------------------- */
/* Event lines                                                               */
/* ------------------------------------------------------------------------- */

export interface M7EventNaming {
  readonly characterName: (characterId: string | null | undefined) => string;
  readonly clanName: (clanId: string) => string;
  readonly ruinName: (ruinId: string) => string;
  readonly artifactName: (artifactId: string) => string;
  readonly creatureName: (creatureId: string) => string;
  readonly realmName: (realmId: string) => string;
  readonly refLabel: (ref: { readonly kind: string; readonly id: string | null }) => string;
  readonly patronLabel: (ref: { readonly kind: string; readonly id: string }) => string;
}

export function m7EventNamingFor(state: M7LabelState): M7EventNaming {
  return {
    characterName: (characterId) => m7CharacterDisplayName(state, characterId),
    clanName: (clanId) => localizeM6ClanId(clanId),
    ruinName: (ruinId) => ruinLabelOf(state, ruinId),
    artifactName: (artifactId) => artifactLabelOf(state, artifactId),
    creatureName: (creatureId) => creatureLabelOf(state, creatureId),
    realmName: (realmId) => realmLabelOf(state, realmId),
    refLabel: (ref) => {
      if (ref.kind === 'character') return m7CharacterDisplayName(state, ref.id);
      if (ref.kind === 'settlement') return ref.id === null ? localizeM7Text('m7.text.none') : localizeM6SettlementId(ref.id);
      if (ref.kind === 'ruin') return ref.id === null ? localizeM7Text('m7.text.none') : ruinLabelOf(state, ref.id);
      if (ref.kind === 'creature') return ref.id === null ? localizeM7Text('m7.text.none') : creatureLabelOf(state, ref.id);
      return localizeM7RefKind('none');
    },
    patronLabel: (ref) => {
      if (ref.kind === 'creature') return creatureLabelOf(state, String(ref.id));
      if (ref.kind === 'ruin') return ruinLabelOf(state, String(ref.id));
      return realmLabelOf(state, String(ref.id));
    },
  };
}

function recordPayload(event: M7ArchiveEventLike): Record<string, unknown> {
  const payload = (event as { readonly payload?: unknown }).payload;
  return typeof payload === 'object' && payload !== null && !Array.isArray(payload)
    ? payload as Record<string, unknown>
    : {};
}

function payloadString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === 'string' ? value : null;
}

function payloadNumber(record: Record<string, unknown>, key: string, fallback = 0): number {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function payloadRecord(record: Record<string, unknown>, key: string): Record<string, unknown> {
  const value = record[key];
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

const M7_EVENT_TYPE_SET: ReadonlySet<string> = new Set(M7_EVENT_TYPES);

function isM7DedicatedEvent(event: M7ArchiveEventLike): boolean {
  if (M7_EVENT_TYPE_SET.has(event.type)) return true;
  if (event.type !== 'world_upgraded') return false;
  return payloadString(recordPayload(event), 'targetEngineVersion') === M7_ENGINE_VERSION;
}

export function m7EventTypeLabel(event: M7ArchiveEventLike): string {
  return localizeM7EventType(event.type);
}

function m7DetailEnabled(event: M7ArchiveEventLike): boolean {
  return isM7DedicatedEvent(event);
}

function m7EventDetail(event: M7ArchiveEventLike, naming: M7EventNaming): string {
  const payload = recordPayload(event);
  const str = (key: string): string => payloadString(payload, key) ?? '';
  switch (event.type) {
    case 'world_upgraded':
      return localizeM7Text('m7.events.detailWorldUpgraded');
    case 'ruin_discovered':
      return localizeM7Text('m7.events.detailRuinDiscovered', {
        ruin: naming.ruinName(str('ruinId')),
        province: localizeM6ProvinceId(str('provinceId')),
      });
    case 'ruin_opened':
      return localizeM7Text('m7.events.detailRuinOpened', {
        ruin: naming.ruinName(str('ruinId')),
        province: localizeM6ProvinceId(str('provinceId')),
        explorer: naming.characterName(str('explorerCharacterId')),
      });
    case 'ruin_explored':
      return localizeM7Text('m7.events.detailRuinExplored', {
        explorer: naming.characterName(str('explorerCharacterId')),
        approach: localizeM7Approach(str('approach')),
        ruin: naming.ruinName(str('ruinId')),
        outcome: localizeM7RuinOutcome(str('outcome')),
        roll: payloadNumber(payload, 'rollBP'),
        vitality: payloadNumber(payload, 'vitalityAfter'),
      });
    case 'ruin_collapsed':
      return localizeM7Text('m7.events.detailRuinCollapsed', {
        ruin: naming.ruinName(str('ruinId')),
        province: localizeM6ProvinceId(str('provinceId')),
      });
    case 'artifact_recorded': {
      const origin = str('origin');
      const bandRaw = payload.bandBP;
      const band = typeof bandRaw === 'number' && Number.isFinite(bandRaw) ? bandRaw : 0;
      return localizeM7Text('m7.events.detailArtifactRecorded', {
        artifact: naming.artifactName(str('artifactId')),
        origin: localizeM7ArtifactOrigin(origin),
        holder: naming.refLabel(payloadRecord(payload, 'holderRef') as { readonly kind: string; readonly id: string | null }),
        band,
        capability: localizeM7CapabilityName(str('capability')),
      });
    }
    case 'artifact_moved':
      return localizeM7Text('m7.events.detailArtifactMoved', {
        artifact: naming.artifactName(str('artifactId')),
        from: naming.refLabel(payloadRecord(payload, 'fromRef') as { readonly kind: string; readonly id: string | null }),
        to: naming.refLabel(payloadRecord(payload, 'toRef') as { readonly kind: string; readonly id: string | null }),
        reason: localizeM7ArtifactMoveReason(str('reason')),
      });
    case 'artifact_destroyed':
      return localizeM7Text('m7.events.detailArtifactDestroyed', {
        artifact: naming.artifactName(str('artifactId')),
        reason: localizeM7Text('m7.destroyedReason.ruin_collapsed'),
      });
    case 'creature_sighted':
      return localizeM7Text('m7.events.detailCreatureSighted', {
        creature: naming.creatureName(str('creatureId')),
        province: localizeM6ProvinceId(str('provinceId')),
      });
    case 'creature_goal_changed':
      return localizeM7Text('m7.events.detailCreatureGoalChanged', {
        creature: naming.creatureName(str('creatureId')),
        from: localizeM7GoalKind(str('fromKind')),
        to: localizeM7GoalKind(str('toKind')),
        reason: localizeM7GoalChangeReason(str('reason')),
      });
    case 'creature_encounter_resolved': {
      const source = str('source');
      const approachKey: M7UiTextKey = source === 'hunt' ? 'm7.goalKind.hunt' : 'm7.confront.slay';
      const approach = source === 'hunt'
        ? localizeM7Text(approachKey)
        : localizeM7ConfrontApproach(str('approach'));
      return localizeM7Text('m7.events.detailCreatureEncounter', {
        creature: naming.creatureName(str('creatureId')),
        character: naming.characterName(str('characterId')),
        source: localizeM7Text(source === 'hunt' ? 'm7.events.sourceHunt' : 'm7.events.sourceConfront'),
        approach,
        outcome: localizeM7EncounterOutcome(str('outcome')),
        vitality: payloadNumber(payload, 'vitalityAfter'),
      });
    }
    case 'creature_died':
      return localizeM7Text('m7.events.detailCreatureDied', {
        creature: naming.creatureName(str('creatureId')),
        killer: naming.characterName(str('killerCharacterId')),
        approach: localizeM7ConfrontApproach(str('approach')),
      });
    case 'pact_formed': {
      const pactId = str('pactId');
      return localizeM7Text('m7.events.detailPactFormed', {
        pact: localizeM7PactSerialName(pactId),
        kind: localizeM7PactKindName(str('kind')),
        patron: naming.patronLabel(payloadRecord(payload, 'patronRef') as { readonly kind: string; readonly id: string }),
        partner: naming.characterName(str('partnerCharacterId')),
        settlement: localizeM6SettlementId(str('settlementId')),
        resource: localizeM7TitheResource(str('titheResourceId')),
        amount: payloadNumber(payload, 'titheAmount'),
        term: payloadNumber(payload, 'termMonths'),
        trigger: localizeM7Trigger(str('trigger')),
      });
    }
    case 'pact_tithe_shortfall':
      return localizeM7Text('m7.events.detailPactTitheShortfall', {
        pact: localizeM7PactSerialName(str('pactId')),
        settlement: localizeM6SettlementId(str('settlementId')),
        resource: localizeM7TitheResource(str('resourceId')),
        required: payloadNumber(payload, 'required'),
        available: payloadNumber(payload, 'available'),
        breach: payloadNumber(payload, 'breachCount'),
      });
    case 'pact_breached':
      return localizeM7Text('m7.events.detailPactBreached', {
        pact: localizeM7PactSerialName(str('pactId')),
        reason: localizeM7PactBreachReason(str('reason')),
        breach: payloadNumber(payload, 'breachCount'),
      });
    case 'pact_ended':
      return localizeM7Text('m7.events.detailPactEnded', {
        pact: localizeM7PactSerialName(str('pactId')),
        reason: localizeM7PactEndReason(str('reason')),
        month: payloadNumber(payload, 'endedMonthIndex'),
      });
    case 'realm_gate_opened':
      return localizeM7Text('m7.events.detailRealmGateOpened', {
        realm: naming.realmName(str('realmId')),
        province: localizeM6ProvinceId(str('provinceId')),
        ruin: naming.ruinName(str('gateRuinId')),
      });
    case 'realm_entered':
      return localizeM7Text('m7.events.detailRealmEntered', {
        visitor: naming.characterName(str('visitorCharacterId')),
        realm: naming.realmName(str('realmId')),
        settlement: localizeM6SettlementId(str('settlementId')),
        cost: payloadNumber(payload, 'costMaterials'),
      });
    case 'realm_trial_resolved':
      return localizeM7Text('m7.events.detailRealmTrial', {
        visitor: naming.characterName(str('visitorCharacterId')),
        realm: naming.realmName(str('realmId')),
        outcome: localizeM7TrialOutcome(str('outcome')),
        passes: payloadNumber(payload, 'trialPasses'),
        fails: payloadNumber(payload, 'fails'),
      });
    case 'realm_trapped':
      return localizeM7Text('m7.events.detailRealmTrapped', {
        visitor: naming.characterName(str('visitorCharacterId')),
        realm: naming.realmName(str('realmId')),
        months: payloadNumber(payload, 'trapMonths'),
      });
    case 'realm_exited':
      return localizeM7Text('m7.events.detailRealmExited', {
        visitor: naming.characterName(str('visitorCharacterId')),
        realm: naming.realmName(str('realmId')),
        reason: localizeM7ExitReason(str('reason')),
      });
    case 'breakthrough_achieved':
      return localizeM7Text('m7.events.detailBreakthroughAchieved', {
        character: naming.characterName(str('characterId')),
        path: localizeM7PathName(str('pathId')),
        label: localizeM7BreakthroughSerialName(str('breakthroughId')),
        month: payloadNumber(payload, 'achievedMonthIndex'),
      });
    case 'breakthrough_weakened':
      return localizeM7Text('m7.events.detailBreakthroughWeakened', {
        label: localizeM7BreakthroughSerialName(str('breakthroughId')),
        character: naming.characterName(str('characterId')),
        wear: payloadNumber(payload, 'wearMonths'),
        bp: payloadNumber(payload, 'effectiveTierBP'),
      });
    case 'breakthrough_ended':
      return localizeM7Text('m7.events.detailBreakthroughEnded', {
        label: localizeM7BreakthroughSerialName(str('breakthroughId')),
        character: naming.characterName(str('characterId')),
        reason: localizeM7EndReason(str('reason')),
        month: payloadNumber(payload, 'endedMonthIndex'),
      });
    default:
      return '';
  }
}

export function m7EventSummary(event: M7ArchiveEventLike, naming: M7EventNaming): string {
  if (!m7DetailEnabled(event)) {
    return m6EventSummary(event as unknown as M6ArchiveEvent, naming);
  }
  const type = m7EventTypeLabel(event);
  const detail = m7EventDetail(event, naming);
  if (detail.length === 0) return type;
  return localizeM7Text('m7.events.typeAndDetail', { type, detail });
}

export function m7EventLine(event: M7ArchiveEventLike, naming: M7EventNaming): string {
  const type = m7EventTypeLabel(event);
  const detail = m7DetailEnabled(event) ? m7EventDetail(event, naming) : '';
  if (detail.length === 0) {
    return localizeM7Text('m7.events.line', {
      sequence: payloadNumber(event as unknown as Record<string, unknown>, 'sequence'),
      month: payloadNumber(event as unknown as Record<string, unknown>, 'monthIndex'),
      type,
    });
  }
  return localizeM7Text('m7.events.lineWithDetail', {
    sequence: payloadNumber(event as unknown as Record<string, unknown>, 'sequence'),
    month: payloadNumber(event as unknown as Record<string, unknown>, 'monthIndex'),
    type,
    detail,
  });
}

export function m7RejectionText(code: string): string {
  return localizeM7Rejection(code);
}

/* ------------------------------------------------------------------------- */
/* Select option helpers used by the view                                    */
/* ------------------------------------------------------------------------- */

export interface M7OptionSpec {
  readonly value: string;
  readonly label: string;
}

export function m7ProvinceOptions(): readonly M7OptionSpec[] {
  return M7_M3_MAP.provinceIds.map((provinceId) => ({
    value: String(provinceId),
    label: localizeM6ProvinceId(String(provinceId)),
  }));
}

export function m7PactPatronOptions(view: M7ViewData, kind: M7PactKind): readonly M7OptionSpec[] {
  if (!(M7_PACT_KINDS as readonly string[]).includes(kind)) return [];
  if (kind === 'beast_bond' || kind === 'guardian_ward') {
    return view.creatures
      .filter((creature) => creature.status === 'active')
      .map((creature) => ({
        value: String(creature.creatureId),
        label: `${localizeM7CreatureName(creature.speciesId)}（${localizeM6ProvinceId(String(creature.provinceId))}）`,
      }));
  }
  if (kind === 'spirit_covenant') {
    return view.ruins.map((ruin) => ({
      value: String(ruin.ruinId),
      label: `${localizeM7RuinName(ruin.blueprintId)}（${localizeM6ProvinceId(String(ruin.provinceId))}）`,
    }));
  }
  return view.realms.map((realm) => ({
    value: String(realm.realmId),
    label: localizeM7RealmName(realm.blueprintId),
  }));
}

export function m7SettlementOptions(view: M7ViewData): readonly M7OptionSpec[] {
  return view.state.economy.settlements
    .map((settlement) => String(settlement.settlementId))
    .sort(compareStableIds)
    .map((settlementId) => ({ value: settlementId, label: localizeM6SettlementId(settlementId) }));
}

export function m7PactPatronKind(kind: M7PactKind): M7PatronKind {
  return M7_PACK.pactRule(kind).patronKind;
}

export function m7ActorCanSpend(view: M7ViewData, settlementId: string): boolean {
  const actor = actorOf(view);
  return actor !== null && canSpend(view.state, String(actor.characterId), settlementId);
}

export function m7RecipientOptions(view: M7ViewData, actorId: string | null): readonly M7OptionSpec[] {
  return view.state.characters
    .filter((character) => String(character.characterId) !== actorId && character.status === 'living')
    .sort((left, right) => compareStableIds(String(left.characterId), String(right.characterId)))
    .map((character) => ({
      value: String(character.characterId),
      label: m7CharacterDisplayName(view.state, String(character.characterId)),
    }));
}
