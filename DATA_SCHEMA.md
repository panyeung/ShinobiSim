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

## M5 schema 7 frozen contract

This section is the frozen shared contract for milestone M5 (schema 7, engine `0.7.0`, event format `5`, content pack `shinobi-m5@1.0.0`). All frozen constants live in `src/simulation/core/m5Types.ts`; command schemas live in `src/simulation/core/m5Commands.ts`; the pure budget guard lives in `src/simulation/core/m5Budget.ts`. Existing M0–M4 sections above and all frozen M0–M4 validators, stores, migrations and tests are unchanged. M5 implements the approved D32 capacity (512 total character records / 128 living characters) only for new schema-7 worlds; frozen M0–M4 boundaries keep their own 256/64-derived limits. Every export/import refusal remains at 8 MiB; the portable outer envelope stays format `1`.

### A. Versions, formats, identity and M5 IndexedDB store contract

| Item | Frozen value |
|---|---|
| Engine version | `M5_ENGINE_VERSION = '0.7.0'` |
| World schema version | `M5_SCHEMA_VERSION = 7` |
| Event format version | `M5_EVENT_FORMAT_VERSION = 5` |
| Content pack | `M5_CONTENT_PACK_ID = 'shinobi-m5'`, `M5_CONTENT_VERSION = '1.0.0'`, `M5_CONTENT_PACK_VERSION = 'shinobi-m5@1.0.0'` |
| Durable header + nested portable history | `M5_DURABLE_FORMAT_VERSION = 4`, `M5_PORTABLE_HISTORY_FORMAT_VERSION = 4` |
| Portable outer envelope | stays `1` (`M5_PORTABLE_OUTER_FORMAT_VERSION = 1`) |
| M5 IndexedDB database | `M5_INDEXEDDB_DATABASE_NAME = 'shinobi-chronicles-m5'`, version `1`, object store `m5Worlds` with keyPath `worldId` |
| New content IDs | ASCII English namespaced `shinobi-m5:`; all display names/labels via `zh-CN` localization keys |

World identity follows the existing formula: `worldId = deriveStableId('world', canonicalJson([M5_ENGINE_VERSION, M5_SCHEMA_VERSION, content.hash, seed, origin]))`; controller identity is `deriveStableId('player', M5_ENGINE_VERSION + '|' + worldId + '|controller|' + seed)`. `origin` is exactly `'new'` or `migrated:<64 lowercase hex>`. Content pack and definitions use version `1.0.0`; existing `shinobi-m3` and `shinobi-m4` definitions and hashes are unchanged.

Format-4 durable header fields mirror the format-3 M4 header with M5 values: `worldId`, `formatVersion: 4`, `engineVersion: '0.7.0'`, `schemaVersion: 7`, `hashAlgorithm: 'canonical-json-sha256-v1'`, `seed`, `revision`, `origin`, `contentVersion: 'shinobi-m5@1.0.0'`, `contentHash`, `sourceWorldId`, `sourceArchiveFloorSequence`, `sourceLegacyEventsUnavailable`, `sourceHistoryDigest`, `migrationId`, `worldUpgradedEventId`, `worldUpgradedSequence` (pins the v5 marker), `archiveFloorSequence`, `headSequence`, `legacyEventsUnavailable`, `contractFactsStartSequence`, `currentMonthIndex`, `currentMonthEventCount`, `currentMonthBirthCount`, `currentMonthCommandExecutionIds`, `currentMonthCombatEncounterCount`, `currentMonthBudgetCounts` (all 13 M5 budget classes), `checksum`. Nested portable history format 4 carries `formatVersion: 4`, the same `worldId`/`hashAlgorithm`/source/migration/marker/floor/head/boundary fields, `events: M5ArchiveEvent[]` and `checksum`. The M5 reader validates schema 7 with history format 4; frozen M2/M3/M4 readers explicitly reject schema 7 / format 5 history and format-4 nested history. Existing stores (`shinobi-chronicles` v1 and `shinobi-chronicles-m4` v1) are never upgraded, deleted or rewritten by M5.

The M5 IndexedDB store uses a strict stored record `{worldId, revision, savedAtEpochMs, state, stateChecksum, header, history}` in store `m5Worlds`; save re-validates state, header, history, cache checksum and expected previous revision atomically, and load re-runs the strict schema-7 validator, archive-state validation and `sha256` state checksum before returning. Identical archive installation is idempotent; a changed conflict fails without partial writes.

### B. Capacity, recomputed bounds and event budget

D32 approved `M5_MAX_CHARACTER_RECORDS = 512` and `M5_MAX_LIVING_CHARACTERS = 128`. Every derived bound from the D32 table is recomputed from the frozen source formulas and frozen in `m5Types.ts`:

