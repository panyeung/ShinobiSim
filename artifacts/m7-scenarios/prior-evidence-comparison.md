# M7-C13 scenario rerun — prior evidence comparison (S-A..S-E)

- Prior failed evidence measured head: `44edc7179ee3dddb934ebaec6689ee72e3e77c38`
- Prior report bytes: committed at git `a703571` under `artifacts/m7-scenarios/<scenario>/report.json|md` (kept in git history)
- New evidence measured head: `40e75482a90eba0223107aa5ef6a8ee7f7aaf407`
- Prior source data: `git show a703571:artifacts/m7-scenarios/<scenario>/report.json` (old failed reports, measured head `44edc7179ee3dddb934ebaec6689ee72e3e77c38`)
- New source data: working-tree `artifacts/m7-scenarios/<scenario>/report.json` (measured head `40e75482a90eba0223107aa5ef6a8ee7f7aaf407`)

## Scenario status and gate

| Scenario | Old status | Old gate | New status | New gate |
| --- | --- | --- | --- | --- |
| natural-emergence | failed | failed | passed | passed |
| ruins | passed | passed | passed | passed |
| pact | failed | failed | passed | passed |
| realm | passed | passed | passed | passed |
| breakthrough | failed | failed | passed | passed |

## Gate check diff (old -> new)

### natural-emergence (M7-AC-05)

| Check | Old | New | New detail |
| --- | --- | --- | --- |
| `seeds-completed-without-invariant-violations` | yes | yes | 5/5 seeds completed with zero invariant problems |
| `gate-seeds-two-with-goal-change-and-encounter` | NO | yes | 3/3 gate seeds show creature_goal_changed and creature_encounter_resolved |
| `gate-seeds-every-goal-change` | NO | yes | 3/3 gate seeds show at least one creature_goal_changed |
| `gate-seeds-npc-pact` | NO | yes | 3/3 gate seeds show at least one NPC pact_formed |
| `creatures-always-four` | yes | yes | m7-campaign-1:4-4, m7-campaign-2:4-4, m7-campaign-3:4-4, m7-campaign-4:4-4, m7-campaign-5:4-4 |
| `escalation-within-bounds` | yes | yes | max escalationTotalBP 1000 (cap 2800), max non-awakened 400 (cap 2200) |
| `awakened-lifetime-at-most-six` | yes | yes | awakened counts m7-campaign-1:6, m7-campaign-2:6, m7-campaign-3:6, m7-campaign-4:6, m7-campaign-5:6 (cap 6) |
| `conservation-currency-144-and-population-6000` | yes | yes | m7-campaign-1:currency=144,pop+cas=6000, m7-campaign-2:currency=144,pop+cas=6000, m7-campaign-3:currency=144,pop+cas=6000, m7-campaign-4:currency=144,pop+cas=6000, m7-campaign-5:currency=144,pop+cas=6000 |
| `month-event-and-ledger-caps` | yes | yes | m7-campaign-1:events=207,ledger=43, m7-campaign-2:events=204,ledger=43, m7-campaign-3:events=207,ledger=38, m7-campaign-4:events=209,ledger=52, m7-campaign-5:events=207,ledger=35 |
| `canonical-hashes-distinct` | yes | yes | 5/5 distinct final state hashes |
| `awakened-generation-increases-explained` | yes | yes | 0 unexplained generation awakened-count increases |

### ruins (M7-AC-17)

| Check | Old | New | New detail |
| --- | --- | --- | --- |
| `seeds-completed-without-invariant-violations` | yes | yes | 3/3 seeds clean |
| `all-four-outcomes-observed` | yes | yes | outcomes observed: loot, lore, open, ward_strike across 72 applied explorations |
| `threshold-outcome-matches` | yes | yes | all 72 applied explorations match cautious/bold + guard-aware thresholds |
| `cautious-and-bold-covered` | yes | yes | cautious=36, bold=36 |
| `guarded-and-unguarded-covered` | yes | yes | guarded=18, unguarded=54, wardBrokenRows=27, sealedRows=45 |
| `ward-strike-vitality-250` | yes | yes | 27 ward_strike rows, all vitality -250 floored at 1: true |
| `loot-blueprint-at-most-one-instance` | yes | yes | 6 loot rows, artifactInstancesForBlueprint==1 and relic cleared: true |
| `seventh-exploration-rejected` | yes | yes | 12/12 seventh explorations rejected RUIN_EXPLORATION_LIMIT |
| `collapse-120-cleans-holding-ruin-and-artifact` | yes | yes | ruin_collapsed + artifact_destroyed observed; held artifact null, remaining relic null, provenance last destroyed |

### pact (M7-AC-07/12)

