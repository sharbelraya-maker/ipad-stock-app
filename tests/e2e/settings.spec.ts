// Settings: shops (add / rename / deactivate), CSV import, Stock check, and the three exports.
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import {
  apiTransferOut, createItem, createShop, dbBackupCount, dbIntegrityIssues, dbItem, dbItemById, dbItemsWithCode, dbLines, dbMovementLines,
  dbShop, expectConsistent, labelOf, uniq,
} from './helpers/db';
import { choose, dialogButton, expect, test, toast } from './helpers/fixtures';

async function openSettings(page: Page) {
  await page.goto('/settings/');
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
}
const shopRow = (page: Page, name: string) => page.getByRole('listitem').filter({ hasText: name });

test.describe('Settings: shops', () => {
  test('add, rename and deactivate a shop; a deactivated shop is not offered in Transfer out', async ({ page }) => {
    const name = uniq('shop');
    const renamed = `${name}-renamed`;
    const other = await createShop(); // an active shop, so the dropdown is never empty
    await openSettings(page);

    // add
    await page.getByLabel('New shop name').fill(name);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(toast(page, 'Shop added')).toBeVisible();
    await expect(shopRow(page, name)).toBeVisible();
    const created = await dbShop(name);
    expect(created?.active, 'a new shop is active').toBe(true);

    // rename
    await shopRow(page, name).getByRole('button', { name: 'Rename' }).click();
    await page.getByLabel('Shop name', { exact: true }).fill(renamed);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(toast(page, 'Shop renamed')).toBeVisible();
    await expect(shopRow(page, renamed)).toBeVisible();
    expect(await dbShop(name), 'the old name is gone').toBeUndefined();
    const afterRename = await dbShop(renamed);
    expect(afterRename?.id, 'the same shop was renamed, not a new one added').toBe(created!.id);

    // offered in Transfer while active
    await page.goto('/transfer/');
    await page.getByRole('combobox', { name: 'To shop' }).click();
    await expect(page.getByRole('option', { name: renamed })).toBeVisible();
    await page.keyboard.press('Escape');

    // deactivate
    await openSettings(page);
    await shopRow(page, renamed).getByRole('switch').click();
    await expect(toast(page, `${renamed} deactivated`)).toBeVisible();
    await expect(shopRow(page, renamed).getByRole('switch')).toHaveAccessibleName(`${renamed}, inactive`); // F-18
    await expect(shopRow(page, renamed).getByRole('switch')).toContainText('Inactive');
    expect((await dbShop(renamed))?.active).toBe(false);

    // not offered any more, but the other active shop still is
    await page.goto('/transfer/');
    await page.getByRole('combobox', { name: 'To shop' }).click();
    await expect(page.getByRole('option', { name: other.name })).toBeVisible();
    await expect(page.getByRole('option', { name: renamed })).toHaveCount(0);
    await page.keyboard.press('Escape');

    // the history keeps it (marked inactive) so old movements can still be filtered by it
    await page.goto('/history/');
    await page.getByRole('combobox', { name: 'Shop' }).click();
    await expect(page.getByRole('option', { name: new RegExp(`${renamed}.*inactive`) })).toBeVisible();
    await page.keyboard.press('Escape');

    // reactivate: offered again
    await openSettings(page);
    await shopRow(page, renamed).getByRole('switch').click();
    await expect(toast(page, `${renamed} is active`)).toBeVisible();
    await expect(shopRow(page, renamed).getByRole('switch')).toHaveAccessibleName(`${renamed}, active`); // F-18: the name follows the state back
    expect((await dbShop(renamed))?.active).toBe(true);
    await page.goto('/transfer/');
    await page.getByRole('combobox', { name: 'To shop' }).click();
    await expect(page.getByRole('option', { name: renamed })).toBeVisible();
  });

  test('F-18: each shop switch is named after its own shop, so a screen reader can tell them apart', async ({ page }) => {
    const a = await createShop();
    const b = await createShop();
    await openSettings(page);
    await expect(shopRow(page, a.name)).toBeVisible();
    await expect(shopRow(page, b.name)).toBeVisible();

    const switchA = shopRow(page, a.name).getByRole('switch');
    const switchB = shopRow(page, b.name).getByRole('switch');
    // exactly one switch on the page carries each shop's name, and it is the one in that shop's row
    await expect(page.getByRole('switch', { name: new RegExp(a.name) })).toHaveCount(1);
    await expect(page.getByRole('switch', { name: new RegExp(b.name) })).toHaveCount(1);
    await expect(switchA).toHaveAccessibleName(new RegExp(a.name));
    await expect(switchB).toHaveAccessibleName(new RegExp(b.name));
    // the two names differ: neither switch is named after the other shop
    await expect(switchA).not.toHaveAccessibleName(new RegExp(b.name));
    await expect(switchB).not.toHaveAccessibleName(new RegExp(a.name));
    // the on/off state is still conveyed by aria-checked
    await expect(switchA).toHaveAttribute('aria-checked', 'true');

    // after turning shop A off, its switch still names shop A
    await switchA.click();
    await expect(toast(page, `${a.name} deactivated`)).toBeVisible();
    await expect(switchA).toHaveAttribute('aria-checked', 'false');
    await expect(switchA).toHaveAccessibleName(new RegExp(a.name));
    expect((await dbShop(a.name))?.active).toBe(false);
  });

  test('F-19: each shop Rename button is named after its own shop, so a screen reader can tell them apart', async ({ page }) => {
    const a = await createShop();
    const b = await createShop();
    await openSettings(page);
    await expect(shopRow(page, a.name)).toBeVisible();
    await expect(shopRow(page, b.name)).toBeVisible();

    const renameA = shopRow(page, a.name).getByRole('button', { name: 'Rename' });
    const renameB = shopRow(page, b.name).getByRole('button', { name: 'Rename' });
    // exactly one button on the page is "Rename <shop>" for each shop, and it is the one in that shop's row
    await expect(page.getByRole('button', { name: `Rename ${a.name}`, exact: true })).toHaveCount(1);
    await expect(page.getByRole('button', { name: `Rename ${b.name}`, exact: true })).toHaveCount(1);
    await expect(renameA).toHaveAccessibleName(`Rename ${a.name}`);
    await expect(renameB).toHaveAccessibleName(`Rename ${b.name}`);
    // the visible text is still just "Rename"
    await expect(renameA).toHaveText('Rename');

    // the named button opens the rename form for that shop, and the rename is saved to that shop
    const renamed = `${a.name}-renamed`;
    await page.getByRole('button', { name: `Rename ${a.name}`, exact: true }).click();
    await expect(page.getByLabel('Shop name', { exact: true })).toHaveValue(a.name);
    await page.getByLabel('Shop name', { exact: true }).fill(renamed);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(toast(page, 'Shop renamed')).toBeVisible();
    await expect(shopRow(page, renamed).getByRole('button', { name: 'Rename' })).toHaveAccessibleName(`Rename ${renamed}`);
    expect((await dbShop(renamed))?.id, 'shop A was renamed').toBe(a.id);
    expect((await dbShop(b.name))?.id, 'shop B is untouched').toBe(b.id);
  });

  test('a shop with movements keeps them when renamed and when deactivated', async ({ page }) => {
    const shop = await createShop();
    const renamed = `${shop.name}-new`;
    const item = await createItem({ qty: 5 });
    await apiTransferOut(shop.id, [{ item, qty: 2 }]);
    await openSettings(page);
    await shopRow(page, shop.name).getByRole('button', { name: 'Rename' }).click();
    await page.getByLabel('Shop name', { exact: true }).fill(renamed);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(toast(page, 'Shop renamed')).toBeVisible();
    await shopRow(page, renamed).getByRole('switch').click();
    await expect(toast(page, 'deactivated')).toBeVisible();
    expect((await dbShop(renamed))?.active).toBe(false);
    expect((await dbItemById(item.id)).qty_on_hand).toBe(3);
    // the movement is still in History, under the new shop name
    await page.goto(`/history/?item=${item.id}`);
    await expect(page.getByRole('button', { name: 'Clear item filter' })).toBeVisible();
    const row = page.getByRole('listitem').filter({ hasText: renamed });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Transfer out');
    await expectConsistent(item.id);
  });

  test('an empty name cannot be added, and a duplicate name is refused with a readable message', async ({ page }) => {
    const shop = await createShop();
    await openSettings(page);
    await expect(page.getByRole('button', { name: 'Add', exact: true })).toBeDisabled();
    await page.getByLabel('New shop name').fill(shop.name);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(toast(page, 'A shop with this name already exists.')).toBeVisible();
    await expect(shopRow(page, shop.name)).toHaveCount(1);
  });
});

