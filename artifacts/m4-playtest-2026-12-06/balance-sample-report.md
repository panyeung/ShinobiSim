# M4 combat sample report

Date: 2026-12-06 UTC
Run: 10 fixed world seeds × 1,000 matches per team size; 20,000 matches total. Each seed and size used 250 matches per objective.
Reproduce with `npx tsx tools/m4-balance-sample.mts`.

## Aggregate observations

| Size | Matches | Low wins | High wins | Stalemates | Low win rate among decisions (Wilson 95%) | Mean rounds | 8-round rate | Injuries / match | Captures / match | Escapes / match | Deaths / match | Energy spent / match | Retreat actions / action |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1v1 | 10,000 | 2,537 | 1,372 | 6,091 | 64.9% (63.4–66.4%) | 6.209 | 70.9% | 1.450 | 0.018 | 0.250 | 0 | 657.8 | 2.05% |
| 3v3 | 10,000 | 2,500 | 41 | 7,459 | 98.4% (97.8–98.8%) | 6.250 | 75.0% | 3.032 | 0.001 | 0.250 | 0 | 1,642.9 | 0.80% |

The Wilson intervals use only decisive matches (stalemates excluded). Across the ten seeds, the low-roster decisive win rate ranged from 49.2% to 100% in 1v1 and 89.3% to 100% in 3v3.

## Interpretation limits

This is an engine/resolver stress sample, not a balance verdict. “Low” and “high” rosters are the three lowest and highest aggregate-attribute living characters in each generated world. The objective belongs to the ally side; capture and escape also receive objective-specific order rules. Thus the low/high win rate mixes roster strength, side assignment, objective ownership, fixed policy and the selected orders. The 3v3 result is especially confounded. Deaths were not observed in this sample; capture incidence was near zero except in the dedicated capture-objective subset.

No acceptance thresholds were chosen or changed, and no combat mechanics were tuned from this run. A useful balance comparison needs symmetric objective ownership and policy on both sides, with roster/side assignments paired under the same seeds. Human playtest and director acceptance remain open.
