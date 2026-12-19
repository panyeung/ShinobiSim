# M7 scenario report — realm

- Report id: `M7-T-22`
- Evidence kind: `staged`
- Status: `passed`
- Protocol compliant: `true` (seedsFrozen=`true`, months=`24/24`)
- Protocol seeds: `m7-realm-1`, `m7-realm-2`, `m7-realm-3`
- Measured head: `44edc7179ee3dddb934ebaec6689ee72e3e77c38` (dirty=`false`)
- Wall runtime: 49443 ms
- Host/runtime: node=`v26.12.1` platform=`darwin` arch=`arm64` os=`27.2.0` host=`Mac.lan` cpu=`Apple M4` x10 totalMemoryBytes=25769803776
- Memory (heapUsedBytes): peak=81231264 end=81190624; rss peak=265814016
- CI: no (`CI` env unset; local run)

## Gate M7-AC-10 — passed

| Check | OK | Detail |
| --- | --- | --- |
| `seeds-completed-without-invariant-violations` | yes | 3/3 seeds clean |
| `enter-realm-charges-materials-4-ledger` | yes | 2 enter_realm commands, all cost materials 4 with ledger -4 consumption entry |
| `three-passes-blessing-records-hidden-relic-once` | yes | blessing events=1, trialPasses=3, recorded=1 |
| `trapped-month-rejects-leave-then-exits-after-decay` | yes | rejected=rejected/REALM_TRAPPED, stateUnchanged=true |
| `sealed-realm-rejects-enter` | yes | sealedAttempt={"status":"rejected","code":"REALM_SEALED"} |
| `twelve-month-timeout-forced-exit` | yes | timeout exit: {"monthIndex":1,"visit":"staged-timeout-visit","monthsInsideAtEntry":11,"months":[1]} |
| `three-failed-trials-ejected-exit` | yes | ejected exit: {"monthIndex":6,"visit":"visit-1","outcomes":[{"outcome":"failed","trialPasses":0,"fails":1},{"outcome":"passed","trialPasses":1,"fails":1},{"outcome":"failed","trialPasses":1,"fails":2},{"outcome":"passed","trialPasses":2,"fails":2},{"outcome":"failed","trialPasses":2,"fails":3}],"trappedMonths":0} |
| `single-visitor-and-isolation` | yes | 18 visitor-present monthly observations; max visitors per realm = 1 and I-07 isolation audit passed |
| `exits-restore-visitor-to-gate-province` | yes | 4 exits, all restored to gate province |
| `realm-time-budget` | yes | m7-realm-1:16/24, m7-realm-2:1/24, m7-realm-3:6/24 |

## Invariant problems

None recorded (strict schema + I-01..I-16 + conservation/caps checked each month/step).

## Seeds

- `m7-realm-1` — staged / completed, monthsUsed=16
- `m7-realm-2` — staged / completed, monthsUsed=1
- `m7-realm-3` — staged / completed, monthsUsed=6

## Seed selection log

```json
{
  "roles": [
    "blessing-once",
    "trapped-reject",
    "timeout-and-ejected"
  ],
  "seedRoles": [
    {
      "seed": "m7-realm-1",
      "role": "blessing-once"
    },
    {
      "seed": "m7-realm-2",
      "role": "trapped-reject"
    },
    {
      "seed": "m7-realm-3",
      "role": "timeout-and-ejected"
    }
  ],
  "fixture": "ruin in a settlement province staged open/wardBroken with bound realm open; controlled actor staged at the gate or inside the realm as documented per episode"
}
```

