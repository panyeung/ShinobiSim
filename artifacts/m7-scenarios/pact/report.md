# M7 scenario report — pact

- Report id: `M7-T-21`
- Evidence kind: `staged`
- Status: `failed`
- Protocol compliant: `true` (seedsFrozen=`true`, months=`36/36`)
- Protocol seeds: `m7-pact-1`, `m7-pact-2`, `m7-pact-3`
- Measured head: `44edc7179ee3dddb934ebaec6689ee72e3e77c38` (dirty=`false`)
- Wall runtime: 72846 ms
- Host/runtime: node=`v26.12.1` platform=`darwin` arch=`arm64` os=`27.2.0` host=`Mac.lan` cpu=`Apple M4` x10 totalMemoryBytes=25769803776
- Memory (heapUsedBytes): peak=86539264 end=86549720; rss peak=263847936
- CI: no (`CI` env unset; local run)

## Gate M7-AC-07/12 — failed

| Check | OK | Detail |
| --- | --- | --- |
| `seeds-completed-without-invariant-violations` | no | 2/3 seeds clean |
| `beast-bond-tithe-fulfilled-at-term` | no | fulfilledMonth=24, titheMonthsOk=0, months=24 |
| `fulfilled-months-ledger-consumption-equals-tithe` | no | 24 monthly ledger rows reconciled for s1 food tithe -2 each month |
| `shortfall-is-atomic-then-three-breaches-broken` | yes | brokenMonth=3, months=3, zero tithe ledger entries in shortfall months |
| `shortfall-stops-grant-after-first-breach` | yes | pactGrantBP tracked from first breach month onward |
| `break-pact-emits-partner-break-breach-and-broken-ending` | yes | events=pact_breached,pact_ended |
| `partner-death-cleans-pact-without-breach` | yes | partnerStatus=deceased, month=1 |
| `npc-autonomous-pact-forms` | yes | formation={"monthIndex":1,"eventId":"evt_000074","pactId":"pact_000001","kind":"beast_bond","trigger":"npc","partnerCharacterId":"character_d9655aa38996","settlementId":"shinobi-m3:settlement-s1","titheResourceId":"food","titheAmount":2,"termMonths":24,"activeAfterMonth":true} |
| `pact-time-budget` | yes | m7-pact-1:24/36, m7-pact-2:3/36, m7-pact-3:2/36 |

## Invariant problems