| Check | Old | New | New detail |
| --- | --- | --- | --- |
| `seeds-completed-without-invariant-violations` | NO | yes | 3/3 seeds clean |
| `beast-bond-tithe-fulfilled-at-term` | NO | yes | fulfilledMonth=24, titheMonthsOk=24, months=24 |
| `fulfilled-months-ledger-consumption-equals-tithe` | NO | yes | 24 monthly ledger rows reconciled for s1 food tithe -2 each month |
| `shortfall-is-atomic-then-three-breaches-broken` | yes | yes | brokenMonth=3, months=3, zero tithe ledger entries in shortfall months |
| `shortfall-stops-grant-after-first-breach` | yes | yes | pactGrantBP tracked from first breach month onward |
| `break-pact-emits-partner-break-breach-and-broken-ending` | yes | yes | events=pact_breached,pact_ended |
| `partner-death-cleans-pact-without-breach` | yes | yes | partnerStatus=deceased, month=1 |
| `npc-autonomous-pact-forms` | yes | yes | formation={"monthIndex":1,"eventId":"evt_000072","pactId":"pact_000001","kind":"beast_bond","trigger":"npc","partnerCharacterId":"character_d9655aa38996","settlementId":"shinobi-m3:settlement-s1","titheResourceId":"food","titheAmount":2,"termMonths":24,"activeAfterMonth":true} |
| `pact-time-budget` | yes | yes | m7-pact-1:24/36, m7-pact-2:3/36, m7-pact-3:2/36 |

### realm (M7-AC-10)

| Check | Old | New | New detail |
| --- | --- | --- | --- |
| `seeds-completed-without-invariant-violations` | yes | yes | 3/3 seeds clean |
| `enter-realm-charges-materials-4-ledger` | yes | yes | 2 enter_realm commands, all cost materials 4 with ledger -4 consumption entry |
| `three-passes-blessing-records-hidden-relic-once` | yes | yes | blessing events=1, trialPasses=3, recorded=1 |
| `trapped-month-rejects-leave-then-exits-after-decay` | yes | yes | rejected=rejected/REALM_TRAPPED, stateUnchanged=true |
| `sealed-realm-rejects-enter` | yes | yes | sealedAttempt={"status":"rejected","code":"REALM_SEALED"} |
| `twelve-month-timeout-forced-exit` | yes | yes | timeout exit: {"monthIndex":1,"visit":"staged-timeout-visit","monthsInsideAtEntry":11,"months":[1]} |
| `three-failed-trials-ejected-exit` | yes | yes | ejected exit: {"monthIndex":6,"visit":"visit-1","outcomes":[{"outcome":"failed","trialPasses":0,"fails":1},{"outcome":"passed","trialPasses":1,"fails":1},{"outcome":"failed","trialPasses":1,"fails":2},{"outcome":"passed","trialPasses":2,"fails":2},{"outcome":"failed","trialPasses":2,"fails":3}],"trappedMonths":0} |
| `single-visitor-and-isolation` | yes | yes | 18 visitor-present monthly observations; max visitors per realm = 1 and I-07 isolation audit passed |
| `exits-restore-visitor-to-gate-province` | yes | yes | 4 exits, all restored to gate province |
| `realm-time-budget` | yes | yes | m7-realm-1:16/24, m7-realm-2:1/24, m7-realm-3:6/24 |

### breakthrough (M7-AC-14)

| Check | Old | New | New detail |
| --- | --- | --- | --- |
| `seeds-completed-without-invariant-violations` | yes | yes | 3/3 seeds clean |
| `three-paths-positive` | NO | yes | paths achieved: shinobi-m7:path-beast-bond, shinobi-m7:path-forbidden-insight, shinobi-m7:path-spirit-awakening across 8 achievements |
| `wear-60-and-120` | yes | yes | wear59 effective=600, wear60=0, wear120=aged |
| `death-month-deceased-ending` | yes | yes | deathMonth={"monthIndex":4,"targetCharacterId":"character_97342cbc7d80","targetBreakthroughId":"breakthrough_000001","targetPactId":"pact_000002","characterStatus":"deceased","recordState":{"status":"ended","endReason":"deceased","endedMonthIndex":4,"wearMonths":1,"effectiveTierBonusBP":0},"events":[{"type":"character_died","payload":{"characterId":"character_97342cbc7d80","deathMonthIndex":4,"cause":"age","cancelledGoalIds":["goal_59004d5cb5ef","goal_7603a8d27b51","goal_90dd7efdfbb1"],"endedActivityIds":[],"wasFocused":false}},{"type":"pact_ended","payload":{"pactId":"pact_000002","reason":"partner_died","endedMonthIndex":4}},{"type":"breakthrough_ended","payload":{"breakthroughId":"breakthrough_000001","characterId":"character_97342cbc7d80","reason":"deceased","endedMonthIndex":4}}]} |
| `lifetime-six-and-no-seventh` | yes | yes | lifetimeCount=6, monthsAfterCap=6, achievementsAfterCap=0 |
| `same-month-two-candidates-only-one-achievement` | yes | yes | {"monthIndex":6,"eligibleAtStart":4,"achievementsInMonth":1,"ok":true} |
| `monthly-breakthrough-cap-one` | yes | yes | perMonthCapViolations=0, monthsWithMoreThanOneAchievement=0 |
| `escalation-within-bounds` | yes | yes | max escalationTotalBP 1000 <= 2800, max non-awakened 400 <= 2200 |
| `breakthrough-time-budget` | yes | yes | m7-awaken-1:129/132, m7-awaken-2:4/132, m7-awaken-3:19/132 |

