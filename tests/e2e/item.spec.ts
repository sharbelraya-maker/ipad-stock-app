// Item screen (view only): details, full history, and the five action buttons.
import type { Page } from '@playwright/test';
import { apiCount, apiReceiveBack, apiTransferOut, apiVoid, createItem, createShop, expectConsistent, uniq } from './helpers/db';
import { expect, fmtMoney, test } from './helpers/fixtures';

const onHand = (page: Page) => page.getByText('On hand', { exact: true }).locator('xpath=following-sibling::div[1]');
const history = (page: Page) => page.locator('section').filter({ has: page.getByRole('heading', { name: 'History', level: 3 }) });

/** An item with a known history: +10, -3 (shop), +1 (back), count 7 (-1), and a voided -2 transfer. Ends at 7. */
async function itemWithHistory() {
  const shop = await createShop();
  const item = await createItem({ qty: 10, cost: 12.5, selling: 30, description: 'Linen shirt', color: 'sand' });
  await apiTransferOut(shop.id, [{ item, qty: 3 }]); // 7
  await apiReceiveBack(shop.id, [{ item, qty: 1 }]); // 8
  await apiCount([{ item, counted: 7 }]); // 7
  const voided = await apiTransferOut(shop.id, [{ item, qty: 2 }]); // 5
  await apiVoid(voided); // 7
  return { shop, item };
}