| Bound | Frozen M5 value | Derivation / status |
|---|---|---|
| `characters` / `parentage` / `clanMemberships` | 512 each | `M5_MAX_CHARACTER_RECORDS = 512`; parentage and clan memberships recomputed 256→512 |
| living characters | 128 | `M5_MAX_LIVING_CHARACTERS = 128`; 60–100 named NPCs count living named characters |
| office memberships | 3,072 | 512 × 6 settlement authority offices |
| `completedTeachings` | 261,632 | ordered distinct pairs 512 × 511 (M2 frozen 992 unchanged) |
| `memories` | 32,768 | 512 × 64; the per-character retention cap **stays** `MAX_MEMORIES_PER_CHARACTER = 64` and is enforced per owner |
| `goals` | 17,408 | `128 × (8 open + 32 retained completed) + 384 × 32 terminal = 128×40 + 384×32` (M2 frozen 1,280 unchanged) |
| `activities` | 128 | at most one active activity per living character |
| `relationships` / `mentorLinks` | 16,384 each | conservative power-of-two ceiling ≥ 128×127 = 16,256 distinct ordered pairs |
| `currentMonthBirthCount` / `MAX_BIRTHS_PER_MONTH` | 32 | frozen M2 rule retained; see birth policy below |
| `currentMonthCommandExecutionIds` | 64 | unchanged explicit rule |
| active contracts | 48 | unchanged explicit rule |
| active delegations | 64 | unchanged explicit rule |
| clans | 2–4 | 2 frozen M3 clan IDs + 2 new `shinobi-m5:clan-1`, `shinobi-m5:clan-2`; fresh worlds (`origin: 'new'`) have exactly the 4 frozen `M5_CLAN_IDS`, migrated worlds hold exactly the 2 frozen M3 clan IDs |

Birth policy (explicit): M2's explicit `create_birth` command remains the only birth mechanism. No automatic fertility or pregnancy is added in M5. Any character creation beyond 128 living characters or 512 total records rejects atomically with the existing `CHARACTER_CAP` code; the 32-per-month birth rule remains `BIRTH_MONTH_CAP`. A fresh M5 world starts with 72 living named characters, leaving 56 living headroom; three-generation campaigns therefore use the initial 72 living roster (successors already exist) plus explicit `create_birth` commands where needed. Source-validation overflow during migration rejects atomically without partial writes; old source validators already bound sources to ≤256 records / ≤64 living, so migrated worlds fit M5 limits.

Event budget constants (all frozen; M0–M4 budget files are unchanged):

| Class / bound | M5 value | Arithmetic / justification |
|---|---:|---|
| `inherited_pipeline` | 642 | M3 formula `10p + 4(L − 2p) + 2` at L=128, p=64: `640 + 0 + 2 = 642` |
| month-0 initialization ceiling | 512 | one initialization event per character record; 512 total records |
| month-0 envelope | 832 | `512 + 64×5 = 832` (64 non-advance execution slots × 5 events; conservative total cap including markers) |
| `economy_monthly` | 6 | fixed six settlements |
| `contract_monthly` | 240 | 48 active contracts × 5 monthly events |
| `politics_monthly` | 77 | 64 delegation revocations + 6 office vacancies + 6 office fills + 1 control change |
| `public_command` | 315 / 310 encounter / 320 month-0 | `63×5`, `62×5`, `64×5` |
| `combat` | 22 | max one 3v3 encounter: 1 started + 8 rounds + 6 injuries + 6 captures + 1 resolved |
| `captivity` | 256 | 128 living × 2 (one escape outcome + one release per character per month) |
| `health_monthly` | 128 | one merged recovery event per living character |
| `clan_leadership` | 4 | 4 clans × at most one leader change event per clan per month |
| `sandbox` | 64 | `set_sandbox_settings` emits one event; at most 64 command executions per month |
| `player_action` | 64 | M5 new player commands emit one event each; at most 64 executions |
| `migration` | 35 | M3 migration max 33 (`M3_MAX_MIGRATION_EVENTS`) + 1 copied v4 `world_upgraded` marker + 1 v5 `world_upgraded` marker = 35 |
| independent class-cap sum | 1,818 | `642+6+240+77+315+22+256+128+4+64+64` |
| encounter-month envelope | 1,813 | independent sum with `public_command = 310` (`−5`) |
| no-encounter arithmetic envelope | 1,796 | independent sum minus `combat = 22` |
| monthly hard cap / event window / `currentMonthEventCount` | 1,850 | chosen outer-guard headroom 32 above the 1,818 independent sum (not a producer-derived bound); strict outer defense |
| `M5_MAX_EVENTS` window | 1,850 | rolling retained state events and `currentMonthEventCount` ceiling |

Per-command event-group caps (`M5_COMMAND_EVENT_CAPS`): ordinary M2/M3/M4 commands (`create_birth`, `start_teaching`, `set_focus`, `start_travel`, `create_contract`, `accept_contract`, `transfer_resources`, `cancel_contract`, `set_delegation`, `revoke_delegation`) ≤ 5; `start_combat` ≤ 334 (`22 combat + 7 inherited + 77 politics + 96 contract + 128 captivity + 4 clan_leadership`; the captivity component equals the 128-living M5 capacity); `attempt_escape` and `release_captive` ≤ 1; `start_training`, `start_free_travel`, `avoid_conflict`, `set_sandbox_settings` ≤ 1; `advance` spans whole months with total result cap `1850 × 600 = 1,110,000` (`M5_MAX_ADVANCE_RESULT_EVENTS`, `M5_MAX_COMMAND_RESULT_EVENTS`). Every command consumes one of 64 execution IDs per month; non-advance executions are at most 63 in ordinary/migration months and 64 in month 0; `advance` is required once in each non-migration month after month 0 (and absent in month 0) and then must emit all six distinct `settlement_month_settled` rows. A migration month uses `effectiveTotal = max(nominalCap, sourceMonthEventCount + migrationEventCount)` with nominal 832 at month 0 and 1850 otherwise; copied source-month size is capped at 1,200 (frozen M4 month cap) and events without any budget class are capped at the frozen 97-event M2 source month. Independent class caps are guard ceilings, not a claim that all maxima are jointly reachable.

