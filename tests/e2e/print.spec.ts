// A4 transfer note: Print A4 after saving a transfer and on a transfer in History.
// window.print is replaced by a recorder (no real dialog in tests); the note is checked with print media.
import type { Page } from '@playwright/test';
import { apiReceiveBack, apiTransferOut, apiVoid, createItem, createShop, dbMovement, today } from './helpers/db';
import { addToList, choose, expect, fmtMoney, qtyBox, test } from './helpers/fixtures';

async function recordPrints(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as { __prints: string[] }).__prints = [];
    window.print = () => {
      (window as unknown as { __prints: string[] }).__prints.push(document.title);
      window.dispatchEvent(new Event('afterprint')); // a real print dialog fires this when it closes
    };
  });
}
const prints = (page: Page) => page.evaluate(() => (window as unknown as { __prints: string[] }).__prints);
const note = (page: Page) => page.getByTestId('delivery-note');

test.describe('A4 transfer note', () => {
  test('after saving a transfer: Print A4 prints only the note, with selling prices and totals', async ({ page }) => {
    await recordPrints(page);
    const shop = await createShop();
    const a = await createItem({ qty: 10, cost: 4, selling: 29.99, description: 'Linen shirt' });
    const b = await createItem({ qty: 10, cost: 2, selling: 0.1 });
    await page.goto('/transfer/');
    await addToList(page, a);
    await addToList(page, b);
    await qtyBox(page, a.label).fill('3');
    await qtyBox(page, b.label).fill('7');
    await choose(page, 'To shop', shop.name);
    await page.getByLabel('Note').fill('Box 1 of 2');
    await page.getByRole('button', { name: /^Review/ }).click();
    await page.getByRole('button', { name: 'Confirm transfer' }).click();
    await expect(page.getByRole('heading', { name: 'Transfer saved' })).toBeVisible();

    // On screen the note is hidden.
    await expect(note(page)).toBeHidden();
    await page.getByRole('button', { name: 'Print A4' }).click();
    await expect.poll(() => prints(page)).toHaveLength(1);
    const [title] = await prints(page);
    expect(title).toMatch(new RegExp(`^Transfer - \\d+ - ${shop.name} - ${today()}$`));
    expect(await page.title()).toBe('Stock Manager'); // restored after printing

    // Printed: only the note.
    await page.emulateMedia({ media: 'print' });
    await expect(note(page)).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0); // menus are not on paper
    await expect(page.getByRole('heading', { name: 'Transfer saved' })).toBeHidden();

    const number = title.split(' - ')[1];
    await expect(note(page)).toContainText(`No.${number}`);
    await expect(note(page)).toContainText('Main warehouse');
    await expect(note(page)).toContainText(shop.name);
    await expect(note(page)).toContainText('Box 1 of 2');
    const rowA = note(page).getByRole('row').filter({ hasText: a.code });
    await expect(rowA).toContainText('Linen shirt');
    await expect(rowA).toContainText(`3${fmtMoney(29.99)}${fmtMoney(89.97)}`);
    await expect(note(page).getByRole('row').filter({ hasText: b.code })).toContainText(`7${fmtMoney(0.1)}${fmtMoney(0.7)}`);
    await expect(note(page).getByTestId('note-pieces')).toHaveText('10');
    await expect(note(page).getByTestId('note-total')).toHaveText(fmtMoney(90.67));
    await expect(note(page)).not.toContainText(fmtMoney(4)); // cost price stays off the note
    await expect(note(page)).toContainText('Received by');
  });

  test('History: a transfer can be printed again; the note uses the prices saved with it', async ({ page }) => {
    await recordPrints(page);
    const shop = await createShop();
    const item = await createItem({ qty: 10, selling: 12.5 });
    const id = await apiTransferOut(shop.id, [{ item, qty: 2 }], { note: 'Reprint me' });
    const m = await dbMovement(id);
    await page.goto(`/movement/?id=${id}`);
    await expect(page.getByRole('heading', { name: `Transfer out #${m.number}` })).toBeVisible();
    await page.getByRole('button', { name: 'Print A4' }).click();
    await expect.poll(() => prints(page)).toEqual([`Transfer - ${m.number} - ${shop.name} - ${today()}`]);
    await page.emulateMedia({ media: 'print' });
    await expect(note(page).getByTestId('note-total')).toHaveText(fmtMoney(25));
    await expect(note(page)).toContainText('Reprint me');
  });

  test('no Print A4 on a receive back or on a voided transfer', async ({ page }) => {
    const shop = await createShop();
    const item = await createItem({ qty: 10 });
    const back = await apiReceiveBack(shop.id, [{ item, qty: 1 }]);
    await page.goto(`/movement/?id=${back}`);
    await expect(page.getByRole('heading', { name: /Received back #/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Void movement' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Print A4' })).toHaveCount(0);

    const out = await apiTransferOut(shop.id, [{ item, qty: 1 }]);
    await apiVoid(out);
    await page.goto(`/movement/?id=${out}`);
    await expect(page.getByText('Voided', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Print A4' })).toHaveCount(0);
    await expect(note(page)).toHaveCount(0);
  });

  test('pages without a note print as before (nothing is hidden)', async ({ page }) => {
    await page.goto('/history/');
    await page.emulateMedia({ media: 'print' });
    await expect(page.getByRole('heading', { name: 'History', level: 1 })).toBeVisible();
  });
});