test.describe('Settings: CSV import', () => {
  const csv = (rows: string[]) => ['Item Code,Colour,Description,Cost,Retail Price,Qty', ...rows].join('\n');
  const file = (name: string, content: string) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(content) });
  const fileInput = (page: Page) => page.locator('input[type=file]');

  test('preview lists skipped rows and counts; after the import the counts match the database', async ({ page }) => {
    const tag = uniq();
    const [a, b, c, d, e] = ['a', 'b', 'c', 'd', 'e'].map((x) => `${tag}${x}`);
    const existing = await createItem({ code: e, color: 'black', qty: 4, cost: 5, selling: 9 });
    const name = `stock-${tag}.csv`;
    await openSettings(page);
    await fileInput(page).setInputFiles(
      file(name, csv([
        `${a},black,Desc A,10.00,25.00,5`, //            row 2: new
        `${b},white,Desc B,8,20,3`, //                    row 3: new
        `${a},BLACK,duplicate of A,10.00,25.00,2`, //     row 4: same item again -> merged into A (qty 7)
        `,red,no code row,1,2,3`, //                      row 5: skipped (no code)
        `${c},,no colour,1,2,3`, //                       row 6: skipped (no colour, no default)
        `${d},blue,bad cost,abc,10,1`, //                 row 7: skipped (cost is not a price)
        `${e},black,already there,10,25,9`, //            row 8: item exists, Skip existing leaves it
      ])),
    );

    await expect(page.getByText(`${name} · 7 rows`)).toBeVisible();
    // columns were guessed from the header names
    await expect(page.getByRole('combobox', { name: 'Code *' })).toContainText('Item Code');
    await expect(page.getByRole('combobox', { name: 'Color *' })).toContainText('Colour');
    await expect(page.getByRole('combobox', { name: 'Quantity' })).toContainText('Qty');
    await expect(page.getByRole('combobox', { name: 'Selling price' })).toContainText('Retail Price');

    const summary = page.getByText(/items ready/);
    await expect(summary).toContainText('3 items ready');
    await expect(summary).toContainText('19 pieces'); // 7 + 3 + 9
    await expect(summary).toContainText('1 duplicate rows merged');
    await expect(summary).toContainText('3 rows will be skipped');
    await page.getByText('Rows that will be skipped').click();
    await expect(page.getByText('Row 5: no code')).toBeVisible();
    await expect(page.getByText('Row 6: no color')).toBeVisible();
    await expect(page.getByText('Row 7: cost "abc" is not a price')).toBeVisible();
    await expect(page.locator('tbody tr')).toHaveCount(3);
    await expect(page.locator('tbody tr').filter({ hasText: labelOf(a, 'black') })).toContainText('7'); // merged quantity

    // nothing is saved by looking at the preview
    expect(await dbItemsWithCode(tag)).toHaveLength(1); // only the pre-existing item

    await page.getByRole('button', { name: 'Import 3 items' }).click();
    await expect(page.getByRole('alertdialog')).toContainText('Import 3 items?');
    await expect(page.getByRole('alertdialog')).toContainText('19 pieces in total');
    await expect(page.getByRole('alertdialog')).toContainText('left as they are');
    await dialogButton(page, 'Import').click();

    await expect(toast(page, 'Import finished: 2 new items')).toBeVisible();
    await expect(page.getByText('Imported: 2 new items, 0 existing updated, 1 skipped.')).toBeVisible();

    // the database matches what the screen said
    const items = await dbItemsWithCode(tag);
    expect(items.map((i) => [i.code, i.color, i.qty_on_hand])).toEqual([
      [a, 'black', 7],
      [b, 'white', 3],
      [e, 'black', 4], // existing item untouched by "Skip existing"
    ]);
    const imported = items.find((i) => i.code === a)!;
    expect(Number(imported.cost_price).toFixed(2)).toBe('10.00');
    expect(Number(imported.selling_price).toFixed(2)).toBe('25.00');
    expect(imported.description).toBe('Desc A');
    expect(await dbItem(c, ''), 'a row with no colour is not imported').toBeUndefined();
    expect(await dbItemsWithCode(c)).toHaveLength(0);
    expect(await dbItemsWithCode(d)).toHaveLength(0);
    const [line] = (await dbLines(imported.id));
    expect(line.movements.type).toBe('STOCK_IN');
    expect(line.movements.note).toBe(`CSV import: ${name}`);
    expect((await dbMovementLines(line.movements.id)).map((l) => l.quantity).sort()).toEqual([3, 7]); // 2 lines, 10 pieces
    expect((await dbLines(existing.id)), 'the skipped item got no new line').toHaveLength(1);
    for (const i of items) await expectConsistent(i.id);
    expect(await dbIntegrityIssues()).toEqual([]);

    // and the Stock list shows the same quantities
    await page.goto('/');
    await expect(page.getByRole('listitem').first()).toBeVisible();
    await page.getByRole('searchbox', { name: 'Search stock' }).fill(tag);
    await expect(page.getByRole('listitem')).toHaveCount(3);
    await expect(page.getByRole('listitem').filter({ hasText: labelOf(a, 'black') }).locator('.tabular').first()).toHaveText('7');
    await expect(page.getByRole('listitem').filter({ hasText: labelOf(e, 'black') }).locator('.tabular').first()).toHaveText('4');
  });

  test('"Add quantity" with "Update their prices" adds to existing stock and takes the file prices', async ({ page }) => {
    const tag = uniq();
    const item = await createItem({ code: `${tag}x`, color: 'navy', qty: 4, cost: 5, selling: 9 });
    await openSettings(page);
    await fileInput(page).setInputFiles(file(`add-${tag}.csv`, csv([`${item.code},navy,,6.5,12,9`])));
    await expect(page.getByText(/1 items ready/)).toBeVisible();
    await page.getByRole('radio', { name: 'Add quantity' }).click();
    await page.getByRole('switch', { name: /Update their prices/ }).click();
    await page.getByRole('button', { name: 'Import 1 items' }).click();
    await expect(page.getByRole('alertdialog')).toContainText('given the extra quantity');
    await expect(page.getByRole('alertdialog')).toContainText('prices updated from the file');
    await dialogButton(page, 'Import').click();

    await expect(page.getByText('Imported: 0 new items, 1 existing updated, 0 skipped.')).toBeVisible();
    const db = await dbItemById(item.id);
    expect(db.qty_on_hand).toBe(13);
    expect([Number(db.cost_price).toFixed(2), Number(db.selling_price).toFixed(2)]).toEqual(['6.50', '12.00']);
    const lines = await dbLines(item.id);
    expect([lines[1].quantity, lines[1].qty_before, lines[1].qty_after]).toEqual([9, 4, 13]);
    await expectConsistent(item.id);
  });

  test('"Color when empty" fills a missing colour column', async ({ page }) => {
    const tag = uniq();
    await openSettings(page);
    await fileInput(page).setInputFiles(file(`nocolour-${tag}.csv`, ['Code,Qty', `${tag}a,3`, `${tag}b,4`].join('\n')));
    await expect(page.getByText(/2 rows will be skipped/)).toBeVisible(); // no colour column yet
    await expect(page.getByRole('button', { name: /^Import/ })).toBeDisabled();
    await page.getByLabel('Color when empty').fill('assorted');
    await expect(page.getByText(/2 items ready/)).toBeVisible();
    await page.getByRole('button', { name: 'Import 2 items' }).click();
    await dialogButton(page, 'Import').click();
    await expect(page.getByText('Imported: 2 new items, 0 existing updated, 0 skipped.')).toBeVisible();
    const items = await dbItemsWithCode(tag);
    expect(items.map((i) => [i.code, i.color, i.qty_on_hand])).toEqual([[`${tag}a`, 'assorted', 3], [`${tag}b`, 'assorted', 4]]);
  });

  // F-08: what the database cannot hold is caught on the preview screen, so no batch fails because of it.
  test('F-08: a quantity above 2147483647 and a price above 9999999999.99 are listed as skipped rows; the other rows import', async ({ page }) => {
    const tag = uniq();
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((x) => `${tag}${x}`);
    await openSettings(page);
    await fileInput(page).setInputFiles(file(`limits-${tag}.csv`, csv([
      `${a},black,,1,2,3000000000`, //          row 2: quantity too large
      `${b},black,,99999999999,2,1`, //         row 3: cost too large
      `${c},black,,1,2,2000000000`, //          row 4: a large quantity is fine
      `${d},black,,1,2,5`, //                   row 5: fine
      `${d},black,,1,2,2147483647`, //          row 6: would make the total of d more than the limit
    ])));
    const summary = page.getByText(/items ready/);
    await expect(summary).toContainText('2 items ready');
    await expect(summary).toContainText('3 rows will be skipped');
    await page.getByText('Rows that will be skipped').click();
    await expect(page.getByText('Row 2: quantity "3000000000" is too large (the most is 2,147,483,647)')).toBeVisible();
    await expect(page.getByText('Row 3: cost "99999999999" is too large (the most is 9,999,999,999.99)')).toBeVisible();
    await expect(page.getByText(`Row 6: adds up to more than 2,147,483,647 pieces with the earlier rows for ${d} - black`)).toBeVisible();
    await page.getByRole('button', { name: 'Import 2 items' }).click();
    await dialogButton(page, 'Import').click();
    await expect(page.getByText('Imported: 2 new items, 0 existing updated, 0 skipped.')).toBeVisible();
    const saved = await dbItemsWithCode(tag);
    expect(saved.map((i) => [i.code, i.qty_on_hand])).toEqual([[c, 2000000000], [d, 5]]);
    for (const i of saved) await expectConsistent(i.id);
  });

  // L1 evidence: the import runs in batches of 500 rows, one database call per batch (all-or-nothing each).
  // The preview now catches every value the database cannot hold in a single row (F-08), so the way left to fail a batch
  // is "Add quantity" onto an item whose stock plus the file's quantity passes 2147483647. That must leave batch 1 saved.
  test('L1: a failing batch 2 rolls back that batch only; the 500 rows of batch 1 stay saved and the toast says so in plain words', async ({ page }) => {
    test.setTimeout(120_000);
    const tag = uniq();
    const code = (i: number) => `${tag}r${String(i).padStart(4, '0')}`;
    const batch1 = Array.from({ length: 500 }, (_, i) => code(i));
    const batch2 = [code(500), code(501), code(502)];
    const nearLimit = await createItem({ code: batch2[1], color: 'black', qty: 2_000_000_000 });
    const rows = [
      ...batch1.map((c) => `${c},black,,1,2,1`),
      `${batch2[0]},black,,1,2,1`, // valid, but in the same batch as the row that fails
      `${batch2[1]},black,,1,2,2000000000`, // each row is fine on its own; added to the 2,000,000,000 on hand it passes the limit
      `${batch2[2]},black,,1,2,1`,
    ];
    await openSettings(page);
    await fileInput(page).setInputFiles(file(`big-${tag}.csv`, csv(rows)));
    await expect(page.getByText(/items ready/)).toContainText('503 items ready');
    await page.getByRole('radio', { name: 'Add quantity' }).click();
    await page.getByRole('button', { name: 'Import 503 items' }).click();
    await dialogButton(page, 'Import').click();

    // the error toast is plain words (F-10), names the saved parts and tells the owner how to continue
    await expect(toast(page, /A number is too large/)).toBeVisible();
    await expect(toast(page, /Parts already imported are saved/)).toBeVisible();
    await expect(toast(page, /Skip existing/)).toBeVisible();
    await expect(toast(page, /out of range|overflow|violates/i)).toHaveCount(0);
    // the screen reports what was saved before the failure
    await expect(page.getByText('Imported: 500 new items, 0 existing updated, 0 skipped.')).toBeVisible();

    // database: batch 1 is all there, none of batch 2 is (the whole second batch rolled back, including its valid rows)
    const saved = await dbItemsWithCode(tag);
    expect(saved.map((i) => i.code).filter((c) => batch1.includes(c))).toEqual(batch1);
    expect(saved.filter((i) => batch1.includes(i.code)).every((i) => i.qty_on_hand === 1)).toBe(true);
    for (const c of [batch2[0], batch2[2]]) expect(await dbItemsWithCode(c), `${c} (batch 2) was not saved`).toHaveLength(0);
    expect((await dbItemById(nearLimit.id)).qty_on_hand, 'the existing item kept its stock').toBe(2_000_000_000);
    // stock of batch 1 is booked through its movement: spot-check the first and last item
    for (const c of [batch1[0], batch1[499]]) {
      const item = saved.find((i) => i.code === c)!;
      await expectConsistent(item.id);
    }
    await expectConsistent(nearLimit.id);
  });

  test('an empty file is refused with a message', async ({ page }) => {
    await openSettings(page);
    await fileInput(page).setInputFiles(file('empty.csv', ''));
    await expect(toast(page, 'This file has no rows, or no header row.')).toBeVisible();
    await expect(page.getByText('1. Match the columns')).toHaveCount(0);
  });
});