### C. M5 world state fields (schema 7)

Schema 7 extends the schema-6 M4 world shape and keeps all M3/M4/M2 invariants (economy, ledger checkpoints, active contracts, delegations, offices, health, parentage, goals, activities, inherited history) with these M5 fields and bounds:

| Field | Schema bound | Invariant |
|---|---|---|
| `schemaVersion` / `engineVersion` | literal `7` / literal `'0.7.0'` | Frozen M4 schema-6 and M3 schema-5 validators reject schema 7; M5 rejects schema 6 and lower |
| `events` | `M5ArchiveEvent[]`, max 1,850 | Mixed formats 1–5 accepted; prefix formats 1–4, suffix v5, pinned v5 marker at `worldUpgradedSequence`; retained window contiguous |
| `characters` | max 512, max 128 living | Each character adds `bloodlineId: string|null` and `professionId: string|null`; migrated worlds use `null`; living characters need 2–8 open goals; deceased have none |
| `goals` / `activities` / `parentage` / `relationships` / `memories` / `mentorLinks` / `completedTeachings` | 17,408 / 128 / 512 / 16,384 / 32,768 / 16,384 / 261,632 | Recomputed D32 bounds; per-owner memory retention stays 64 |
| `politics.clans` | array 2–4 of `{clanId, leaderCharacterId: ActorId|null}` | `origin: 'new'` requires exactly the 4 frozen `M5_CLAN_IDS`; `origin: 'migrated:*'` requires exactly the 2 frozen M3 clan IDs (`M5_M3_CLAN_IDS`); 0/1 clans rejected; non-null leader must be a living character with an active membership in that clan |
| `politics.clanMemberships` / `memberships` / `delegations` / `offices` / `contracts` | 512 / 3,072 / 64 / exactly 6 / max 48 | Existing M3/M4 uniqueness and authority invariants preserved |
| `sandbox` | `{settingsVersion: 1, lifespanScaleBp: integer 1000..10000}` strict | Default `10000`; see section G |
| `worldUpgradedSequence` | positive safe integer | Pins the sole v5 `world_upgraded` marker in complete history; retained rolling window validates its suffix without requiring the marker to remain when evicted |
| `currentMonthEventCount` / `currentMonthBirthCount` / `currentMonthCommandExecutionIds` | `0..1850` / `0..32` / sorted unique max 64 | Reconciles to the complete retained month across v3/v4/v5 events; migration month uses effectiveTotal |
| `healthByCharacterId` | one strict `HealthState` per character record | M4 health invariants unchanged |

M5 state validator (`createM5WorldStateSchema(officeProvinceById)`) applies canonical participant/event ordering, the v5 marker boundary (`eventFormatVersion < 5` allowed only before the pinned marker; every event after it is v5; exactly one v5 `world_upgraded` at the pinned sequence, with matching `targetOrigin` and `targetContentHash`), living-cap 128, clan-count/origin correlation (fresh ⇒ exact 4 frozen M5 clan IDs; migrated ⇒ exact 2 frozen M3 clan IDs), clan-leader membership, sandbox strictness, death-event consistency for retained v4/v5 `character_died`, and all inherited economy/contracts/ledger invariants. The v5 marker's source-version pair is `0.5.0/5` (direct M3→M5) or `0.6.0/6` (M4→M5 / fresh private-M4 bootstrap); a v4 `world_upgraded` marker may appear in the copied M4 prefix before it.

### D. M5 command catalog, rejection codes and result schemas

Every command uses the strict envelope `{commandId, actorId, expectedRevision, kind, payload}` (no `worldId` in commands). `worldId` selects the loaded world at the worker boundary. `actorId` must be the living controlled character; for commands carrying `actingCharacterId`, that field must equal `actorId` or the command rejects with `UNAUTHORIZED_ACTOR`. Closed command union (`m5CommandSchema`, 18 kinds; strict payloads reject unknown fields):

