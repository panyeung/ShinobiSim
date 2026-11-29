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
| Settlement | id, provinceId, population, stocks, institutions |
| Institution | id, templateId, members, offices, policies, treasury, status |
| Contract | id, issuer, recipient, objective, escrow, deadline, status |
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
