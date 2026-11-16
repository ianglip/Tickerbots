/**
 * The page before the game: it is never blank. Until the game has loaded the page says that it is
 * loading, and with scripts switched off it says what the game needs.
 */
import { expect, test } from '@playwright/test';

test('the page says it is loading until the game takes its place', async ({ page }) => {
  // The game's script is held back, as a slow connection would hold it.
  let release: () => void = () => {};
  const held = new Promise<void>((done) => {
    release = done;
  });
  await page.route(/\/src\/main\.tsx/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/academy', { waitUntil: 'commit' });
  await expect(page.locator('#root')).toContainText('Loading the game.');
  // What to do when the wait is long is in the page too, to be shown after a while.
  await expect(page.locator('#root .boot-late')).toHaveText('If the game does not appear, reload the page.');
  await expect(page.getByText('it needs JavaScript')).toBeHidden();

  release();
  await expect(page.getByRole('heading', { level: 1, name: 'Academy' })).toBeVisible();
  await expect(page.getByText('Loading the game.')).toHaveCount(0);
  await expect(page.locator('.boot')).toHaveCount(0);
});

test.describe('with scripts switched off', () => {
  test.use({ javaScriptEnabled: false });

  test('the page says what the game needs, and does not say it is loading', async ({ page }) => {
    await page.goto('/');
    // The one paragraph a reader meets. (Found by its role: a search by text passes over a noscript.)
    const said = page.getByRole('paragraph');
    await expect(said).toHaveCount(1);
    await expect(said).toBeVisible();
    await expect(said).toHaveText(
      'Tickerbots is a game that runs in your browser, and it needs JavaScript. Switch JavaScript on for this site, then reload the page.',
    );
    await expect(said).toBeInViewport();
    await expect(page.getByText('Loading the game.')).toBeHidden();
    await expect(page.getByText('If the game does not appear, reload the page.')).toBeHidden();
  });
});
