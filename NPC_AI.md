# Autonomous NPC architecture
Each NPC has temperament, learned values, needs, goals, beliefs, relationships, current plan and activity. Hierarchical utility selection chooses goals and actions; FSM executes multi-month activities. Faction policy supplies incentives and orders, not direct mind control.

## Decision cycle
Gather perceived facts → enumerate actions available to role/location/health/knowledge → reject invalid actions → score remaining candidates → select deterministically with seeded tie-break → reserve resources → execute activity → evaluate outcomes and memory. Proposed score = weighted goal progress + need relief + value alignment + social benefit - risk - cost - switching penalty. Normalize factors, expose weights and cap extremes. Do not score unavailable actions. Re-evaluate on completion, scheduled tick or significant interruption; hysteresis prevents oscillation.

## Activities and plans
Activity fields: actor, kind, target, start, remaining duration, reserved resources, interruption policy, progress and outcome. Plans contain bounded steps with prerequisites; failure releases reservations and triggers replan. Examples: train to qualify, travel to teacher, seek employment, recover from injury, protect family, research technique. NPC may abandon an order if infeasible or conflicting with survival or values; record reason and consequences.

## Psychology and knowledge
Temperament changes slowly; values evolve through education and experiences; emotional states decay. Relationships are directed and multidimensional (trust, affection, fear, obligation, rivalry proposed). Memory records perceived event, participants, salience, confidence and time; consolidate low-salience memories without deleting significant facts from objective archive. Beliefs can be wrong. No omniscient NPC targeting.

## Scheduling
Critical NPCs monthly/event-driven; active NPCs scheduled; distant minor characters quarterly/annual aggregate where valid; deceased never act. Promote relevant NPCs on proximity, kinship, leadership or major events. Tier changes preserve health, commitments, resources and history. Player automation invokes same engine with explicit preferences.

## Inspector
Show goals, plan, activity, next evaluation, candidate scores, rejected actions and reasons, beliefs used, interruption and last decision. Debug-only access to objective state. Tests: unavailable actions never chosen; injury interrupts travel; two NPCs with different beliefs make different choices; no starvation of valid goals; stable replay; NPCs independently marry, learn, migrate and seek office.