test.describe('Settings: stock check', () => {
  test('Run check says "All good." and the database agrees', async ({ page }) => {
    const shop = await createShop();
    const item = await createItem({ qty: 9 });
    await apiTransferOut(shop.id, [{ item, qty: 4 }]);
    await openSettings(page);
    await page.getByRole('button', { name: 'Run check' }).click();
    await expect(page.getByText('All good.')).toBeVisible();
    await expect(toast(page, 'All quantities match their history')).toBeVisible();
    expect(await dbIntegrityIssues()).toEqual([]);
    await expectConsistent(item.id);
  });
});

test.describe('Settings: exports', () => {
  test.describe.configure({ timeout: 90_000 });

  async function download(page: Page, button: RegExp) {
    const before = await dbBackupCount();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: button }).click()]);
    await expect(toast(page, 'Backup file ready')).toBeVisible();
    await expect(page.getByText('Last backup: today')).toBeVisible();
    await expect.poll(() => dbBackupCount(), { message: 'the export is recorded in backup_log' }).toBeGreaterThan(before);
    const path = await dl.path();
    return { name: dl.suggestedFilename(), text: readFileSync(path, 'utf8') };
  }

  test('"Stock list" downloads a CSV with every item', async ({ page }) => {
    const item = await createItem({ qty: 6, cost: 3.5, selling: 8, description: 'Export me' });
    await openSettings(page);
    const { name, text } = await download(page, /^Stock list/);
    expect(name).toMatch(/^stock_\d{4}-\d{2}-\d{2}_\d{4}\.csv$/);
    const lines = text.replace(/^﻿/, '').split('\r\n');
    expect(lines[0]).toBe('code,color,description,cost_price,selling_price,qty_on_hand,cost_value,selling_value,updated_at');
    const row = lines.find((l) => l.startsWith(`${item.code},`));
    expect(row, 'the item is in the file').toBeTruthy();
    expect(row!.split(',').slice(0, 8)).toEqual([item.code, 'black', 'Export me', '3.50', '8.00', '6', '21.00', '48.00']);
    expect(lines.length, 'the seeded items are in the file too').toBeGreaterThan(5000);
  });

  test('"All movements" downloads a CSV with one row per movement line', async ({ page }) => {
    const shop = await createShop();
    const item = await createItem({ qty: 5 });
    await apiTransferOut(shop.id, [{ item, qty: 2 }], { note: 'for export' });
    await openSettings(page);
    const { name, text } = await download(page, /^All movements/);
    expect(name).toMatch(/^movements_\d{4}-\d{2}-\d{2}_\d{4}\.csv$/);
    const lines = text.replace(/^﻿/, '').split('\r\n');
    expect(lines[0]).toBe('movement_no,date,type,shop,note,voided,code,color,quantity,counted_qty,qty_before,qty_after,cost_price,selling_price');
    const mine = lines.filter((l) => l.includes(`,${item.code},`));
    expect(mine).toHaveLength(2);
    expect(mine.some((l) => l.includes(',Stock in,') && l.includes(',5,'))).toBe(true);
    const out = mine.find((l) => l.includes(',Transfer out,'))!;
    expect(out).toContain(`,${shop.name},for export,,${item.code},black,2,,5,3,10.00,25.00`);
  });

  test('"Full backup" downloads a JSON file with shops, items, movements and lines', async ({ page }) => {
    const shop = await createShop();
    const item = await createItem({ qty: 5 });
    await apiTransferOut(shop.id, [{ item, qty: 1 }]);
    await openSettings(page);
    const { name, text } = await download(page, /^Full backup/);
    expect(name).toMatch(/^stock-backup_\d{4}-\d{2}-\d{2}_\d{4}\.json$/);
    const data = JSON.parse(text) as Record<string, Array<Record<string, unknown>>> & { version: number; exported_at: string };
    expect(data.version).toBe(1);
    expect(Number.isNaN(Date.parse(data.exported_at))).toBe(false);
    for (const k of ['shops', 'items', 'movements', 'movement_lines']) expect(Array.isArray(data[k]), `${k} is a list`).toBe(true);
    expect(data.shops.some((s) => s.name === shop.name)).toBe(true);
    const saved = data.items.find((i) => i.id === item.id);
    expect(saved?.qty_on_hand).toBe(4);
    expect(data.movement_lines.filter((l) => l.item_id === item.id)).toHaveLength(2);
    expect(data.items.length).toBeGreaterThan(5000);
  });
});