## S-A natural-emergence — per-seed old vs new (5 seeds x 120 months)

| Seed | Old status | New status | Old goalChanges | New goalChanges | Old encounters | New encounters | Old npcPact | New npcPact | Old maxEsc | New maxEsc | Old awakened | New awakened | Old maxEvents | New maxEvents | Old maxLedger | New maxLedger |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| m7-campaign-1 | completed | completed | 0 | 26 | 30 | 16 | 0 | 26 | 600 | 600 | 6 | 6 | 207 | 207 | 42 | 43 |
| m7-campaign-2 | completed | completed | 0 | 32 | 60 | 41 | 0 | 32 | 600 | 1000 | 6 | 6 | 206 | 204 | 50 | 43 |
| m7-campaign-3 | completed | completed | 1 | 14 | 31 | 25 | 0 | 8 | 600 | 1000 | 6 | 6 | 207 | 207 | 37 | 38 |
| m7-campaign-4 | completed | completed | 1 | 27 | 34 | 22 | 0 | 25 | 600 | 1000 | 6 | 6 | 209 | 209 | 50 | 52 |
| m7-campaign-5 | completed | completed | 0 | 26 | 30 | 13 | 0 | 38 | 600 | 600 | 5 | 6 | 207 | 207 | 43 | 35 |

### S-A event distribution old vs new

| Event | Old | New |
| --- | --- | --- |
| `ruinExplored` | 0 | 0 |
| `artifactRecorded` | 0 | 0 |
| `artifactDestroyed` | 0 | 0 |
| `creatureGoalChanged` | 2 | 125 |
| `creatureEncounterResolved` | 185 | 117 |
| `creatureDied` | 0 | 0 |
| `pactFormed` | 0 | 129 |
| `pactFormedNpc` | 0 | 129 |
| `pactTitheShortfall` | 0 | 300 |
| `pactBreached` | 0 | 300 |
| `pactEnded` | 0 | 122 |
| `realmTrialResolved` | 0 | 0 |
| `breakthroughAchieved` | 29 | 30 |
| `breakthroughWeakened` | 18 | 23 |
| `breakthroughEnded` | 0 | 0 |

Wall runtime: old 1602476.892125 ms -> new 1469153.836208 ms

## S-C pact — per-seed old vs new

| Seed | Role | Old status | New status | Old months | New months | Old npc formation | New npc formation |
| --- | --- | --- | --- | --- | --- | --- | --- |
| m7-pact-1 | fulfilled | failed | completed | 24 | 24 | - | - |
| m7-pact-2 | shortfall-broken | completed | completed | 3 | 3 | - | - |
| m7-pact-3 | break+partner-died | completed | completed | 2 | 2 | completed: beast_bond/npc/shinobi-m3:settlement-s1/character_d9655aa38996/active=True | completed: beast_bond/npc/shinobi-m3:settlement-s1/character_d9655aa38996/active=True |

Old episode details:

- old `m7-pact-1` fulfilled: status=failed, problems=69, first problem=month 1: tithe ledger reconciliation failed ({"accountId":"account_5d7bfa36cd4b","baselineEntries":1,"titheEntries":[],"totalCount":1,"titheDeltaSum":0})

## S-E breakthrough — per-seed old vs new (<=132 months)

| Seed | Role | Old status | New status | Old months | New months | Old episodes | New episodes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| m7-awaken-1 | spirit-wear-and-same-month | completed | completed | 131 | 129 | spirit-wear-and-same-month=completed | spirit-wear-and-same-month=completed |
| m7-awaken-2 | beast-bond-died | completed | completed | 36 | 4 | beast-bond-died=completed | beast-bond-died=completed |
| m7-awaken-3 | forbidden-insight-lifetime-six | completed | completed | 19 | 19 | forbidden-insight-lifetime-six=completed | forbidden-insight-lifetime-six=completed |

## S-B ruins and S-D realm — regression (both already passed)

- ruins: old status=passed/passed -> new status=passed/passed; measuredHead=40e75482a90eba0223107aa5ef6a8ee7f7aaf407
- realm: old status=passed/passed -> new status=passed/passed; measuredHead=40e75482a90eba0223107aa5ef6a8ee7f7aaf407

