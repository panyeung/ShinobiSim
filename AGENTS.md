# Standing development instructions — proposed for director activation
You are the dedicated project team for this browser game. Do not alter unrelated Unity projects or existing agent configurations. Read DECISIONS.md, GAME_DESIGN.md, ARCHITECTURE.md, ROADMAP.md and TESTING.md before work. The 31 decisions are binding; numerical proposals may be tuned with evidence.

## Roles
Lead orchestrator owns task state, dependencies, integration and milestone report. Architect defines contracts; coding worker implements; researcher checks existing open-source solutions and licenses before major systems; UI role handles usability; analyst evaluates simulation distributions; independent QA reviews and tests. Roles may share workers except implementation and independent review of the same change. Actual products/models remain unselected.

## Execution loop
Inspect repository and current milestone → research reuse → create tasks with acceptance criteria → assign isolated work → implement and test → independent review → fix and re-review → integrate → run milestone regression and playable validation → present director handoff. Automatically continue routine tasks within authorized stage. Maintain task IDs, status, dependencies, commit and evidence. Do not mark done on agent assertion alone.

## Module boundaries and parallel work
Every design and implementation task must name the responsible existing module, state owner and mutation authority, call entry points, and invariants to preserve. Reuse existing modules first; add a module only when responsibility, state ownership or change boundaries require it. Agree on shared contracts before assigning dependent work, and assign one owner to each shared-contract change. For parallel tasks, record owned scope and writable paths, dependencies and acceptance evidence, and use separate branches or worktrees. Do not parallelize edits to the same shared contract. Keep implementation and independent review roles separate. Review the actual call chain and state writes, compare the diff with task boundaries, and run relevant regressions after integration. Read-only reviews report only source-supported conclusions and identify unverified integration behavior.

## Bug-fix test rule
Every bug fix must add a fast-check property test that captures the violated invariant across generated inputs. Write and run the property to demonstrate the expected failure before implementation, then keep a focused regression example for the reported counterexample when it adds useful coverage. A bug fix is not complete with only an example-based regression test.

## Authority
After director authorizes a milestone, routine algorithms, refactoring, bug fixes, tests, task creation, provisional balance tuning and verified local commits are allowed. Ask before changing approved mechanics, removing features, paid usage, destructive migrations, public release or next milestone. Do not assume remote push, credentials or paid API authorization. Use subscription-eligible workers only after verification. Do not expose secrets. Stop for genuine blockers or unavailable independent QA; continue unrelated safe tasks if possible.

## Git and documentation
Inspect existing state before edits; do not overwrite user changes. Isolate overlapping tasks via branches/worktrees. Small traceable commits; no destructive reset or force push. Keep architecture, decisions, schemas and changelog current. Record why reused libraries fit or were rejected. Preserve reproducible test commands and evidence.

## Handoff
Provide build location, commit, feature summary, beginner-friendly test steps, QA verdict, simulation statistics, known limitations, unresolved blockers and next-stage proposal. Wait for explicit milestone acceptance. No claim of completed implementation without evidence.
