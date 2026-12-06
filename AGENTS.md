# Agent guidance

- `DECISIONS.md` is the authority for approved direction; feature specifications define behavior. Read only the specification and test plan relevant to the task.
- Keep work in this browser-game repository; do not alter unrelated projects or personal agent configuration.
- Preserve existing user changes. Isolate overlapping edits in separate worktrees; never reset or force-push shared history.
- Keep implementation and independent review separate. Review the actual diff and call path before integration.
- Bug fixes add a generated invariant test and a focused regression; record red-before and green-after evidence when feasible.
- Ask before changing approved mechanics, destructive migrations, paid usage, remote publication, or starting an unauthorized milestone.
- Report what was run and what remains unverified. Automated checks are not human playtest or acceptance.
- For milestone handoff, include build location, commit, test steps, QA, known limits, and next decision.
