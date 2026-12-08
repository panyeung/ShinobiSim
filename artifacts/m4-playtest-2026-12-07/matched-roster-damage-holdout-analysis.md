# M4 damage-base holdout comparison

## Method

For each damage base, run 10 held-out worlds (`m4-balanced-fixed-10` through `-19`), four objectives, 1v1 and 3v3, 250 paired trials per world/objective/size. Each pair swaps which roster owns the objective and mirrors combat RNG; this yields 40,000 matches per candidate. The low roster is the bottom three living characters by summed strength, agility and focus; the high roster is the top three. No game code or content is changed by the sampler.

## Results

Percentages are of all 5,000 matches for that team size/objective. Low-roster win percentage is among decided matches, excluding stalemates.

| Damage base | 1v1 defeat stalemate | 1v1 capture stalemate | 3v3 defeat stalemate | 3v3 capture stalemate | 3v3 protect stalemate | Low-roster wins: 3v3 defeat / capture |
|---:|---:|---:|---:|---:|---:|---:|
| 75 | 80.20% | 86.58% | 99.84% | 99.82% | 99.96% | 0% / 0% |
| 175 | 4.24% | 7.52% | 72.76% | 77.02% | 86.44% | 25.1% / 21.0% |
| 190 | 3.24% | 5.26% | 66.88% | 70.50% | 83.18% | 22.2% / 18.4% |
| 195 | 3.24% | 5.26% | 56.68% | 59.68% | 78.06% | 19.2% / 17.1% |
| 200 | 3.12% | 5.12% | 47.76% | 51.52% | 72.96% | 21.4% / 18.6% |
| 210 | 1.32% | 2.88% | 38.76% | 43.50% | 69.06% | 20.1% / 17.2% |
| 225 | 0.84% | 2.06% | 37.44% | 43.40% | 68.88% | 30.4% / 26.8% |
| 250 | 0.84% | 2.06% | 37.44% | 43.40% | 68.88% | 30.4% / 26.8% |

No sampled protect match failed; protect either succeeded or reached the round limit. Results for every objective are in the corresponding `matched-roster-damage-base-<N>-holdout-seeds-10-19.json` files. The additional base-225 run used the same holdout seeds and produced byte-for-byte equal `results` and `perSeed` data to base 250 across all 40,000 matches.

## Decision

Keep 200 provisionally. It is markedly better than 75 and remains close to 210/250 on duel decisiveness, while leaving more room for strength and mastery to affect damage. With zero mastery and no guard, bases 200, 210 and 250 hit the 250 cap at strength 5,000, 4,000 and 0 respectively; among these 60 held-out characters, 40 have strength at least 5,000 and 52 at least 4,000. Any positive mastery lowers those cap thresholds. Base 250 therefore discards most of the formula's strength/skill contribution, while 210 saturates more of this roster than 200.

This selects a provisional value; it does not pass overall balance acceptance. At 200, held-out 3v3 stalemates remain 47.76% for defeat, 51.52% for capture and 72.96% for protect. Base 225 matched base 250 exactly in this holdout, indicating the higher values reach the same damage-cap outcomes without improving the sample. Proposed outcome-rate bands, injury/escape/death targets and human/director acceptance remain open in `docs/M4_TEST_PLAN.md`.
