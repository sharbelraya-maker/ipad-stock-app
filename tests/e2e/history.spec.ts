// History: filters, void restores stock, voiding twice and voiding into negative stock are refused.
// Each test builds its own item (and shop) through the API, then looks only at that item/shop.
import type { Page } from '@playwright/test';
import { apiCount, apiReceiveBack, apiTransferOut, apiVoid, createItem, createShop, uniq, dbItemById, dbLines, dbMovement, expectConsistent } from './helpers/db';
import { choose, dialogButton, expect, test, toast } from './helpers/fixtures';

const rows = (page: Page) => page.getByRole('listitem');
const onHand = (page: Page) => page.getByText('On hand', { exact: true }).locator('xpath=following-sibling::div[1]');

/** Moves a known stock around and returns the ids, newest movement last. */
async function scenario() {
  const shop = await createShop();
  const item = await createItem({ qty: 20 }); // STOCK_IN +20 (today)
  const out = await apiTransferOut(shop.id, [{ item, qty: 5 }], { date: '2020-03-10', note: 'old transfer' }); // 15
  const back = await apiReceiveBack(shop.id, [{ item, qty: 2 }], { note: 'some came back' }); // 17
  const count = await apiCount([{ item, counted: 16 }], { note: 'cycle count' }); // 16 (-1)
  const voidedOut = await apiTransferOut(shop.id, [{ item, qty: 1 }], { note: 'sent by mistake' }); // 15
  await apiVoid(voidedOut, 'entered twice'); // 16
  return { shop, item, out, back, count, voidedOut };
}

test.describe('History: filters', () => {
  test('lists every movement of an item, newest first, with voided ones marked', async ({ page }) => {
    const s = await scenario();
    await page.goto(`/history/?item=${s.item.id}`);
    await expect(rows(page)).toHaveCount(5);
    await expect(rows(page).filter({ hasText: 'Voided' })).toHaveCount(1);
    await expect(rows(page).filter({ hasText: 'sent by mistake' })).toContainText('Voided');
    await expect(rows(page).filter({ hasText: 'Transfer out' }).filter({ hasText: 'old transfer' })).toContainText(s.shop.name);
    await expect(rows(page).filter({ hasText: 'Adjustment' })).toContainText('cycle count');
    await expect(rows(page).filter({ hasText: 'Received back' })).toContainText('2 pcs');
    await expect(rows(page).filter({ hasText: 'Stock in' })).toContainText('20 pcs');
  });

  test('type filter shows only that type, Reset brings everything back', async ({ page }) => {
    const s = await scenario();
    await page.goto(`/history/?item=${s.item.id}`);
    await expect(rows(page)).toHaveCount(5);

    await choose(page, 'Type', 'Transfer out');
    await expect(rows(page)).toHaveCount(2); // the old transfer and the voided one
    await expect(rows(page).filter({ hasText: 'Transfer out' })).toHaveCount(2);

    await choose(page, 'Type', 'Adjustment');
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText('cycle count');

    await choose(page, 'Type', 'Item edited');
    await expect(page.getByText('No movements match')).toBeVisible();

    await choose(page, 'Type', 'All types');
    await expect(rows(page)).toHaveCount(5);

    // Reset clears every filter, the item too: the whole history is back
    await choose(page, 'Type', 'Adjustment');
    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.getByRole('button', { name: 'Clear item filter' })).toHaveCount(0);
    await expect.poll(() => rows(page).count()).toBeGreaterThan(5);
  });

  test('shop filter shows only that shop\'s movements', async ({ page }) => {
    const s = await scenario();
    await page.goto(`/history/?item=${s.item.id}`);
    await expect(rows(page)).toHaveCount(5);
    await choose(page, 'Shop', s.shop.name);
    await expect(rows(page)).toHaveCount(3); // transfer, receive back, voided transfer (not the stock-in or the count)
    await expect(rows(page).filter({ hasText: s.shop.name })).toHaveCount(3);
    await expect(rows(page).filter({ hasText: 'Stock in' })).toHaveCount(0);
    await expect(rows(page).filter({ hasText: 'Adjustment' })).toHaveCount(0);
  });

  test('date range From / To limits the list', async ({ page }) => {
    const s = await scenario();
    await page.goto(`/history/?item=${s.item.id}`);
    await expect(rows(page)).toHaveCount(5);

    await page.getByLabel('From', { exact: true }).fill('2020-03-01');
    await page.getByLabel('To', { exact: true }).fill('2020-03-31');
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText('old transfer');

    // the other end: after March 2020 everything else is shown
    await page.getByLabel('From', { exact: true }).fill('2020-04-01');
    await page.getByLabel('To', { exact: true }).fill('');
    await expect(rows(page)).toHaveCount(4);
    await expect(rows(page).filter({ hasText: 'old transfer' })).toHaveCount(0);
  });

  test('"Show voided" off hides voided movements', async ({ page }) => {
    const s = await scenario();
    await page.goto(`/history/?item=${s.item.id}`);
    await expect(rows(page)).toHaveCount(5);
    await page.getByRole('switch', { name: 'Show voided' }).click();
    await expect(rows(page)).toHaveCount(4);
    await expect(rows(page).filter({ hasText: 'sent by mistake' })).toHaveCount(0);
    await page.getByRole('switch', { name: 'Show voided' }).click();
    await expect(rows(page)).toHaveCount(5);
  });

  test('the item filter works by typing a code, and can be cleared', async ({ page }) => {
    const s = await scenario();
    await page.goto('/history/');
    await page.getByRole('combobox', { name: 'Item' }).fill(s.item.code);
    await page.getByRole('option').filter({ hasText: s.item.label }).click();
    await expect(rows(page)).toHaveCount(5);
    await page.getByRole('button', { name: 'Clear item filter' }).click();
    await expect(page.getByRole('combobox', { name: 'Item' })).toBeVisible();
    await expect.poll(() => rows(page).count()).toBeGreaterThan(5); // everything again (other movements exist)
  });
});

