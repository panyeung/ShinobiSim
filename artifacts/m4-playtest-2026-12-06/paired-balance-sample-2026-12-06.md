# Paired M4 combat sample

Date: 2026-12-06 UTC
Reproduce: `npx tsx tools/m4-paired-balance-sample.mts`
Output: `paired-balance-sample-2026-12-06-v2.json`

## Method

Ten fixed world seeds; 250 mirrored pairs per seed, team size, and objective; 20,000 pairs / 40,000 matches total. Each pair uses the same world, objective, basic-aggressor policy, trial index, and initial combat RNG seed. The low and high rosters swap ally/objective-owner and opponent roles between the two matches. For capture, both sides use the same strike-then-restrain order; for escape, the objective owner gets the documented exit-first order. All other fighters use the same content strategy. The output reports objective-owner success separately from which attribute-ranked roster won.

This is a controlled resolver sample, not a player-behavior or balance acceptance test. Common initial RNG seeds do not guarantee identical later draws when combat paths consume different numbers of draws. The low/high groups are intentionally extreme attribute ranks, not matched characters.

## Results

| Team size / objective | Matches | Owner successes / failures among decisions | Stalemates | Mean rounds |
|---|---:|---:|---:|---:|
| 1v1 defeat | 5,000 | 640 / 640 (50.0% success) | 3,720 (74.4%) | 7.926 |
| 1v1 capture | 5,000 | 186 / 629 (22.8% success) | 4,185 (83.7%) | 7.963 |
| 1v1 escape | 5,000 | 5,000 / 0 (100%) | 0 | 1.000 |
| 1v1 protect | 5,000 | 648 / 0 (100%) | 4,352 (87.0%) | 7.956 |
| 3v3 defeat | 5,000 | 22 / 22 (50.0%) | 4,956 (99.1%) | 8.000 |
| 3v3 capture | 5,000 | 5 / 14 (26.3%) | 4,981 (99.6%) | 8.000 |
| 3v3 escape | 5,000 | 5,000 / 0 (100%) | 0 | 1.000 |
| 3v3 protect | 5,000 | 9 / 0 (100%) | 4,991 (99.8%) | 8.000 |

Owner success percentage excludes stalemates. In escape, the selected exit-first order ends the match immediately; that result says nothing about a contested escape. Protect wins occur when the opposing roster is defeated or captured, while most matches stalemate. Capture decisions are sparse, especially in 3v3, so those conditional rates are imprecise.

## Reading and next step

The mirrored assignment removes the previous sample's objective-side / roster-side mixing. It still uses low-versus-high attribute extremes and one fixed policy, so it cannot establish fairness for equal rosters or typical play. The high stalemate rates in defeat/protect/capture, especially 3v3, warrant a matched-roster and policy sensitivity experiment before any proposed tuning. No mechanics, acceptance thresholds, or M4 contract rules were changed from this sample.
