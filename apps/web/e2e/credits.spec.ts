/**
 * The credits: Options lists what the game is built with that others made, each with its licence's
 * name, and links to the full notices, a plain file of the site (scripts/licences.ts writes it).
 */
import { expect, test } from '@playwright/test';
import { CODE, FONTS, NOTICES, ORGAN } from '../src/ui/credits.ts';

test.beforeEach(async ({ context }) => {
  // Nothing here needs the game server or the competitive service.
  await context.route('**/api/**', (route) => route.abort());
});

test('Options lists what the game is built with, and links to the full licence notices', async ({
  page,
  request,
}) => {
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main menu' })
    .getByRole('button', { name: /^Options/ })
    .click();
  const options = page.getByRole('dialog', { name: 'Options' });
  await expect(options).toBeVisible();

  // Credits is the last group, shut until it is asked for.
  await expect(options.locator('.opt-group h3').last()).toHaveText('Credits');
  await expect(options.locator('.credits')).toHaveCount(0);
  const show = options.getByRole('button', { name: 'Show credits' });
  await expect(show).toHaveAttribute('aria-expanded', 'false');
  await show.click();
  const credits = options.locator('.credits');
  await expect(credits).toBeVisible();

  // Every font and every package of code, with its makers and its licence's name.
  const rows = credits.getByRole('listitem');
  await expect(rows).toHaveCount(FONTS.length + CODE.length + 1);
  for (const c of [...FONTS, ...CODE]) {
    const row = rows.filter({ has: page.getByText(c.name, { exact: true }) });
    await expect(row, c.name).toHaveCount(1);
    await expect(row, c.name).toContainText(c.by);
    await expect(row.locator('.credits-licence'), c.name).toHaveText(c.licence);
  }
  // The organ's samples, the narrator, and what the markets are.
  const organ = rows.filter({ hasText: ORGAN.name });
  await expect(organ).toContainText('Karoryfer Samples');
  await expect(organ.locator('.credits-licence')).toHaveText('CC0 1.0');
  await expect(credits).toContainText('An AI-generated voice, made with Inworld’s text-to-speech.');
  await expect(credits).toContainText(
    'Practice markets are made up, and the game never places a real order.',
  );
  // No sentence ends on two full stops.
  await expect(credits).not.toContainText('..');

  // The full notices are a file of the site: every licence's text is in it.
  const link = credits.getByRole('link', { name: 'Read the full licence notices' });
  await expect(link).toHaveAttribute('href', NOTICES);
  const res = await request.get(NOTICES);
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toContain('text/plain');
  const text = await res.text();
  for (const c of [...FONTS, ...CODE]) expect(text, c.name).toContain(c.name);
  expect(text).toContain('SIL OPEN FONT LICENSE Version 1.1');
  expect(text).toContain('MIT License');
  expect(text).toContain('Apache License');
  expect(text).toContain('Permission to use, copy, modify, and/or distribute this software');

  // The list is put away again, and the menu's own way out still works.
  await options.getByRole('button', { name: 'Hide credits' }).click();
  await expect(options.locator('.credits')).toHaveCount(0);
  await options.getByRole('button', { name: 'Done' }).click();
  await expect(options).toHaveCount(0);
});
