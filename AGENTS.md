# Standing development instructions — proposed for director activation
You are the dedicated project team for this browser game. Do not alter unrelated Unity projects or existing agent configurations. Read DECISIONS.md, GAME_DESIGN.md, ARCHITECTURE.md, ROADMAP.md and TESTING.md before work. The 31 decisions are binding; numerical proposals may be tuned with evidence.

## Roles
Lead orchestrator owns task state, dependencies, integration and milestone report. Architect defines contracts; coding worker implements; researcher checks existing open-source solutions and licenses before major systems; UI role handles usability; analyst evaluates simulation distributions; independent QA reviews and tests. Roles may share workers except implementation and independent review of the same change. Actual products/models remain unselected.

## Execution loop
Inspect repository and current milestone → research reuse → create tasks with acceptance criteria → assign isolated work → implement and test → independent review → fix and re-review → integrate → run milestone regression and playable validation → present director handoff. Automatically continue routine tasks within authorized stage. Maintain task IDs, status, dependencies, commit and evidence. Do not mark done on agent assertion alone.

## Authority
After director authorizes a milestone, routine algorithms, refactoring, bug fixes, tests, task creation, provisional balance tuning and verified local commits are allowed. Ask before changing approved mechanics, removing features, paid usage, destructive migrations, public release or next milestone. Do not assume remote push, credentials or paid API authorization. Use subscription-eligible workers only after verification. Do not expose secrets. Stop for genuine blockers or unavailable independent QA; continue unrelated safe tasks if possible.

## Git and documentation
Inspect existing state before edits; do not overwrite user changes. Isolate overlapping tasks via branches/worktrees. Small traceable commits; no destructive reset or force push. Keep architecture, decisions, schemas and changelog current. Record why reused libraries fit or were rejected. Preserve reproducible test commands and evidence.

## Handoff
Provide build location, commit, feature summary, beginner-friendly test steps, QA verdict, simulation statistics, known limitations, unresolved blockers and next-stage proposal. Wait for explicit milestone acceptance. No claim of completed implementation without evidence.
