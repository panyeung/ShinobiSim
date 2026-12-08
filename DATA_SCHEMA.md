# Data schema — conceptual contract and M1 implementation
All IDs are stable opaque strings; content IDs namespaced. Runtime IDs never reused. All records carry schema version where needed. Time is integer world month plus ordered subevent sequence. Validate at import and command boundaries. Proposed fields below are not final TypeScript definitions.

| Entity | Essential fields |
|---|---|
| World | id, seed, calendar, ruleset, engineVersion, contentManifest, revision, rngState |
| Character | id, birth/death, location, family, attributes, health, personality, goals, activity, knowledge, roles |
| Parentage | childId, biologicalParentIds, socialParentIds |
| Relationship | fromId, toId, dimensions, updatedAt |
| Memory/Belief | ownerId, subjectId, perceivedEventId, confidence, source, timestamp, salience |
| Technique definition | contentId, components, prerequisites, costs, effects, restrictions |
| Technique instance | id, definitionId, inventorId, provenance, discoveryDate |
| Mastery | characterId, techniqueId, knowledgeLevel, masteryLevel |
| Bloodline | id, inheritanceRule, expressionRule, traits, origin |
| Province | id, terrain, adjacency, resources, controllerId |
| Settlement | id, provinceId, population, resource-account references, institutions |
| Institution | id, templateId, members, offices, policies, treasury-account reference, status |
| Contract | id, issuer, recipient, objective, escrow-account reference, deadline, status |
| Artifact | id, definitionId, makerId, ownerId, location, condition, provenance |
| Conflict | id, participants, objectives, status, orders, outcome |
| Event | id, month, sequence, type, participants, causalRefs, visibility, payload |
| Timeline | id, worldId, parentId, forkRevision, headRevision |
| Snapshot | id, timelineId, revision, checksum, schemaVersion, contentManifest |

## Implemented M1 additions

The authoritative TypeScript/Zod schema is `src/simulation/core/types.ts`.
M1 uses engine `0.2.0` / schema `2`. It adds 3–32 AI characters with birth
month and derived age, location, integer attributes, safe-integer skill XP,
2–8 open goals, at most one `train`/`travel` activity, last decision evidence
and up to 32 recent decision references. Goal cycles retain at most 32
completed records per character. M1 events are a discriminated union with an
explicit event format version; the exact legacy M0 `month_advanced` variant
remains readable in migrated history. M1 storage and migration fields are
described in `docs/M1_DESIGN.md`.

## Storage and references
Separate hot state, sparse relationship edges, content definitions and historical records. Index character location, family, membership, event date and participants. Preserve tombstones for extinct entities. Ownership uses a single authoritative relation. Derived indexes rebuild from validated data. Use discriminated unions for activities, commands and effects. Explicitly distinguish missing, unknown and false. Save migration maps old fields and IDs without rewriting objective events silently.

## M3 conceptual additions (draft)

M2 migration creates six settlements with the standard initial economy. The source format contains no M3 settlement, account, office-membership or population state and may have fewer than six living characters. In the migration transaction, sort living imported characters by stable character ID and assign the first min(6, livingCount) one-to-one to authority offices sorted by office ID; set each assigned `AuthorityOffice.holderId` and create that character's active membership in the office's settlement authority in the same transaction. Every unassigned office has `holderId:null`, no assigned member and no permissions. The approved initial aggregate population is 1,000 for each settlement, supplied by versioned content and copied during new-world creation and M2 migration; named characters are not included in this value. Six distinct living office holders are required and any additional starting characters must be individually defined; no procedural population generator is added. Do not infer authority from inspection focus.

M3 adds versioned province/route content, settlement-owned economy accounts and a state-only ledger, politics offices/delegations/control binding, contract state and events with exclusive `budgetClass` attribution. Settlement account balances are the sole stored quantities; settlement and institution records keep account references rather than duplicate stock or treasury values. State owners and command paths are specified in `docs/M3_DESIGN.md`; engine 0.5.0/schema 5 and M3 eventFormatVersion 3 are selected. The M3 Zod schemas in `src/simulation/core/types.ts` are the frozen executable validators for this scope. At the 2026-12-03 shared-contract review checkpoint, the five focused suites passed 129/129 and producer/store/migration integration was still pending; later integrated and acceptance evidence is recorded in docs/M3_TEST_PLAN.md. Version 5 persists `currentMonthEventCount` (0..1,000), `currentMonthBirthCount` (0..32) and sorted unique `currentMonthCommandExecutionIds` (0..64), keyed by `clock.monthIndex` and reconciled to the complete durable archive. The selected world cap is 256 total character records/64 living; goal/activity/completed-teaching bounds use that capacity. M3 migration sets controlled character and imported clan membership to null regardless of inspection focus, preserves source parentage, records an origin distinct from new worlds, and binds migration lineage to the validated complete source history; an identical source snapshot is idempotent and a changed snapshot conflicts. Every new world starts with eight provinces and exactly six settlements; M2 migration also creates six settlements with the standard starting economy. The universal settlement-count cap remains open, and the approved event budget covers only the fixed six-settlement scenario. The initial economy rates and stocks are selected in `docs/M3_DESIGN.md`; issuer-named delivery destinations, settlement-to-settlement public transfers, state-only ledger entries and one monthly summary event per settlement are selected. The director selected a 1,000-event monthly cap, 64 event-producing command-month executions, 48 simultaneous active contracts, five events per non-advance command and five monthly events per active contract. The event bundles and exclusive budget classes are specified in docs/M3_DESIGN.md for the pinned six-settlement scenario; the pure guard and normative event-bundle catalog pass 54 focused tests, including M3-CORE-17 capacity ceilings. Independent static review of the bundle proof passed, and the archive adapter has separate history tests. At the shared-contract review checkpoint, actual producer emission, archive-derived counters and engine/store wiring were unverified, so 960 was not yet a runtime claim. Later integrated evidence is recorded in docs/M3_TEST_PLAN.md. The selected new-world mapping has six distinct living office holders, with the S1 holder controlled; month 0 emits one initialization event per named character. M2 migration appends a marker and only history-proven missing initialization events (at most 33 for accepted M2). Imported office records are mapped in the migration transaction by stable character ID to office ID, creating active membership in each assigned settlement authority; unmatched offices remain vacant and permissionless. Death-created vacancies use M2 succession ranking. Initial population is explicit versioned content: six distinct living office holders are required and any additional starting characters must be individually defined; no procedural population generator is added. The shared schemas and stable content records were independently reviewed with no blocker, and the focused regression passed 129/129 tests; the shared contract is frozen for implementation. The universal settlement-count cap also remains open. Delegation expiry is inclusive through its named month; balances/stocks/monthly rates are 0..1,000,000,000, contract quantities 1..1,000,000,000, zero is valid and overflow rejects atomically; `WorldState` stores active contracts only and terminal settlement/delivery idempotency comes from the complete validated archive. M3 `WorldState` and archive header mirror `contractFactsStartSequence` (covered by the state and portable-history checksums); the floor cannot advance past that point, and writes compare the durable head revision again at commit. NPC reward accounts use the lowest stable ID among settlement accounts the recipient is currently authorized to debit. The director approved retaining outer portable save version 1 and using separate durable-header and nested portable-history version 2 constants; source-validator compatibility is still pending M2-fixture verification.

