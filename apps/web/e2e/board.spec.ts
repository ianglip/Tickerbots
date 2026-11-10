import { expect, type Locator, type Page, test } from '@playwright/test';

/** Put the first lesson down and open Level 1's workshop. */
async function workshop(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Leave lesson' }).click();
  await page.getByRole('button', { name: 'Workshop', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Level 1: Ring the Bell' })).toBeVisible();
}

/** Where something sits once it has stopped moving (a landed ticket is selected and scrolled to). */
async function settled(from: Locator) {
  let was = '';
  for (;;) {
    const b = (await from.boundingBox())!;
    const now = JSON.stringify(b);
    if (now === was) return b;
    was = now;
    await from.page().waitForTimeout(250);
  }
}

/** Carry something across the board with the mouse, the way a hand would. */
async function carry(page: Page, from: Locator, to: () => Promise<{ x: number; y: number }>): Promise<void> {
  const b = await settled(from);
  await page.mouse.move(b.x + 20, b.y + 15);
  await page.mouse.down();
  await page.mouse.move(b.x + 32, b.y + 27, { steps: 3 });
  const end = await to();
  await page.mouse.move(end.x, end.y, { steps: 14 });
  await page.mouse.up();
}

test('a ticket dropped below an action goes next after it, and one left far out stays loose', async ({
  page,
}) => {
  await workshop(page);
  const take = page.getByRole('button', { name: /^Do, priority 1: Take/ });
  const below = async () => {
    const t = await settled(take);
    return { x: t.x + t.width / 2, y: t.y + t.height + 40 };
  };

  // A part dropped under the Take action joins its branch, right after it.
  await carry(page, page.getByRole('button', { name: 'Add action: Hold' }), below);
  const hold = page.getByRole('button', { name: /^Do, priority 2: Hold/ });
  await expect(hold).toBeVisible();

  // Carried far from every slot, it is left loose: on the board, out of the tree, and the bot still runs.
  const pane = (await page.locator('.playbook .tree-pane').boundingBox())!;
  await carry(page, hold, async () => ({ x: pane.x + pane.width - 110, y: pane.y + pane.height - 50 }));
  const loose = page.getByRole('button', { name: /^Do, loose: Hold/ });
  await expect(loose).toBeVisible();
  await expect(page.getByText('3 of 100 slots')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Run session' })).toBeEnabled();

  // And back into the tree, under the Take again.
  await carry(page, loose, below);
  await expect(page.getByRole('button', { name: /^Do, priority 2: Hold/ })).toBeVisible();
  await expect(loose).toHaveCount(0);
});