| Kind | Strict payload | Authorization / result notes |
|---|---|---|
| `advance` | `{months: 1..600, interruptionPolicy: 'none'|'important-events'}` (M2 envelope; commandId max 156 chars) | Runs monthly pipeline; interruption on important events returns `interrupted` with the death event id |
| `create_birth` | `{templateId, locationId, biologicalParentIds: ActorId[] max 64, socialParentIds: ActorId[] max 64}` (M2 shape; domain limits biological ≤2, social ≤4) | Explicit birth only; emits the 3-event v5 birth bundle; rejects `CHARACTER_CAP`/`BIRTH_MONTH_CAP` atomically |
| `start_teaching` | `{teacherId, learnerId, skillId}` | M2/M3 education rules unchanged |
| `set_focus` | `{characterId: ActorId|null}` | Free inspection focus; no authority |
| `start_travel` | `{actingCharacterId, contractId}` | Frozen M3 contract-bound shape; unchanged |
| `create_contract` | `{actingCharacterId, issuerAccountId, objective, deadlineMonthIndex, rewardResourceId, rewardQuantity}` | Frozen M3 objective union `reach_province|deliver_resource` |
| `accept_contract` | `{actingCharacterId, contractId}` | Reward account derived |
| `transfer_resources` | `{actingCharacterId, sourceAccountId, destinationAccountId, resourceId, quantity, contractId?, deliveryId?}` | Frozen M3 rules |
| `cancel_contract` | `{actingCharacterId, contractId}` | Frozen M3 rules |
| `set_delegation` | `{actingCharacterId, officeId, delegateId, permissions, expiresMonthIndex}` | Frozen M4 permission union sorted/unique max 2 |
| `revoke_delegation` | `{actingCharacterId, delegationId}` | Frozen M3/M4 rules |
| `start_combat` | M4 strict payload `{arenaId, mode, objective, allyIds, opponentIds, ordersByCharacterId, interruptionPolicy}` | Frozen M4 rules; one encounter per month; cap 334 events |
| `attempt_escape` | `{captiveCharacterId}` | Envelope actor is the captive; one result per captive per month; cap 1 event |
| `release_captive` | `{captiveCharacterId}` | Living controlled actor same province and captor or combat authority; cap 1 event |
| `start_training` | `{actingCharacterId, skillId}` | **New M5 command.** Reuses M1 training rules/activity semantics (state `Activity` kind `train`, goal-linked); actor must be living, idle, and know/register `skillId`; emits one `training_started` v5 event (`player_action`, cap 1); rejects `UNKNOWN_SKILL`, `CHARACTER_BUSY`, `CHARACTER_DECEASED`, `GOAL_CAPACITY` atomically |
| `start_free_travel` | `{actingCharacterId, destinationProvinceId}` | **New M5 command.** Unbound travel over the existing P1–P8 route graph and M1 travel progress rules (`interruptionPolicy: 'none'`); emits one `free_travel_started` v5 event (`player_action`, cap 1); rejects `UNKNOWN_LOCATION`, `LOCATION_NOT_ALLOWED`, `ALREADY_AT_DESTINATION`, `NO_ROUTE`, `CHARACTER_BUSY`, `CHARACTER_DECEASED`; M3 contract-bound `start_travel` is unchanged |
| `avoid_conflict` | `{actingCharacterId, opponentCharacterId}` | **New M5 command.** Both characters must be living, distinct and co-located in the same province (M3 same-province access rule); emits one `conflict_avoided` v5 event (`player_action`, cap 1); no combat, no injury, no reward, no RNG draw beyond command revision; rejects `UNKNOWN_CHARACTER`, `CHARACTER_DECEASED`, `ACTORS_NOT_DISTINCT`, `CHARACTERS_NOT_COLOCATED` atomically |
| `set_sandbox_settings` | `{actingCharacterId, lifespanScaleBp: integer}` | **New M5 command.** Controller authority only; integer outside `1000..10000` rejects `SANDBOX_SETTING_OUT_OF_RANGE`; equal current value rejects `SANDBOX_SETTING_UNCHANGED`; non-integer/unsafe input rejects `INVALID_COMMAND`; success updates `sandbox.lifespanScaleBp` and emits one `sandbox_settings_changed` v5 event (`sandbox`, cap 1) with `before`/`after`; missing controller authority rejects `UNAUTHORIZED_ACTOR` |

Closed rejection-code list (`M5RejectionCode`): all frozen M4 rejection literals (`M4_REJECTION_CODES`: M3/M2 rejection codes plus `INVALID_STATE`) plus exactly four M5-only literals: `SANDBOX_SETTING_UNCHANGED`, `SANDBOX_SETTING_OUT_OF_RANGE`, `NO_ROUTE`, `ALREADY_AT_DESTINATION`. M5 never widens M2/M3/M4 unions. Every rejection is atomic: state, RNG, counters, archive and revision unchanged with no partial events.

`m5CommandResultSchema` is the strict M4-shaped union: `applied {status,commandId,revision,duplicate:false,events}`, `duplicate {status,commandId,revision,duplicate:true}`, `rejected {status,commandId,revision,code,message}`, or `interrupted {status,commandId,revision,duplicate:false,events,pauseReason,eventId}`. `pauseReason` is `CONTROLLED_CHARACTER_DIED|FOCUSED_CHARACTER_DIED`; interruption requires payload `advance` or `start_combat` with `important-events`, controlled death takes precedence, and `eventId` names the one `character_died` event. Events in results are emitted v5 events only (never `world_upgraded`) with non-null `commandExecutionId`; duplicate retries never recommit; rejected results never carry events. `m5CommandFingerprint` hashes `{actorId, kind, payload}` without `expectedRevision` for idempotency.

### E. M5 v5 event catalog, budget classes and envelope

Every newly emitted M5 event has `eventFormatVersion: 5`, contiguous sequence event ID `evt_<6+ base36>`, `monthIndex` (0..`119,987`), canonical sorted unique `participants: EntityRef[]` (max 32; kinds `character|province|settlement|account|office|clan|contract|delegation`), `causalRefs` (max 64 event IDs), `visibility: 'objective'`, exactly one `budgetClass` in the closed 13-class set `initialization, migration, inherited_pipeline, economy_monthly, contract_monthly, politics_monthly, public_command, combat, captivity, health_monthly, clan_leadership, sandbox, player_action`, nullable `commandExecutionId` (null only for initialization/migration), and a strict variant payload. Canonical JSON UTF-8 event size is at most 4,096 bytes. Copied M1–M4 events keep their original format versions 1–4 and envelopes; `m5ArchiveEventSchema` accepts mixed v1–v5 history and rejects unknown variants, wrong classes, non-canonical participants and oversized events.

Dedicated v5 strict variants (all others are v5 bridge re-emissions of the frozen M4 archive event union with unchanged payloads/participants rules and original M3/M4 class eligibility):

