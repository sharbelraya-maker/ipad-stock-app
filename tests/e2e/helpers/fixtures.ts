// `test` for screens that need a signed-in user: the demo user's session is put into local storage
// before the app loads, so no test has to type the password (the login spec uses plain Playwright `test`).
import { test as base, expect, type Locator, type Page } from '@playwright/test';
import { loginSession } from './db';

export const AUTH_STORAGE_KEY = 'stock-manager-auth';

export const test = base.extend<object, { sessionJson: string }>({
  sessionJson: [
    async ({}, use) => {
      await use(JSON.stringify(await loginSession()));
    },
    { scope: 'worker' },
  ],
  context: async ({ context, sessionJson }, use) => {
    await context.addInitScript(
      ([key, value]) => {
        try {
          if (localStorage.getItem(key) === null) localStorage.setItem(key, value);
        } catch {
          /* storage blocked: the test will show the login screen and fail loudly */
        }
      },
      [AUTH_STORAGE_KEY, sessionJson],
    );
    await use(context);
  },
});

export { expect };

// ---------------- Page helpers (labels and roles only) ----------------
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const int = new Intl.NumberFormat('en-US');
/** "$12.50", as the app shows money */
export const fmtMoney = (n: number) => usd.format(n);
/** "1,234", as the app shows counts */
export const fmtNum = (n: number) => int.format(n);

/** A toast with this text (success toasts are role=status, errors role=alert). */
export function toast(page: Page, text: string | RegExp): Locator {
  return page.getByRole('status').or(page.getByRole('alert')).filter({ hasText: text });
}

/** The big number under a label on the Stock list tiles ("Total pieces", "Items found", ...). */
export function stat(page: Page, label: string): Locator {
  return page.getByText(label, { exact: true }).locator('xpath=following-sibling::div[1]');
}

/** Stock list rows (one <li> per item). */
export const listRows = (page: Page) => page.getByRole('listitem');

/** The row of one item in a list of <li> rows. */
export const rowOf = (page: Page, label: string) => listRows(page).filter({ hasText: label });

/** Clicks the sidebar link, which also checks the navigation works. */
export async function goTo(page: Page, name: string) {
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true }).click();
}

/** Opens a custom dropdown (Select) by its label (When it has one) or its current text and chooses an option by its text. */
export async function choose(page: Page, trigger: string | RegExp, option: string | RegExp) {
  await page.getByRole('combobox', { name: trigger }).or(page.getByRole('combobox').filter({ hasText: trigger })).click();
  await page.getByRole('option', { name: option }).click();
}

/** A dropdown (Select) currently showing this text. */
export const selectShowing = (page: Page, text: string | RegExp) => page.getByRole('combobox').filter({ hasText: text });

/** Types in the "Add item" picker of Transfer / Receive / Adjust and taps the match. */
export async function addToList(page: Page, item: { code: string; label: string }, pickerLabel = 'Add item') {
  await page.getByRole('combobox', { name: pickerLabel }).fill(item.code);
  await page.getByRole('option').filter({ hasText: item.label }).click();
}

/** The quantity box of one line on Transfer / Receive. */
export const qtyBox = (page: Page, label: string) => page.getByRole('textbox', { name: `quantity for ${label}`, exact: true });

/** The buttons of the confirm dialog (Void, Import, Sign out ...). */
export const dialogButton = (page: Page, name: string) => page.getByRole('alertdialog').getByRole('button', { name, exact: true });