## M3 schema 5 persisted-contract draft

This is the frozen field contract for the selected six-settlement scenario. The TypeScript/Zod schema implements the approved fields and cross-references below. The director has selected engine/schema versions, later-birth office/clan inheritance, and month-aligned ledger checkpoint compaction. M2-import clan affiliation is selected as null for all imported characters because M2 has no clan relation. Stable IDs and strict content-record field shapes are listed below; the approved production population is 1,000 per settlement. The frozen six-settlement scope records schema fields and cross-reference invariants across code, this document, and the test plan; the universal settlement-count cap remains open for a later stage. Frozen schemas reject unknown fields. M3 v5 accepts exactly the six selected settlements and has no command that adds or removes them; the universal settlement-count cap for later stages remains open and is not inferred from this fixed M3 scope. Existing M2 location, route-edge, goal-template and in-flight activity IDs remain unchanged during migration.

### M3 stable content identifiers and partial content

The approved abstract labels map to these namespaced content IDs. P1-P3 retain their existing M1 location IDs. The listed character IDs are template IDs; each world's runtime character ID remains derived by the existing world-and-template rule. New definitions use content version `1.0.0`. `createM3MapRegistry()` supplies the five added provinces, twelve directed route edges, six settlement economy records, two clan membership groups, six authority-office assignments and six complete initial holder templates. Settlement definitions carry the selected food/materials/currency rates, opening balances and approved `initialPopulation: 1,000` for each settlement. Test fixtures may provide other in-range values, which participate in the content hash but do not change the production baseline. Office definitions bind each settlement and holder to its clan, scoped permissions and control flag. Holder templates use localization keys, the existing M1 aptitude/attribute ranges and adult-age samples, train-only goals, and no initial kinship. The M1 pack remains unchanged.

| Content | Label or direction | Stable ID |
|---|---|---|
| Province | P1 | `shinobi-m1:location-hidden-leaf` |
| Province | P2 | `shinobi-m1:location-river-crossing` |
| Province | P3 | `shinobi-m1:location-training-ground` |
| Province | P4-P8 | `shinobi-m3:province-p4` through `shinobi-m3:province-p8` |
| Added route edge | P1 to P4 / P4 to P1 | `shinobi-m3:route-p1-to-p4` / `shinobi-m3:route-p4-to-p1` |
| Added route edge | P4 to P5 / P5 to P4 | `shinobi-m3:route-p4-to-p5` / `shinobi-m3:route-p5-to-p4` |
| Added route edge | P5 to P6 / P6 to P5 | `shinobi-m3:route-p5-to-p6` / `shinobi-m3:route-p6-to-p5` |
| Added route edge | P6 to P7 / P7 to P6 | `shinobi-m3:route-p6-to-p7` / `shinobi-m3:route-p7-to-p6` |
| Added route edge | P7 to P8 / P8 to P7 | `shinobi-m3:route-p7-to-p8` / `shinobi-m3:route-p8-to-p7` |
| Added route edge | P8 to P3 / P3 to P8 | `shinobi-m3:route-p8-to-p3` / `shinobi-m3:route-p3-to-p8` |
| Settlement | S1-S6 | `shinobi-m3:settlement-s1` through `shinobi-m3:settlement-s6` |
| Clan | S1-S3 / S4-S6 | `shinobi-m3:clan-s1-s3` / `shinobi-m3:clan-s4-s6` |
| Authority office | S1-S6 | `shinobi-m3:office-authority-s1` through `shinobi-m3:office-authority-s6` |
| Resource | food / materials / currency | `shinobi-m3:resource-food` / `shinobi-m3:resource-materials` / `shinobi-m3:resource-currency` |
| Initial office-holder template | S1-S6 | `shinobi-m3:character-holder-s1` through `shinobi-m3:character-holder-s6` |

### Versioned content record shapes

The M3 content pack uses strict, versioned records. `location` is `{displayKey}` with a non-empty localization key. `route_edge` is `{fromLocationId,toLocationId,durationMonths}`, where endpoints are non-empty IDs and duration is an integer from 1 through 1,200 months; both endpoints must resolve in the combined M1/M3 province set. `m3_settlement` is `{provinceId,initialPopulation,economy}`: incomplete authoring data may use `null`, but the approved production pack sets each population to 1,000 and world creation rejects unresolved values. Population is an integer in `0..1,000,000,000`; it is explicit state and does not determine current production or consumption rates. `economy` contains exactly one entry for each of the three resource IDs, each with integer production, consumption and opening balance in `0..1,000,000,000`.

`m3_clan` is `{initialMemberTemplateIds}`, exactly three unique character-template IDs. `m3_authority_office` is `{settlementId,clanId,initialHolderTemplateId,controlsNewWorld,permissions}`; cross-record validation requires the referenced settlement, clan and holder to exist, each initial holder and settlement to appear exactly once, and the selected two settlement-scoped permissions to match the office's settlement. `character_template` accepts optional non-empty `displayNameKey`, one to sixteen `initialLocationIds`, `birthMonthOffset` in `-1,200..0`, a two-value aptitude range in `5,000..15,000` basis points, per-attribute ranges in `0..10,000`, two to eight goal template IDs, and optional per-skill initial XP in `0..1,000,000,000`. M3's six holder records further use adult ages, the approved M1 attribute/aptitude ranges, train-only goals, localization keys and no initial kinship.

These shapes and cross-record checks are implemented by the strict registry schemas and pinned-map tests. The six production population values are approved at 1,000 each; generated fixtures may use in-range alternatives to test content-hash behavior. This section records the field contract but does not itself freeze M3 or authorize subsystem implementation.

P1-P8 and S1-S6 display labels follow the approved abstract content table. The S1 holder template is the new-world control binding. Existing M1 route edge IDs and definitions are preserved; the added directed IDs above encode the six approved bidirectional links.

### World state and event envelope

M3 `WorldState` retains the M2 fields and adds `origin`, `politics`, `economy`, `contracts`, `contractFactsStartSequence`, `currentMonthEventCount`, `currentMonthBirthCount` and `currentMonthCommandExecutionIds`. `origin` is exactly `'new'` or `migrated:<64 lowercase hex SHA-256 digits>`. World identity is `deriveStableId('world', canonicalJson([ENGINE_VERSION, SCHEMA_VERSION, content.hash, seed, origin]))`, with engine `0.5.0` and schema `5`.

