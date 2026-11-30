// Stock list: search, colour filter, sorting, infinite scroll, totals.
// The demo DB holds 5,000 seeded items and other tests add items in parallel, so every assertion about
// exact rows or totals is scoped to items this test created (a unique code token or a unique colour).
import type { Page } from '@playwright/test';
import { createItem, dbItemsWithCode, rpc, uniq } from './helpers/db';
import { choose, selectShowing, expect, fmtMoney, fmtNum, listRows, rowOf, stat, test } from './helpers/fixtures';

const search = (page: Page) => page.getByRole('searchbox', { name: 'Search stock' });

/** Opens the list and waits for the first page, so the screen has finished restoring its state before the test types. */
async function openStock(page: Page) {
  await page.goto('/');
  await expect(listRows(page).first()).toBeVisible();
}

test.describe('Stock list', () => {
  test('search by code finds the item and shows its on-hand quantity and prices', async ({ page }) => {
    const code = uniq();
    const item = await createItem({ code, color: 'black', qty: 7, cost: 12.5, selling: 30 });
    await openStock(page);
    await search(page).fill(code);

    await expect(listRows(page)).toHaveCount(1);
    const row = rowOf(page, item.label);
    await expect(row).toContainText(item.label);
    await expect(row.locator('.tabular').first()).toHaveText('7');
    await expect(row).toContainText(fmtMoney(12.5));
    await expect(row).toContainText(fmtMoney(30));
    await expect(stat(page, 'Items found')).toHaveText('1');
  });

  test('search "123 - black" style: code, dash and colour narrow to one colour', async ({ page }) => {
    const code = uniq();
    const black = await createItem({ code, color: 'black', qty: 3 });
    const white = await createItem({ code, color: 'white', qty: 4 });
    await openStock(page);

    await search(page).fill(code);
    await expect(listRows(page)).toHaveCount(2); // both colours of the code

    await search(page).fill(`${code} - black`);
    await expect(listRows(page)).toHaveCount(1);
    await expect(rowOf(page, black.label)).toBeVisible();
    await expect(rowOf(page, white.label)).toHaveCount(0);

    await search(page).fill(`${code} - white`);
    await expect(listRows(page)).toHaveCount(1);
    await expect(rowOf(page, white.label)).toBeVisible();
  });

  test('search by description, and a miss shows "Nothing matches"', async ({ page }) => {
    const code = uniq();
    const word = uniq('silk');
    const item = await createItem({ code, color: 'navy', description: `Dress ${word}`, qty: 2 });
    await openStock(page);

    await search(page).fill(word);
    await expect(listRows(page)).toHaveCount(1);
    await expect(rowOf(page, item.label)).toContainText(`Dress ${word}`);

    await search(page).fill(`${word}-nothing`);
    await expect(page.getByText('Nothing matches')).toBeVisible();
    await expect(listRows(page)).toHaveCount(0);

    await page.getByRole('button', { name: 'Clear search' }).click();
    await expect(page.getByText('Nothing matches')).toHaveCount(0);
    await expect(listRows(page).first()).toBeVisible(); // the full list is back
  });

  test('colour filter keeps only that colour and the totals follow it', async ({ page }) => {
    const tag = uniq();
    const colour = uniq('col');
    // 2 items in the unique colour (+1 of another colour with the same code token)
    const a = await createItem({ code: `${tag}1`, color: colour, qty: 5, cost: 10, selling: 25.5 });
    const b = await createItem({ code: `${tag}2`, color: colour, qty: 3, cost: 4.5, selling: 9.99 });
    const other = await createItem({ code: `${tag}3`, color: 'zzother', qty: 100, cost: 1, selling: 2 });
    await openStock(page);
    await search(page).fill(tag);
    await expect(listRows(page)).toHaveCount(3);
    await expect(stat(page, 'Total pieces')).toHaveText('108');

    await choose(page, /All colors/, colour);
    await expect(listRows(page)).toHaveCount(2);
    await expect(rowOf(page, other.label)).toHaveCount(0);
    await expect(stat(page, 'Items found')).toHaveText('2');
    await expect(stat(page, 'Total pieces')).toHaveText('8');
    await expect(stat(page, 'Cost value')).toHaveText(fmtMoney((5 * 1000 + 3 * 450) / 100)); // $63.50
    await expect(stat(page, 'Selling value')).toHaveText(fmtMoney((5 * 2550 + 3 * 999) / 100)); // $157.47

    // The same numbers come from the database
    const rows = (await dbItemsWithCode(tag)).filter((r) => r.color === colour);
    expect(rows.map((r) => r.qty_on_hand).sort()).toEqual([3, 5]);
    expect(rows.map((r) => r.id).sort()).toEqual([a.id, b.id].sort());

    // Back to all colours: the three items return
    await choose(page, new RegExp(colour), 'All colors');
    await expect(listRows(page)).toHaveCount(3);
    await expect(stat(page, 'Total pieces')).toHaveText('108');
  });

  test('colour filter on a seeded colour shows only that colour', async ({ page }) => {
    await openStock(page);
    await choose(page, /All colors/, 'navy');
    await expect(listRows(page).first()).toBeVisible();
    await expect(selectShowing(page, /navy/)).toBeVisible();
    // textContent, not innerText: rows far down use content-visibility and have no rendered text yet
    const labels = () => listRows(page).locator('button > span:first-child > span:first-child').allTextContents();
    await expect.poll(async () => { const l = await labels(); return l.length > 0 && l.every((x) => / - navy$/i.test(x)); }, { message: 'every row is navy' }).toBe(true);
  });

  test('totals tiles: unfiltered "Items" covers the whole stock, a filter switches to "Items found"', async ({ page }) => {
    const code = uniq();
    await createItem({ code, color: 'black', qty: 6, cost: 2, selling: 5 });
    await openStock(page);
    await expect(stat(page, 'Items')).toBeVisible();
    await expect.poll(async () => Number((await stat(page, 'Items').innerText()).replace(/,/g, ''))).toBeGreaterThanOrEqual(5000);
    const all = Number((await stat(page, 'Total pieces').innerText()).replace(/,/g, ''));
    expect(all).toBeGreaterThan(5000);

    await search(page).fill(code);
    await expect(stat(page, 'Items found')).toHaveText('1');
    await expect(stat(page, 'Total pieces')).toHaveText('6');
    await expect(stat(page, 'Cost value')).toHaveText(fmtMoney(12));
    await expect(stat(page, 'Selling value')).toHaveText(fmtMoney(30));
    await expect(stat(page, 'Items')).toHaveCount(0);
  });

  test.describe('sorting', () => {
    test('each sort puts the items in the right order', async ({ page }) => {
      const tag = uniq();
      const mk = (n: number, qty: number) => createItem({ code: `${tag}${n}`, color: 'black', qty });
      const a = await mk(1, 10);
      const b = await mk(2, 30);
      const c = await mk(3, 20);
      // touch A last, so "Last updated" is A, C, B (b was touched first)
      await rpc('receive_from_supplier', { p_code: a.code, p_color: a.color, p_description: '', p_cost: 10, p_selling: 25, p_qty: 1, p_note: 'e2e', p_date: null, p_client_ref: null });

      await openStock(page);
      await search(page).fill(tag);
      const order = (...items: { code: string }[]) =>
        expect(listRows(page)).toHaveText(items.map((i) => new RegExp(`^${i.code} - black`)));

      await order(a, b, c); // default: Code (A-Z)
      await expect(selectShowing(page, /Code \(A.Z\)/)).toBeVisible();

      await choose(page, /Code \(A.Z\)/, 'Quantity (most first)'); // 30, 20, 11
      await order(b, c, a);

      await choose(page, /Quantity \(most first\)/, 'Quantity (least first)'); // 11, 20, 30
      await order(a, c, b);

      await choose(page, /Quantity \(least first\)/, 'Last updated'); // A touched last, then C, then B
      await order(a, c, b);

      await choose(page, /Last updated/, /Code \(A.Z\)/);
      await order(a, b, c);
    });

    test('quantity sorts also order the unfiltered seeded list (first page)', async ({ page }) => {
      await openStock(page);
      const qtys = async () =>
        (await listRows(page).locator('button > span:nth-child(2)').allInnerTexts()).map((t) => Number(t.replace(/,/g, '')));

      await choose(page, /Code \(A.Z\)/, 'Quantity (most first)');
      await expect(selectShowing(page, /most first/)).toBeVisible();
      // poll: the old list stays on screen until the re-sorted page arrives
      await expect
        .poll(async () => { const q = await qtys(); return q.length === 60 && q.every((v, i) => i === 0 || q[i - 1] >= v); }, { message: 'most first: never increasing' })
        .toBe(true);

      await choose(page, /most first/, 'Quantity (least first)');
      await expect(selectShowing(page, /least first/)).toBeVisible();
      await expect
        .poll(async () => { const q = await qtys(); return q.length === 60 && q.every((v, i) => i === 0 || q[i - 1] <= v); }, { message: 'least first: never decreasing' })
        .toBe(true);
    });
  });

  test('infinite scroll: 60 rows first, more arrive when scrolling to the end', async ({ page }) => {
    await openStock(page);
    await expect(listRows(page)).toHaveCount(60);
    await listRows(page).last().scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect.poll(() => listRows(page).count(), { message: 'a second page was loaded' }).toBeGreaterThan(60);
    const afterFirst = await listRows(page).count();
    expect(afterFirst).toBeGreaterThanOrEqual(120);

    await listRows(page).last().scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect.poll(() => listRows(page).count()).toBeGreaterThan(afterFirst); // and a third
  });

  test('tapping a row opens the item sheet with its quantity; closing returns to the list', async ({ page }) => {
    const code = uniq();
    const item = await createItem({ code, color: 'red', qty: 9 });
    await openStock(page);
    await search(page).fill(code);
    await rowOf(page, item.label).click();

    const sheet = page.getByRole('dialog', { name: 'Item' });
    await expect(sheet.getByRole('heading', { name: item.label })).toBeVisible();
    await expect(sheet).toContainText('On hand');
    await expect(sheet).toContainText('9');
    await sheet.getByRole('button', { name: 'Stock' }).click();
    await expect(sheet).toHaveCount(0);
    await expect(search(page)).toHaveValue(code);
  });

  test('the search and filters are remembered when coming back to the list', async ({ page }) => {
    const code = uniq();
    const item = await createItem({ code, color: 'olive', qty: 4 });
    await openStock(page);
    await search(page).fill(code);
    await expect(rowOf(page, item.label)).toBeVisible();
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings' }).click();
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Stock', exact: true }).click();
    await expect(search(page)).toHaveValue(code);
    await expect(listRows(page)).toHaveCount(1);
  });

  test('the stock list quantities match the database', async ({ page }) => {
    const tag = uniq();
    const items = [await createItem({ code: `${tag}1`, qty: 11 }), await createItem({ code: `${tag}2`, qty: 0 })];
    await openStock(page);
    await search(page).fill(tag);
    await expect(listRows(page)).toHaveCount(2);
    for (const it of items) {
      const db = (await dbItemsWithCode(it.code))[0];
      await expect(rowOf(page, it.label).locator('.tabular').first()).toHaveText(fmtNum(db.qty_on_hand));
    }
  });
});