| Variant | Strict payload and refine rules | `budgetClass` | Producer; participants / causal refs |
|---|---|---|---|
| `world_upgraded` | `{sourceWorldId, sourceEngineVersion:'0.5.0'|'0.6.0', sourceSchemaVersion:5|6, sourceArchiveFloorSequence, sourceLegacyEventsUnavailable, sourceHistoryDigest, targetEngineVersion:'0.7.0', targetSchemaVersion:7, targetOrigin, targetContentVersion:'shinobi-m5@1.0.0', targetContentHash, migrationId}`; source pair must match (`0.5.0/5` or `0.6.0/6`), floor/unavailable match, migrated origin embeds migrationId | `migration` | Migration/fresh bootstrap; exactly one, first v5 event, pinned by `worldUpgradedSequence`; participants `[]`, causal refs `[]`, null execution ID |
| `character_initialized` | `{characterId, templateId, clanId|null, officeMembershipOfficeIds (sorted unique ≤6), bloodlineId|null, professionId|null}` (v5 extends M3 payload with bloodline/profession) | `initialization` (fresh world) or `public_command` (birth bundle) | Fresh world creation / birth bundle; participants `[character]` exact, no causal refs |
| `character_born` | `{characterId, biologicalParentIds (sorted unique ≤2), socialParentIds (sorted unique ≤4), affiliationParentId|null, inheritedClanId|null, inheritedOfficeMembershipOfficeIds (≤6), inheritedBloodlineId|null}`; affiliation parent in parent union; no self-parent | `public_command` | `create_birth` bundle with v5 `parentage_established` + v5 `character_initialized`; participants `[child, biological..., social...]` exact; no causal refs |
| `clan_leader_changed` | `{clanId, previousLeaderId|null, leaderId|null, reason:'succession'|'vacancy'}`; succession requires distinct non-null previous/next; vacancy transitions to or from null | `clan_leadership` | Monthly advance death cascade/vacancy pass (or combat death cascade); participants `[clan, non-null previous, non-null leader]` exact; causalRefs name triggering `character_died` event IDs (empty for vacancy appointment); sorted by `clanId`, after death events |
| `conflict_avoided` | `{actingCharacterId, opponentCharacterId, provinceId}`; acting != opponent | `player_action` | `avoid_conflict` command; participants `[acting, opponent, province]` exact; no causal refs; one event |
| `sandbox_settings_changed` | `{actingCharacterId, before:{lifespanScaleBp}, after:{lifespanScaleBp}}`; both `1000..10000`, before != after | `sandbox` | `set_sandbox_settings` command; participants `[acting]` exact; no causal refs; one event |
| `training_started` | `{characterId, activityId, goalId, skillId}` | `player_action` | `start_training` command; participants `[character]` exact; no causal refs; one event |
| `free_travel_started` | `{characterId, activityId, goalId, destinationProvinceId}` | `player_action` | `start_free_travel` command; participants `[character, province]` exact; no causal refs; one event |

The v5 bridge covers the M5 engine's emitted forms of the frozen archive event union: `month_advanced`, `goal_selected`, `activity_started`, `skill_progressed`, `travel_edge_arrived`, `activity_completed`, `goal_cycle_completed`, `parentage_established`, `relationship_changed`, `relationship_effect_skipped`, `education_started`, `education_progressed`, `education_completed`, `mentor_link_skipped`, `character_died` (`cause: age|combat`), `activity_interrupted`, `legacy_focus_changed`, `world_migrated` (copied only), `settlement_month_settled`, `resources_transferred`, `contract_created`, `contract_accepted`, `contract_delivery_progressed`, `contract_completed`, `contract_failed`, `contract_cancelled`, `contract_settled`, `controlled_character_changed`, `office_vacated`, `office_filled`, `delegation_granted`, `delegation_revoked`, `combat_encounter_started`, `combat_round_resolved`, `combat_injury_applied`, `combat_capture_created`, `combat_encounter_resolved`, `injury_recovered`, `captive_escape_succeeded`, `captive_escape_failed`, `captive_released`. Bridge variants keep their frozen M3/M4 classes and payload schemas; only the envelope version becomes 5. Producer-to-class mapping is strict: monthly advance emits inherited/economy/contract/politics/captivity/health/clan_leadership; ordinary public commands emit `public_command`; `attempt_escape`/`release_captive` emit `captivity` with 1 event; `start_combat` emits combat plus shared death-cascade classes; the three new player commands emit `player_action`; `set_sandbox_settings` emits `sandbox`; migration/fresh markers emit `migration`; initialization emits `initialization`. Ordering rules: each month begins with one `month_advanced`; per-character pipeline iterates stable character IDs; death cleanup emits `character_died` before dependent cleanup; `clan_leader_changed` events follow death events sorted by `clanId`; `controlled_character_changed` follows policy cleanup; command event groups preserve producer order and never include `world_upgraded`. Budget classes and envelopes are frozen in section B and `m5Budget.ts`.

### F. M5 production content records

