// Receive back (items returning from a shop): stock rises after Confirm.
import type { Page } from '@playwright/test';
import { apiTransferOut, createItem, createShop, dbItemById, dbLines, dbMovementsOfShop, expectConsistent } from './helpers/db';
import { addToList, choose, expect, qtyBox, test, toast } from './helpers/fixtures';

async function openReceive(page: Page) {
  await page.goto('/receive/');
  await expect(page.getByRole('heading', { name: 'Receive back', level: 1 })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Add item' })).toBeFocused();
}
const review = (page: Page) => page.getByRole('button', { name: /^Review/ });

test.describe('Receive back', () => {
  test('stock rises after Confirm, on screen and in the database', async ({ page }) => {
    const shop = await createShop();
    const item = await createItem({ qty: 10, cost: 8, selling: 20 });
    await apiTransferOut(shop.id, [{ item, qty: 6 }]); // 10 -> 4, now some come back
    await openReceive(page);
    await addToList(page, item);
    await expect(page.getByText('4 on hand')).toBeVisible();
    await qtyBox(page, item.label).fill('3');
    await choose(page, 'From shop', shop.name);
    await review(page).click();

    await expect(page.getByRole('heading', { name: 'Review: receive back' })).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: item.label })).toHaveText(new RegExp(`${item.label}\\s*3\\s*4\\s*7`));
    await page.getByRole('button', { name: 'Confirm receive' }).click();
    await expect(toast(page, 'Receive saved')).toBeVisible();
    await expect(page.getByText(new RegExp(`1 line\\s*·\\s*3 pcs\\s*·\\s*${shop.name}`))).toBeVisible();

    const db = await dbItemById(item.id);
    expect(db.qty_on_hand).toBe(7);
    const lines = await dbLines(item.id);
    expect(lines.map((l) => l.movements.type)).toEqual(['STOCK_IN', 'TRANSFER_OUT', 'RECEIVE_BACK']);
    const back = lines[2];
    expect([back.quantity, back.qty_before, back.qty_after]).toEqual([3, 4, 7]);
    expect(back.movements.shop_id).toBe(shop.id);
    expect(Number(back.cost_price).toFixed(2)).toBe('8.00');
    expect(await dbMovementsOfShop(shop.id)).toHaveLength(2); // the transfer out and this receive
    await expectConsistent(item.id);

    await page.goto(`/item/?id=${item.id}`);
    await expect(page.getByText('On hand', { exact: true }).locator('xpath=following-sibling::div[1]')).toHaveText('7');
  });

  test('a shop is required: Review is refused with "Pick a shop" and nothing is saved', async ({ page }) => {
    const item = await createItem({ qty: 3 });
    await openReceive(page);
    await addToList(page, item);
    await qtyBox(page, item.label).fill('2');
    await review(page).click();
    await expect(toast(page, 'Pick a shop')).toBeVisible();
    await expect(page.getByRole('heading', { name: /^Review/ })).toHaveCount(0);
    expect((await dbItemById(item.id)).qty_on_hand).toBe(3);
    expect(await dbLines(item.id)).toHaveLength(1);
  });

  test('a quantity of 0 is refused', async ({ page }) => {
    const shop = await createShop();
    const item = await createItem({ qty: 3 });
    await openReceive(page);
    await addToList(page, item);
    await choose(page, 'From shop', shop.name);
    await qtyBox(page, item.label).fill('0');
    await review(page).click();
    await expect(toast(page, 'Enter a quantity')).toBeVisible();
    expect((await dbItemById(item.id)).qty_on_hand).toBe(3);
    expect(await dbMovementsOfShop(shop.id)).toHaveLength(0);
  });
});