test.describe('History: void', () => {
  test('voiding a transfer restores the stock (screen and database)', async ({ page }) => {
    const shop = await createShop();
    const item = await createItem({ qty: 10 });
    const note = uniq('note');
    const movementId = await apiTransferOut(shop.id, [{ item, qty: 4 }], { note }); // 6 on hand
    expect((await dbItemById(item.id)).qty_on_hand).toBe(6);

    // reach the movement through History, like the user does
    await page.goto(`/history/?item=${item.id}`);
    await expect(page.getByRole('button', { name: 'Clear item filter' })).toBeVisible(); // the item filter is applied
    await rows(page).filter({ hasText: note }).click();
    await expect(page.getByRole('heading', { name: /Transfer out #/ })).toBeVisible();
    await page.getByRole('button', { name: 'Void movement' }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('4 pcs go back into the main stock');
    await dialog.getByLabel('Reason (optional)').fill('Entered twice');
    await dialogButton(page, 'Void movement').click();

    await expect(toast(page, /voided — stock reversed/)).toBeVisible();
    await expect(page.getByText('Voided', { exact: true }).first()).toBeVisible();
    await expect(page.getByText(/Entered twice/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Void movement' })).toHaveCount(0);

    const m = await dbMovement(movementId);
    expect(m.voided_at).not.toBeNull();
    expect(m.void_reason).toBe('Entered twice');
    expect((await dbItemById(item.id)).qty_on_hand).toBe(10);
    await expectConsistent(item.id);

    await page.goto(`/item/?id=${item.id}`);
    await expect(onHand(page)).toHaveText('10');
    // History keeps the voided movement
    await page.goto(`/history/?item=${item.id}`);
    await expect(rows(page).filter({ hasText: note })).toContainText('Voided');
  });

  test('voiding a stock-in takes the pieces out again', async ({ page }) => {
    const item = await createItem({ qty: 7 });
    const [line] = await dbLines(item.id);
    await page.goto(`/movement/?id=${line.movements.id}`);
    await page.getByRole('button', { name: 'Void movement' }).click();
    await expect(page.getByRole('alertdialog')).toContainText('7 pcs are taken out of the main stock again');
    await dialogButton(page, 'Void movement').click();
    await expect(toast(page, /voided/)).toBeVisible();
    expect((await dbItemById(item.id)).qty_on_hand).toBe(0);
    expect((await dbMovement(line.movements.id)).voided_at).not.toBeNull();
    await expectConsistent(item.id);
  });

  test('voiding a count reverses its difference', async ({ page }) => {
    const item = await createItem({ qty: 10 });
    const adj = await apiCount([{ item, counted: 6 }]); // -4 -> 6
    await page.goto(`/movement/?id=${adj}`);
    await expect(page.getByRole('heading', { name: /Adjustment #/ })).toBeVisible();
    await page.getByRole('button', { name: 'Void movement' }).click();
    await expect(page.getByRole('alertdialog')).toContainText('The quantity differences are reversed');
    await dialogButton(page, 'Void movement').click();
    await expect(toast(page, /voided/)).toBeVisible();
    expect((await dbItemById(item.id)).qty_on_hand).toBe(10);
    await expectConsistent(item.id);
  });

  test('cancelling the void dialog changes nothing', async ({ page }) => {
    const shop = await createShop();
    const item = await createItem({ qty: 10 });
    const id = await apiTransferOut(shop.id, [{ item, qty: 2 }]);
    await page.goto(`/movement/?id=${id}`);
    await page.getByRole('button', { name: 'Void movement' }).click();
    await dialogButton(page, 'Cancel').click();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    expect((await dbMovement(id)).voided_at).toBeNull();
    expect((await dbItemById(item.id)).qty_on_hand).toBe(8);
  });

  test('voiding twice is refused: the second void (from a stale screen) changes nothing', async ({ page }) => {
    const shop = await createShop();
    const item = await createItem({ qty: 10 });
    const id = await apiTransferOut(shop.id, [{ item, qty: 3 }]); // 7
    await page.goto(`/movement/?id=${id}`);
    await expect(page.getByRole('button', { name: 'Void movement' })).toBeVisible(); // screen loaded, not voided

    await apiVoid(id, 'first void from another device'); // 10
    expect((await dbItemById(item.id)).qty_on_hand).toBe(10);

    await page.getByRole('button', { name: 'Void movement' }).click();
    await dialogButton(page, 'Void movement').click();
    await expect(toast(page, 'This movement is already voided.')).toBeVisible();

    // restored once, not twice
    expect((await dbItemById(item.id)).qty_on_hand).toBe(10);
    const m = await dbMovement(id);
    expect(m.void_reason).toBe('first void from another device');
    await expectConsistent(item.id);

    // and the API itself refuses a second void
    await expect(apiVoid(id)).rejects.toThrow(/already voided/);
    expect((await dbItemById(item.id)).qty_on_hand).toBe(10);
  });

  test('a void that would make stock negative is refused and nothing changes', async ({ page }) => {
    const shop = await createShop();
    const item = await createItem({ qty: 10 }); // STOCK_IN +10
    await apiTransferOut(shop.id, [{ item, qty: 8 }]); // 2 left
    const [stockIn] = await dbLines(item.id);

    await page.goto(`/history/?item=${item.id}`);
    await expect(page.getByRole('button', { name: 'Clear item filter' })).toBeVisible();
    await expect(rows(page)).toHaveCount(2);
    await rows(page).filter({ hasText: 'Stock in' }).click();
    await expect(page.getByRole('heading', { name: /Stock in #/ })).toBeVisible();
    await page.getByRole('button', { name: 'Void movement' }).click();
    await dialogButton(page, 'Void movement').click();

    await expect(toast(page, /would go below zero/)).toBeVisible();
    await expect(toast(page, new RegExp(`${item.label}.*2 on hand`))).toBeVisible();
    await expect(page.getByRole('button', { name: 'Void movement' })).toBeVisible(); // still not voided

    expect((await dbMovement(stockIn.movements.id)).voided_at).toBeNull();
    expect((await dbItemById(item.id)).qty_on_hand).toBe(2);
    await expectConsistent(item.id);
  });

  test('a void that would make stock negative is refused for a count too (all-or-nothing)', async ({ page }) => {
    const shop = await createShop();
    const item = await createItem({ qty: 5 });
    const adj = await apiCount([{ item, counted: 9 }]); // +4 -> 9
    await apiTransferOut(shop.id, [{ item, qty: 8 }]); // 1 left; voiding the +4 would give -3
    await page.goto(`/movement/?id=${adj}`);
    await page.getByRole('button', { name: 'Void movement' }).click();
    await dialogButton(page, 'Void movement').click();
    await expect(toast(page, /would go below zero/)).toBeVisible();
    expect((await dbMovement(adj)).voided_at).toBeNull();
    expect((await dbItemById(item.id)).qty_on_hand).toBe(1);
    await expectConsistent(item.id);
  });
});
