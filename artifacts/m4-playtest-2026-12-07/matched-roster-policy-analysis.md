# M4 matched-roster combat policy probe

Date: 2026-12-07 UTC

Raw runs:

- `matched-roster-balance-baseline.json`
- `matched-roster-restrain-first-all.json`
- `matched-roster-objective-aware-player-policy.json`
- `matched-roster-hitplus-3000.json`
- `matched-roster-top3-baseline.json`

## Method

The existing paired resolver probe was run with the same three-character attribute roster mirrored onto both sides, across ten fixed world seeds. It covered 1v1 and 3v3, all four objectives, and 250 mirrored pairs per seed/objective: 20,000 mirrored pairs and 40,000 matches per policy run. The baseline uses the shipped basic-aggressor strategy; the capture objective's ally orders use strike-first. Candidate A changes the default strategy to try restrain before strike for every character. Candidate B keeps opponents on the shipped strategy while objective owners use restrain-first for capture and assist-first then strike for protect. Two controls add a temporary +3000 BP arena hit modifier or mirror each world's three highest strength+agility+focus characters. No production formula or content was changed.

Escape is not a contested-balance result: the owner policy retreats immediately whenever an arena exit is open. Success/failure percentages below are raw objective outcomes; stalemates are shown separately.

## Results

| Size / objective | Baseline stalemate | Global restrain-first stalemate | Owner-policy stalemate | Owner-policy successes / failures |
|---|---:|---:|---:|---:|
| 1v1 defeat | 93.4% | 93.4% | 93.4% | 194 / 134 |
| 1v1 capture | 95.4% | 95.4% | 95.4% | 64 / 164 |
| 1v1 escape | 0% | 0% | 0% | 5,000 / 0 |
| 1v1 protect | 95.8% | 94.9% | 95.8% | 210 / 0 |
| 3v3 defeat | 100% | 100% | 100% | 0 / 0 |
| 3v3 capture | 99.9% | 1.1% | 1.3% | 4,932 / 4 |
| 3v3 escape | 0% | 0% | 0% | 5,000 / 0 |
| 3v3 protect | 100% | 1.5% | 100% | 0 / 0 |

The shipped policy produces very high stalemate rates in matched 3v3 defeat, capture, and protect encounters. Global restrain-first nearly resolves 3v3 capture but turns protect into a near-certain failure because captors can restrain the protected character. The owner-only candidate avoids that protect failure by assisting incapacitated allies, but it still stalemates every protect match and every defeat match. This rejects a global strategy change and shows that action order alone did not resolve defeat/protect under these trials.

The +3000 BP control stalemated in 100% of 3v3 defeat, capture, and protect matches. The top-stat roster stalemated in 99.9%, 100%, and 99.9%, respectively. The hit modifier lowered 1v1 stalemates from 93.4% to 71.3% for defeat, 95.4% to 78.5% for capture, and 95.8% to 77.7% for protect, so this global value materially favors duel resolution without solving squad resolution. No candidate was adopted.

This is a resolver-level controlled sample, not a player-behavior test, engine integration proof, or balance acceptance. No thresholds were selected, and no content, mechanics, or pack hashes were changed. Director review and human playtest remain open.
