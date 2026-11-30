// Login screen. Plain Playwright `test`: no stored session, so the real sign-in form is used.
import { test, expect } from '@playwright/test';
import { DEMO_EMAIL, DEMO_PASSWORD } from './helpers/db';
import { AUTH_STORAGE_KEY } from './helpers/fixtures';

test.describe('Login', () => {
  test('a signed-out visitor sees the sign-in form, not the app', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Stock Manager' })).toBeVisible();
    await expect(page.getByLabel('Email')).toBeVisible();
    await expect(page.getByLabel('Password')).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeDisabled(); // nothing typed yet
  });

  test('the right email and password open the app, and a reload keeps the user signed in', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('Email').fill(DEMO_EMAIL);
    await page.getByLabel('Password').fill(DEMO_PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();

    await expect(page.getByRole('heading', { name: 'Stock', exact: true })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Stock Manager' })).toHaveCount(0);

    await page.reload();
    await expect(page.getByRole('heading', { name: 'Stock', exact: true })).toBeVisible();
    await expect(page.getByLabel('Password')).toHaveCount(0);
  });

  test('a wrong password shows "Wrong email or password." and does not sign in', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('Email').fill(DEMO_EMAIL);
    await page.getByLabel('Password').fill('not-the-password');
    await page.getByRole('button', { name: 'Sign in' }).click();

    await expect(page.getByRole('alert').filter({ hasText: 'Wrong email or password.' })).toBeVisible();
    await expect(page.getByLabel('Password')).toBeVisible(); // still on the form
    await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
    const stored = await page.evaluate((k) => localStorage.getItem(k), AUTH_STORAGE_KEY);
    expect(stored, 'no session is stored after a failed sign-in').toBeNull();
  });

  test('a wrong email with the right password is refused too', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('Email').fill('someone-else@example.com');
    await page.getByLabel('Password').fill(DEMO_PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Wrong email or password.' })).toBeVisible();
  });

  test('signing out from Settings returns to the sign-in form', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('Email').fill(DEMO_EMAIL);
    await page.getByLabel('Password').fill(DEMO_PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();

    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page.getByLabel('Password')).toBeVisible();
  });
});
