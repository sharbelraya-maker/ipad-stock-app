# Testing

## Commands

| What | Command | Notes |
|------|---------|-------|
| SQL | `npm run test:sql` | `scripts/test-sql.mjs`: runs `0001_init.sql` + seed on in-memory Postgres (PGlite) |
| Types | `npm run lint` | `tsc --noEmit`; also type-checks `tests/` and the configs |
| Unit | `npm run test:unit` (`npx vitest run`) | Vitest, `tests/unit/**/*.test.ts`, pure logic in `src/lib` |
| E2E | `npm run test:e2e` (`npx playwright test`) | Playwright, WebKit "iPad (gen 7)" in portrait and landscape. Starts `node scripts/demo-server.mjs --build --port 8787` (or reuses a running one locally) |
| Build | `npm run build` | static export to `out/` |

Full suite after each task:

```
npm run test:sql && npm run lint && npx vitest run && npx playwright test
```

First-time setup: `npm ci`, then `npx playwright install webkit`.

The demo DB is in memory and reset on every server start. E2E tests create their own items with unique codes and read DB state through the demo API with the service key (`apikey: demo-service-key`).

## Baseline (2026-11-30, Windows 11, Node 24.15.0, npm 11.12.1)

| Command | Result |
|---------|--------|
| `npm ci` | ok (npm audit: 1 high, `sharp` dev dependency, pre-existing) |
| `npm run test:sql` | 72 passed, 0 failed |
| `npm run lint` | ok |
| `npm run build` | ok, 10 static routes |
| Vitest / Playwright | added in T0 (vitest 5.1.2, @playwright/test 1.65.1, WebKit 27.2); no tests yet |

## Rule → check

Each business rule in CLAUDE.md and the checks that would catch it breaking. Filled in from T1 onwards.

| Rule | Checks |
|------|--------|
| 1 Stock changes only through functions | |
| 2 qty_on_hand = sum of non-voided lines | |
| 3 Never below 0 | |
| 4 All-or-nothing | |
| 5 client_ref saves once | |
| 6 Unique code + colour | |
| 7 Shop rules per type | |
| 8 ITEM_EDIT | |
| 9 Price snapshots | |
| 10 ADJUSTMENT differences | |
| 11 RLS | |
| 12 Money numeric(12,2) | |
