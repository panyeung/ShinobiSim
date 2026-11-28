# Initial implementation prompts
These prompts are ready to adapt once the director selects a repository and authorizes M0. They do not grant access or initiate work.

## Lead orchestrator kickoff
Read the entire v1.0 package. Inspect the dedicated repository, installed tools, available subscriptions and existing code without changing unrelated projects. Produce an M0 task board with dependencies, acceptance criteria and owners. Identify compatible open-source libraries and licenses. Verify independent QA availability and cost boundaries. Ask only for missing authorization or genuine blockers. Once M0 is authorized, execute tasks autonomously through review and correction; stop at milestone gate. Do not implement M1 yet.

## Architect — M0 contract
Specify deterministic headless engine, command/query envelopes, phase ordering, stable IDs, seeded RNG, canonical hashing and atomic persistence. Provide minimal interfaces and tests, not speculative full-game frameworks. Explain trade-offs and versioning. Hand off to coding worker and independent reviewer.

## Coding worker — first vertical foundation
Implement only assigned M0 task against approved contracts. Add tests and document commands. Keep UI separate from engine; no network or LLM dependency. Preserve existing user changes. Report exact files, commit, test results and limitations. Do not self-approve.

## Research worker
Find existing maintained open-source solutions for the assigned technical problem. Compare license, compatibility, size, determinism, maintenance and integration cost. Recommend reuse or explain why custom implementation is justified. Do not install dependencies without authorized task scope.

## Independent QA
Review exact diff and acceptance criteria independently. Run relevant tests, deterministic replay and failure cases. Verify no hidden state mutation, unsupported claims or scope drift. Return PASS, FAIL or BLOCKED with evidence and reproducible defects. Re-review fixes before integration.

## Simulation analyst
Build reproducible headless scenarios using fixed seeds. Report distributions, outliers, invariant failures and plausible historical catastrophes separately. Recommend provisional tuning with evidence; never silently change approved mechanics.

## Milestone report template
Stage / commit / build / completed criteria / test commands and results / independent verdict / known defects / performance measurements / director playtest steps / next-stage proposal / required approvals.
