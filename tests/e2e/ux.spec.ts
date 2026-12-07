// T5: iPad UX checks on every screen. One test per (check x screen state), generated in loops.
// Violations are findings, not fixes: a (check, screen) pair listed in KNOWN is marked test.fail with the
// finding ID, so the suite stays green; when the app is fixed the expected failure turns into an alert.
// Each failure message lists the offending elements (selector, text, size).
import type { Page } from '@playwright/test';
import { apiTransferOut, createItem, createShop, uniq, type TItem } from './helpers/db';
import { addToList, expect, test } from './helpers/fixtures';

// page.route is not needed here, but the app's service worker adds console noise and caching; keep the page plain.
test.use({ serviceWorkers: 'block' });

const MIN_TAP = 48;
const TOLERANCE = 0.5; // boundingBox of a 48px control can come back as 47.5

interface Ctx {
  item: TItem;
  movementId: string;
  shopName: string;
}

interface Screen {
  name: string;
  /** opens the screen and brings it to the state to check; must be safe to run twice */
  open: (page: Page, ctx: Ctx) => Promise<void>;
}

/** The dropdown shows its "Filter options" box only with more than 10 options; make enough shops here (once per worker), not count on other tests' shops. */
let manyShops: Promise<unknown> | undefined;
const ensureManyShops = () => (manyShops ??= Promise.all(Array.from({ length: 11 }, () => createShop(uniq('shop')))));

const mainReady = (page: Page) => expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();

const SCREENS: Screen[] = [
  {
    name: 'stock list (/)',
    open: async (page, c) => {
      await page.goto('/');
      await page.getByRole('searchbox', { name: 'Search stock' }).fill(c.item.code);
      await expect(page.getByRole('listitem').filter({ hasText: c.item.label })).toBeVisible();
    },
  },
  {
    name: 'stock list: item sheet',
    open: async (page, c) => {
      await page.goto('/');
      await page.getByRole('searchbox', { name: 'Search stock' }).fill(c.item.code);
      await page.getByRole('listitem').filter({ hasText: c.item.label }).click();
      await expect(page.getByRole('dialog', { name: 'Item' })).toBeVisible();
    },
  },
  {
    name: 'add item (/add)',
    open: async (page) => {
      await page.goto('/add/');
      await mainReady(page);
      await expect(page.locator('#a-code')).toBeVisible();
    },
  },
  {
    name: 'transfer (/transfer)',
    open: async (page) => {
      await page.goto('/transfer/');
      await mainReady(page);
      await expect(page.getByRole('combobox', { name: 'Add item' })).toBeVisible();
    },
  },
  {
    name: 'transfer: with a line and the shop list open',
    open: async (page, c) => {
      await ensureManyShops();
      await page.goto('/transfer/');
      await addToList(page, c.item);
      await expect(page.getByRole('textbox', { name: `quantity for ${c.item.label}`, exact: true })).toBeVisible();
      await page.getByRole('combobox').filter({ hasText: /shop/i }).first().click();
      await expect(page.getByRole('listbox')).toBeVisible();
      await expect(page.getByRole('textbox', { name: 'Filter options' })).toBeVisible();
    },
  },
  {
    name: 'transfer: item picker results open',
    open: async (page, c) => {
      await page.goto('/transfer/');
      await page.getByRole('combobox', { name: 'Add item' }).fill(c.item.code);
      await expect(page.getByRole('option').filter({ hasText: c.item.label })).toBeVisible();
    },
  },
  {
    name: 'receive back (/receive)',
    open: async (page) => {
      await page.goto('/receive/');
      await mainReady(page);
      await expect(page.getByRole('combobox', { name: 'Add item' })).toBeVisible();
    },
  },
  {
    name: 'receive back: with a line',
    open: async (page, c) => {
      await page.goto('/receive/');
      await addToList(page, c.item);
      await expect(page.getByRole('textbox', { name: `quantity for ${c.item.label}`, exact: true })).toBeVisible();
    },
  },
  {
    name: 'adjust / count (/adjust)',
    open: async (page) => {
      await page.goto('/adjust/');
      await mainReady(page);
      await expect(page.getByRole('combobox', { name: 'Add item' })).toBeVisible();
    },
  },
  {
    name: 'adjust: with a line',
    open: async (page, c) => {
      await page.goto('/adjust/');
      await addToList(page, c.item);
      await expect(page.getByRole('textbox').filter({ hasNot: page.locator('[role=combobox]') }).first()).toBeVisible();
    },
  },
  {
    name: 'history (/history)',
    open: async (page, c) => {
      await page.goto('/history/');
      await mainReady(page);
      await expect(page.getByRole('link').filter({ hasText: /Transfer out/ }).first()).toBeVisible();
      void c;
    },
  },
  {
    name: 'history: type list open',
    open: async (page) => {
      await page.goto('/history/');
      await mainReady(page);
      await page.getByRole('combobox', { name: 'Type' }).click();
      await expect(page.getByRole('listbox')).toBeVisible();
    },
  },
  {
    name: 'item (/item?id=...)',
    open: async (page, c) => {
      await page.goto(`/item/?id=${c.item.id}`);
      await expect(page.getByRole('heading', { name: c.item.label, level: 2 })).toBeVisible();
    },
  },
  {
    name: 'movement (/movement?id=...)',
    open: async (page, c) => {
      await page.goto(`/movement/?id=${c.movementId}`);
      await mainReady(page);
      await expect(page.getByText(c.item.code).first()).toBeVisible();
    },
  },
  {
    name: 'settings (/settings)',
    open: async (page, c) => {
      await page.goto('/settings/');
      await mainReady(page);
      await expect(page.getByRole('heading', { name: /shops/i }).first()).toBeVisible();
      // Wait for the shop list itself (this test's own shop), not just the heading, before collecting controls.
      await expect(page.getByText(c.shopName, { exact: true }).first()).toBeVisible();
    },
  },
];

