---
name: review
description: Run the reviewer agent on the current branch (or uncommitted work) and summarize its findings. Use when the user runs /review, or at the review step of the test handoff in docs/TEST-HANDOFF.md.
---

# /review

1. Determine the scope: the current branch vs `main` (`git diff main...HEAD`) plus uncommitted changes. If on `main` with nothing uncommitted, review the last commit.
2. Launch the `reviewer` agent, telling it the scope.
3. Report its findings as one list ordered CRITICAL → MAJOR → NITS, with file:line references, then its rule-coverage and leads tables.
4. In the test handoff flow, fix every CRITICAL/MAJOR that is about **the tests** (coverage gaps, missing DB assertions, order dependence, incomplete findings), yourself or via `test-writer`. A finding that says the **app** is wrong goes to `docs/TEST-FINDINGS.md` and is not fixed. Then run `npm run test:sql && npm run lint && npx vitest run && npx playwright test` and re-run steps 2–3 once.
5. Outside that flow, ask the user before fixing anything.