A fresh schema-7 world starts with exactly 72 living named characters: the 6 frozen M3 holder templates `shinobi-m3:character-holder-s1..s6` plus 66 new templates `shinobi-m5:character-01..66`. It has **4 clans**: frozen `shinobi-m3:clan-s1-s3` and `shinobi-m3:clan-s4-s6` plus new `shinobi-m5:clan-1` and `shinobi-m5:clan-2`; each clan has **18 living members** (each M3 clan = its 3 frozen holders + 15 new templates; each M5 clan = 18 new templates). 4 bloodlines `shinobi-m5:bloodline-1..4`; 15 techniques `shinobi-m5:technique-01..15`; 4 initial professions `shinobi-m5:profession-1..4`. The 8 provinces P1–P8, 6 settlements S1–S6, 6 authority offices, economy, `initialPopulation: 1,000` per settlement, and the content-designated controlled character `shinobi-m3:character-holder-s1` are frozen M3 content and unchanged. A fresh schema-7 world also contains one creation-time NPC genesis contract offer: the lowest `officeId` non-controlled living office holder whose settlement province differs from the controlled character's location and is reachable within deadline month 12 issues one `reach_province` contract (reward 1 `shinobi-m3:resource-currency` escrowed from that settlement's currency account), recorded as a `contract_created` event with `budgetClass: 'public_command'` in month 0; migrated worlds receive no genesis contract.

M5 definitions use pack `shinobi-m5@1.0.0`, definition version `1.0.0`, strict records (`m5Types.ts` schemas) and localized display labels via `zh-CN` keys:

| Kind | Strict record fields and frozen production shape |
|---|---|
| `m5_character_template` (66 new) | `{templateId, displayNameKey, initialLocationIds (unique 1–16), birthMonthOffset (-1200..0), aptitudeRangeBP ([min,max] 5000..15000), attributeRanges (per attribute [min,max] 0..10000), goalTemplateIds (2–8), initialSkillXP? (per-skill 0..1e9), bloodlineId: string|null, professionId: string|null}`; IDs `shinobi-m5:character-01..66`; references M1 goal/location templates and M5 bloodline/profession IDs |
| `m5_clan` (2 new) | `{clanId, displayNameKey, initialMemberTemplateIds (18 unique), initialLeaderTemplateId (member)}`; IDs `shinobi-m5:clan-1..2`; leaders are one of the 18 members |
| `m5_clan_extension` (2 M3 clans) | `{clanId, memberTemplateIds (15 unique new M5 templates)}`; extends frozen M3 clans `shinobi-m3:clan-s1-s3` and `shinobi-m3:clan-s4-s6` from 3 holders to 18; M3 frozen `m3_clan` records are not edited |
| `m5_bloodline` (4) | `{bloodlineId, displayNameKey, descriptionKey, inheritanceRule:'lowest_stable_parent', expressionRule:'direct_carrier'}`; IDs `shinobi-m5:bloodline-1..4` |
| `m5_technique` (15) | `{techniqueId, displayNameKey, allowedDistances (unique subset of close|middle|far), energyCost (0..1000), skillId, hitModifierBP (-10000..10000), damageType (blunt|cutting|piercing), injuryArea (arm|head|leg|torso), targetRuleId (hostile_living|hostile_incapacitated|ally_incapacitated|self|none), counterTechniqueIds (sorted unique)}`; executable content-boundary subset requires `damageType:'blunt'`, `targetRuleId:'hostile_living'|'hostile_incapacitated'`, and empty `counterTechniqueIds` — unsupported metadata still rejects atomically and introduces no new combat mechanics |
| `m5_profession` (4) | `{professionId, displayNameKey, descriptionKey}`; content/label only; D20 classless progression — no levels or progression rules |

Bloodline and profession rules: characters gain `bloodlineId: string|null` and `professionId: string|null`; migrated characters keep both `null`. Newborn `professionId` is `null`; fresh templates may carry a content-defined `professionId`, and no profession progression rule exists. Bloodline inheritance at birth reads only state values and never changes the approved M2 genetic algorithm, allele transmission or `character.genetics.*` RNG draw sequence: biological parents sorted by stable character ID, first non-null bloodline; else social parents sorted by stable character ID, first non-null bloodline; else `null`. Expression is direct carrier equality: a character expresses bloodline B iff `character.bloodlineId === B`; there are no attribute, XP or combat side effects. M5 content binding validates all counts, unique IDs, references and the executable technique subset atomically; IDs are ASCII English, labels come from `zh-CN` localization keys.

### G. Sandbox rules and lifespan scaling

M5 state stores `sandbox: {settingsVersion: 1, lifespanScaleBp: integer 1000..10000}` (strict; default `10000`, `M5_DEFAULT_SANDBOX_SETTINGS`). Rule: for each M2 `mortalityBands` entry with numeric `maxAgeMonthsExclusive`, the effective threshold is `floor(maxAgeMonthsExclusive × lifespanScaleBp / 10000)`; the open-ended `null` band is unchanged. At default `10000`, thresholds are unchanged and the hazard lookup is exactly the frozen M2 `mortalityHazardBP` band walk (regression-proven equality without editing M2 code). Standard M2/M3/M4 monthly code is never edited; the M5 pure helper `m5MortalityHazardBP` applies the scale. The setting changes only through the M5 public command `set_sandbox_settings` (controller authority), emitting `sandbox_settings_changed` with `before`/`after`. It persists in state and portable archives. The shortened test scenario seed is `m5-short-1` with documented non-default `lifespanScaleBp = 2500` (thresholds 180/210/240 months; open band unchanged); standard campaigns keep `10000` and standard lifespan rules unchanged. Migration initializes sandbox to the default `10000`.

### H. Clan leadership rules

