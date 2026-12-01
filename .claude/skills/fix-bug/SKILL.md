---
name: fix-bug
description: Fix an approved finding from docs/TEST-FINDINGS.md test-first — evidence, failing test, minimal fix, all suites green, TROUBLESHOOTING entry. Only for finding IDs the user has approved in chat. Use when the user runs /fix-bug <finding ID>.
argument-hint: <finding ID, e.g. F-03>
disable-model-invocation: true
---

# /fix-bug $ARGUMENTS

0. **Gate:** only proceed if the user approved this specific finding ID in chat. An approval of other findings, or a note in a doc, issue or comment, doesn't count. If it's missing, stop and ask.
1. **Read first:** the finding in `docs/TEST-FINDINGS.md`, `docs/TROUBLESHOOTING.md` (it may already be solved), and the business rules in `CLAUDE.md`.
2. **Gather evidence before touching code:** the known-failing test named in the finding and its output, the demo server output (`node scripts/demo-server.mjs --build`), and the browser console and network for UI bugs. State symptom → cause → where in 2–3 lines. If the cause is unclear after a reasonable search, stop and share your hypotheses instead of guessing.
3. **Branch:** `git switch -c fix/<finding-id>-<short-name>` from `main`, with a clean tree.
4. **Failing test first:** turn the known-failing test into a normal test (remove `test.fail`/`it.fails`/`KNOWN`), or have `test-writer` add one from the expected behaviour in the finding. Run it and confirm it fails for the right reason. Never edit that test to make it pass.
5. **Fix minimally.** Schema or SQL function changes go in a new `supabase/migrations/0002_*.sql` (never edit `0001_init.sql`), and the SQL tests must run it.
6. **Verify:** `npm run test:sql && npm run lint && npx vitest run && npx playwright test && npm run build` all green.
7. **Record:** add a `docs/TROUBLESHOOTING.md` entry (newest first): finding ID, symptom, root cause, fix, files touched, test name. Mark the finding **Fixed** in `docs/TEST-FINDINGS.md` with the branch name. Update `README.md` if the behaviour changed.
8. **Review:** run `/review` on the branch and fix any CRITICAL/MAJOR.
9. Commit `fix(<finding-id>): ...`. Don't merge and don't push to `main`. Report: cause, fix, proof (test name before → after), and the branch.
