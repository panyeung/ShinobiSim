# Paired M4 combat sample

Date: 2026-12-06 UTC
Baseline: `npx tsx tools/m4-paired-balance-sample.mts --capture-order strike-first --output artifacts/m4-playtest-2026-12-06/repro-strike-first.json`
Policy probe: `npx tsx tools/m4-paired-balance-sample.mts --capture-order restrain-first --output artifacts/m4-playtest-2026-12-06/repro-restrain-first.json`

Outputs: `paired-balance-sample-strike-first-v5.json`, `paired-balance-sample-restrain-first.json`.

## Method

Ten fixed world seeds; 250 mirrored pairs per seed, team size, and objective; 20,000 pairs / 40,000 matches total. Each pair uses the same world, objective, trial index, and initial combat RNG seed. The low and high rosters swap ally/objective-owner and opponent roles between the two matches. For capture, the owner receives either strike-then-restrain or restrain-then-strike; for escape, the owner gets the documented exit-first order. All other fighters use the same content strategy. The output reports objective-owner success separately from which attribute-ranked roster won, with action counts, per-side damage, and incapacitations.

This is a controlled resolver sample, not a player-behavior or balance acceptance test. Common initial RNG seeds do not guarantee identical later draws when combat paths consume different numbers of draws. The low/high groups are intentionally extreme attribute ranks, not matched characters. Outputs use exclusive file creation; choose a new `--output` path for every run.

## Baseline results

| Team size / objective | Matches | Owner successes / failures among decisions | Stalemates | Mean rounds |
|---|---:|---:|---:|---:|
| 1v1 defeat | 5,000 | 640 / 640 (50.0% success) | 3,720 (74.4%) | 7.926 |
| 1v1 capture, strike-first | 5,000 | 186 / 629 (22.8% success) | 4,185 (83.7%) | 7.963 |
| 1v1 escape | 5,000 | 5,000 / 0 (100%) | 0 | 1.000 |
| 1v1 protect | 5,000 | 648 / 0 (100%) | 4,352 (87.0%) | 7.956 |
| 3v3 defeat | 5,000 | 22 / 22 (50.0%) | 4,956 (99.1%) | 8.000 |
| 3v3 capture, strike-first | 5,000 | 5 / 14 (26.3% success) | 4,981 (99.6%) | 8.000 |
| 3v3 escape | 5,000 | 5,000 / 0 (100%) | 0 | 1.000 |
| 3v3 protect | 5,000 | 9 / 0 (100%) | 4,991 (99.8%) | 8.000 |

Owner success percentage excludes stalemates. Escape ends immediately because the selected policy retreats when an exit is open; it says nothing about a contested escape. Capture decisions are sparse in the strike-first baseline, so its conditional rates are imprecise.

## Capture-order sensitivity

With only the capture order changed, 3v3 capture moved from 5 successes / 14 failures / 4,981 stalemates to 4,500 successes / 12 failures / 488 stalemates; mean rounds fell from 8.000 to 5.267. Restrain actions rose from 0.001 to 0.900 per match. While a living hostile is a valid strike target, strike-first keeps attacking and does not attempt to restrain an already incapacitated enemy. This demonstrates policy sensitivity, not a resolver defect. It is conditional on deliberately putting `restrain` first and must not be generalized to the current default NPC strategy.

In baseline 3v3 defeat/protect, each side receives about 1,762 damage and ends with about 1.24 incapacitated characters per match on average; all-out requires three. The low/high extreme matchup commonly reaches the eight-round limit before either side is fully out. This is consistent with the measured stalemates but does not prove whether the outcome is desirable.

## Reading and next step

Mirrored roster assignment removes the previous sample's objective-side / roster-side mixing. It still uses extreme rosters and one fixed policy, so it cannot establish fairness for equal rosters or typical play. A matched-roster, multiple-policy follow-up is still needed before proposed tuning. No mechanics, acceptance thresholds, or M4 contract rules were changed from this sample.