/** Finding per check (key: a CHECKS key, or 'dark') -> the screens (by name) where the check currently fails. Empty: no known failures. */
const KNOWN: Record<string, { id: string; screens: string[] }> = {};

async function makeCtx(): Promise<Ctx> {
  const item = await createItem({ qty: 20 });
  const shop = await createShop(uniq('shop'));
  const movementId = await apiTransferOut(shop.id, [{ item, qty: 2 }]);
  return { item, movementId, shopName: shop.name };
}

// ---------------- in-page collectors (run inside the browser) ----------------
// Returned as plain strings so the failure message names each offender.
const COLLECT = `(() => {
  const INTERACTIVE = 'a[href], button, input:not([type=hidden]), textarea, select, summary, [role=button], [role=link], [role=checkbox], [role=switch], [role=combobox], [role=tab], [role=radio], [role=menuitem], [role=option], [tabindex]:not([tabindex="-1"])';
  const desc = (el) => {
    const id = el.id ? '#' + el.id : '';
    const cls = typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.') : '';
    return el.tagName.toLowerCase() + id + (id ? '' : cls);
  };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) return null;
    if (r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth) return null;
    // sr-only / visually hidden helpers are not tap targets
    if ((r.width <= 2 || r.height <= 2) && cs.overflow === 'hidden') return null;
    return r;
  };
  // the box a finger hits: the element, or the label that wraps/targets a bare checkbox/radio
  const tapBox = (el) => {
    const r = visible(el);
    if (r) return r;
    return null;
  };
  const text = (el) => (el.getAttribute('aria-label') || el.innerText || el.value || el.getAttribute('placeholder') || '').trim().replace(/\\s+/g, ' ').slice(0, 40);
  const nameOf = (el) => {
    const al = el.getAttribute('aria-label');
    if (al && al.trim()) return al.trim();
    const lb = el.getAttribute('aria-labelledby');
    if (lb) {
      const t = lb.split(/\\s+/).map((i) => document.getElementById(i)?.textContent?.trim() || '').join(' ').trim();
      if (t) return t;
    }
    if (el.labels && el.labels.length) {
      const t = [...el.labels].map((l) => l.textContent.trim()).join(' ').trim();
      if (t) return t;
    }
    const tag = el.tagName.toLowerCase();
    const isField = tag === 'input' || tag === 'textarea' || tag === 'select';
    if (!isField || el.type === 'button' || el.type === 'submit') {
      const t = (el.textContent || '').trim();
      if (t) return t;
      const img = el.querySelector('img[alt]');
      if (img && img.alt.trim()) return img.alt.trim();
      const svgTitle = el.querySelector('svg title');
      if (svgTitle && svgTitle.textContent.trim()) return svgTitle.textContent.trim();
    }
    if (el.value && (el.type === 'button' || el.type === 'submit')) return el.value;
    const title = el.getAttribute('title');
    if (title && title.trim()) return title.trim();
    const ph = el.getAttribute('placeholder');
    if (isField && ph && ph.trim()) return ph.trim();
    return '';
  };
  const els = [...document.querySelectorAll(INTERACTIVE)].filter((el) => !el.closest('[aria-hidden=true]') && !el.closest('[inert]'));
  const out = { tap: [], names: [], inputmode: [], selects: [], rowNames: [], hscroll: null };
  // Controls inside a list or table row, grouped by accessible name (F-18, F-19: every shop's switch was "Active",
  // every Rename button "Rename"). Controls outside rows (nav links, page buttons) may share a name on purpose.
  const ROW = 'li, [role=listitem], tr, [role=row]';
  const clean = (t) => (t || '').trim().replace(/\\s+/g, ' ');
  const inRows = new Map();
  for (const el of els) {
    const r = tapBox(el);
    if (!r) continue;
    const row = el.closest(ROW);
    const rowName = row ? clean(nameOf(el)) : '';
    if (rowName) {
      const k = rowName.toLowerCase();
      if (!inRows.has(k)) inRows.set(k, { name: rowName, hits: [] });
      inRows.get(k).hits.push({ el, row });
    }
    if (r.width < ${MIN_TAP - TOLERANCE} || r.height < ${MIN_TAP - TOLERANCE}) {
      out.tap.push(desc(el) + ' "' + text(el) + '" ' + Math.round(r.width * 10) / 10 + 'x' + Math.round(r.height * 10) / 10);
    }
    if (!nameOf(el)) out.names.push(desc(el) + (el.getAttribute('type') ? '[type=' + el.getAttribute('type') + ']' : '') + ' (no accessible name) ' + Math.round(r.width) + 'x' + Math.round(r.height));
    const tag = el.tagName.toLowerCase();
    if (tag === 'input' || tag === 'textarea') {
      const label = nameOf(el) + ' ' + (el.id || '') + ' ' + (el.name || '');
      const isNum = /\\b(qty|quantity|price|cost|selling|counted|amount)\\b/i.test(label) || el.type === 'number';
      const mode = el.getAttribute('inputmode');
      if (isNum && mode !== 'numeric' && mode !== 'decimal') {
        out.inputmode.push(desc(el) + ' "' + nameOf(el) + '" inputmode=' + mode + ' type=' + el.type);
      }
    }
  }
  for (const { name, hits } of inRows.values()) {
    const rows = new Set(hits.map((h) => h.row));
    if (rows.size < 2) continue;
    const shown = hits.slice(0, 3).map((h) => desc(h.el) + ' in row "' + clean(h.row.innerText).slice(0, 40) + '"');
    out.rowNames.push('"' + name + '" names ' + hits.length + ' controls in ' + rows.size + ' different rows: ' + shown.join('; ') + (hits.length > 3 ? '; ...' : ''));
  }
  for (const s of document.querySelectorAll('select')) out.selects.push(desc(s) + ' "' + text(s) + '"');
  const se = document.scrollingElement;
  if (se.scrollWidth > se.clientWidth) {
    const wide = [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > se.clientWidth + 0.5 && visible(e)).slice(0, 5).map((e) => desc(e) + ' right=' + Math.round(e.getBoundingClientRect().right));
    out.hscroll = 'scrollWidth ' + se.scrollWidth + ' > clientWidth ' + se.clientWidth + '; widest: ' + wide.join(', ');
  }
  for (const k of ['tap', 'names', 'inputmode', 'selects']) {
    const n = {};
    for (const v of out[k]) n[v] = (n[v] || 0) + 1;
    out[k] = Object.entries(n).map(([v, c]) => (c > 1 ? v + ' (x' + c + ')' : v));
  }
  return out;
})()`;