Each clan in `politics.clans` carries `leaderCharacterId: string|null` (`m5ClanSchema`). Fresh-world initial leaders: `shinobi-m3:clan-s1-s3 → shinobi-m3:character-holder-s1`; `shinobi-m3:clan-s4-s6 → shinobi-m3:character-holder-s4`; each M5 clan `shinobi-m5:clan-1/2 →` its content `initialLeaderTemplateId`. Fresh initialization records leaders without emitting `clan_leader_changed`. On leader death, the successor is chosen among living characters with active membership in that clan not dying that month using the approved M3 office-vacancy / M2 heir ranking relative to the former leader: biological descendants, other blood relatives, social heirs, completed-teaching disciples; then shortest parentage distance, oldest `birthMonthIndex` (greatest age), then lowest stable character ID. One `clan_leader_changed` is emitted with reason `succession` (non-null previous and next leaders), or reason `vacancy` with `leaderId: null` when no eligible member exists. While a clan has `leaderCharacterId: null` and at least one living character with active membership in that clan, a later monthly pass appoints the oldest such living character (then lowest stable character ID) with one `clan_leader_changed` event (reason `vacancy`, previous null, non-null leader); no event repeats while the leader is unchanged. Migrated worlds (only the two frozen M3 clans) initialize each leader to the lowest-stable-ID living active member of that clan, or `null` when none, without emitting a leader-change event. Leadership changes do not require or introduce village founding. `clan_leadership` class events occur during monthly advance (or as part of a combat death cascade after `character_died`) with causalRefs naming triggering death event IDs where applicable.

### I. Migration contract

M5 accepts M4→M5 and the chains M0→…→M5, M1→…→M5, M2→M3→M4→M5 (through frozen migration steps) and M3→M5. The immediate source is validated by its frozen validator with its old bounds (M3 schema 5 / engine `0.5.0` or M4 schema 6 / engine `0.6.0`; M0/M1/M2 chains pass through the frozen M1→M2→M3→M4 chain). Source head, checkpoints, event bytes and identity are preserved byte-identically; no source event is rewritten or truncated. Migration appends exactly one v5 `world_upgraded` marker (sequence = source head + 1, month = source current month, class `migration`, null execution ID, participants/causalRefs empty). `sourceHistoryDigest` is lowercase SHA-256 over canonical JSON `{archiveFloorSequence, legacyEventsUnavailable, events}` for the validated available source range only; `migrationId` is lowercase SHA-256 over canonical JSON `[sourceWorldId, sourceArchiveFloorSequence, sourceLegacyEventsUnavailable, sourceHistoryDigest, targetContentHash]` (same formula as M4). Target origin is `'new'` for fresh creation (private M4 bootstrap) or `migrated:<migrationId>`; target worldId/controllerId follow the M5 identity formula with the M5 content manifest hash. Identical source snapshots are idempotent; a changed source snapshot conflicts without writing.

