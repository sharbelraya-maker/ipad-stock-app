// Transfer out: a shop is required, stock above what is on hand is blocked, stock drops after Confirm.
import type { Page } from '@playwright/test';
import { apiTransferOut, createItem, createShop, dbItemById, dbLines, dbMovement, dbMovementsOfShop, expectConsistent, uniq } from './helpers/db';
import { addToList, choose, expect, qtyBox, test, toast } from './helpers/fixtures';

async function openTransfer(page: Page) {
  await page.goto('/transfer/');
  await expect(page.getByRole('heading', { name: 'Transfer out', level: 1 })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Add item' })).toBeFocused();
}
const review = (page: Page) => page.getByRole('button', { name: /^Review/ });

test.describe('Transfer out', () => {
  test('transfer: stock drops after Confirm, on screen and in the database', async ({ page }) => {
    const shop = await createShop();
    const item = await createItem({ qty: 10, cost: 10, selling: 25 });
    await openTransfer(page);
    await addToList(page, item);
    await expect(page.getByText('10 on hand')).toBeVisible();
    await qtyBox(page, item.label).fill('3');
    await choose(page, 'To shop', shop.name);
    await page.getByLabel('Note').fill('Weekend order');
    await expect(page.getByText(/1 line\s*·\s*3 pcs/)).toBeVisible();

    await review(page).click();
    await expect(page.getByRole('heading', { name: 'Review: transfer out' })).toBeVisible();
    await expect(page.getByText(shop.name, { exact: true })).toBeVisible();
    // qty 3, before 10, after 7
    await expect(page.getByRole('listitem').filter({ hasText: item.label })).toHaveText(new RegExp(`${item.label}\\s*3\\s*10\\s*7`));

    await page.getByRole('button', { name: 'Confirm transfer' }).click();
    await expect(toast(page, 'Transfer saved')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Transfer saved' })).toBeVisible();
    await expect(page.getByText(new RegExp(`1 line\\s*·\\s*3 pcs\\s*·\\s*${shop.name}`))).toBeVisible();

    // database
    const db = await dbItemById(item.id);
    expect(db.qty_on_hand).toBe(7);
    const lines = await dbLines(item.id);
    expect(lines.map((l) => l.movements.type)).toEqual(['STOCK_IN', 'TRANSFER_OUT']);
    const out = lines[1];
    expect([out.quantity, out.qty_before, out.qty_after]).toEqual([3, 10, 7]);
    expect(out.movements.shop_id).toBe(shop.id);
    expect(out.movements.note).toBe('Weekend order');
    expect(Number(out.cost_price).toFixed(2)).toBe('10.00'); // price snapshot
    expect(Number(out.selling_price).toFixed(2)).toBe('25.00');
    expect(await dbMovementsOfShop(shop.id)).toHaveLength(1);
    await expectConsistent(item.id);

    // the item screen shows the new stock
    await page.getByRole('link', { name: 'View in history' }).click();
    await expect(page.getByRole('heading', { name: /Transfer out #/ })).toBeVisible();
    await page.goto(`/item/?id=${item.id}`);
    await expect(page.getByText('On hand', { exact: true }).locator('xpath=following-sibling::div[1]')).toHaveText('7');
  });

  test('a shop is required: Review is refused with "Pick a shop" and nothing is saved', async ({ page }) => {
    const item = await createItem({ qty: 5 });
    await openTransfer(page);
    await addToList(page, item);
    await qtyBox(page, item.label).fill('2');
    await review(page).click();

    await expect(toast(page, 'Pick a shop')).toBeVisible();
    await expect(page.getByRole('heading', { name: /^Review/ })).toHaveCount(0);
    expect((await dbItemById(item.id)).qty_on_hand).toBe(5);
    expect(await dbLines(item.id)).toHaveLength(1); // only the opening stock-in
  });

  test('more than on hand is refused on screen, Review is blocked and nothing changes', async ({ page }) => {
    const shop = await createShop();
    const item = await createItem({ qty: 2 });
    await openTransfer(page);
    await addToList(page, item);
    await choose(page, 'To shop', shop.name);
    await qtyBox(page, item.label).fill('5');

    await expect(page.getByText('Only 2 on hand')).toBeVisible();
    await review(page).click();
    await expect(toast(page, 'Only 2 on hand')).toBeVisible();
    await expect(page.getByRole('heading', { name: /^Review/ })).toHaveCount(0);

    expect((await dbItemById(item.id)).qty_on_hand).toBe(2);
    expect(await dbMovementsOfShop(shop.id)).toHaveLength(0);
    await expectConsistent(item.id);
  });

  test('stock that drops while the list is open is caught on the Review screen: Confirm is disabled and nothing is saved', async ({ page }) => {
    const shop = await createShop();
    const item = await createItem({ qty: 10 });
    await openTransfer(page);
    await addToList(page, item);
    await choose(page, 'To shop', shop.name);
    await qtyBox(page, item.label).fill('8');
    await expect(page.getByText('Only')).toHaveCount(0); // fine at the moment

    // somebody else sends 5 pieces out in the meantime: 10 -> 5
    await apiTransferOut((await createShop()).id, [{ item, qty: 5 }]);

    await review(page).click();
    await expect(page.getByRole('heading', { name: 'Review: transfer out' })).toBeVisible();
    await expect(page.getByText('Only 5 on hand')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm transfer' })).toBeDisabled();
    await expect(page.getByText('Stock changed since you started')).toBeVisible();

    expect((await dbItemById(item.id)).qty_on_hand).toBe(5);
    expect(await dbMovementsOfShop(shop.id)).toHaveLength(0);
    await expectConsistent(item.id);
  });

  test('transferring exactly what is on hand is allowed and leaves 0 (never negative)', async ({ page }) => {
    const shop = await createShop();
    const item = await createItem({ qty: 4 });
    await openTransfer(page);
    await addToList(page, item);
    await choose(page, 'To shop', shop.name);
    await qtyBox(page, item.label).fill('4');
    await review(page).click();
    await page.getByRole('button', { name: 'Confirm transfer' }).click();
    await expect(toast(page, 'Transfer saved')).toBeVisible();

    expect((await dbItemById(item.id)).qty_on_hand).toBe(0);
    await expectConsistent(item.id);
    await page.goto(`/item/?id=${item.id}`);
    await expect(page.getByText('On hand', { exact: true }).locator('xpath=following-sibling::div[1]')).toHaveText('0');
  });

  test('several items in one transfer are saved together, and the quantity stepper works', async ({ page }) => {
    const shop = await createShop();
    const tag = uniq();
    const a = await createItem({ code: `${tag}1`, qty: 6 });
    const b = await createItem({ code: `${tag}2`, qty: 9 });
    await openTransfer(page);
    await addToList(page, a);
    await addToList(page, b);
    await page.getByRole('button', { name: `Increase quantity for ${a.label}` }).click(); // 1 -> 2
    await page.getByRole('button', { name: `Increase quantity for ${a.label}` }).click(); // 3
    await page.getByRole('button', { name: `Decrease quantity for ${a.label}` }).click(); // 2
    await expect(qtyBox(page, a.label)).toHaveValue('2');
    await qtyBox(page, b.label).fill('9');
    await choose(page, 'To shop', shop.name);
    await review(page).click();
    await page.getByRole('button', { name: 'Confirm transfer' }).click();
    await expect(toast(page, 'Transfer saved')).toBeVisible();
    await expect(page.getByText(new RegExp(`2 lines\\s*·\\s*11 pcs`))).toBeVisible();

    expect((await dbItemById(a.id)).qty_on_hand).toBe(4);
    expect((await dbItemById(b.id)).qty_on_hand).toBe(0);
    const movements = await dbMovementsOfShop(shop.id);
    expect(movements).toHaveLength(1);
    expect(movements[0].line_count).toBe(2);
    expect(movements[0].total_qty).toBe(11);
    expect((await dbMovement(movements[0].id)).type).toBe('TRANSFER_OUT');
    await expectConsistent(a.id);
    await expectConsistent(b.id);
  });

  test('F-17: once the line is fixed, Review opens without the old "Only 20 on hand" error toast', async ({ page }) => {
    const shop = await createShop();
    const item = await createItem({ qty: 20 });
    await openTransfer(page);
    await addToList(page, item);
    await choose(page, 'To shop', shop.name);
    await qtyBox(page, item.label).fill('25');
    await review(page).click();
    await expect(toast(page, 'Only 20 on hand')).toBeVisible();
    await expect(page.getByRole('heading', { name: /^Review/ })).toHaveCount(0);

    await qtyBox(page, item.label).fill('5');
    await review(page).click();
    await expect(page.getByRole('heading', { name: 'Review: transfer out' })).toBeVisible();
    // qty 5, before 20, after 15
    await expect(page.getByRole('listitem').filter({ hasText: item.label })).toHaveText(new RegExp(`${item.label}\\s*5\\s*20\\s*15`));
    // Read once, without retrying: an error toast disappears by itself after 8 s, and a retrying
    // toHaveCount(0) (10 s) would wait for that and pass on the bug.
    expect(await toast(page, 'Only 20 on hand').count(), 'stale error toast on the Review screen').toBe(0);
    await expect(page.getByRole('button', { name: 'Confirm transfer' })).toBeEnabled();

    // nothing saved yet
    expect((await dbItemById(item.id)).qty_on_hand).toBe(20);
    expect(await dbMovementsOfShop(shop.id)).toHaveLength(0);
  });
});
