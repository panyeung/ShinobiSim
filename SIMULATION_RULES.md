# Simulation rules and invariants
## Calendar and phases
Monthly authoritative tick with scheduled subevents for combat and travel. Proposed phase order: calendar/due events; health and demographics; information delivery; decisions; activity/movement; economy/institutions; conflicts; history and interruption. Specify precedence for simultaneous death, birth, arrival and combat. Collect intents against phase snapshots, resolve conflicts with stable priority, commit atomically. Pause before unresolved player choices; resume exactly once. Fast-forward month/year/five years/until event with cancellation and progress.

## Resources and economy
Settlements produce food, materials and currency through abstract population and professions. Track stocks, production, consumption, transfers and losses. Contracts reserve funding, specify objective, deadline, risk and reward; completion or failure settles escrow once. Scarcity affects prices, migration and political incentives. Avoid creating resources through repeated cancellation. Named characters and aggregate population must not be double counted.

## Family and progression
Use stable parent IDs, acyclic ancestry, probabilistic inheritance with explicit allele/polygenic rules and bounded mutation. Social parenthood separate from biological. Education requires teacher knowledge, access and time; learned mastery is not inherited directly. Skill gains depend on practice, aptitude, instruction and diminishing returns. Health and age modify available activities. Birth/death update membership and ownership consistently. Succession validates eligibility and preserves successor state.

## Institutions and politics
Institution template defines offices, membership, authority, resources, doctrine and succession. Commands require role permission. Leadership vacancy triggers defined succession procedure. Diplomacy uses relationships, interests, perceived strength and obligations. War declares objectives, participants, costs and termination conditions. Settlement founding requires resources, population and political conditions. Era labels derive from world indicators, not fixed scripted dates.

## Health
Proposed regions: head, torso, left/right arms, left/right legs plus energy network and spiritual state. Injuries carry severity, functional effects, recovery and treatment requirements. Disease and aging update mortality risk; avoid detailed organ simulation initially. Medical actions consume resources and time. Psychological effects modify behavior, not arbitrary punishment.

## Invariants
Unique IDs; no deceased actors; no negative stocks unless explicit debt; no duplicate ownership; no ancestry cycles; valid membership/office references; no action without prerequisites; no duplicate event application; all state changes attributable to rules or logged sandbox interventions. Legitimate extinction, defeat and collapse are not automatically bugs.

## Balance approach
Track distributions of lifespan, births, deaths, wealth, skill, power, clan survival and mobility across seeds. Investigate runaway feedback loops. Global modifiers apply equally by default. No hidden protagonist bonuses. Numeric rates remain provisional.
