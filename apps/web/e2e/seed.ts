/** Saved games for the browser tests. */
import type { Page } from '@playwright/test';

/**
 * Write a saved game, then open the game on it.
 *
 * The game saves its own state a moment after it starts. A saved game written into a page that is
 * already running the game can lose that race and be written over, so it is written from an empty page
 * of the same site, before the game has run at all.
 */
export async function openWithSave(page: Page, saved: Record<string, unknown>): Promise<void> {
  await page.route('**/__empty', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Empty</title>' }),
  );
  await page.goto('/__empty');
  await page.evaluate(async (game) => {
    await new Promise<void>((done, fail) => {
      const open = indexedDB.open('keyval-store');
      open.onupgradeneeded = () => open.result.createObjectStore('keyval');
      open.onerror = () => fail(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction('keyval', 'readwrite');
        tx.objectStore('keyval').put(game, 'tickerbots/v1');
        tx.oncomplete = () => {
          open.result.close();
          done();
        };
        tx.onerror = () => fail(tx.error);
      };
    });
  }, saved);
  await page.unroute('**/__empty');
  await page.goto('/');
}
