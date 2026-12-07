// Screen PIN: Transfer out, Receive back and Add item ask for it; the lock modes; the Settings card.
// PIN calls are answered in the browser (see helpers/pin.ts) so the shared demo user never gets a real PIN.
import { createItem, uniq } from './helpers/db';
import { addToList, expect, goTo, test, toast } from './helpers/fixtures';
import { enterPin, mockPin, pinPad } from './helpers/pin';

const SCREENS = [
  { path: '/transfer/', nav: 'Transfer out', heading: 'Transfer out' },
  { path: '/receive/', nav: 'Receive', heading: 'Receive back' },
  { path: '/add/', nav: 'Add item', heading: 'Add item' },
];

test.describe('Screen PIN', () => {
  // The app's service worker (sw.js) shares the demo server's origin; once it controls the
  // page, page.route no longer sees the PIN calls and they reach the real demo user.
  test.use({ serviceWorkers: 'block' });

  for (const s of SCREENS) {
    test(`${s.heading}: asks for the PIN, refuses a wrong one, opens with the right one`, async ({ page }) => {
      const m = await mockPin(page);
      await page.goto(s.path);
      await expect(pinPad(page)).toBeVisible();
      await expect(page.getByRole('heading', { name: s.heading, level: 1 })).toBeVisible(); // the pad names the screen
      await expect(page.getByRole('button', { name: 'Unlock' })).toBeDisabled(); // fewer than 4 digits

      await enterPin(page, '1111');
      await expect(page.getByRole('alert').filter({ hasText: 'Wrong PIN. 4 tries left' })).toBeVisible();
      await expect(pinPad(page)).toBeVisible();

      await enterPin(page, '2468');
      await expect(pinPad(page)).toBeHidden();
      await expect(page.getByRole('heading', { name: s.heading, level: 1 })).toBeVisible();
      expect(m.calls.filter(([f]) => f === 'verify_pin').map(([, b]) => b.p_pin)).toEqual(['1111', '2468']);
    });
  }

  test('a hardware keyboard works on the pad (digits, Backspace, Enter)', async ({ page }) => {
    await mockPin(page);
    await page.goto('/transfer/');
    await expect(pinPad(page)).toBeVisible();
    await page.keyboard.type('24689');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Enter');
    await expect(pinPad(page)).toBeHidden();
    await expect(page.getByRole('combobox', { name: 'Add item' })).toBeVisible();
  });

  test('"every time": leaving the screen and coming back asks again', async ({ page }) => {
    await mockPin(page, { mode: 'every_time' });
    await page.goto('/transfer/');
    await enterPin(page, '2468');
    await expect(pinPad(page)).toBeHidden();
    await goTo(page, 'Stock');
    await goTo(page, 'Transfer out');
    await expect(pinPad(page)).toBeVisible();
    await goTo(page, 'Receive');
    await expect(pinPad(page)).toBeVisible();
  });

  test('"idle": stays unlocked across the screens, locks after the idle time and keeps the entry', async ({ page }) => {
    await page.clock.install();
    await mockPin(page, { mode: 'idle', minutes: 5 });
    await page.goto('/add/');
    await enterPin(page, '2468');
    await goTo(page, 'Transfer out');
    await expect(page.getByRole('combobox', { name: 'Add item' })).toBeVisible();
    await expect(pinPad(page)).toBeHidden();
    await goTo(page, 'Add item');
    await expect(pinPad(page)).toBeHidden();
    const code = uniq('pin');
    await page.getByLabel('Code').fill(code);

    await page.clock.fastForward('04:00');
    await expect(pinPad(page)).toBeHidden(); // 4 minutes: still open
    await page.clock.fastForward('01:30');
    await expect(pinPad(page)).toBeVisible(); // 5.5 minutes without use: locked
    await enterPin(page, '2468');
    await expect(page.getByLabel('Code')).toHaveValue(code); // the typed entry is still there
  });

  test('a screen opened from an item (Transfer button) adds the item after the PIN', async ({ page }) => {
    await mockPin(page);
    const item = await createItem({ qty: 4 });
    await page.goto(`/transfer/?item=${item.id}`);
    await enterPin(page, '2468');
    await expect(page.getByText(item.label)).toBeVisible();
    await addToList(page, item); // tapping it again adds one more
    await expect(page.getByRole('textbox', { name: `quantity for ${item.label}`, exact: true })).toHaveValue('2');
  });

  test('Settings: set a PIN, choose "after time without use", then remove it', async ({ page }) => {
    const m = await mockPin(page, { pin: null });
    await page.goto('/settings/');
    const card = page.locator('section#pin');
    await expect(card.getByTestId('pin-status')).toHaveText(/No PIN/);

    await card.getByLabel('PIN', { exact: true }).fill('1357');
    await card.getByLabel('PIN again').fill('1358');
    await card.getByRole('button', { name: 'Set PIN' }).click();
    await expect(card.getByRole('alert')).toHaveText('The two new PINs are not the same.');
    await card.getByLabel('PIN again').fill('1357');
    await card.getByRole('button', { name: 'Set PIN' }).click();
    await expect(toast(page, 'PIN set')).toBeVisible();
    await expect(card.getByTestId('pin-status')).toHaveText(/PIN is on — asked every time/);
    expect(m.pin).toBe('1357');

    await card.getByRole('radio', { name: 'After time without use' }).click();
    await card.getByLabel('Minutes without use').selectOption('10');
    await card.getByRole('button', { name: 'Save when to ask' }).click();
    await expect(card.getByRole('alert')).toHaveText('Enter the current PIN first.');
    await card.getByLabel('Current PIN').fill('1357');
    await card.getByRole('button', { name: 'Save when to ask' }).click();
    await expect(card.getByTestId('pin-status')).toHaveText(/after 10 min without use/);
    expect([m.mode, m.minutes]).toEqual(['idle', 10]);

    await card.getByLabel('Current PIN').fill('1357');
    await card.getByRole('button', { name: 'Remove PIN' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remove PIN', exact: true }).click();
    await expect(card.getByTestId('pin-status')).toHaveText(/No PIN/);
    expect(m.pin).toBeNull();
  });
});