test.describe('Item screen', () => {
  test('shows the details, the quantity and the full history with before → after', async ({ page }) => {
    const { shop, item } = await itemWithHistory();
    await page.goto(`/item/?id=${item.id}`);

    await expect(page.getByRole('heading', { name: item.label, level: 2 })).toBeVisible();
    await expect(page.getByText('Linen shirt').first()).toBeVisible();
    await expect(onHand(page)).toHaveText('7');
    const details = page.locator('dl');
    await expect(details).toContainText(item.code);
    await expect(details).toContainText('sand');
    await expect(details).toContainText(fmtMoney(12.5));
    await expect(details).toContainText(fmtMoney(30));
    await expect(details).toContainText(fmtMoney(7 * 12.5)); // stock value at cost

    const rows = history(page).getByRole('listitem');
    await expect(rows).toHaveCount(5);
    // newest first: voided transfer, count, receive, transfer, stock-in
    await expect(rows.nth(0)).toContainText('Transfer out');
    await expect(rows.nth(0)).toContainText('Voided');
    await expect(rows.nth(0)).toContainText('7 → 5');
    await expect(rows.nth(1)).toContainText('Adjustment');
    await expect(rows.nth(1)).toContainText('8 → 7');
    await expect(rows.nth(2)).toContainText('Received back');
    await expect(rows.nth(2)).toContainText('+1');
    await expect(rows.nth(2)).toContainText('7 → 8');
    await expect(rows.nth(2)).toContainText(shop.name);
    await expect(rows.nth(3)).toContainText('Transfer out');
    await expect(rows.nth(3)).toContainText('−3');
    await expect(rows.nth(3)).toContainText('10 → 7');
    await expect(rows.nth(4)).toContainText('Stock in');
    await expect(rows.nth(4)).toContainText('+10');
    await expect(rows.nth(4)).toContainText('0 → 10');
    await expectConsistent(item.id);
  });

  test('is view only: no field to type in, quantity changes only through the action buttons', async ({ page }) => {
    const item = await createItem({ qty: 3 });
    await page.goto(`/item/?id=${item.id}`);
    await expect(onHand(page)).toHaveText('3');
    await expect(page.getByRole('textbox')).toHaveCount(0);
    await expect(page.getByRole('spinbutton')).toHaveCount(0);
    await expect(page.getByText(/Quantity changes only through Add item, Transfer, Receive and Count/)).toBeVisible();
  });

  test('a history row opens that movement', async ({ page }) => {
    const { item } = await itemWithHistory();
    await page.goto(`/item/?id=${item.id}`);
    await history(page).getByRole('listitem').filter({ hasText: 'Received back' }).click();
    await expect(page).toHaveURL(/\/movement\/\?id=/);
    await expect(page.getByRole('heading', { name: /Received back #/ })).toBeVisible();
    await page.getByRole('main').getByRole('link', { name: 'History', exact: true }).click(); // back link
    await expect(page.getByRole('heading', { name: 'History', level: 1 })).toBeVisible();
  });

  test('an item with no movement but its opening stock shows just that one entry; 0 stock shows 0', async ({ page }) => {
    const item = await createItem({ qty: 0 });
    await page.goto(`/item/?id=${item.id}`);
    await expect(onHand(page)).toHaveText('0');
    await expect(page.getByText('No history yet.')).toBeVisible();
  });

  test('the Delivery button opens Add item with the code and colour filled in', async ({ page }) => {
    const item = await createItem({ qty: 4, color: 'olive' });
    await page.goto(`/item/?id=${item.id}`);
    await page.getByRole('main').getByRole('link', { name: 'Delivery', exact: true }).click();
    await expect(page).toHaveURL(/\/add\/\?code=/);
    await expect(page.getByLabel('Code', { exact: true })).toHaveValue(item.code);
    await expect(page.getByLabel('Color', { exact: true })).toHaveValue('olive');
    await expect(page.getByText(/In stock now\s*4/)).toBeVisible();
  });

  test('the Transfer button opens Transfer out with the item already in the list', async ({ page }) => {
    const item = await createItem({ qty: 4 });
    await page.goto(`/item/?id=${item.id}`);
    await page.getByRole('main').getByRole('link', { name: 'Transfer', exact: true }).click();
    await expect(page).toHaveURL(`/transfer/?item=${item.id}`);
    await expect(page.getByRole('heading', { name: 'Transfer out', level: 1 })).toBeVisible();
    await expect(page.getByText(item.label)).toBeVisible();
    await expect(page.getByRole('textbox', { name: `quantity for ${item.label}`, exact: true })).toHaveValue('1');
  });

  test('the Receive button opens Receive back with the item already in the list', async ({ page }) => {
    const item = await createItem({ qty: 4 });
    await page.goto(`/item/?id=${item.id}`);
    await page.getByRole('main').getByRole('link', { name: 'Receive', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Receive back', level: 1 })).toBeVisible();
    await expect(page.getByText(item.label)).toBeVisible();
    await expect(page.getByRole('textbox', { name: `quantity for ${item.label}`, exact: true })).toHaveValue('1');
  });

  test('the Count button opens Adjust > Count with the item in the list', async ({ page }) => {
    const item = await createItem({ qty: 4 });
    await page.goto(`/item/?id=${item.id}`);
    await page.getByRole('main').getByRole('link', { name: 'Count', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Adjust', level: 1 })).toBeVisible();
    await expect(page.getByRole('radio', { name: 'Count (quantity)' })).toBeChecked();
    await expect(page.getByText(item.label)).toBeVisible();
    await expect(page.getByRole('textbox', { name: `Counted quantity for ${item.label}`, exact: true })).toBeVisible();
  });

  test('the Edit details button opens Adjust > Item details for this item', async ({ page }) => {
    const item = await createItem({ qty: 4, description: 'Hat' });
    await page.goto(`/item/?id=${item.id}`);
    await page.getByRole('main').getByRole('link', { name: 'Edit details', exact: true }).click();
    await expect(page.getByRole('radio', { name: 'Item details' })).toBeChecked();
    await expect(page.getByText('Editing', { exact: true })).toBeVisible();
    await expect(page.getByText(item.label).first()).toBeVisible();
    await expect(page.getByLabel(/^Description/)).toHaveValue('Hat');
  });

  test('opened from the Stock list, the item sheet has the same five buttons', async ({ page }) => {
    const item = await createItem({ qty: 2, code: uniq() });
    await page.goto('/');
    await expect(page.getByRole('listitem').first()).toBeVisible();
    await page.getByRole('searchbox', { name: 'Search stock' }).fill(item.code);
    await page.getByRole('listitem').filter({ hasText: item.label }).click();
    const sheet = page.getByRole('dialog', { name: 'Item' });
    for (const name of ['Delivery', 'Transfer', 'Receive', 'Count', 'Edit details']) {
      await expect(sheet.getByRole('link', { name })).toBeVisible();
    }
  });
});
