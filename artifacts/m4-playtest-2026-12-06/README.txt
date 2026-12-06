M4 automated browser playtest evidence
Date: 2026-12-06
Browser: Chrome 158, headless Playwright, viewport 390 x 844

02-duel-mobile.png and 03-squad-mobile.png show the M4 UI after valid portable
imports and combat execution. The duel used a hostile defeat objective; the
squad used a 3v3 hostile protect objective and a keyboard-selected guard rule.
Both resolved as 8-round stalemates. The checks also verified the monthly
one-encounter disabled reason, objective-target field visibility, no page
horizontal overflow, and no browser console/page errors.

scenario-duel.json and scenario-squad.json are schema-6 portable archives
accepted by the M4 import/parser. Each began with createM4World, co-located the
six characters for encounter setup, advanced one month through advanceM4Month,
then cleared staged activity records so the encounter participants were idle.
That staging mutation is test setup only; it does not demonstrate a normal
player travel/activity path. The screenshots are automated browser evidence,
not human acceptance.
