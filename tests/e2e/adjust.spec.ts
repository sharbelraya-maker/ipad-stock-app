// Adjust: the Count tab (counted quantity, difference applied, reason required) and the Item details tab
// (logged as "Item edited" with old -> new in History, stock untouched).
import type { Page } from '@playwright/test';
import { createItem, dbItemById, dbLines, dbMovementLines, expectConsistent, uniq } from './helpers/db';
import { addToList, expect, fmtMoney, test, toast } from './helpers/fixtures';

async function openCount(page: Page) {
  await page.goto('/adjust/');
  await expect(page.getByRole('heading', { name: 'Adjust', level: 1 })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Count (quantity)' })).toBeChecked();
  await expect(page.getByRole('combobox', { name: 'Add item' })).toBeFocused();
}
const counted = (page: Page, label: string) => page.getByRole('textbox', { name: `Counted quantity for ${label}`, exact: true });
const review = (page: Page) => page.getByRole('button', { name: /^Review/ });
const onHandOnItemScreen = (page: Page) => page.getByText('On hand', { exact: true }).locator('xpath=following-sibling::div[1]');

test.describe('Adjust: Count', () => {
  test('a count applies the difference, needs a reason, and stock follows (screen and database)', async ({ page }) => {
    const item = await createItem({ qty: 10 });
    await openCount(page);
    await addToList(page, item);
    await expect(page.getByText('10 on hand')).toBeVisible();
    await counted(page, item.label).fill('7');
    await expect(page.getByRole('listitem').filter({ hasText: item.label })).toContainText('-3'); // the difference, live

    // the reason is required
    await review(page).click();
    await expect(toast(page, 'Enter a reason')).toBeVisible();
    await expect(page.getByRole('heading', { name: /^Review/ })).toHaveCount(0);
    expect((await dbItemById(item.id)).qty_on_hand).toBe(10);

    await page.getByLabel('Reason').fill('Stock count, 3 damaged');
    await review(page).click();
    await expect(page.getByRole('heading', { name: 'Review: adjust' })).toBeVisible();
    // change -3, before 10, after 7
    await expect(page.getByRole('listitem').filter({ hasText: item.label })).toHaveText(new RegExp(`${item.label}\\s*-3\\s*10\\s*7`));

    await page.getByRole('button', { name: 'Apply adjustment' }).click();
    await expect(toast(page, 'Adjustment saved')).toBeVisible();
    await expect(page.getByText(/1 line\s*·\s*-3 pcs net/)).toBeVisible();

    const db = await dbItemById(item.id);
    expect(db.qty_on_hand).toBe(7);
    const lines = await dbLines(item.id);
    expect(lines.map((l) => l.movements.type)).toEqual(['STOCK_IN', 'ADJUSTMENT']);
    const adj = lines[1];
    expect(adj.quantity, 'the line stores the difference').toBe(-3);
    expect([adj.counted_qty, adj.qty_before, adj.qty_after]).toEqual([7, 10, 7]);
    expect(adj.movements.note).toBe('Stock count, 3 damaged');
    expect(adj.movements.shop_id).toBeNull();
    await expectConsistent(item.id);

    await page.goto(`/item/?id=${item.id}`);
    await expect(onHandOnItemScreen(page)).toHaveText('7');
  });

  test('a count above the stock adds the difference', async ({ page }) => {
    const item = await createItem({ qty: 4 });
    await openCount(page);
    await addToList(page, item);
    await counted(page, item.label).fill('9');
    await expect(page.getByRole('listitem').filter({ hasText: item.label })).toContainText('+5');
    await page.getByLabel('Reason').fill('Found a box');
    await review(page).click();
    await page.getByRole('button', { name: 'Apply adjustment' }).click();
    await expect(toast(page, 'Adjustment saved')).toBeVisible();
    await expect(page.getByText(/\+5 pcs net/)).toBeVisible();
    const lines = await dbLines(item.id);
    expect(lines[1].quantity).toBe(5);
    expect((await dbItemById(item.id)).qty_on_hand).toBe(9);
    await expectConsistent(item.id);
  });

  test('items whose count equals the stock are skipped; a count with no difference at all is refused', async ({ page }) => {
    const tag = uniq();
    const same = await createItem({ code: `${tag}1`, qty: 5 });
    const changed = await createItem({ code: `${tag}2`, qty: 10 });
    await openCount(page);
    await addToList(page, same);
    await addToList(page, changed);
    await page.getByLabel('Reason').fill('Cycle count');

    // no difference anywhere: refused
    await counted(page, same.label).fill('5');
    await counted(page, changed.label).fill('10');
    await expect(page.getByText('no change')).toHaveCount(2);
    await review(page).click();
    await expect(toast(page, 'No differences to apply')).toBeVisible();
    await expect(page.getByRole('heading', { name: /^Review/ })).toHaveCount(0);
    expect(await dbLines(same.id)).toHaveLength(1);
    expect(await dbLines(changed.id)).toHaveLength(1);

    // one differs: only that line is saved
    await counted(page, changed.label).fill('8');
    await review(page).click();
    await expect(page.getByRole('heading', { name: 'Review: adjust' })).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: same.label })).toHaveCount(0); // unchanged item not listed
    await page.getByRole('button', { name: 'Apply adjustment' }).click();
    await expect(toast(page, 'Adjustment saved')).toBeVisible();

    const changedLines = await dbLines(changed.id);
    expect(changedLines).toHaveLength(2);
    expect(changedLines[1].quantity).toBe(-2);
    expect(await dbLines(same.id), 'unchanged item got no line').toHaveLength(1);
    expect((await dbItemById(same.id)).qty_on_hand).toBe(5);
    expect((await dbItemById(changed.id)).qty_on_hand).toBe(8);
    const movementLines = await dbMovementLines(changedLines[1].movements.id);
    expect(movementLines).toHaveLength(1);
    expect(changedLines[1].movements.line_count).toBe(1);
    await expectConsistent(same.id);
    await expectConsistent(changed.id);
  });

  test('F-17: once the count is entered, Review opens without the old "Enter the counted quantity" error toast', async ({ page }) => {
    const item = await createItem({ qty: 17 });
    await openCount(page);
    await addToList(page, item);
    await page.getByLabel('Reason').fill('Stock count');
    await counted(page, item.label).fill(''); // the count starts at the stock; empty it
    await review(page).click(); // the count is empty
    await expect(toast(page, 'Enter the counted quantity')).toBeVisible();
    await expect(page.getByRole('heading', { name: /^Review/ })).toHaveCount(0);

    await counted(page, item.label).fill('16');
    await review(page).click();
    await expect(page.getByRole('heading', { name: 'Review: adjust' })).toBeVisible();
    // change -1, before 17, after 16
    await expect(page.getByRole('listitem').filter({ hasText: item.label })).toHaveText(new RegExp(`${item.label}\\s*-1\\s*17\\s*16`));
    // Read once, without retrying: an error toast disappears by itself after 8 s, and a retrying
    // toHaveCount(0) (10 s) would wait for that and pass on the bug. Limit: this single read only
    // catches the bug if less than 8 s pass between the first error toast and this line.
    expect(await toast(page, 'Enter the counted quantity').count(), 'stale error toast on the Review screen').toBe(0);

    // nothing saved yet
    expect((await dbItemById(item.id)).qty_on_hand).toBe(17);
    expect(await dbLines(item.id)).toHaveLength(1); // only the opening stock-in
  });

  test('the count starts at the stock on hand; − / + change it by one and show before → after', async ({ page }) => {
    const item = await createItem({ qty: 12 });
    await openCount(page);
    await addToList(page, item);
    const row = page.getByRole('listitem').filter({ hasText: item.label });
    await expect(counted(page, item.label)).toHaveValue('12');
    await expect(row).toContainText('no change');
    await expect(row).toContainText('12 → 12');

    await page.getByRole('button', { name: `Increase Counted quantity for ${item.label}`, exact: true }).click();
    await expect(counted(page, item.label)).toHaveValue('13');
    await expect(row).toContainText('+1');
    await expect(row).toContainText('12 → 13');

    const minus = page.getByRole('button', { name: `Decrease Counted quantity for ${item.label}`, exact: true });
    await minus.click();
    await minus.click();
    await expect(counted(page, item.label)).toHaveValue('11');
    await expect(row).toContainText('-1');
    await expect(row).toContainText('12 → 11');

    await page.getByLabel('Reason').fill('Found 1 damaged');
    await review(page).click();
    await expect(page.getByRole('heading', { name: 'Review: adjust' })).toBeVisible();
    await page.getByRole('button', { name: 'Apply adjustment' }).click();
    await expect(toast(page, 'Adjustment saved')).toBeVisible();
    const adj = (await dbLines(item.id))[1];
    expect([adj.quantity, adj.counted_qty, adj.qty_before, adj.qty_after]).toEqual([-1, 11, 12, 11]);
    expect((await dbItemById(item.id)).qty_on_hand).toBe(11);
    await expectConsistent(item.id);
  });

  test('tapping the count selects it, so typing replaces the number instead of adding digits', async ({ page }) => {
    const item = await createItem({ qty: 12 });
    await openCount(page);
    await addToList(page, item);
    await counted(page, item.label).click();
    await page.keyboard.type('13');
    await expect(counted(page, item.label)).toHaveValue('13');
    await expect(page.getByRole('listitem').filter({ hasText: item.label })).toContainText('+1');
  });

  test('an emptied count says "Type the count" instead of a difference, and − / + start again from the stock', async ({ page }) => {
    const item = await createItem({ qty: 12 });
    await openCount(page);
    await addToList(page, item);
    const row = page.getByRole('listitem').filter({ hasText: item.label });
    await counted(page, item.label).fill('');
    await expect(row).toContainText('Type the count');
    await expect(row).not.toContainText('-12');
    await page.getByRole('button', { name: `Increase Counted quantity for ${item.label}`, exact: true }).click();
    await expect(counted(page, item.label)).toHaveValue('13');
  });

  test('the − button stops at 0', async ({ page }) => {
    const item = await createItem({ qty: 1 });
    await openCount(page);
    await addToList(page, item);
    const minus = page.getByRole('button', { name: `Decrease Counted quantity for ${item.label}`, exact: true });
    await minus.click();
    await minus.click();
    await expect(counted(page, item.label)).toHaveValue('0');
  });

  test('counting 0 sets the stock to 0 (never below)', async ({ page }) => {
    const item = await createItem({ qty: 3 });
    await openCount(page);
    await addToList(page, item);
    await counted(page, item.label).fill('0');
    await page.getByLabel('Reason').fill('Lost');
    await review(page).click();
    await page.getByRole('button', { name: 'Apply adjustment' }).click();
    await expect(toast(page, 'Adjustment saved')).toBeVisible();
    expect((await dbItemById(item.id)).qty_on_hand).toBe(0);
    await expectConsistent(item.id);
  });
});

