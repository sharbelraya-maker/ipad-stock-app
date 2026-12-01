// T4: resilience. Offline (API requests aborted), unfinished entries that survive a reload, double taps on
// Confirm (rule 5: the same client_ref saves once) and lead L2 (add item: retry after a lost response).
// Every case asserts the movement count in the database. Delays use route promises, never fixed sleeps.
import type { Page, Route } from '@playwright/test';
import {
  apiTransferOut, createItem, createShop, dbItem, dbItemById, dbLines, dbMovementsOfShop, expectConsistent, uniq, labelOf,
  type TItem,
} from './helpers/db';
import { addToList, choose, expect, qtyBox, selectShowing, test, toast } from './helpers/fixtures';

// page.route() cannot intercept requests of a page controlled by the app's service worker (public/sw.js, which the demo
// server registers because it is same-origin), so these tests block it. The worker never touches database calls anyway.
test.use({ serviceWorkers: 'block' });

const API = /\/(rest|auth)\/v1\//;
const review = (page: Page) => page.getByRole('button', { name: /^Review/ });
// The red banner (AppShell) and the error toast are both role=alert, so they get their own locators.
const banner = (page: Page) => page.getByRole('alert').filter({ hasText: "Can't reach the database. Nothing new will be saved" });
const netToast = (page: Page) => page.getByRole('alert').filter({ hasText: 'Check the internet connection' });

/** A promise that the test opens later; route handlers wait on it to hold a request. */
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((r) => (open = r));
  return { opened, open };
}

const transferCount = async (shopId: string) => (await dbMovementsOfShop(shopId)).length;
const adjustmentCount = async (itemId: string) => (await dbLines(itemId)).filter((l) => l.movements.type === 'ADJUSTMENT').length;

