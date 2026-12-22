# M7 scenario report — pact

- Report id: `M7-T-21`
- Evidence kind: `staged`
- Status: `passed`
- Protocol compliant: `true` (seedsFrozen=`true`, months=`36/36`)
- Protocol seeds: `m7-pact-1`, `m7-pact-2`, `m7-pact-3`
- Measured head: `a49d2b62e9ff9f785c300a1a263763d93cdd84eb` (dirty=`false`)
- Wall runtime: 46358 ms
- Host/runtime: node=`v26.12.1` platform=`darwin` arch=`arm64` os=`27.2.0` host=`Mac.lan` cpu=`Apple M4` x10 totalMemoryBytes=25769803776
- Memory (heapUsedBytes): peak=127786992 end=127796880; rss peak=305741824
- CI: no (`CI` env unset; local run)

## Gate M7-AC-07/12 — passed

| Check | OK | Detail |
| --- | --- | --- |
| `seeds-completed-without-invariant-violations` | yes | 3/3 seeds clean |
| `beast-bond-tithe-fulfilled-at-term` | yes | fulfilledMonth=24, titheMonthsOk=24, months=24 |
| `fulfilled-months-ledger-consumption-equals-tithe` | yes | 24 monthly ledger rows reconciled for s1 food tithe -2 each month |
| `shortfall-is-atomic-then-three-breaches-broken` | yes | brokenMonth=3, months=3, zero tithe ledger entries in shortfall months |
| `shortfall-stops-grant-after-first-breach` | yes | pactGrantBP tracked from first breach month onward |
| `break-pact-emits-partner-break-breach-and-broken-ending` | yes | events=pact_breached,pact_ended |
| `partner-death-cleans-pact-without-breach` | yes | partnerStatus=deceased, month=1 |
| `npc-autonomous-pact-forms` | yes | formation={"monthIndex":1,"eventId":"evt_000072","pactId":"pact_000001","kind":"beast_bond","trigger":"npc","partnerCharacterId":"character_d9655aa38996","settlementId":"shinobi-m3:settlement-s1","titheResourceId":"food","titheAmount":2,"termMonths":24,"activeAfterMonth":true} |
| `pact-time-budget` | yes | m7-pact-1:24/36, m7-pact-2:3/36, m7-pact-3:2/36 |

## Invariant problems

None recorded (strict schema + I-01..I-16 + conservation/caps checked each month/step).

## Seeds

- `m7-pact-1` — staged / completed, monthsUsed=24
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