- m7-pact-1: fulfilled: month 1: tithe ledger reconciliation failed ({"accountId":"account_5d7bfa36cd4b","baselineEntries":1,"titheEntries":[],"totalCount":1,"titheDeltaSum":0})
- m7-pact-1: fulfilled: month 1: actor pactGrantBP 0 pactCount 1 != 400/1
- m7-pact-1: fulfilled: month 2: tithe ledger reconciliation failed ({"accountId":"account_5d7bfa36cd4b","baselineEntries":1,"titheEntries":[],"totalCount":1,"titheDeltaSum":0})
- m7-pact-1: fulfilled: month 2: actor pactGrantBP 0 pactCount 1 != 400/1
- m7-pact-1: fulfilled: month 3: tithe ledger reconciliation failed ({"accountId":"account_5d7bfa36cd4b","baselineEntries":1,"titheEntries":[],"totalCount":1,"titheDeltaSum":0})
- m7-pact-1: fulfilled: month 3: actor pactGrantBP 0 pactCount 0 != 400/1
- m7-pact-1: fulfilled: month 3: fulfilled pact pact_000001 left active list early
- m7-pact-1: fulfilled: month 4: tithe ledger reconciliation failed ({"accountId":"account_5d7bfa36cd4b","baselineEntries":1,"titheEntries":[],"totalCount":1,"titheDeltaSum":0})
- m7-pact-1: fulfilled: month 4: actor pactGrantBP 0 pactCount 0 != 400/1
- m7-pact-1: fulfilled: month 4: fulfilled pact pact_000001 left active list early
- m7-pact-1: fulfilled: month 5: tithe ledger reconciliation failed ({"accountId":"account_5d7bfa36cd4b","baselineEntries":1,"titheEntries":[],"totalCount":1,"titheDeltaSum":0})
- m7-pact-1: fulfilled: month 5: actor pactGrantBP 0 pactCount 0 != 400/1
- m7-pact-1: fulfilled: month 5: fulfilled pact pact_000001 left active list early
- m7-pact-1: fulfilled: month 6: tithe ledger reconciliation failed ({"accountId":"account_5d7bfa36cd4b","baselineEntries":1,"titheEntries":[],"totalCount":1,"titheDeltaSum":0})
- m7-pact-1: fulfilled: month 6: actor pactGrantBP 0 pactCount 0 != 400/1
- m7-pact-1: fulfilled: month 6: fulfilled pact pact_000001 left active list early
- m7-pact-1: fulfilled: month 7: tithe ledger reconciliation failed ({"accountId":"account_5d7bfa36cd4b","baselineEntries":1,"titheEntries":[],"totalCount":1,"titheDeltaSum":0})
- m7-pact-1: fulfilled: month 7: actor pactGrantBP 0 pactCount 0 != 400/1
- m7-pact-1: fulfilled: month 7: fulfilled pact pact_000001 left active list early
- m7-pact-1: fulfilled: month 8: tithe ledger reconciliation failed ({"accountId":"account_5d7bfa36cd4b","baselineEntries":1,"titheEntries":[],"totalCount":1,"titheDeltaSum":0})
- m7-pact-1: fulfilled: month 8: actor pactGrantBP 0 pactCount 0 != 400/1
- m7-pact-1: fulfilled: month 8: fulfilled pact pact_000001 left active list early
- m7-pact-1: fulfilled: month 9: tithe ledger reconciliation failed ({"accountId":"account_5d7bfa36cd4b","baselineEntries":1,"titheEntries":[],"totalCount":1,"titheDeltaSum":0})
- m7-pact-1: fulfilled: month 9: actor pactGrantBP 0 pactCount 0 != 400/1
- m7-pact-1: fulfilled: month 9: fulfilled pact pact_000001 left active list early
- m7-pact-1: fulfilled: month 10: tithe ledger reconciliation failed ({"accountId":"account_5d7bfa36cd4b","baselineEntries":1,"titheEntries":[],"totalCount":1,"titheDeltaSum":0})
- m7-pact-1: fulfilled: month 10: actor pactGrantBP 0 pactCount 0 != 400/1
- m7-pact-1: fulfilled: month 10: fulfilled pact pact_000001 left active list early
- m7-pact-1: fulfilled: month 11: tithe ledger reconciliation failed ({"accountId":"account_5d7bfa36cd4b","baselineEntries":1,"titheEntries":[],"totalCount":1,"titheDeltaSum":0})
- m7-pact-1: fulfilled: month 11: actor pactGrantBP 0 pactCount 0 != 400/1
- m7-pact-1: fulfilled: month 11: fulfilled pact pact_000001 left active list early
- m7-pact-1: fulfilled: month 12: tithe ledger reconciliation failed ({"accountId":"account_5d7bfa36cd4b","baselineEntries":1,"titheEntries":[],"totalCount":1,"titheDeltaSum":0})
- m7-pact-1: fulfilled: month 12: actor pactGrantBP 0 pactCount 0 != 400/1
- m7-pact-1: fulfilled: month 12: fulfilled pact pact_000001 left active list early
- m7-pact-1: fulfilled: month 13: tithe ledger reconciliation failed ({"accountId":"account_5d7bfa36cd4b","baselineEntries":1,"titheEntries":[],"totalCount":1,"titheDeltaSum":0})
- m7-pact-1: fulfilled: month 13: actor pactGrantBP 0 pactCount 0 != 400/1
- m7-pact-1: fulfilled: month 13: fulfilled pact pact_000001 left active list early
- m7-pact-1: fulfilled: month 14: tithe ledger reconciliation failed ({"accountId":"account_5d7bfa36cd4b","baselineEntries":1,"titheEntries":[],"totalCount":1,"titheDeltaSum":0})
- m7-pact-1: fulfilled: month 14: actor pactGrantBP 0 pactCount 0 != 400/1
- m7-pact-1: fulfilled: month 14: fulfilled pact pact_000001 left active list early
- m7-pact-1: fulfilled: month 15: tithe ledger reconciliation failed ({"accountId":"account_5d7bfa36cd4b","baselineEntries":1,"titheEntries":[],"totalCount":1,"titheDeltaSum":0})
- m7-pact-1: fulfilled: month 15: actor pactGrantBP 0 pactCount 0 != 400/1
- m7-pact-1: fulfilled: month 15: fulfilled pact pact_000001 left active list early
- m7-pact-1: fulfilled: month 16: tithe ledger reconciliation failed ({"accountId":"account_5d7bfa36cd4b","baselineEntries":1,"titheEntries":[],"totalCount":1,"titheDeltaSum":0})
- m7-pact-1: fulfilled: month 16: actor pactGrantBP 0 pactCount 0 != 400/1
- m7-pact-1: fulfilled: month 16: fulfilled pact pact_000001 left active list early
- m7-pact-1: fulfilled: month 17: tithe ledger reconciliation failed ({"accountId":"account_5d7bfa36cd4b","baselineEntries":1,"titheEntries":[],"totalCount":1,"titheDeltaSum":0})
- m7-pact-1: fulfilled: month 17: actor pactGrantBP 0 pactCount 0 != 400/1
- m7-pact-1: fulfilled: month 17: fulfilled pact pact_000001 left active list early
- m7-pact-1: fulfilled: month 18: tithe ledger reconciliation failed ({"accountId":"account_5d7bfa36cd4b","baselineEntries":1,"titheEntries":[],"totalCount":1,"titheDeltaSum":0})
- m7-pact-1: fulfilled: month 18: actor pactGrantBP 0 pactCount 0 != 400/1
- m7-pact-1: fulfilled: month 18: fulfilled pact pact_000001 left active list early
- m7-pact-1: fulfilled: month 19: tithe ledger reconciliation failed ({"accountId":"account_5d7bfa36cd4b","baselineEntries":1,"titheEntries":[],"totalCount":1,"titheDeltaSum":0})
- m7-pact-1: fulfilled: month 19: actor pactGrantBP 0 pactCount 0 != 400/1
- m7-pact-1: fulfilled: month 19: fulfilled pact pact_000001 left active list early
- m7-pact-1: fulfilled: month 20: tithe ledger reconciliation failed ({"accountId":"account_5d7bfa36cd4b","baselineEntries":1,"titheEntries":[],"totalCount":1,"titheDeltaSum":0})
- m7-pact-1: fulfilled: month 20: actor pactGrantBP 0 pactCount 0 != 400/1
- m7-pact-1: fulfilled: month 20: fulfilled pact pact_000001 left active list early
- m7-pact-1: fulfilled: month 21: tithe ledger reconciliation failed ({"accountId":"account_5d7bfa36cd4b","baselineEntries":1,"titheEntries":[],"totalCount":1,"titheDeltaSum":0})
- m7-pact-1: fulfilled: month 21: actor pactGrantBP 0 pactCount 0 != 400/1
- m7-pact-1: fulfilled: month 21: fulfilled pact pact_000001 left active list early
- m7-pact-1: fulfilled: month 22: tithe ledger reconciliation failed ({"accountId":"account_5d7bfa36cd4b","baselineEntries":1,"titheEntries":[],"totalCount":1,"titheDeltaSum":0})
- m7-pact-1: fulfilled: month 22: actor pactGrantBP 0 pactCount 0 != 400/1
- m7-pact-1: fulfilled: month 22: fulfilled pact pact_000001 left active list early
- m7-pact-1: fulfilled: month 23: tithe ledger reconciliation failed ({"accountId":"account_5d7bfa36cd4b","baselineEntries":1,"titheEntries":[],"totalCount":1,"titheDeltaSum":0})
- m7-pact-1: fulfilled: month 23: actor pactGrantBP 0 pactCount 0 != 400/1
- m7-pact-1: fulfilled: month 23: fulfilled pact pact_000001 left active list early
- m7-pact-1: fulfilled: month 24: tithe ledger reconciliation failed ({"accountId":"account_5d7bfa36cd4b","baselineEntries":1,"titheEntries":[],"totalCount":1,"titheDeltaSum":0})
- m7-pact-1: fulfilled: month 24: pact_ended reason null != fulfilled

## Seeds

- `m7-pact-1` — staged / failed, monthsUsed=24
- `m7-pact-2` — staged / completed, monthsUsed=3
- `m7-pact-3` — staged / completed, monthsUsed=2

## Seed selection log

```json
{
  "roles": [
    "fulfilled",
    "shortfall-broken",
    "break+partner-died"
  ],
  "seedRoles": [
    {
      "seed": "m7-pact-1",
      "role": "fulfilled"
    },
    {
      "seed": "m7-pact-2",
      "role": "shortfall-broken"
    },
    {
      "seed": "m7-pact-3",
      "role": "break+partner-died"
    }
  ],
  "shortfallFixture": "spirit_covenant ruins patron with s1 materials balance 0; monthly net s1 materials 0 keeps every tithe a shortfall",
  "partnerDeathFixture": "directly staged beast_bond pact (s4 spender) + sandbox lifespanScaleBp=2500 + life streams pinned to kill only the partner"
}
```

