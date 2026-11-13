import { expect, type Locator, type Page, test } from '@playwright/test';

/** Put the first lesson down, which lands on the main menu, and open Level 1's workshop from the campaign. */
async function workshop(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Leave lesson' }).click();
  await page
    .getByRole('navigation', { name: 'Main menu' })
    .getByRole('button', { name: /^Campaign/ })
    .click();
  await page
    .getByRole('region', { name: 'Campaign' })
    .getByRole('button', { name: /Ring the Bell/ })
    .click();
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

test('a ticket, its settings and each choice explain themselves, and a size can be counted in shares', async ({
  page,
}) => {
  await workshop(page);
  const tip = page.getByRole('tooltip');
  // The ticket's own sentence: what it does, with its size worked out in shares.
  const take = page.getByRole('button', { name: /^Do, priority 1: Take/ });
  await take.locator('.says').hover();
  await expect(tip).toContainText(
    'Buys 25% of your cap, about 481 shares here, at once, at the Street price',
  );
  await page
    .getByRole('button', { name: /^If, priority 1: Position = 0%/ })
    .locator('.says')
    .hover();
  await expect(tip).toContainText('This check passes on every tick when Position equals 0%');
  // Each setting of the ticket, and the choice made in each list.
  await take.click();
  const editor = page.locator('.inspector');
  await editor.getByLabel('size', { exact: true }).hover();
  await expect(tip).toContainText('On this level the cap is about 1,923 shares. So 25% is about 481 shares');
  await editor.getByLabel('limit measured from').hover();
  await expect(tip).toContainText('The Street price: what the Street asks when you buy');
  // (A card is put away when its field changes: the pointer comes back to it for the new one.) A list
  // is as wide as its widest choice, whichever is chosen, so the fields after it stay where they are.
  const from = editor.getByLabel('limit measured from');
  const wide = (await from.boundingBox())!.width;
  const next = (await editor.getByLabel('limit (cents worse)').boundingBox())!.x;
  await from.selectOption('real');
  expect((await from.boundingBox())!.width).toBe(wide);
  expect((await editor.getByLabel('limit (cents worse)').boundingBox())!.x).toBe(next);
  await page.mouse.move(0, 0);
  await editor.getByLabel('limit measured from').hover();
  await expect(tip).toContainText('The real price: what the stock is worth right now');
  await editor.getByLabel('limit (cents worse)').hover();
  await expect(tip).toContainText('The worst price the order accepts');
  await editor.getByLabel('side', { exact: true }).hover();
  await expect(tip).toContainText('Buy shares.');
  // Counted in shares, the size is a number of shares, and the ticket says so.
  await editor.getByLabel('size in').selectOption('shares');
  await editor.getByLabel('size', { exact: true }).fill('200');
  await expect(page.getByRole('button', { name: /^Do, priority 1: Take: buy 200 sh/ })).toBeVisible();
  await page.mouse.move(0, 0);
  await editor.getByLabel('size', { exact: true }).hover();
  await expect(tip).toContainText('How much one order asks for: 200 shares');
  await expect(page.getByRole('button', { name: 'Run session' })).toBeEnabled();
});