The shared owner has added a separate draft `m3WorldStateSchema` and `M3WorldState` type in `src/simulation/core/types.ts`; the historical `worldStateSchema` remains schema 4 and continues to reject schema-5 states and v3 events. The M3 schema applies the selected top-level capacities, identity derivation, archive-floor/fact-boundary, current-month counter ranges, active-contract shape, per-month ledger limits/reconciliation, six-office slice, contract-bound province goal/travel activity, stable unique account IDs, one account per settlement/resource, and exact active-contract escrow/resource/balance links. It also checks that `tickCount` matches the month, character age matches birth month, and retained event IDs match their sequence. It checks living office holders and active authority membership, settlement-to-office mappings, unique office and clan membership keys, one active clan per character, mutually exclusive office holdings, unique delegations from current holders to living delegates, inclusive expiry and settlement-scoped permission subsets. M3 portable history validates memory references against typed character participants; portable archive validation checks province-control keys, every character location, and exact S1–S6 identity/placement against pinned map content. The schema-4 M2 validator retains its string-participant rule. `createM3ParticipantResolver` in `src/simulation/core/invariants.ts` builds a typed lookup from M3 state, caller-supplied pinned province IDs and validated archive history. It resolves terminal contract IDs and deleted escrow accounts only from matching `contract_created` facts, and revoked delegation IDs from `delegation_granted` facts. The archive complete-month validator and portable-history validator invoke this resolver. The M3 command engine, durable store, migration and app do not yet have callers. Durable history completeness, IndexedDB counter reconciliation, and wiring those remaining paths are integration work after contract freeze.

| Field | Schema bound | Invariant |
|---|---|---|
| `characters` | max 256 records, max 64 living | Every living character has 2–8 open goals; deceased characters have none. |
| `goals` | max 8,704 total | 64 living characters may have up to 8 open + 32 completed each; other 192 records may retain up to 32 terminal goals each. |
| `activities` | max 64 | At most one active activity per living character; bound M3 travel references its contract and goal. |
| `parentage` | max 256 | Existing M2 parentage schema and causal references remain valid. |
| `relationships` / `mentorLinks` | max 8,192 each | Preserve M2 schemas and uniqueness rules. |
| `memories` | max 16,384 | 256 records × 64 per character. |
| `completedTeachings` | max 65,280 | One record per ordered distinct character pair: 256 × 255. |
| `contracts` | max 48 | Active `open`/`accepted` records only. Terminal state is read from durable archive facts. |
| `accounts` | max 66 total | Exactly one settlement account exists for each of the six settlements and three resources (18 total); each active contract adds exactly one funded escrow account. Checkpoint balances reconcile against every live account. |
| `offices` / active `delegations` | six offices in the fixed scenario / max 64 delegations | Office IDs and `delegationId` values are unique; the delegation key is also unique by `(officeId, delegateId)`. |
| `contractFactsStartSequence` | integer `1..eventSequence` | Exactly matches the durable header; for `origin:'new'` it is sequence 1, the first initialization event; for migrated worlds it is the `world_migrated` marker sequence. Archive floor may never pass it. |
| `currentMonthEventCount` | integer `0..1,000` | Reconciles to all durable events in `clock.monthIndex`, including migration additions and later same-month commands. |
| `currentMonthBirthCount` | integer `0..32` | Reconciles to current-month `character_born` events. |
| `currentMonthCommandExecutionIds` | sorted unique array, max 64 | One ID per successful event-producing command-month execution. Legacy copied events, initialization and migration additions consume no target execution slot. |

The current-month key is `clock.monthIndex`; no separate counter-month field is stored. Each committed advance month receives one derived execution ID and resets the counters only after incrementing the month. Initialization events are charged to month 0. Migration starts its command-execution set empty and carries the source-month event/birth counts plus migration additions. A source month is countable only if the validated contiguous archive includes its first event; otherwise migration rejects before writes. For the migration month use `effectiveTotal=max(1,000, sourceMonthCount+migrationEventCount)` and include later M3 events in that same counter. A valid accepted-M2 current month has at most 97 events: the source invariant checks its chronological current-month suffix when characters exist, and a characterless world emits only the month marker. With at most 33 migration additions, the migrated count is at most 130 and `effectiveTotal` remains 1,000; this bound applies only to the copied current month.

Every newly emitted M3 event has `eventFormatVersion:3`, event ID, month, sequence, strict variant payload, `participants: EntityRef[]` (max 32), `causalRefs` (max 64), `visibility:'objective'`, exactly one `budgetClass`, and `commandExecutionId: CommandId|null`. `EntityRef` is `{kind:'character'|'province'|'settlement'|'account'|'office'|'clan'|'contract'|'delegation', id:string}`. `budgetClass` is one of `inherited_pipeline`, `economy_monthly`, `contract_monthly`, `politics_monthly`, `public_command`, `initialization`, or `migration`. Canonical JSON UTF-8 event size is at most 4,096 bytes. Public-command events carry that command-month execution ID; monthly effects carry the month's advance execution ID; creation/migration events carry null. Preserved M2 events retain their original envelope and are validated under pinned M2 rules, not rewritten.

The M3 event union preserves historical M2 payloads unchanged; newly emitted M3 events use strict schemas. Exact payloads are:

| Variant | Payload fields and constraints |
|---|---|
| `world_migrated` | `sourceWorldId`, `sourceChecksum`, `sourceEngineVersion`, `sourceSchemaVersion`, `targetEngineVersion`, `targetSchemaVersion`, and sorted `officeAssignments[]` of `{officeId,characterId}` for the stable-ID migration mapping; M2 migration source is pinned to engine `0.4.0` / schema `4`, and target to `0.5.0` / schema `5`. Its M3 envelope is v3; copied historical M2 events remain unchanged. |
| `character_initialized` | `characterId`, `templateId`, nullable `clanId`, sorted unique `officeMembershipOfficeIds`; new-world records carry versioned content assignments, and migration re-emissions carry the target's derived office assignments. |
| `character_born` | `characterId`, `biologicalParentIds`, `socialParentIds`, nullable `affiliationParentId`, nullable `inheritedClanId`, sorted unique `inheritedOfficeMembershipOfficeIds`; `affiliationParentId` is the lowest stable-ID living character in the deduplicated biological/social parent union at birth, or null when none is living. Clan and office membership are copied only from that parent; no fallback occurs when its clan or membership set is empty. The M3 event records the resolved facts without adding events to the three-event birth bundle; historical M2 payloads remain unchanged. |
| `parentage_established` | `childCharacterId`, `biologicalParentIds`, `socialParentIds`; the M3 envelope is versioned while historical M2 payloads remain unchanged. |
| `settlement_month_settled` | `settlementId`; `resources[]` sorted by `resourceId`, with `produced`, `requested`, `consumed`, `shortfall`, `balanceAfter`. `shortfall=requested-consumed`; all quantities are bounded integers. |
| `resources_transferred` | `sourceAccountId`, `destinationAccountId`, `resourceId`, `requested`, `transferred`, `shortfall`, `contractId`, `deliveryId`, `receiptFingerprint`. Generic transfer requires the last three to be null and `transferred=requested`, `shortfall=0`; linked delivery requires all three non-null and `shortfall=requested-transferred`. |
| `contract_created` | `contractId`, `issuerCharacterId`, `issuerOfficeId`, `issuerAccountId`, `escrowAccountId`, full discriminated `objective`, `deadlineMonthIndex`, `rewardResourceId`, `rewardQuantity`. Objective is `{kind:'reach_province',targetProvinceId}` or `{kind:'deliver_resource',resourceId,quantity,destinationAccountId}`. |
| `contract_accepted` | `contractId`, `recipientCharacterId`, derived `rewardAccountId`. |
| `contract_delivery_progressed` | `contractId`, `deliveryId`, `requested`, `transferred`, `shortfall`, `cumulativeDelivered`; `shortfall=requested-transferred`. |
| `contract_completed` | `contractId`, fixed `outcome:'completed'`, `settledAmount`, `settledResourceId`, `issuerAccountId`, non-null `recipientCharacterId`, non-null `recipientAccountId`. |
| `contract_failed` | `contractId`, fixed `outcome:'failed'`, `reason:'deadline'|'recipient_death'`, `settledAmount`, `settledResourceId`, `issuerAccountId`, nullable `recipientCharacterId`, nullable `recipientAccountId`; `budgetClass:'contract_monthly'` only. For `reason:'deadline'`, both recipient fields are null only when expiry occurs before acceptance and are both non-null when an accepted contract expires. For `reason:'recipient_death'`, both are non-null. |
| `contract_cancelled` | `contractId`, fixed `outcome:'cancelled'`, `reason:'issuer_request'|'recipient_request'`, non-null `cancelledByCharacterId`, `settledAmount`, `settledResourceId`, `issuerAccountId`, nullable `recipientCharacterId`, nullable `recipientAccountId`; `budgetClass:'public_command'` only. For an open-contract `issuer_request`, both recipient fields are null; accepted-contract cancellation by either authorized party requires both non-null. `recipient_request` is valid only for the accepted recipient. |
| `contract_settled` | `contractId`, `outcome:'completed'|'failed'|'cancelled'`, `amount`, `resourceId`, `sourceAccountId`, `destinationAccountId`; unique by `contractId`. |
| `controlled_character_changed` | `previousCharacterId`, nullable `nextCharacterId`, fixed `reason:'succession'`; null next character means observer mode after no eligible heir. |
| `office_vacated` / `office_filled` | Vacancy: `officeId`, non-null `previousHolderId`, `reason:'holder_death'`. Fill: `officeId`, non-null `nextHolderId`, `reason:'succession'`. Migration bootstrap emits neither event. |
| `delegation_granted` / `delegation_revoked` | Both carry `delegationId`, `officeId`, `grantorId`, `delegateId`, sorted non-empty `permissions`, and nullable `expiresMonthIndex`. Grant is `public_command` only. Revoke has `reason:'explicit'|'death'|'expiry'`: explicit is `public_command`; death and expiry are `politics_monthly`. A delegation affected by death/expiry in the same resolution emits once with reason `death`. |
| `activity_interrupted` | Discriminated union: inherited teaching interruption is the unchanged `{activityId,actorId,reason:'teacher_died'|'learner_died'}` payload; a bound M3 travel interruption is `{activityId,actorId,reason:'CONTRACT_TERMINAL',contractId}`. Only the contract owner emits the latter before removing its bound route. |

All IDs are stable IDs from the referenced state; integers use the bounds defined in this schema; all participant/causal references must resolve. A public delivery receipt is unique by `(contractId,deliveryId)`.

### Economy and politics slices

```ts
type ResourceId = 'shinobi-m3:resource-food'
  | 'shinobi-m3:resource-materials'
  | 'shinobi-m3:resource-currency';
type SettlementAccount = {
  kind:'settlement'; accountId:string; settlementId:string;
  resourceId:ResourceId; balance:number; // integer 0..1_000_000_000
};
type EscrowAccount = {
  kind:'escrow'; accountId:string; contractId:string;
  resourceId:ResourceId; balance:number; // integer 1..1_000_000_000 while active
};
type LedgerEntry = {
  entryId:string; monthIndex:number; accountId:string; resourceId:ResourceId;
  delta:number;
  reason:'production'|'consumption'|'public_transfer'|'escrow_deposit'
    |'escrow_payment'|'escrow_refund'|'contract_delivery';
  counterpartyAccountId:string|null; contractId:string|null;
  commandExecutionId:string|null;
};
type EconomyState = {
  settlements:Array<{settlementId:string;provinceId:string;population:number}>; // exactly six in M3 v5; no M3 command adds or removes settlements
  accounts:Array<SettlementAccount|EscrowAccount>; // six × three plus at most 48 escrow = 66
  ledgerCheckpoint:{throughMonthIndex:number|null;throughSequence:number;balancesByAccountId:Record<string,number>};
  ledger:LedgerEntry[]; // max 936 entries across current and preceding whole months
  ledgerSequence:number; // monotonic total sequence, not reset by compaction
};
type PoliticsState = {
  controlledCharacterId:ActorId|null;
  provinceControlById:Record<string,string|null>;
  settlementAuthorityById:Record<string,string>; // settlementId -> officeId
  clans:Clan[]; clanMemberships:ClanMembership[]; memberships:OfficeMembership[];
  offices:AuthorityOffice[]; delegations:Delegation[]; // max 64 active
};
```

`ClanMembership` is `{clanId,characterId,status:'active'|'inactive'}`, unique by `(clanId,characterId)`, with at most one active clan per character. `OfficeMembership` remains unique by `(officeId,characterId)`; one character may hold memberships in multiple settlement authorities.

