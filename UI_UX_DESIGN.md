# Interface specification
M1 currently ships a responsive diagnostic/observer page, not the full
campaign UI. It uses readable typography, a muted palette, original styling,
keyboard-visible focus, reduced-motion behavior and textual status messages.
The inspector is marked DEBUG / OMNISCIENT. Mobile and non-Chromium validation
remain unverified.

| View | Essential behavior |
|---|---|
| Personal dashboard | Health, energy, age, current activity, goals, resources, actionable choices |
| Time controls | Month/year/five years/until event, progress, cancel, pause reasons |
| Map | Provinces, settlements, travel routes, known political overlays, selectable destinations |
| Settlement | Available services, people, contracts, training and travel |
| Family | Directed relationships, genealogy, heirs and succession |
| Techniques | Known versus mastered, prerequisites, research and teaching |
| Combat | Preparation, conditional orders, outcome and injury report |
| Organization | Role-gated policies, officers, treasury and orders |
| Chronicles | Searchable events, biographies, artifacts, objective versus perceived history |
| Campaign manager | Saves, import/export, later checkpoints and branches |
| Debug | NPC inspector, world inspector, simulation metrics; clearly marked sandbox |

M1's current diagnostic page implements world controls, revision/calendar/hash
summary, saved-world compatibility and migration actions, an autonomous
character roster, the objective inspector, event/activity logs, save/export/
import and migration. Disabled migration controls expose a text reason. It
does not yet implement the personal dashboard, map, family, combat, settlement
or campaign loop listed above.

## Interaction rules
Every action displays cost, duration, prerequisites and known risks; unknown facts remain unknown. Disabled actions explain why. Important events interrupt with clear choices; routine events summarize. Mobile uses stacked panels and touch targets; desktop uses map/detail layout. Keyboard navigation, visible focus, contrast, reduced motion and non-color status cues. Loading and failure states never imply committed actions before worker acknowledgement.

## MVP acceptance
Create/select character, train, travel, take contract, fight, recover, inspect family, advance time, succeed to heir and export/import without developer console. Test narrow mobile and desktop layouts. Exact art direction and title require director review.
