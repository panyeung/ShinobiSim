# Combat design
## Resolution
MVP duels and small squads; armies later. Combat is a bounded tactical simulation independent of UI. Inputs: participants, terrain, known information, equipment, health, techniques, objectives and conditional orders. Resolve rounds with explicit initiative, targeting, movement/range, action costs, effects, morale and retreat. Use stable ordering and seeded randomness. Output injuries, resource use, captures, retreat, deaths and event trace; commit once to world state.

## Conditional orders
Ordered rules evaluated against actor knowledge. Example: if energy below 25% then conserve; if ally incapacitated and rescue feasible then protect; if enemy vulnerable to restraint then use known restraint; if morale low and exit available then retreat; otherwise default action. Thresholds illustrative. Validate action availability and fallback; limit evaluation and rounds. Manual intervention optional at safe decision boundaries, not required for routine battles.

## Techniques
Components: nature, category, delivery, effect, modifiers, restrictions. Registry defines allowed combinations and cost bounds. Research creates candidate, validates compatibility, consumes resources and may fail. Separate knowing from mastery. Effects have duration, stacking rules, counters and target filters. No arbitrary executable mod code. Power rank is descriptive, not automatic victory.

## Outcomes and tests
Objectives may be escape, protection, capture or victory. Terrain, information, teamwork and counters matter. Test equal seed reproducibility, invalid orders, depleted energy, simultaneous effects, retreat, injury persistence, no duplicate rewards, bounded rounds and plausible weaker-side wins. Aggregate army resolution later must conserve casualties/resources and be compared against smaller tactical simulations.
