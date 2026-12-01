# M2 manual browser Playtest

Date: 2026-11-30

Browser: Google Chrome Guest, Windows 11

Entry: local Vite app at `http://127.0.0.1:5173/`

Start condition: fresh Guest storage, seed `m2-birth-ui-fix-20261130`; world `world_24dc572a169d`.
Evidence: real browser screenshots in this folder. This run used the current working tree's dev server; repeat the affected steps against the clean PR candidate before publishing the PR.

| # | Action | Expected output | Actual output | Result |
|---|---|---|---|---|
| 1 | Enter the seed and click **Create world**. | New world at revision 0, Year 1 Month 1, zero ticks; three initial characters listed. | `world_24dc572a169d`, revision 0, Year 1 Month 1, 0 ticks; Taro, Ren and Sakura listed. | PASS |
| 2 | In **Explicit birth**, select template `shinobi-m1:character-taro`. | The location dropdown only offers locations allowed by that template; it must not retain an invalid location from another template. | Location immediately resolved to the allowed `shinobi-m1:location-training-ground`. | PASS — regression for template/location mismatch |
| 3 | Select the adult Taro as biological parent and click **Create birth**. | Birth succeeds; a living newborn and parentage/history records appear; revision advances and autosaves. | Status: “Created a child from shinobi-m1:character-taro.” New child `character_6243eaeed7e2`, living, age 0, training ground; revision 1 and autosaved. | PASS |
| 4 | Click **Focus this character** on the newborn. | Focus changes to the newborn and persists as a new command revision. | Status: “Focused character_6243eaeed7e2.” Revision 2; inspector names the newborn as focused. | PASS |
| 5 | Attempt teaching with the same character as teacher and learner. | Clear rejection; no revision or state change. | `ACTORS_NOT_DISTINCT`; revision remained 2. | PASS — expected validation |
| 6 | Choose adult Taro as teacher and the newborn as learner; attempt ninjutsu teaching. | Below-threshold teacher is rejected without changing state. | `TEACHER_SKILL_BELOW_THRESHOLD` (100 XP threshold); revision remained 2. | PASS — expected validation |
| 7 | Click **Save**, then **Load newest save**. | Save and reload preserve world, hash, focus, child and parentage. | “Saved revision 2.” Then “Loaded world_24dc572a169d at revision 2.” The same world/hash, newborn and focus returned. | PASS |
| 8 | Click **Export** and save the download into this folder as `m2-playtest-export.json`. | Export succeeds and the file is downloaded. | “Exported revision 2.” Chrome showed `m2-playtest-export.json`, 11.9 KB, Done; file is 12,159 bytes. | PASS |
| 9 | Set months to 12 and click **Advance**. | Twelve committed months, calendar Year 2 Month 1, revision +12, progress returns idle; per-month autosaves. | “Advanced 12 months.” Revision 14, Year 2 Month 1, 12 ticks, Idle; autosaves recorded revisions 3–14. | PASS |
| 10 | In teaching controls choose Ren as teacher and newborn as learner; start ninjutsu teaching. | A valid co-located teacher starts teaching; state is autosaved. | Ren and newborn were co-located at the training ground. “Started teaching ninjutsu from character_a8a74e3e6ce2 to character_6243eaeed7e2.” Revision 15. | PASS |
| 11 | Advance 12 months and inspect the newborn. | Teaching progresses each month until the learner reaches the goal or the 12-lesson limit; completion, goal-cycle handling when applicable, relationship effects, mentor link and memories appear; no invariant failure. | Revision 27, Year 3 Month 1, 24 ticks. Inspector showed teaching completed at month 16 after four progress events (months 13–16), when the learner reached the goal; learner→teacher trust 50/obligation 25, teacher→learner affection 25; mentor link since month 16; memories at salience 5000 and 2500. Objective history showed four monthly `education_progressed` events, then `education_completed`, `activity_completed`, `goal_cycle_completed`, and relationship events. | PASS |

## Screenshots and artifacts

- [Birth template constrained the location; newborn created](07-birth-valid-created.png)
- [Exported portable archive](m2-playtest-export.json)

## Limits of this run

- This is manual evidence from Chrome Guest on the development server, not yet the required repeat on a clean committed production candidate.
- Mobile, non-Chromium, offline-after-caching and screen-reader behavior remain the director-accepted M1 gaps; they were not tested here.
- No production teaching failure occurred. The two rejected teaching attempts above were expected precondition checks.
