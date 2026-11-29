# Autonomous NPC architecture
The current M1 prototype uses AI-controlled characters with versioned goals,
one active training/travel activity, fixed-point hierarchical utility
selection and a bounded decision history. Temperament, learned values, needs,
beliefs, relationships, faction policy and multi-step plans remain deferred.
The observer inspector is explicitly debug/omniscient and does not represent
character knowledge.

## Decision cycle
M1 order is calendar/age update, existing activity and open-goal progress,
then decisions only for characters idle at month start. Training offers one
one-month action per feasible skill goal; travel offers the deterministic
shortest route per feasible location goal. Infeasible goals are omitted and
persist reason codes. Goal utility factors are progress, urgency, feasibility
and continuity with versioned integer weights `4500, 1500, 2500, 1500`.
Action utility factors are goal fit, expected progress, duration cost and
feasibility with weights `5000, 2500, 1000, 1500`. Apply the 500-point
previous-goal deadband before seeded tie-breaking; a continuously feasible
goal at 120 wait months receives starvation priority. Exact formulas and event
order are specified in `docs/M1_DESIGN.md`.

## Activities and plans
Activity fields: actor, kind, target, start, remaining duration, reserved resources, interruption policy, progress and outcome. Plans contain bounded steps with prerequisites; failure releases reservations and triggers replan. Examples: train to qualify, travel to teacher, seek employment, recover from injury, protect family, research technique. NPC may abandon an order if infeasible or conflicting with survival or values; record reason and consequences.

## Psychology and knowledge
Temperament changes slowly; values evolve through education and experiences; emotional states decay. Relationships are directed and multidimensional (trust, affection, fear, obligation, rivalry proposed). Memory records perceived event, participants, salience, confidence and time; consolidate low-salience memories without deleting significant facts from objective archive. Beliefs can be wrong. No omniscient NPC targeting.

## Scheduling
Critical NPCs monthly/event-driven; active NPCs scheduled; distant minor characters quarterly/annual aggregate where valid; deceased never act. Promote relevant NPCs on proximity, kinship, leadership or major events. Tier changes preserve health, commitments, resources and history. Player automation invokes same engine with explicit preferences.

## Inspector
M1 inspector shows age, location, open goals, activity, stored decision-time
factors/scores, selected IDs, tie evidence and recent decisions. It is marked
DEBUG / OMNISCIENT and exposes objective state. Injury interruption and
belief-driven choices remain future tests; M1 covers feasibility, starvation,
goal cycles, travel/training progression, replay and seeded multi-run
distributions. Evidence and limits are listed in `docs/M1_TEST_PLAN.md`.