interface Collected {
  tap: string[];
  names: string[];
  inputmode: string[];
  selects: string[];
  rowNames: string[];
  hscroll: string | null;
}

const collect = (page: Page) => page.evaluate<Collected>(COLLECT);

// ---------------- the tests ----------------
interface Check {
  key: string;
  title: string;
  /** offending elements, empty when clean */
  run: (page: Page, c: Collected) => string[] | Promise<string[]>;
  portraitOnly?: boolean;
}

const CHECKS: Check[] = [
  { key: 'tap', title: `interactive elements are at least ${MIN_TAP}x${MIN_TAP} px`, run: (_p, c) => c.tap },
  { key: 'inputmode', title: 'qty and price inputs open a numeric or decimal keypad (inputmode)', run: (_p, c) => c.inputmode },
  { key: 'hscroll', title: 'no horizontal scroll in portrait', run: (_p, c) => (c.hscroll ? [c.hscroll] : []), portraitOnly: true },
  { key: 'select', title: 'no native <select> (all dropdowns are custom)', run: (_p, c) => c.selects },
  { key: 'names', title: 'buttons, links and inputs have an accessible name', run: (_p, c) => c.names },
  { key: 'rowNames', title: 'controls repeated in list rows have distinct accessible names', run: (_p, c) => c.rowNames },
];

