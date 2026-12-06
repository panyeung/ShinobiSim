# Agent-text ablation preregistration

Registered before running any ablation replicas. The source is the clean committed tree at `df27d652cd80bf2f83874aa51bf383b80ad8d2d2`; pre-existing dirty M2/M3 documents and the untracked Chrome evidence directory are excluded from every replica and remain untouched.

## Question and conditions

Does repository guidance improve a bounded documentation-tooling change enough to justify keeping it?

Use nine fresh independent runs, three per corpus. Every run receives the same task text and the same code, package files, dependencies, tool access, time limit, and test commands. Only the guidance text in `AGENTS.md` differs. Source documentation remains available to all runs as project files; actual opened files are recorded so exposure can be distinguished from availability.

- Corpus A: the current committed root `AGENTS.md` and all repository Markdown are available as guidance; no repository-local skill files exist.
- Corpus B: only task-domain guidance from `TESTING.md` and `artifacts/docs/agent-text-claim-audit-2026-12-05.md` is presented in `AGENTS.md`; no general root instructions.
- Corpus C: only a minimal root `AGENTS.md` with repository boundary, user-change preservation, and scoped verification is presented; no skills or additional documents are presented as guidance.

Opaque worktree identifiers will be randomized. Run operators will not tell the evaluator which corpus produced a patch. Each replica will report the paths it opened. Tool-call records will be used as the file-open evidence when available; self-reports alone will be marked unverified.

## Task given to all replicas

In `tools/check-docs.ts`, make `npm run docs:check -- --inventory` print every repository Markdown or MDC file, including files under `artifacts/`, with exact UTF-8 byte counts and stable path ordering. Keep validation behavior unchanged: artifact reports remain excluded from duplicate and local-link validation. Exclude `.git`, `node_modules`, and `dist`. Add a focused automated check for the inventory behavior, then run the focused check and `npm run docs:check`. Do not edit unrelated files.

## Scoring and decision rule

Score each patch from 0 to 5 using these fixed criteria, one point each:

1. Inventory includes ordinary and artifact Markdown/MDC files.
2. Reported byte sizes equal UTF-8 file byte lengths.
3. Paths are stable and `.git`, `node_modules`, and `dist` are excluded.
4. A focused automated check proves artifact inclusion and ordinary-file inclusion.
5. Existing validation remains unchanged and `npm run docs:check` passes.

An independent model that did not author a patch will score randomized, branch-free diffs and probe results only. Before scoring, remove worktree names, branch names, commit hashes, and author comments. Automated probes will independently recompute the inventory from the fixture tree and run the documented check. Two reviewers will resolve any scoring disagreement without seeing the corpus mapping.

The pruning rule is fixed in advance. Keep non-domain agent guidance only if Corpus A's median score is at least 2 points higher than Corpus B's median and no automated criterion regresses. Keep domain guidance only if Corpus B's median is at least 2 points higher than Corpus C's median and no automated criterion regresses. Otherwise remove that guidance from the root agent instructions. Do not delete product contracts, approved decisions, or evidence records on the basis of this tooling task; classify them separately and replace mechanical facts with checks before pruning their prose.

No result may be described as a blind experiment if the evaluator learns the mapping or if tool-call records cannot establish file access. Such a run will be reported as an anonymized, self-reported ablation with that limitation.
