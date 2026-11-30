// Add item = supplier delivery: new item, existing item (stock preview, prefilled prices, price replace),
// "Save & add another". Every save is checked on screen and in the database.
import type { Page } from '@playwright/test';
import { createItem, dbItem, dbItemById, dbLines, dbItemsWithCode, expectConsistent, uniq, labelOf } from './helpers/db';
import { expect, fmtMoney, test, toast } from './helpers/fixtures';

const f = (page: Page) => ({
  code: page.getByLabel('Code', { exact: true }),
  color: page.getByLabel('Color', { exact: true }),
  description: page.getByLabel(/^Description/),
  cost: page.getByLabel('Cost price ($)', { exact: true }),
  selling: page.getByLabel('Selling price ($)', { exact: true }),
  qty: page.getByLabel('Quantity received', { exact: true }),
  note: page.getByLabel(/^Supplier/),
  save: page.getByRole('button', { name: 'Save', exact: true }),
  saveAnother: page.getByRole('button', { name: /Save & add another/ }),
});

async function openAdd(page: Page) {
  await page.goto('/add/');
  await expect(page.getByRole('heading', { name: 'Add item' })).toBeVisible();
  await expect(f(page).code).toBeFocused(); // autofocus: the form is interactive
}

test.describe('Add item', () => {
  test('a new item is created with the received quantity (screen and database)', async ({ page }) => {
    const code = uniq();
    const label = labelOf(code, 'black');
    await openAdd(page);
    const x = f(page);
    await x.code.fill(code);
    await x.color.fill('black');
    await x.description.fill('Silk blouse');
    await x.cost.fill('12.50');
    await x.selling.fill('29.99');
    await x.qty.fill('12');
    await x.note.fill('ABC Textiles, invoice 1043');

    await expect(page.getByText(`New item: ${label}`)).toBeVisible();
    await expect(page.getByText(/Starts with\s*12\s*pcs/)).toBeVisible();
    await x.save.click();

    await expect(toast(page, `New item ${label}: 12 pcs in stock`)).toBeVisible();
    // the form is empty again and the item is listed under "Saved just now" with its new stock
    await expect(x.code).toHaveValue('');
    await expect(x.qty).toHaveValue('');
    const saved = page.getByRole('link', { name: new RegExp(`${label}.*\\+12.*now 12`) });
    await expect(saved).toBeVisible();

    const item = await dbItem(code, 'black');
    expect(item, 'the item exists').toBeTruthy();
    expect(item!.qty_on_hand).toBe(12);
    expect(item!.description).toBe('Silk blouse');
    expect(Number(item!.cost_price).toFixed(2)).toBe('12.50');
    expect(Number(item!.selling_price).toFixed(2)).toBe('29.99');
    const lines = await dbLines(item!.id);
    expect(lines).toHaveLength(1);
    expect(lines[0].movements.type).toBe('STOCK_IN');
    expect(lines[0].movements.note).toBe('ABC Textiles, invoice 1043');
    expect([lines[0].quantity, lines[0].qty_before, lines[0].qty_after]).toEqual([12, 0, 12]);
    expect(Number(lines[0].cost_price).toFixed(2)).toBe('12.50');
    expect(Number(lines[0].selling_price).toFixed(2)).toBe('29.99');
    await expectConsistent(item!.id);
  });

  test('an existing item shows "In stock now X → after saving Y" and its current prices and description are prefilled', async ({ page }) => {
    const item = await createItem({ qty: 5, cost: 10, selling: 25, description: 'Old description' });
    await openAdd(page);
    const x = f(page);
    await x.code.fill(item.code);
    await x.color.fill(item.color);

    await expect(page.getByText(`${item.label} is already in stock`)).toBeVisible();
    await expect(page.getByText(/In stock now\s*5/)).toBeVisible();
    await expect(x.cost).toHaveValue('10.00');
    await expect(x.selling).toHaveValue('25.00');
    await expect(x.description).toHaveValue('Old description');

    await x.qty.fill('10');
    await expect(page.getByText(/In stock now\s*5\s*→ after saving\s*15/)).toBeVisible();
    await expect(page.getByText(/New prices?:/)).toHaveCount(0); // prices not touched yet

    await x.save.click();
    await expect(toast(page, `Added 10 pcs to ${item.label} (now 15)`)).toBeVisible();

    const db = await dbItemById(item.id);
    expect(db.qty_on_hand).toBe(15);
    const lines = await dbLines(item.id);
    expect(lines.map((l) => l.movements.type)).toEqual(['STOCK_IN', 'STOCK_IN']);
    const last = lines[1];
    expect([last.quantity, last.qty_before, last.qty_after]).toEqual([10, 5, 15]);
    await expectConsistent(item.id);
  });

  test('the item is matched case-insensitively and ignoring spaces around the code', async ({ page }) => {
    const item = await createItem({ qty: 2, color: 'navy' });
    await openAdd(page);
    const x = f(page);
    await x.code.fill(`  ${item.code.toUpperCase()} `);
    await x.color.fill('NAVY');
    await expect(page.getByText(/is already in stock/)).toBeVisible();
    await x.qty.fill('3');
    await x.save.click();
    await expect(toast(page, 'now 5')).toBeVisible();
    expect(await dbItemsWithCode(item.code), 'no second item was created').toHaveLength(1);
    expect((await dbItemById(item.id)).qty_on_hand).toBe(5);
  });

  test('new prices replace the old ones, and the screen warns before saving', async ({ page }) => {
    const item = await createItem({ qty: 4, cost: 10, selling: 25 });
    await openAdd(page);
    const x = f(page);
    await x.code.fill(item.code);
    await x.color.fill(item.color);
    await expect(x.cost).toHaveValue('10.00');
    await x.cost.fill('12.50');
    await x.selling.fill('30');
    await x.qty.fill('6');

    const warn = page.getByText(/New prices:/);
    await expect(warn).toContainText(`cost ${fmtMoney(10)} → ${fmtMoney(12.5)}`);
    await expect(warn).toContainText(`selling ${fmtMoney(25)} → ${fmtMoney(30)}`);
    await expect(warn).toContainText('replaces the old price');
    await x.save.click();
    await expect(toast(page, 'now 10')).toBeVisible();

    const db = await dbItemById(item.id);
    expect(db.qty_on_hand).toBe(10);
    expect(Number(db.cost_price).toFixed(2)).toBe('12.50');
    expect(Number(db.selling_price).toFixed(2)).toBe('30.00');

    // The item screen shows the new prices too
    await page.goto(`/item/?id=${item.id}`);
    await expect(page.getByText(fmtMoney(12.5), { exact: true }).first()).toBeVisible();
    await expect(page.getByText(fmtMoney(30), { exact: true }).first()).toBeVisible();
    await expectConsistent(item.id);
  });

  test('changing only the selling price leaves the cost price as it was', async ({ page }) => {
    const item = await createItem({ qty: 1, cost: 7, selling: 14 });
    await openAdd(page);
    const x = f(page);
    await x.code.fill(item.code);
    await x.color.fill(item.color);
    await expect(x.selling).toHaveValue('14.00');
    await x.selling.fill('18');
    await x.qty.fill('1');
    await expect(page.getByText(/New price:/)).toContainText(`selling ${fmtMoney(14)} → ${fmtMoney(18)}`);
    await x.save.click();
    await expect(toast(page, 'now 2')).toBeVisible();
    const db = await dbItemById(item.id);
    expect([Number(db.cost_price).toFixed(2), Number(db.selling_price).toFixed(2), db.qty_on_hand]).toEqual(['7.00', '18.00', 2]);
  });

  test('"Save & add another" keeps the code, description, prices and supplier for the next colour', async ({ page }) => {
    const code = uniq();
    await openAdd(page);
    const x = f(page);
    await x.code.fill(code);
    await x.color.fill('black');
    await x.description.fill('Cotton tee');
    await x.cost.fill('8');
    await x.selling.fill('20');
    await x.qty.fill('3');
    await x.note.fill('Invoice 77');
    await expect(page.getByText(`New item: ${labelOf(code, 'black')}`)).toBeVisible();
    await x.saveAnother.click();

    await expect(toast(page, `New item ${labelOf(code, 'black')}: 3 pcs in stock`)).toBeVisible();
    // kept
    await expect(x.code).toHaveValue(code);
    await expect(x.description).toHaveValue('Cotton tee');
    await expect(x.cost).toHaveValue('8');
    await expect(x.selling).toHaveValue('20');
    await expect(x.note).toHaveValue('Invoice 77');
    // cleared, and the colour box is ready for the next colour
    await expect(x.color).toHaveValue('');
    await expect(x.qty).toHaveValue('');
    await expect(x.color).toBeFocused();

    // second colour of the same code
    await x.color.fill('white');
    await x.qty.fill('4');
    await expect(page.getByText(`New item: ${labelOf(code, 'white')}`)).toBeVisible();
    await x.saveAnother.click();
    await expect(toast(page, `New item ${labelOf(code, 'white')}: 4 pcs in stock`)).toBeVisible();

    const items = await dbItemsWithCode(code);
    expect(items.map((i) => [i.color, i.qty_on_hand]).sort()).toEqual([['black', 3], ['white', 4]]);
    for (const i of items) {
      expect(Number(i.cost_price).toFixed(2)).toBe('8.00');
      expect(Number(i.selling_price).toFixed(2)).toBe('20.00');
      expect(i.description).toBe('Cotton tee');
      const lines = await dbLines(i.id);
      expect(lines).toHaveLength(1);
      expect(lines[0].movements.note).toBe('Invoice 77');
      await expectConsistent(i.id);
    }
    await expect(page.getByRole('link', { name: /now 3/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /now 4/ })).toBeVisible();
  });

  test('pressing Enter in the form behaves like "Save & add another"', async ({ page }) => {
    const code = uniq();
    await openAdd(page);
    const x = f(page);
    await x.code.fill(code);
    await x.color.fill('red');
    await x.cost.fill('3');
    await x.selling.fill('6');
    await x.qty.fill('2');
    await x.qty.press('Enter');
    await expect(toast(page, `New item ${labelOf(code, 'red')}: 2 pcs in stock`)).toBeVisible();
    await expect(x.code).toHaveValue(code); // kept, like Save & add another
    expect((await dbItem(code, 'red'))?.qty_on_hand).toBe(2);
  });

  test('required fields: nothing is saved without a quantity of at least 1', async ({ page }) => {
    const code = uniq();
    await openAdd(page);
    const x = f(page);
    await x.save.click();
    await expect(toast(page, 'Code is required')).toBeVisible();

    await x.code.fill(code);
    await x.color.fill('black');
    await x.qty.fill('0');
    await x.save.click();
    await expect(toast(page, 'Enter how many arrived (1 or more)')).toBeVisible();
    expect(await dbItem(code, 'black'), 'nothing was saved').toBeUndefined();
  });
});