test('UX self-test: the collectors do flag a bad page (so a clean result means something)', async ({ page }) => {
  await page.goto('/add/');
  await expect(page.locator('#a-code')).toBeVisible();
  await page.evaluate(() => {
    const d = document.createElement('div');
    d.id = 'ux-selftest';
    d.innerHTML =
      '<select><option>x</option></select><button id="ux-small" style="width:30px;height:30px">tiny</button><button style="width:60px;height:60px"></button>' +
      '<input aria-label="Quantity" type="text" style="width:60px;height:60px"><div style="width:3000px;height:5px"></div>' +
      // rowNames: two "Delete" buttons in two rows are flagged. Not flagged: two "Help" buttons outside rows,
      // distinct names across rows, and a link and a button with the same name in one row.
      '<ul><li>Shop A <button style="width:60px;height:60px">Delete</button></li><li>Shop B <button style="width:60px;height:60px">Delete</button></li></ul>' +
      '<button style="width:60px;height:60px">Help</button><button style="width:60px;height:60px">Help</button>' +
      '<ul><li><a href="#a" style="display:block;width:60px;height:60px">Edit Shop A</a><button style="width:60px;height:60px">Edit Shop A</button></li>' +
      '<li><a href="#b" style="display:block;width:60px;height:60px">Edit Shop B</a></li></ul>';
    document.body.appendChild(d);
  });
  const c = await collect(page);
  expect(c.selects.length).toBe(1);
  expect(c.tap.some((v) => v.includes('tiny'))).toBe(true);
  expect(c.names.length).toBeGreaterThanOrEqual(1);
  expect(c.inputmode.length).toBe(1);
  expect(c.hscroll).not.toBeNull();
  expect(c.rowNames, 'only the two "Delete" buttons in two rows are flagged').toHaveLength(1);
  expect(c.rowNames[0]).toContain('"Delete" names 2 controls in 2 different rows');
});

for (const screen of SCREENS) {
  test.describe(screen.name, () => {
    for (const check of CHECKS) {
      test(`UX: ${check.title}`, async ({ page }, testInfo) => {
        test.skip(!!check.portraitOnly && testInfo.project.name !== 'ipad-portrait', 'horizontal scroll is only checked in portrait');
        const known = KNOWN[check.key];
        if (known?.screens.includes(screen.name)) test.fail(true, `known finding ${known.id}`);
        const ctx = await makeCtx();
        await screen.open(page, ctx);
        const violations = await check.run(page, await collect(page));
        expect(violations, `${check.key} violations on "${screen.name}":\n  ${violations.join('\n  ')}\n`).toEqual([]);
      });
    }

    test('UX: dark mode renders (loads, no console errors, background differs from light mode)', async ({ page }) => {
      const known = KNOWN.dark;
      if (known?.screens.includes(screen.name)) test.fail(true, `known finding ${known.id}`);
      const ctx = await makeCtx();
      const bg = () =>
        page.evaluate(() => {
          const lum = (s: string) => {
            const m = s.match(/[\d.]+/g)?.map(Number) ?? [];
            return m.length < 3 || (m.length > 3 && m[3] === 0) ? null : (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255;
          };
          const b = getComputedStyle(document.body).backgroundColor;
          const h = getComputedStyle(document.documentElement).backgroundColor;
          return { color: lum(b) !== null ? b : h, lum: lum(b) ?? lum(h), scheme: matchMedia('(prefers-color-scheme: dark)').matches };
        });

      await page.emulateMedia({ colorScheme: 'light' });
      await screen.open(page, ctx);
      const light = await bg();

      await page.goto('about:blank'); // let the light page's in-flight prefetches die before listening
      const errors: string[] = [];
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
      page.on('pageerror', (e) => errors.push(String(e)));
      await page.emulateMedia({ colorScheme: 'dark' });
      await screen.open(page, ctx);
      const dark = await bg();

      const problems: string[] = [];
      if (!dark.scheme) problems.push('prefers-color-scheme: dark is not active');
      if (errors.length) problems.push(...errors.map((e) => 'console error: ' + e));
      if (dark.lum === null || light.lum === null) problems.push(`background not resolvable (light ${light.color}, dark ${dark.color})`);
      else if (!(dark.lum < light.lum)) problems.push(`dark background ${dark.color} is not darker than light background ${light.color}`);
      expect(problems, `dark mode on "${screen.name}":\n  ${problems.join('\n  ')}\n`).toEqual([]);
    });
  });
}
