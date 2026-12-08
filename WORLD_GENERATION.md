# World generation
Fixed original geography and supernatural laws; procedural founding families, clans, resources, relationships and knowledge. Seed and settings determine initial state within a compatible engine version. Proposed full scale: 5 regions, 40–60 provinces, 12–16 founding clans plus minor clans, 300–500 active NPCs initially. The proposed MVP target is 1 region, 8 provinces, 4 clans, 6 settlements and 60–100 NPCs; the current M3 content baseline defines 2 clans, so the four-clan scenario is not a shipped-capacity claim. These are test targets.

## Pipeline
Validate map adjacency and terrain → seed population and families → allocate resources and institutions → initialize knowledge and beliefs → simulate configurable prehistory using shared rules → validate invariants and viable starting opportunities → save checkpoint → choose protagonist. Proposed default 100 years prehistory after MVP; begin with shorter histories. Generation can be cancelled without corrupting existing saves.

## Scenarios
Warring Clans default; Founding, Golden Age and Collapse as alternative initial conditions or recoverable historical snapshots. Era transitions are emergent. Configurable seed, prehistory, hostility, knowledge and supernatural prevalence. No requirement that all factions be equally powerful. Reject invalid maps or impossible initialization, not legitimate asymmetric hardship.

## Tests
Same seed/settings/version yields same canonical hash; different seeds yield diversity; no dangling references, isolated mandatory travel routes or impossible starting resources. Record generator version and settings. Historical fast mode must disclose approximations and preserve core inheritance, ownership and causal rules.