Settlement account ID is `deriveStableId('account',settlementId+'|'+resourceId)`; escrow ID is `deriveStableId('account','escrow|'+contractId+'|'+resourceId)`. There is exactly one balance per settlement/resource pair; no settlement or institution record duplicates stock. A settlement is `{settlementId,provinceId,population}`; population is an integer in `0..1,000,000,000`, is not a resource account, and does not determine the selected production/consumption rates. A ledger entry is `{entryId,monthIndex,accountId,resourceId,delta,reason,counterpartyAccountId,contractId,commandExecutionId}`: `entryId` is `formatSequenceId('ledger',ledgerSequence)` with a strictly increasing global `ledgerSequence` in `1..Number.MAX_SAFE_INTEGER`; `monthIndex` is an integer in `0..119,987` (Year 1 Month 1 through Year 9999 Month 12, matching `core/clock.ts`); `delta` is a nonzero signed safe integer with absolute value at most 1,000,000,000; `reason` is exactly `production|consumption|public_transfer|escrow_deposit|escrow_payment|escrow_refund|contract_delivery`; `counterpartyAccountId`, `contractId` and `commandExecutionId` are explicitly nullable, and references must match the operation. Paired transfers must reconcile opposite deltas under both actual account IDs; escrow deposits must originate from a settlement account and target the contract-derived escrow account. Entries are state-only. Initial and migration account balances are the genesis checkpoint baseline and create no ledger entries. `ledgerCheckpoint.throughMonthIndex` is null before any month has been compacted; then `throughSequence` is 0 and `balancesByAccountId` contains that baseline. Otherwise it is the greatest fully compacted month, and `throughSequence` is the greatest ledger sequence folded through that month. The retained ledger contains only whole months later than `throughMonthIndex`; no month is split between checkpoint and suffix. For a world at month M, retain at most the complete month M-1 and current month M; when M >= 2, compact through M-2. Thus the suffix is at most two month buckets and 936 entries (468 per month); month 0 and 1 retain their entries until a complete month can be folded. For each live account, its current balance equals its checkpoint balance (zero when absent) plus retained suffix deltas. A removed terminal escrow may be absent only after its reconstructed balance is zero; compaction then drops its checkpoint key. `ledgerSequence` never resets. An operation that would exceed 468 ledger entries in one month rejects atomically with `LEDGER_MONTH_BUDGET_EXCEEDED`. Every active contract has exactly one escrow account whose derived ID, resource and balance match its promised reward; every escrow belongs to one active contract. Issuer, reward and delivery-destination references resolve to settlement accounts of the matching resource. Escrow is removed at terminal settlement only when its balance is zero. Monthly production/consumption/shortage is aggregated into one summary event per settlement. Currency has no recurring production, consumption or loss; settlement treasury plus escrow remains exactly 144. Checkpoint/save/load/portable-import reconciliation and the 8 MiB portable-export refusal remain required.

An `AuthorityOffice` is `{officeId,settlementId,holderId:ActorId|null,mutuallyExclusiveGroupId}`. An `OfficeMembership` is `{officeId,characterId,status:'active'|'inactive'}` and unique by `(officeId,characterId)`. A `Delegation` is `{delegationId,officeId,grantorId,delegateId,permissions:ScopedPermission[],expiresMonthIndex:number|null}` and has unique `delegationId` values and a unique `(officeId,delegateId)` key. Permissions are exactly `account.spend:<settlementId>` and `contract.issue:<settlementId>`; a delegation is a same-settlement subset of its grantor's current permissions and remains valid through the named month. At birth, combine unique biological and social parent IDs, filter to living parents, and choose the lowest stable character ID regardless of membership. Copy all of that parent's active settlement-authority memberships, including an empty set; do not fall through to another parent. Membership alone grants no office permission. Office succession does not require prior membership: the selected M2-ranked heir receives active membership in the office authority atomically with appointment. Clan birth membership is stored in `ClanMembership`: use the same lowest-stable-ID living biological/social parent selected above, and copy that parent's active clan membership if present; otherwise leave the newborn without a clan. Do not fall through to another parent. The M3 `character_born` event records this parent as `affiliationParentId`, or null when no parent is living. Fresh worlds create two versioned clans with three initial members each: the S1-S3 office holders belong to the first and the S4-S6 office holders to the second. Any additional character's clan assignment is explicit versioned content. M2 import leaves every character clanless because M2 has no clan relation; preserve source parentage without inferring clans from office mapping, location or focus.

### Active contract and command shapes

An active contract is exactly `{contractId,issuerCharacterId,issuerOfficeId,issuerAccountId,recipientCharacterId|null,recipientRewardAccountId|null,escrowAccountId,objective,deadlineMonthIndex,rewardResourceId,rewardQuantity,status:'open'|'accepted',deliveredQuantity}`. Its issuer character and issuer office must resolve; the issuer office must govern the issuer account's settlement, without requiring the historical issuer to remain its current holder. An accepted contract's recipient must resolve to a living character. `objective` is exactly `{kind:'reach_province',targetProvinceId}` or `{kind:'deliver_resource',resourceId,quantity,destinationAccountId}`. A delivery destination is issuer-selected at creation, must be a distinct settlement account from the issuer source, and cannot be escrow. The reward account is derived on acceptance as the lowest stable account ID the recipient currently has authority to debit. Delivery progress is bounded by objective quantity; each transfer's requested quantity must not exceed the remaining objective quantity or it rejects atomically with `DELIVERY_EXCEEDS_REMAINING`; stock shortage within the accepted quantity remains a partial transfer and records its exact shortfall. Active contract targets and every archived `contract_created` reach-province target are checked against the pinned map content on world/archive validation.

Strict M3 command payloads are: `start_travel{actingCharacterId,contractId}`; `create_contract{actingCharacterId,issuerAccountId,objective,deadlineMonthIndex,rewardResourceId,rewardQuantity}`; `accept_contract{actingCharacterId,contractId}` (the reward account is derived); `transfer_resources{actingCharacterId,sourceAccountId,destinationAccountId,resourceId,quantity,contractId?,deliveryId?}` with requested `quantity` in `1..1,000,000,000`; `cancel_contract{actingCharacterId,contractId}`; `set_delegation{actingCharacterId,officeId,delegateId,permissions,expiresMonthIndex}` where `permissions` is non-empty, unique and sorted by `compareStableIds`; and `revoke_delegation{actingCharacterId,delegationId}`. Public transfers require distinct settlement-owned source/destination accounts and cannot address escrow. The persistence query `readArchivedContractFacts(worldId,expectedRevision,contractId,deliveryId?)` returns requested terminal/receipt facts from one validated head/header/all-batches snapshot or fails closed.

At the M3 shared-contract review checkpoint, `src/simulation/core/commands.ts` exported these payloads through the strict `m3CommandSchema` and `M3PublicCommand` type, separate from the schema-4 command union. `commandFingerprint` accepted both versions and retained the same intent fields; engine dispatch, rejection handling and archive-backed counter enforcement were then unwired. Later integration and acceptance evidence is recorded in `docs/M3_TEST_PLAN.md`.

The selected new-world office/roster IDs and complete holder templates are recorded in versioned content and independently reviewed; wiring them into world creation remains shared-owner work. The later-birth office/clan inheritance rule is selected and specified above. The M2 migration office mapping remains transaction-time stable character-ID to office-ID assignment; it does not use the birth-membership rule.

## M4 schema 6 shared contract (frozen 2026-12-05; implementation in progress)

