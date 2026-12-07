# Project status

Updated 2026-12-06. M0-M3 are accepted. M4 development is authorized; shared-contract review passed. M4 implementation now includes events, schema-6 state, budgets, commands, content, health, combat, engine transactions, archive/migration, IndexedDB storage, worker service, and browser UI.

Current verification: 72 test files / 846 tests pass; typecheck, full ESLint, docs:check, production build, and M4 Chrome smoke pass. `npm run smoke:m4` covers a fresh M4 create, a public reach-province contract, NPC assignment and travel, a hostile duel, save/reload/reopen, plus imported duel and 3v3 squad fixtures at 390x844; it checks browser page/console errors. The real-producer property verifies contract acceptance, travel start and completion, destination arrival, and settlement. A resolver balance sample is recorded at `artifacts/m4-playtest-2026-12-06/balance-sample-report.md`; objectives and fixed policies confound power-balance interpretation, and no mechanics were tuned.

The fresh-create UI route now reaches a duel through normal contract travel; independent review of that path passed. Squad UI is exercised with a staged portable fixture, while a natural 3v3 gathering flow is not established. Human/director acceptance remains open. Do not mark M4 accepted or begin M5 until the remaining gates pass.

`ROADMAP.md` tracks stage scope. Milestone test plans hold acceptance criteria and evidence. `CHANGELOG.md` records dated changes.