test.describe('Adjust: Item details', () => {
  async function openDetails(page: Page, item: { code: string; label: string }) {
    await page.goto('/adjust/');
    await page.getByRole('radio', { name: 'Item details' }).click();
    await addToList(page, item, 'Choose the item to fix');
    await expect(page.getByText('Editing', { exact: true })).toBeVisible();
    // the Editing card names the chosen item (it is a plain div, not a heading)
    await expect(page.locator('.card').filter({ hasText: 'Editing' }).getByText(item.label, { exact: true })).toBeVisible();
  }

  test('an item edit is logged in History as "Item edited" with old -> new, and stock is unchanged', async ({ page }) => {
    const item = await createItem({ qty: 6, cost: 10, selling: 25, description: 'Old description' });
    await openDetails(page, item);
    await page.getByLabel(/^Description/).fill('New description');
    await page.getByLabel('Selling price ($)', { exact: true }).fill('30');
    await expect(page.getByText('Changes to save')).toBeVisible();
    const pending = page.getByRole('listitem');
    await expect(pending.filter({ hasText: 'Selling:' })).toContainText(`${fmtMoney(25)}`);
    await expect(pending.filter({ hasText: 'Selling:' })).toContainText(fmtMoney(30));
    await expect(pending.filter({ hasText: 'Description:' })).toContainText('Old description');

    // a reason is required
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(toast(page, 'Enter a reason for the change')).toBeVisible();
    expect((await dbLines(item.id)).map((l) => l.movements.type)).toEqual(['STOCK_IN']);

    await page.getByLabel('Reason').fill('New price list');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(toast(page, `Saved changes to ${item.label}`)).toBeVisible();

    // database: price and description changed, stock did not, the change is logged
    const db = await dbItemById(item.id);
    expect(db.qty_on_hand).toBe(6);
    expect(db.description).toBe('New description');
    expect(Number(db.selling_price).toFixed(2)).toBe('30.00');
    expect(Number(db.cost_price).toFixed(2)).toBe('10.00');
    const lines = await dbLines(item.id);
    expect(lines.map((l) => l.movements.type)).toEqual(['STOCK_IN', 'ITEM_EDIT']);
    const edit = lines[1];
    expect(edit.movements.note).toBe('New price list');
    expect([edit.quantity, edit.qty_before, edit.qty_after]).toEqual([0, 6, 6]);
    expect(edit.movements.changes).toMatchObject({
      description: { old: 'Old description', new: 'New description' },
      selling_price: { old: 25, new: 30 },
    });
    expect(edit.movements.changes).not.toHaveProperty('cost_price');
    await expectConsistent(item.id);

    // History: the item's entries show "Item edited" and the old -> new text
    await page.getByRole('link', { name: 'View the saved change in History' }).click();
    await expect(page.getByRole('heading', { name: /Item edited #/ })).toBeVisible();
    await expect(page.getByText('details only, stock was not changed')).toBeVisible();
    const sellingRow = page.getByRole('listitem').filter({ hasText: 'Selling' });
    await expect(sellingRow).toContainText(fmtMoney(25));
    await expect(sellingRow).toContainText(fmtMoney(30));
    await expect(page.getByRole('listitem').filter({ hasText: 'Description' })).toContainText('Old description');
    await expect(page.getByRole('listitem').filter({ hasText: 'Description' })).toContainText('New description');
    await expect(page.getByText('New price list')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Void movement' })).toHaveCount(0); // item edits can't be voided

    await page.goto(`/history/?item=${item.id}`);
    const editRow = page.getByRole('listitem').filter({ hasText: 'Item edited' });
    await expect(editRow).toHaveCount(1);
    await expect(editRow).toContainText(`Selling ${fmtMoney(25)} → ${fmtMoney(30)}`);
    await expect(editRow).toContainText('Description Old description → New description');
    await expect(editRow).toContainText('no stock change');

    // the stock on the item screen is the same as before
    await page.goto(`/item/?id=${item.id}`);
    await expect(onHandOnItemScreen(page)).toHaveText('6');
  });

  test('code and colour can be corrected; the item keeps its stock and history', async ({ page }) => {
    const item = await createItem({ qty: 3, color: 'blak' });
    await openDetails(page, item);
    await page.getByLabel('Color', { exact: true }).fill('black');
    await page.getByLabel('Reason').fill('Typo in color');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(toast(page, `Saved changes to ${item.code} - black`)).toBeVisible();
    const db = await dbItemById(item.id);
    expect([db.color, db.qty_on_hand]).toEqual(['black', 3]);
    const lines = await dbLines(item.id);
    expect(lines.map((l) => l.movements.type)).toEqual(['STOCK_IN', 'ITEM_EDIT']);
    expect(lines[1].movements.changes).toMatchObject({ color: { old: 'blak', new: 'black' } });
    await expectConsistent(item.id);
  });

  test('nothing to save while nothing is changed', async ({ page }) => {
    const item = await createItem({ qty: 3 });
    await openDetails(page, item);
    await expect(page.getByText('No changes yet')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    expect(await dbLines(item.id)).toHaveLength(1);
  });
});