M4 content `1.0.0` execution boundary: the current binder accepts only `targetRuleId` values `hostile_living` and `hostile_incapacitated`, `damageType:'blunt'`, and empty `counterTechniqueIds`. Other values remain in the strict schema shape but are rejected by `m4Content` until R2/R4 define and test their executable semantics.

M4 uses engine `0.6.0`, world schema `6`, event format `4`, durable header/history format `3`, and keeps portable outer format `1` and the 8 MiB export refusal. The schema-4 M2 and schema-5 M3 validators remain separate and unchanged. Every M4 world, including a fresh world, has exactly one v4 `world_upgraded` marker after the complete frozen M3 archive-event union (format-less, formats 1, 2 and 3) and before all other v4 events. `worldUpgradedSequence` in state, durable header and portable history pins the marker's positive sequence. The complete available archive must contain exactly one `world_upgraded` at that sequence; no v4 event may precede it, and all later events are v4. The rolling `state.events` window validates only its retained sequence range against this boundary and does not require the marker to remain in the window. M4 rejects a missing, duplicate, misplaced or wrong-version marker in complete history. Source M3 events remain byte-identical. `sourceHistoryDigest` is lowercase SHA-256 hex over canonical JSON `{archiveFloorSequence,legacyEventsUnavailable,events}` for the validated available range only; it does not claim unavailable history before the floor. `migrationId` is lowercase SHA-256 hex over canonical JSON `[sourceWorldId,sourceArchiveFloorSequence,sourceLegacyEventsUnavailable,sourceHistoryDigest,targetContentHash]`, exactly 64 lowercase hex characters. A migrated target uses `targetOrigin='migrated:'+migrationId`; a fresh target uses `targetOrigin='new'`. The target `worldId` is `deriveStableId('world', canonicalJson([M4_ENGINE_VERSION, M4_SCHEMA_VERSION, targetContent.hash, seed, targetOrigin]))`. Repeated identical inputs are idempotent; changed source range or target content conflicts. Fresh M4 creation uses a private M3 bootstrap: `sourceWorldId`, source floor/unavailable count and `sourceHistoryDigest` are computed from that ephemeral bootstrap's available M3 archive range; `migrationId` is computed by the same formula but is not included in fresh `origin`, which remains exactly `new`. The intermediate schema-5 state is never exposed to commands, workers, UI, or persistence.

The schema-6 state is the validated M3 world shape plus the following fields and version changes:

| Field | Schema bound | Invariant |
|---|---|---|
| `healthByCharacterId` | exactly one entry for every character record | Key equals `HealthState.characterId`; includes living and deceased characters. Every reference resolves; captor and captive differ. |
| `worldUpgradedSequence` | positive safe integer | Pins the sole `world_upgraded` sequence in complete durable/portable history; the rolling state event window may no longer contain that event. |
| M4 office/delegation permission validation | closed union `account.spend:<settlementId> \| contract.issue:<settlementId> \| combat.command:<provinceId>`; sorted, unique, max 2 per delegation | M4 office combat permission is derived from its pinned `officeId → combatProvinceId` authority map; each delegation must be a subset of its source office's permissions, and every delegated `combat.command:<provinceId>` must equal that office's mapped province. The schema-6 validator receives the pinned map explicitly. M2/M3 permission schemas remain unchanged. |
| `currentMonthEventCount` | integer `0..1,200` | Equals the number of retained events whose month equals `clock.monthIndex`; M4 rolling event window is at most 1,200. |
| `currentMonthCommandExecutionIds` | sorted unique, max 64 | Rebuilt from event groups across v3 and v4; includes public combat/escape/release commands and the month's advance execution. |
| `currentMonthCombatEncounterCount` | integer `0..1` | Equals current-month `combat_encounter_started` events and resets only on advance. |
| `eventSequence` / `events` | existing safe sequence bounds / max 1,200 retained | Frozen M3 archive-event prefix and v4 suffix are contiguous and validated with their version-specific schemas. |
| `character.deathCause` | `null | 'age' | 'combat'` | M4 v4 `character_died` agrees with the character record. M2/M3 still accept only their frozen `null | 'age'` schema. |

```ts
type InjuryArea = 'head' | 'torso' | 'arm' | 'leg';
type Injury = { area: InjuryArea; level: 1 | 2 | 3; remainingRecoveryMonths: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 };
type Captivity = { captorCharacterId: ActorId; capturedMonthIndex: number };
type HealthState = {
  characterId: ActorId;
  vitality: number; // integer 0..1000
  energy: number; // integer 0..1000
  injuries: Injury[]; // max 4, unique by area, sorted by area ID
  captivity: Captivity | null;
  lastEscapeAttemptMonthIndex: number | null;
  lastCaptivityExitMonthIndex: number | null;
};
```

Non-null month indices are integers from zero through the current month. Active `captivity.capturedMonthIndex` must be greater than `(lastCaptivityExitMonthIndex ?? -1)`. An active captor is alive, not captured, and differs from the captive; capture-time province is validated from encounter facts, not inferred from a later location. For `combat_injury_applied`, `recoveryMonths` is exactly 2/4/8 for injury level 1/2/3; later `remainingRecoveryMonths` decrements independently. Deceased characters have vitality/energy zero, no active captivity, and no current injuries. Health-derived attribute penalties never write to the base character attributes. Initial upgraded living characters receive vitality/energy 1000; deceased characters receive zero; other health fields initialize empty/null. `healthByCharacterId` is state owned by `src/simulation/health/`; only the engine commits health operations with character, contract, politics, and event changes.

### M4 commands

Every M4 command retains the existing strict command envelope `{commandId,actorId,expectedRevision,kind,payload}`; `worldId` remains in the worker operation that selects the loaded world, not in the command. Schema-4/5 command schemas and fingerprints remain frozen. The M4 schema adds these strict payloads:

| Kind | Payload | Authorization / result |
|---|---|---|
| `start_combat` | `{arenaId, mode, objective, allyIds, opponentIds, ordersByCharacterId, interruptionPolicy:'none'|'important-events'}`. `mode` is `sparring|hostile`; objective is exactly `{kind:'defeat'}` or `{kind:'escape'|'capture'|'protect',characterId}`; team ID arrays are unique, stable-ID sorted, 1–3 each and mutually disjoint; each supplied rule list has 1–8 closed-schema rules and ends in unconditional `guard`. | Envelope `actorId` is the living controlled character and appears in allies. Arena province must equal every participant's current province. Opponent strategies are content-defined. Orders may cover the controlled character; overriding a teammate requires current `combat.command:<provinceId>`. At most one encounter per month. Rejection leaves state, RNG, counters, archive and revision unchanged. |
| `attempt_escape` | `{captiveCharacterId}` | Envelope `actorId` must equal the living captive and current controller; current captivity must exist. One attempt result per captive per month. |
| `release_captive` | `{captiveCharacterId}` | Living controlled envelope actor is required and must share the captive's current province, and must be the active captor or hold current `combat.command:<provinceId>`. Releases exactly one captive per command. |