async function openTransfer(page: Page) {
  await page.goto('/transfer/');
  await expect(page.getByRole('heading', { name: 'Transfer out', level: 1 })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Add item' })).toBeFocused();
}

/** Transfer screen with one line (qty 3 of 10) and a shop chosen; not yet reviewed. */
async function filledTransfer(page: Page, note = '') {
  const shop = await createShop();
  const item = await createItem({ qty: 10 });
  await openTransfer(page);
  await addToList(page, item);
  await qtyBox(page, item.label).fill('3');
  await choose(page, 'To shop', shop.name);
  if (note) await page.getByLabel('Note').fill(note);
  return { shop, item };
}

test.describe('Offline', () => {
  test('Review while offline: red banner, error toast, the entry stays; after reconnecting one Confirm saves once', async ({ page }) => {
    const { shop, item } = await filledTransfer(page, 'Weekend order');
    await page.route(API, (r) => r.abort());

    await review(page).click();
    await expect(banner(page)).toBeVisible();
    await expect(netToast(page)).toBeVisible();
    await expect(page.getByRole('heading', { name: /^Review/ })).toHaveCount(0);
    // the typed entry is still there
    await expect(qtyBox(page, item.label)).toHaveValue('3');
    await expect(selectShowing(page, shop.name)).toBeVisible();
    await expect(page.getByLabel('Note')).toHaveValue('Weekend order');
    expect(await transferCount(shop.id)).toBe(0);

    await page.unroute(API);
    await review(page).click();
    await expect(page.getByRole('heading', { name: 'Review: transfer out' })).toBeVisible();
    await expect(banner(page)).toBeHidden(); // a successful request clears the banner
    await page.getByRole('button', { name: 'Confirm transfer' }).click();
    await expect(toast(page, 'Transfer saved')).toBeVisible();

    expect(await transferCount(shop.id)).toBe(1);
    expect((await dbItemById(item.id)).qty_on_hand).toBe(7);
    await expectConsistent(item.id);
  });

  test('Confirm while offline: nothing is saved, the entry stays, and after reconnecting Confirm saves once', async ({ page }) => {
    const { shop, item } = await filledTransfer(page, 'Offline try');
    await review(page).click();
    await expect(page.getByRole('heading', { name: 'Review: transfer out' })).toBeVisible();

    await page.route(API, (r) => r.abort());
    await page.getByRole('button', { name: 'Confirm transfer' }).click();
    await expect(banner(page)).toBeVisible();
    await expect(netToast(page)).toBeVisible();
    // still on the review screen, Confirm is usable again, and nothing was saved
    await expect(page.getByRole('heading', { name: 'Review: transfer out' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm transfer' })).toBeEnabled();
    expect(await transferCount(shop.id)).toBe(0);
    expect((await dbItemById(item.id)).qty_on_hand).toBe(10);

    // back to edit: the typed entry is intact
    await page.getByRole('button', { name: 'Back to edit' }).click();
    await expect(qtyBox(page, item.label)).toHaveValue('3');
    await expect(page.getByLabel('Note')).toHaveValue('Offline try');
    await expect(selectShowing(page, shop.name)).toBeVisible();

    await page.unroute(API);
    await review(page).click();
    await page.getByRole('button', { name: 'Confirm transfer' }).click();
    await expect(toast(page, 'Transfer saved')).toBeVisible();
    await expect(banner(page)).toBeHidden();

    expect(await transferCount(shop.id)).toBe(1);
    expect((await dbItemById(item.id)).qty_on_hand).toBe(7);
    expect((await dbLines(item.id)).map((l) => l.movements.type)).toEqual(['STOCK_IN', 'TRANSFER_OUT']);
    await expectConsistent(item.id);
  });

  test('R5: the server saved but the answer was lost; pressing Confirm again does not save a second time', async ({ page }) => {
    const { shop, item } = await filledTransfer(page);
    await review(page).click();
    await expect(page.getByRole('heading', { name: 'Review: transfer out' })).toBeVisible();

    let lost = false;
    await page.route('**/rest/v1/rpc/create_movement', async (route: Route) => {
      if (!lost) {
        lost = true;
        await route.fetch(); // the server saves ...
        await route.abort(); // ... but the browser never gets the answer
      } else await route.continue();
    });
    await page.getByRole('button', { name: 'Confirm transfer' }).click();
    await expect(netToast(page)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Review: transfer out' })).toBeVisible();
    // the database already has the transfer
    expect(await transferCount(shop.id)).toBe(1);
    expect((await dbItemById(item.id)).qty_on_hand).toBe(7);

    await page.getByRole('button', { name: 'Confirm transfer' }).click();
    await expect(toast(page, 'Transfer saved')).toBeVisible();
    expect(await transferCount(shop.id), 'the retry returned the first movement').toBe(1);
    expect((await dbItemById(item.id)).qty_on_hand, 'stock was taken out once').toBe(7);
    expect((await dbLines(item.id)).map((l) => l.movements.type)).toEqual(['STOCK_IN', 'TRANSFER_OUT']);
    await expectConsistent(item.id);
  });
});

test.describe('Drafts survive a reload', () => {
  test('a half-filled transfer is restored (item, qty, shop, note); finishing it saves once; the draft is gone afterwards', async ({ page }) => {
    const { shop, item } = await filledTransfer(page, 'Half done');
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Transfer out', level: 1 })).toBeVisible();
    await expect(qtyBox(page, item.label)).toHaveValue('3');
    await expect(page.getByText('10 on hand')).toBeVisible();
    await expect(selectShowing(page, shop.name)).toBeVisible();
    await expect(page.getByLabel('Note')).toHaveValue('Half done');
    expect(await transferCount(shop.id), 'a draft is not a movement').toBe(0);

    await review(page).click();
    await page.getByRole('button', { name: 'Confirm transfer' }).click();
    await expect(toast(page, 'Transfer saved')).toBeVisible();
    expect(await transferCount(shop.id)).toBe(1);
    expect((await dbItemById(item.id)).qty_on_hand).toBe(7);
    await expectConsistent(item.id);

    // saved: the draft is cleared, a reload starts empty
    await page.goto('/transfer/');
    await expect(page.getByText('No items yet')).toBeVisible();
    await page.reload();
    await expect(page.getByText('No items yet')).toBeVisible();
    expect(await transferCount(shop.id)).toBe(1);
  });

  test('a half-filled receive back is restored; finishing it saves once', async ({ page }) => {
    const shop = await createShop();
    const item = await createItem({ qty: 10 });
    await apiTransferOut(shop.id, [{ item, qty: 6 }]); // 10 -> 4
    await page.goto('/receive/');
    await expect(page.getByRole('heading', { name: 'Receive back', level: 1 })).toBeVisible();
    await addToList(page, item);
    await qtyBox(page, item.label).fill('2');
    await choose(page, 'From shop', shop.name);
    await page.getByLabel('Note').fill('Unsold');

    await page.reload();
    await expect(page.getByRole('heading', { name: 'Receive back', level: 1 })).toBeVisible();
    await expect(qtyBox(page, item.label)).toHaveValue('2');
    await expect(page.getByText('4 on hand')).toBeVisible();
    await expect(selectShowing(page, shop.name)).toBeVisible();
    await expect(page.getByLabel('Note')).toHaveValue('Unsold');
    expect(await transferCount(shop.id), 'only the earlier transfer out exists').toBe(1);

    await review(page).click();
    await page.getByRole('button', { name: 'Confirm receive' }).click();
    await expect(toast(page, 'Receive saved')).toBeVisible();
    expect(await transferCount(shop.id)).toBe(2);
    expect((await dbLines(item.id)).map((l) => l.movements.type)).toEqual(['STOCK_IN', 'TRANSFER_OUT', 'RECEIVE_BACK']);
    expect((await dbItemById(item.id)).qty_on_hand).toBe(6);
    await expectConsistent(item.id);
  });

  test('a half-filled count is restored (item, counted quantity, reason); finishing it saves once', async ({ page }) => {
    const item = await createItem({ qty: 10 });
    await page.goto('/adjust/');
    await expect(page.getByRole('radio', { name: 'Count (quantity)' })).toBeChecked();
    await addToList(page, item);
    const counted = page.getByRole('textbox', { name: `Counted quantity for ${item.label}`, exact: true });
    await counted.fill('6');
    await page.getByLabel('Reason').fill('Shelf count');

    await page.reload();
    await expect(page.getByRole('radio', { name: 'Count (quantity)' })).toBeChecked();
    await expect(counted).toHaveValue('6');
    await expect(page.getByRole('listitem').filter({ hasText: item.label })).toContainText('-4');
    await expect(page.getByLabel('Reason')).toHaveValue('Shelf count');
    expect(await adjustmentCount(item.id), 'a draft is not a movement').toBe(0);

    await review(page).click();
    await page.getByRole('button', { name: 'Apply adjustment' }).click();
    await expect(toast(page, 'Adjustment saved')).toBeVisible();
    expect(await adjustmentCount(item.id)).toBe(1);
    const adj = (await dbLines(item.id)).find((l) => l.movements.type === 'ADJUSTMENT')!;
    expect([adj.quantity, adj.counted_qty, adj.qty_before, adj.qty_after]).toEqual([-4, 6, 10, 6]);
    expect((await dbItemById(item.id)).qty_on_hand).toBe(6);
    await expectConsistent(item.id);
  });
});

test.describe('Double tap (rule 5)', () => {
  test('a double tap on Confirm transfer saves once: one movement, stock taken out once', async ({ page }) => {
    const { shop, item } = await filledTransfer(page);
    await review(page).click();
    await expect(page.getByRole('heading', { name: 'Review: transfer out' })).toBeVisible();

    const g = gate();
    await page.route('**/rest/v1/rpc/create_movement', async (route) => {
      await g.opened; // hold the request so the second tap lands while the first is in flight
      await route.continue();
    });
    await page.getByRole('button', { name: 'Confirm transfer' }).dblclick();
    g.open();
    await expect(toast(page, 'Transfer saved')).toBeVisible();

    expect(await transferCount(shop.id)).toBe(1);
    expect((await dbItemById(item.id)).qty_on_hand).toBe(7);
    expect((await dbLines(item.id)).map((l) => l.movements.type)).toEqual(['STOCK_IN', 'TRANSFER_OUT']);
    await expectConsistent(item.id);
  });

  test('a double tap on Apply adjustment saves once', async ({ page }) => {
    const item = await createItem({ qty: 10 });
    await page.goto('/adjust/');
    await addToList(page, item);
    await page.getByRole('textbox', { name: `Counted quantity for ${item.label}`, exact: true }).fill('8');
    await page.getByLabel('Reason').fill('Double tap');
    await review(page).click();
    await expect(page.getByRole('heading', { name: 'Review: adjust' })).toBeVisible();

    const g = gate();
    await page.route('**/rest/v1/rpc/create_movement', async (route) => {
      await g.opened;
      await route.continue();
    });
    await page.getByRole('button', { name: 'Apply adjustment' }).dblclick();
    g.open();
    await expect(toast(page, 'Adjustment saved')).toBeVisible();

    expect(await adjustmentCount(item.id)).toBe(1);
    expect((await dbItemById(item.id)).qty_on_hand).toBe(8);
    await expectConsistent(item.id);
  });

  test('Enter pressed twice while a delivery is being saved (Add item) saves once', async ({ page }) => {
    const code = uniq();
    await page.goto('/add/');
    await expect(page.getByLabel('Code', { exact: true })).toBeFocused();
    await page.getByLabel('Code', { exact: true }).fill(code);
    await page.getByLabel('Color', { exact: true }).fill('black');
    await page.getByLabel('Cost price ($)', { exact: true }).fill('4');
    await page.getByLabel('Selling price ($)', { exact: true }).fill('9');
    const qty = page.getByLabel('Quantity received', { exact: true });
    await qty.fill('5');
    await expect(page.getByText(`New item: ${labelOf(code, 'black')}`)).toBeVisible();

    const g = gate();
    let calls = 0;
    await page.route('**/rest/v1/rpc/receive_from_supplier', async (route) => {
      calls++;
      await g.opened;
      await route.continue();
    });
    await qty.press('Enter');
    await qty.press('Enter');
    g.open();
    await expect(toast(page, /pcs/).first()).toBeVisible();
    await expect(page.getByLabel('Code', { exact: true })).toHaveValue(code); // form reset (Save & add another keeps the code)
    expect(calls, 'at least one request went out').toBeGreaterThanOrEqual(1);

    const item = await dbItem(code, 'black');
    expect(item!.qty_on_hand, 'stock in once').toBe(5);
    const lines = await dbLines(item!.id);
    expect(lines, 'one movement').toHaveLength(1);
    expect([lines[0].quantity, lines[0].qty_before, lines[0].qty_after]).toEqual([5, 0, 5]);
    await expectConsistent(item!.id);
  });
});

test.describe('L2: Add item, retry after a lost response (F-02)', () => {
  /** First save: the server saves, the browser gets no answer. Then the qty is changed 4 -> 9 and Save is pressed again. */
  async function lostThenRetry(page: Page) {
    const code = uniq();
    const label = labelOf(code, 'black');
    let first = true;
    await page.route('**/rest/v1/rpc/receive_from_supplier', async (route) => {
      if (first) {
        first = false;
        await route.fetch();
        await route.abort();
      } else await route.continue();
    });
    await page.goto('/add/');
    const code$ = page.getByLabel('Code', { exact: true });
    await expect(code$).toBeFocused();
    await code$.fill(code);
    await page.getByLabel('Color', { exact: true }).fill('black');
    await page.getByLabel('Cost price ($)', { exact: true }).fill('5');
    await page.getByLabel('Selling price ($)', { exact: true }).fill('10');
    const qty = page.getByLabel('Quantity received', { exact: true });
    await qty.fill('4');
    await expect(page.getByText(`New item: ${label}`)).toBeVisible(); // lookup finished: not an existing item
    const save = page.getByRole('button', { name: 'Save', exact: true });

    await save.click();
    await expect(netToast(page)).toBeVisible();
    await expect(qty).toHaveValue('4'); // the entry stays
    const item = await dbItem(code, 'black');
    expect(item?.qty_on_hand, 'the server did save the first try').toBe(4);

    await qty.fill('9'); // the user thinks the first save failed and corrects the quantity
    await save.click();
    await expect(page.getByRole('status').filter({ hasText: /pcs/ })).toBeVisible();
    return { code, label, itemId: item!.id };
  }

  test('L2 current behaviour: the retry shows the NEW quantity (9) in the toast and the "Saved just now" list while the database holds 4', async ({ page }) => {
    const { label, itemId } = await lostThenRetry(page);
    // What the user is told
    await expect(page.getByRole('status').filter({ hasText: /pcs/ })).toContainText(`Added 9 pcs to ${label} (now 9)`);
    await expect(page.getByRole('link', { name: new RegExp(`${label}.*\\+9.*now 9`) })).toBeVisible();
    // What is true
    expect((await dbItemById(itemId)).qty_on_hand).toBe(4);
    const lines = await dbLines(itemId);
    expect(lines, 'the retry saved nothing (rule 5)').toHaveLength(1);
    expect([lines[0].quantity, lines[0].qty_before, lines[0].qty_after]).toEqual([4, 0, 4]);
    await expectConsistent(itemId);
    await page.goto(`/item/?id=${itemId}`);
    await expect(page.getByText('On hand', { exact: true }).locator('xpath=following-sibling::div[1]')).toHaveText('4');
  });

  // F-02 / L2: expected behaviour is that what the screen reports matches what was saved (4), or that the owner is told
  // the first save already went through. Marked as a known failure until the app is fixed.
  test('L2: after a retry the screen shows the stock that was really saved', async ({ page }) => {
    test.fail(true, 'F-02 (L2): the repeated reply says qty_after = qty_before + the new qty, so the toast and the list show 9 while 4 is in stock');
    const { label, itemId } = await lostThenRetry(page);
    expect((await dbItemById(itemId)).qty_on_hand, 'database').toBe(4);
    expect(await dbLines(itemId), 'movement count').toHaveLength(1);
    await expect(page.getByRole('status').filter({ hasText: /pcs/ })).not.toContainText('9 pcs');
    await expect(page.getByRole('link', { name: new RegExp(`${label}.*now 4`) })).toBeVisible();
  });
});

test.describe('Add item: the stock lookup does not eat typed values', () => {
  // T3 saw the quantity box empty right after fill('12'). Here the lookup response is held while the user keeps typing,
  // then released: nothing typed may be lost.
  async function heldLookup(page: Page, code: string) {
    const g = gate();
    let seen!: () => void;
    const lookupInFlight = new Promise<void>((r) => (seen = r));
    await page.route(
      (u) => u.pathname === '/rest/v1/items' && (u.searchParams.get('code') ?? '').includes(code),
      async (route) => {
        seen();
        await g.opened;
        await route.continue();
      },
    );
    return { release: g.open, lookupInFlight };
  }

  test('new item: quantity, note and prices typed while the lookup is pending are kept when it answers', async ({ page }) => {
    const code = uniq();
    await page.goto('/add/');
    const held = await heldLookup(page, code);
    await expect(page.getByLabel('Code', { exact: true })).toBeFocused();
    await page.getByLabel('Code', { exact: true }).fill(code);
    await page.getByLabel('Color', { exact: true }).fill('black');
    await held.lookupInFlight;
    await page.getByLabel('Quantity received', { exact: true }).fill('12');
    await page.getByLabel('Cost price ($)', { exact: true }).fill('3.5');
    await page.getByLabel(/^Supplier/).fill('Invoice 1');
    held.release();
    await expect(page.getByText(`New item: ${labelOf(code, 'black')}`)).toBeVisible();
    await expect(page.getByLabel('Quantity received', { exact: true })).toHaveValue('12');
    await expect(page.getByLabel('Cost price ($)', { exact: true })).toHaveValue('3.5');
    await expect(page.getByLabel(/^Supplier/)).toHaveValue('Invoice 1');

    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(toast(page, `New item ${labelOf(code, 'black')}: 12 pcs in stock`)).toBeVisible();
    const item = await dbItem(code, 'black');
    expect(item!.qty_on_hand).toBe(12);
    expect(await dbLines(item!.id)).toHaveLength(1);
  });

  test('existing item: the lookup fills untouched prices and description but keeps the typed quantity and typed cost', async ({ page }) => {
    const item: TItem = await createItem({ qty: 5, cost: 10, selling: 25, description: 'Old description' });
    await page.goto('/add/');
    const held = await heldLookup(page, item.code);
    await expect(page.getByLabel('Code', { exact: true })).toBeFocused();
    await page.getByLabel('Code', { exact: true }).fill(item.code);
    await page.getByLabel('Color', { exact: true }).fill(item.color);
    await held.lookupInFlight;
    await page.getByLabel('Quantity received', { exact: true }).fill('12');
    await page.getByLabel('Cost price ($)', { exact: true }).fill('99');
    held.release();

    await expect(page.getByText(/In stock now\s*5\s*→ after saving\s*17/)).toBeVisible();
    await expect(page.getByLabel('Quantity received', { exact: true })).toHaveValue('12');
    await expect(page.getByLabel('Cost price ($)', { exact: true })).toHaveValue('99'); // typed by hand, not overwritten
    await expect(page.getByLabel('Selling price ($)', { exact: true })).toHaveValue('25.00'); // untouched: prefilled
    await expect(page.getByLabel(/^Description/)).toHaveValue('Old description');

    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(toast(page, 'now 17')).toBeVisible();
    expect((await dbItemById(item.id)).qty_on_hand).toBe(17);
    expect(await dbLines(item.id)).toHaveLength(2);
    await expectConsistent(item.id);
  });
});