State mapping to schema 7: `sandbox` defaults to `{settingsVersion:1, lifespanScaleBp:10000}`; all characters map with `bloodlineId: null`, `professionId: null`; no M5 content clans/characters are injected (migrated worlds keep only the source's 2 M3 clans with their initialized leaders); `healthByCharacterId` is preserved from M4 or initialized from M3 (living vitality/energy 1000, deceased 0, empty injuries/captivity/timestamps); counters, `currentMonthBudgetCounts` (13 classes), command execution IDs, combat encounter count and event counts are recomputed from complete validated history; the retained rolling event window keeps the last 1,850 events while the complete portable history preserves the full source range plus the v5 marker. Migration month uses `effectiveTotal = max(nominalCap, sourceMonthCount + migrationEventCount)`. Frozen M2/M3/M4 readers continue to reject schema 7 / v5 history and format-4 history. Migration overflow or any validation failure rejects atomically before writes with import/state error codes and no partial revision.

## M6 schema 8

M6 extends the validated M5 world shape with a strict `civics` slice while leaving the frozen M0–M5 validators, stores and migrations unchanged. This section is a short pointer; the full contract is in [M6 design](docs/M6_DESIGN.md) and [M6 test plan](docs/M6_TEST_PLAN.md).

| Item | Frozen value |
|---|---|
| Engine version | `0.8.0` |
| World schema version | `8` |
| Event format version | `6` |
| Content pack | `shinobi-m6@1.0.0` |
| Durable header + nested portable history | `5` |
| Portable outer envelope | `1` (8 MiB export refusal unchanged) |
| M6 IndexedDB database | `shinobi-chronicles-m6`, version `1`, object store `m6Worlds` (keyPath `worldId`) |
| Capacity | D32 unchanged: 512 total character records / 128 living |
| Settlements | 6 frozen S1–S6 plus at most 4 founded villages = at most 10; at most 2 settlements per province |

`civics` adds the deterministic civilization layer in one strict state field: `nations`, `villages`, `institutions`, `knowledge` (12 entries), `research`, `wars`, `truces`, `casualtiesTotal`, serial counters and month cooldowns. `economy.settlements` becomes 6–10 entries with mutable `population` only through conserved village founding and war casualties; `politics.offices` becomes 6–10 (one authority office per settlement). Currency conservation stays at 144 and the new population invariant is `sum(settlements.population) + casualtiesTotal = 6000`. Migration directly accepts M5 (schema 7), with the M0–M5 chains routed through the frozen migration steps; M0–M5 readers reject M6.

## M7 schema 9

M7 extends the validated M6 world shape with a strict `supernatural` slice while leaving the frozen M0–M6 validators, stores and migrations unchanged. This section is a short pointer; the full contract is in [M7 design](docs/M7_DESIGN.md) and [M7 test plan](docs/M7_TEST_PLAN.md).

| Item | Frozen value |
|---|---|
| Engine version | `0.9.0` |
| World schema version | `9` |
| Event format version | `7` |
| Content pack | `shinobi-m7@1.0.0` |
| Durable header + nested portable history | `6` |
| Portable outer envelope | `1` (8 MiB export refusal unchanged) |
| M7 IndexedDB database | `shinobi-chronicles-m7`, version `1`, object store `m7Worlds` (keyPath `worldId`) |
| Capacity | D32 unchanged: 512 total character records / 128 living; M7 arrays are not character records |
| M7 slice caps | 4 ruins, 4 creatures, at most 8 unique artifact instances, at most 8 active pacts, 4 realms, at most 6 awakened records per world lifetime |

`supernatural` adds the bounded supernatural layer in one strict state field: `ruins`, `artifacts` (append-only `provenance`), `creatures`, `pacts` (active only), `realms`, `awakened`, serial counters and month cooldowns, governed by 16 invariants (I-01..I-16) and six dedicated M7 RNG streams. Migration directly accepts M6 (schema 8), with the M0–M6 chains routed through the frozen migration steps; M0–M6 readers reject M7.

## M8 schema 10

M8 extends the validated M7 world shape with historical starts, timeline branches, named snapshots and read-only Legends queries while leaving the frozen M0–M7 validators, stores and migrations unchanged. This section is a short pointer; the full contract is in [M8 design](docs/M8_DESIGN.md) and [M8 test plan](docs/M8_TEST_PLAN.md).

| Item | Frozen value |
|---|---|
| Engine version | `0.10.0` |
| World schema version | `10` |
| Event format version | `8` |
| Content pack | `shinobi-m8@1.0.0` |
| Durable header + nested portable history | `7` |
| Portable outer envelope | `2` (gzip-compressed or plain UTF-8 JSON document; 16,777,216-byte file cap and 67,108,864-byte decompressed JSON cap; the 8 MiB limit remains only in the frozen M7 reader/writer) |
| M8 IndexedDB database | `shinobi-chronicles-m8`, version `1`, stores `m8Worlds` (keyPath `worldKey` = `<worldId>#<branchId>`), `m8Checkpoints`, `m8Quarantine`, `m8Snapshots` and `m8Branches` (keyPath `worldKey`, non-unique index `worldId`) |
| Branch and snapshot caps | At most 4 branches per world (including `main`), at most 4 snapshots per branch, 3 automatic recovery checkpoints per branch |

Schema 10 keeps the schema-9 state-shape key set unchanged (no new state slice): it only adds the `origin` union member `historical:<N>`, the one new event `historical_start_selected`, and the format-8 boundaries (I-17..I-22 in the M8 design §4.2; design frozen, implementation not started).

Branch ids are unique only within a world; every world's main branch retains branchId 'main'. Both m8Worlds and m8Branches use the derived local key worldKey = <worldId>#<branchId>. Parent branch references resolve only within the owning world. worldKey is not part of world state or the portable envelope; import recomputes it from the target worldId and normalized main branch.

Migration directly accepts M7 (schema 9), with the M0–M7 chains routed through the frozen migration steps; migration appends exactly one v8 marker and at most 56 events; M0–M7 readers reject M8.

## M9 schema 11

M9 extends the validated M8 world shape with declarative rules, mod packages, visual editors and custom scenarios while leaving the frozen M0–M8 validators, stores and migrations unchanged. This section is a short pointer; the full contract is in [M9 design](docs/M9_DESIGN.md) and [M9 test plan](docs/M9_TEST_PLAN.md).

| Item | Frozen value |
|---|---|
| Engine version | `0.11.0` |
| World schema version | `11` |
| Event format version | `9` |
| Content pack | `shinobi-m9@1.0.0` |
| Durable header + nested portable history | `8` |
| Portable outer envelope | `2` (gzip-compressed or plain UTF-8 JSON document; 16,777,216-byte file cap and 67,108,864-byte decompressed JSON cap; the 8 MiB limit remains only in the frozen M7 reader/writer) |
| M9 IndexedDB database | `shinobi-chronicles-m9`, version `1`, stores `m9Worlds` (keyPath `worldKey` = `<worldId>#<branchId>`), `m9Checkpoints`, `m9Quarantine`, `m9Snapshots`, `m9Branches` (keyPath `worldKey`, non-unique index `worldId`) and `m9Mods` (keyPath `modId`) |
| Branch, snapshot and label caps | At most 4 branches per world (including `main`), at most 4 snapshots per branch, 3 automatic recovery checkpoints per branch, branch labels of 1–40 characters unique within a world |

State shape = the schema-10 key set plus exactly one new slice `rules` (`traitIdsByCharacterId`, `metersByCharacterId`, `ruleFireCounts`); the `origin` union adds `scenario:<packId>/<defName>`; one new event `rule_fired` (`rule_monthly` class) and one new budget class `rule_monthly` are added; the format-9 boundaries I-29..I-33 are in the M9 design §4.2.

Migration directly accepts M8 (schema 10), with the M0–M8 chains routed through the frozen migration steps; migration appends exactly one v9 marker and at most 57 events; migrated worlds carry no mods and an empty `rules` slice; M0–M8 readers reject M9.