Rule conditions are closed values `energy_below{thresholdBP}`, `vitality_below{thresholdBP}`, `ally_incapacitated`, `target_exposed`, `exit_open`, and `always`; thresholds are integers `0..10,000`. Actions use the closed R2 action and technique IDs; arbitrary scripts/strings are rejected. Each order list is bounded to eight. `OFFICE_PERMISSION_DENIED`, `INVALID_COMMAND`, `INVALID_STATE`, `MONTH_EVENT_BUDGET_EXCEEDED`, and the existing execution/revision rejections remain atomic; M4-only rejection literals are defined alongside the M4 command union before implementation, without widening M3's union.

`M4CommandResult` is the strict union: applied `{status:'applied',commandId,revision,duplicate:false,events}`, duplicate `{status:'duplicate',commandId,revision,duplicate:true}`, rejected `{status:'rejected',commandId,revision,code,message}`, or interrupted `{status:'interrupted',commandId,revision,duplicate:false,events,pauseReason,eventId}`. `pauseReason` is `CONTROLLED_CHARACTER_DIED|FOCUSED_CHARACTER_DIED`. The engine first commits the complete command transaction; for `start_combat`, interruption occurs only when payload `interruptionPolicy` is `important-events`; a dead controlled character takes precedence over a dead focused character, and the matching `character_died` event ID is returned. With `none`, the committed result is applied. Duplicate retries return the duplicate shape and never recommit. Reject outcomes never carry a partial revision or event list. The M4 worker protocol and UI preserve this result instead of coercing it to the M3 command union.

### M4 event envelope and payload registry

Every new event has `eventFormatVersion:4`, contiguous event ID/sequence, current `monthIndex`, closed `type`, canonical sorted `EntityRef[]` participants (max 32), causal event IDs (max 64), objective visibility, one budget class, nullable command execution ID, and a strict variant payload. Full canonical UTF-8 JSON is limited to 4,096 bytes. Existing M3 payloads are revalidated by the versioned M4 variant schema without mutation; `delegation_granted.permissions` and `delegation_revoked.permissions` additionally accept the M4 scoped permission union, sorted/unique/max two, and must map to the office settlement's P1–P6 province. v4 `character_died.cause` is `age|combat`; all other M3 payload fields and budget classes stay unchanged. M2/M3 readers reject v4 and `cause:'combat'`.

| New v4 variant | Strict payload | Budget class | Additional invariant |
|---|---|---|---|
| `world_upgraded` | `{sourceWorldId,sourceEngineVersion:'0.5.0',sourceSchemaVersion:5,sourceArchiveFloorSequence,sourceLegacyEventsUnavailable,sourceHistoryDigest,targetEngineVersion:'0.6.0',targetSchemaVersion:6,targetOrigin,targetContentVersion,targetContentHash,migrationId}` | `migration` | Exactly one in every M4 world; first v4 event; migrationId is 64 lowercase hex and targetOrigin is `new` or `migrated:<migrationId>`; digest covers available range and pinned floor/unavailable count; marker identity matches durable header. |
| `combat_encounter_started` | `{encounterId,provinceId,arenaId,mode,objectiveKind,objectiveCharacterId,allyIds,opponentIds,initialDistance}` | `combat` | Team arrays each contain 1–3 unique stable IDs and are disjoint; province equals arena and all member locations; target ID is null only for defeat, otherwise it is in participants and equals command objective. |
| `combat_round_resolved` | `{encounterId,roundIndex,actions[]}` | `combat` | Rounds are contiguous 1–8; 1–6 actions; each has actor, nullable target, action/technique IDs, nullable hit, damage 0–250, energyAfter 0–1000, nullable targetVitalityAfter (non-null only for assist), and nullable distanceAfter (non-null only for advance, equal to the updated actor-target pair distance; null for all other actions). |
| `combat_injury_applied` | `{encounterId,characterId,area,level,recoveryMonths,cumulativeDamage}` | `combat` | One per injured participant per encounter; same-area state merges by max level and recovery duration; recoveryMonths is exactly 2/4/8 for level 1/2/3. |
| `combat_capture_created` | `{encounterId,provinceId,captorCharacterId,captiveCharacterId,capturedMonthIndex}` | `combat` | Province equals started event; both characters were there at capture; captive cannot be captured twice in one encounter or twice in one month after exit. |
| `combat_encounter_resolved` | `{encounterId,roundCount,outcome,objectiveKind,objectiveCharacterId,escapedCharacterIds,capturedCharacterIds,deadCharacterIds}` | `combat` | `roundCount` is 1–8; outcome is `objective_succeeded|objective_failed|stalemate`; three sorted result lists are mutually exclusive; released captives remain in captured list and never re-enter. |
| `injury_recovered` | `{characterId,changes:[{area,remainingRecoveryMonths}]}` | `health_monthly` | 1–4 sorted unique areas; each value is integer 0–7, zero means removed; only injury changes emit this event. |
| `captive_escape_succeeded` / `captive_escape_failed` | `{captiveCharacterId,captorCharacterId,attemptKind,chanceBP,rollBP,attemptMonthIndex}` | `captivity` | Captor is non-null and resolvable historically; attempt kind `player|npc`; zero guards means chance 10000 and null roll. |
| `captive_released` | `{captiveCharacterId,captorCharacterId,reason,releaseMonthIndex}` | `captivity` | Reason `captor_died|captor_captured|authorized_command`; captor may be historically dead. |

All month fields in event payloads equal their envelope month and are not future-dated. Participant refs must match payload IDs. The complete M4 union contains all frozen M3 event variants with the same strict payloads/classes, the listed v4 variants, and the v4 death variant. No unlisted variant or budget class is accepted.

### M4 budgets and durable history

M4 does not modify `m3Budget.ts`; it introduces M4-only caps and the following monthly class matrix. Producer-to-class mapping is strict: the upgrade marker is `migration`; each `start_combat` command emits encounter events as `combat` and any death cascade retains `inherited_pipeline`, `politics_monthly`, `contract_monthly` and `captivity` as applicable; player `attempt_escape` and `release_captive` events are `captivity` but their command IDs consume public execution slots; NPC escape results are `captivity`; injury recovery is `health_monthly`; ordinary public commands retain their M3 class. One command group may therefore carry multiple classes, and every event is charged exactly once to its own class.

| Class / source | Monthly cap |
|---|---:|
| `inherited_pipeline` | 322 |
| `economy_monthly` | 6 |
| `contract_monthly` | 240 |
| `politics_monthly` | 77 |
| `public_command` | 315 without encounter; at most 310 in encounter month |
| `combat` | 22; one encounter |
| `captivity` | 128 (64 escape outcomes + 64 releases) |
| `health_monthly` | 64 |
| total hard ceiling / event window / current-month count | 1,200 |

The conservative encounter-month envelope is 1,169 (`322+6+240+77+310+22+128+64`); no-encounter arithmetic envelope is 1,152; independently summed class caps are 1,174. These are guard ceilings, not claims all maxima are jointly reachable. A `start_combat` command group may emit at most 266 events including shared death cascades (`22 combat + 7 inherited + 77 politics + 96 contracts + 64 captivity`); it consumes one of 63 non-advance execution slots. Every emitted event still counts against its own class. Any per-class, total, command, monthly encounter, or archive limit failure rejects the entire staged operation. Events from a battle death keep the M3 class and linked contract ID.

The durable M4 header and portable-history inner format are version 3. Their strict records are:

```ts
type Sha256Hex = string; // exactly 64 lowercase hexadecimal characters
type PrefixedSha256 = `sha256:${Sha256Hex}`;
type M4BudgetClass = 'initialization' | 'migration' | 'inherited_pipeline' | 'economy_monthly' | 'contract_monthly' | 'politics_monthly' | 'public_command' | 'combat' | 'captivity' | 'health_monthly';
type M4DurableHeaderV3 = {
  worldId: WorldId; formatVersion: 3; engineVersion: '0.6.0'; schemaVersion: 6;
  hashAlgorithm: 'canonical-json-sha256-v1';
  seed: string; revision: number; origin: 'new' | `migrated:${Sha256Hex}`;
  contentVersion: 'shinobi-m4@1.0.0'; contentHash: PrefixedSha256;
  sourceWorldId: WorldId; sourceArchiveFloorSequence: number; sourceLegacyEventsUnavailable: number;
  sourceHistoryDigest: Sha256Hex; migrationId: Sha256Hex; worldUpgradedEventId: EventId; worldUpgradedSequence: number;
  archiveFloorSequence: number; headSequence: number; legacyEventsUnavailable: number;
  contractFactsStartSequence: number; currentMonthIndex: number;
  currentMonthEventCount: number; currentMonthBirthCount: number;
  currentMonthCommandExecutionIds: string[]; currentMonthCombatEncounterCount: 0 | 1;
  currentMonthBudgetCounts: Record<M4BudgetClass, number>; checksum: PrefixedSha256;
};
type M4PortableHistoryV3 = {
  formatVersion: 3; worldId: WorldId; hashAlgorithm: 'canonical-json-sha256-v1'; sourceWorldId: WorldId;
  sourceArchiveFloorSequence: number; sourceLegacyEventsUnavailable: number;
  sourceHistoryDigest: Sha256Hex; migrationId: Sha256Hex; worldUpgradedEventId: EventId; worldUpgradedSequence: number;
  archiveFloorSequence: number; headSequence: number; legacyEventsUnavailable: number;
  contractFactsStartSequence: number; events: M4ArchiveEvent[]; checksum: PrefixedSha256;
};
```

All numeric fields are non-negative safe integers except floors, `contractFactsStartSequence`, and `worldUpgradedSequence`, which are positive; `worldUpgradedSequence <= headSequence`; `seed` is a non-empty string of 1–128 code units. `sourceArchiveFloorSequence <= archiveFloorSequence <= headSequence + 1`; `sourceLegacyEventsUnavailable = sourceArchiveFloorSequence - 1`, and target `legacyEventsUnavailable = archiveFloorSequence - 1`. Event sequences are contiguous from `archiveFloorSequence` through `headSequence`; execution IDs are sorted, unique and at most 64. `worldUpgradedEventId` equals the event ID at `worldUpgradedSequence`; the complete available history contains exactly one such event there. Header, history, marker, state boundary, origin, world ID and content manifest metadata must agree exactly. Each checksum covers every preceding field using the pinned `hashAlgorithm`. Portable outer format 1 is dispatched first; `state.schemaVersion=5` requires nested history format 2 and the frozen M3 reader, while `state.schemaVersion=6` requires nested history format 3 and the M4 reader. The M3 reader explicitly rejects schema 6/history 3 and remains unchanged. The portable outer envelope carries the version-matched state, target content hash and checksummed history. Compaction preserves the complete available M3 archive-event range plus M4 event order; it never rewrites or truncates source M3 history. Portable exports over 8 MiB fail with `EXPORT_TOO_LARGE` and leave the source intact. On load/import, execution groups, class counts, encounter count, event count, injury/captivity projection and migration identity are recomputed from validated available history and compared with state/header counters. A source with unavailable events before its declared floor is not treated as complete; the marker records that gap and migration does not infer missing events.

M4 content is a new `shinobi-m4` pack version `1.0.0`; existing `shinobi-m3` definitions and their hashes are unchanged. Each `m4_arena` is the strict record `{arenaId,provinceId,initialDistance,exits,hitModifierBP}`; `exits` has 1–4 unique `{exitId,open}` records. It defines exactly eight arenas `shinobi-m4:arena-p1`..`arena-p8`, one per approved province: P1=`shinobi-m1:location-hidden-leaf`, P2=`shinobi-m1:location-river-crossing`, P3=`shinobi-m1:location-training-ground`, and P4–P8=`shinobi-m3:province-p4`..`province-p8`. Initial content sets `initialDistance:'middle'`, `exits:[{exitId:'main',open:true}]`, and `hitModifierBP:0` for each. Its other closed definition kinds are `m4_technique` (`allowedDistances` is a non-empty unique subset of `close|middle|far`; `energyCost:0..1000`; `skillId`; `hitModifierBP:-10000..10000`; `damageType:blunt|cutting|piercing`; `injuryArea`; `targetRuleId:hostile_living|hostile_incapacitated|ally_incapacitated|self|none`; sorted unique `counterTechniqueIds`), `m4_combat_strategy` (the same bounded `CombatOrderRule[]` as commands), and `m4_office_authority` (`officeId`, `combatProvinceId`). Exactly six authority overlays map S1–S6 offices to P1–P6 and must satisfy `combatProvinceId ===` the pinned province of that office's M3 settlement; this equality is validated when binding M4 content. The overlay derives `combat.command:<provinceId>` without changing M3 office permission fields. Arena IDs, content IDs and references resolve within the pinned M4 manifest; changes to any M4 pack definition change `content.hash` and world identity. `start_combat` rejects unless every participant's current location equals the selected arena province.

OpenCode2 independently reviewed the shared contract on 2026-12-05 and found no blocker in the frozen M3 prefix/M4 suffix gate, target identity and origin, floor-aware digest, v4 command/result contract, format-3 records, province authority mapping, or 1,169/1,200 budget envelope. This records contract review only. The M4 module implementation and current integration, runtime, archive-size and playtest gates are summarized in `STATUS.md` and `docs/M4_TEST_PLAN.md`.
