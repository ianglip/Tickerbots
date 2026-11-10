/**
 * Options, AI keys. Every call to the game server is answered here, so no real server, provider or key
 * is ever touched: the only key typed is an obviously made-up one.
 */
import { expect, type Locator, type Page, test } from '@playwright/test';

const FAKE_KEY = 'test-key-not-real-0000';
const OFFLINE = 'The game server is not running';

interface Provider {
  id: string;
  name: string;
  models: string[];
  houseModels: string[];
  defaultModel: string;
  house: boolean;
  own: { set: boolean; last4?: string };
}

type TestAnswer = { status: number; body: { ok: true; ms: number } | { ok: false; error: string } };

/** The stand-in for the game server's AI routes, and a record of everything the page asked it. */
interface Server {
  online: boolean;
  providers: Provider[];
  used: number;
  /** What the next "Test" is answered with. */
  answer: TestAnswer;
  lists: number;
  posted: { provider: string; key: string }[];
  deleted: string[];
  tests: { provider: string; source: string; model?: string }[];
  urls: string[];
}

const provider = (id: string, name: string, model: string, over: Partial<Provider> = {}): Provider => ({
  id,
  name,
  models: [model, `${model}-big`],
  houseModels: [model],
  defaultModel: model,
  house: true,
  own: { set: false },
  ...over,
});

async function mockServer(page: Page): Promise<Server> {
  const s: Server = {
    online: true,
    providers: [
      provider('openai', 'OpenAI', 'gpt-6-luna', {
        houseModels: ['gpt-6-luna', 'gpt-5.4-nano', 'gpt-5.4-mini'],
      }),
      provider('anthropic', 'Anthropic', 'claude-haiku-5-5', { own: { set: true, last4: 'wxyz' } }),
      provider('google', 'Google', 'gemini-3.5-flash-lite', { house: false, houseModels: [] }),
    ],
    used: 120,
    answer: { status: 200, body: { ok: true, ms: 412 } },
    lists: 0,
    posted: [],
    deleted: [],
    tests: [],
    urls: [],
  };
  // Anything the mock below does not answer stops here. Nothing reaches a real server.
  await page.route(
    (url) => url.pathname.startsWith('/api/'),
    (route) => route.abort(),
  );
  await page.route(
    (url) => url.pathname.startsWith('/api/ai/'),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      const method = req.method();
      s.urls.push(req.url());
      const json = (body: unknown, status = 200) =>
        route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      // What the dev server's proxy sends when nothing is listening behind it.
      if (!s.online) return route.fulfill({ status: 500, body: '' });
      if (path === '/api/ai/providers' && method === 'GET') {
        s.lists += 1;
        return json({ providers: s.providers, house: { cap: 5000, used: s.used } });
      }
      if (path === '/api/ai/keys' && method === 'POST') {
        const body = req.postDataJSON() as { provider: string; key: string };
        s.posted.push(body);
        const p = s.providers.find((x) => x.id === body.provider);
        if (!p) return json({ error: 'Pick a provider from the list.' }, 400);
        if (/\s/.test(body.key))
          return json({ error: 'A key has no spaces, line breaks or accents in it.' }, 400);
        p.own = { set: true, last4: body.key.slice(-4) };
        return json({ ok: true, provider: p.id, last4: body.key.slice(-4) });
      }
      const forget = /^\/api\/ai\/keys\/([^/]+)$/.exec(path);
      if (forget && method === 'DELETE') {
        const id = decodeURIComponent(forget[1]!);
        s.deleted.push(id);
        const p = s.providers.find((x) => x.id === id);
        if (p) p.own = { set: false };
        return json({ ok: true });
      }
      if (path === '/api/ai/test' && method === 'POST') {
        const body = req.postDataJSON() as { provider: string; source: string; model?: string };
        s.tests.push(body);
        const p = s.providers.find((x) => x.id === body.provider)!;
        if (!s.answer.body.ok) return json(s.answer.body, s.answer.status);
        if (body.source === 'house') s.used += 1;
        return json({ ...s.answer.body, model: body.model ?? p.defaultModel });
      }
      return json({ error: 'No such route.' }, 404);
    },
  );
  return s;
}

/** A fresh start, the first lesson put down, and the options menu open from the main menu. */
async function openOptions(page: Page): Promise<Locator> {
  // Every test has a browser profile of its own, so this is a first visit.
  await page.goto('/');
  await page.getByRole('button', { name: 'Leave lesson' }).click();
  await page.getByRole('button', { name: 'Main menu' }).click();
  await page
    .getByRole('navigation', { name: 'Main menu' })
    .getByRole('button', { name: /^Options/ })
    .click();
  const options = page.getByRole('dialog', { name: 'Options' });
  await expect(options).toBeVisible();
  return options;
}

async function openKeys(page: Page): Promise<Locator> {
  const options = await openOptions(page);
  await options.getByRole('button', { name: 'Show keys' }).click();
  return options;
}

const row = (options: Locator, name: string) => options.getByRole('button', { name, exact: true });
/** The open provider's panel. Its status line says what the last action did. */
const panel = (options: Locator, provider: string) =>
  options.getByRole('region', { name: `${provider} keys` });

/** Everything this page has kept in the browser's storage, as one string. */
function stored(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const kept: unknown[] = [{ ...localStorage }, { ...sessionStorage }];
    for (const { name } of await indexedDB.databases()) {
      if (!name) continue;
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open(name);
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      for (const store of Array.from(db.objectStoreNames)) {
        kept.push(
          await new Promise((resolve, reject) => {
            const all = db.transaction(store).objectStore(store).getAll();
            all.onsuccess = () => resolve(all.result);
            all.onerror = () => reject(all.error);
          }),
        );
      }
      db.close();
    }
    return JSON.stringify(kept);
  });
}

test('the list shows each provider, its house key and your key, and asks the server once', async ({
  page,
}) => {
  const server = await mockServer(page);
  const options = await openOptions(page);
  // Nothing is asked of the server until the player wants to see the keys.
  expect(server.urls).toEqual([]);
  await options.getByRole('button', { name: 'Show keys' }).click();

  await expect(row(options, 'OpenAI: House key ready, No key of yours')).toBeVisible();
  await expect(row(options, 'Anthropic: House key ready, Your key ends in wxyz')).toBeVisible();
  await expect(row(options, 'Google: No house key, No key of yours')).toBeVisible();
  await expect(options.getByText('Free readings today: 120 of 5,000 used.')).toBeVisible();
  await expect(options.getByText('it only runs a short list of cheap models')).toBeVisible();
  expect(server.lists).toBe(1);

  // A row opens into its keys, and one row is open at a time.
  await row(options, 'OpenAI: House key ready, No key of yours').click();
  await expect(options.getByLabel('Your OpenAI key')).toHaveAttribute('type', 'password');
  await expect(options.getByLabel('Your OpenAI key')).toHaveAttribute('autocomplete', 'off');
  await expect(options.getByText('It runs gpt-6-luna, gpt-5.4-nano and gpt-5.4-mini.')).toBeVisible();
  await row(options, 'Google: No house key, No key of yours').click();
  await expect(options.getByLabel('Your OpenAI key')).toHaveCount(0);
  await expect(options.getByText('This server has no house key for Google')).toBeVisible();
  await expect(options.getByRole('button', { name: 'Test house key' })).toHaveCount(0);

  // The list can be put away again.
  await options.getByRole('button', { name: 'Hide keys' }).click();
  await expect(options.getByRole('list', { name: 'Companies that run language models' })).toHaveCount(0);
});

test('saving a key sends it once, empties the field and shows only its last four', async ({ page }) => {
  const server = await mockServer(page);
  const options = await openKeys(page);
  await row(options, 'OpenAI: House key ready, No key of yours').click();

  const field = options.getByLabel('Your OpenAI key');
  // Pasted text often carries a stray space or two.
  await field.fill(`  ${FAKE_KEY} `);
  await options.getByRole('button', { name: 'Save key' }).click();

  await expect(panel(options, 'OpenAI').getByRole('status')).toHaveText('Key saved. It ends in 0000.');
  await expect(row(options, 'OpenAI: House key ready, Your key ends in 0000')).toBeVisible();
  const replace = options.getByLabel('Replace your OpenAI key');
  await expect(replace).toHaveValue('');
  expect(server.posted).toEqual([{ provider: 'openai', key: FAKE_KEY }]);

  // The key is nowhere on the page, in no address the page asked for, and in nothing the page kept.
  expect(await page.content()).not.toContain(FAKE_KEY);
  const values = await page
    .locator('input, textarea')
    .evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value));
  expect(values.join('\n')).not.toContain(FAKE_KEY);
  expect(server.urls.join('\n')).not.toContain(FAKE_KEY);
  expect(page.url()).not.toContain(FAKE_KEY);
  // Saved games are written a moment after a change.
  await page.waitForTimeout(700);
  expect(await stored(page)).not.toContain(FAKE_KEY);

  // It survives closing the menu only on the server: the page asks again and still shows four characters.
  await options.getByRole('button', { name: 'Done' }).click();
  await expect(options).toHaveCount(0);
  expect(await page.content()).not.toContain(FAKE_KEY);
});

test('a key that was typed and not saved is dropped when its row closes', async ({ page }) => {
  const server = await mockServer(page);
  const options = await openKeys(page);
  const openai = row(options, 'OpenAI: House key ready, No key of yours');
  await openai.click();
  await options.getByLabel('Your OpenAI key').fill(FAKE_KEY);

  // Opening another row closes this one, and the field goes with it.
  await row(options, 'Google: No house key, No key of yours').click();
  await expect(options.getByLabel('Your OpenAI key')).toHaveCount(0);
  await openai.click();
  await expect(options.getByLabel('Your OpenAI key')).toHaveValue('');
  expect(server.posted).toEqual([]);
  expect(await page.content()).not.toContain(FAKE_KEY);
});

test('a key the server refuses is cleared from the field too, and its reason is shown', async ({ page }) => {
  const server = await mockServer(page);
  const options = await openKeys(page);
  await row(options, 'OpenAI: House key ready, No key of yours').click();

  const field = options.getByLabel('Your OpenAI key');
  // Nothing to send yet.
  await options.getByRole('button', { name: 'Save key' }).click();
  const status = panel(options, 'OpenAI').getByRole('status');
  await expect(status).toHaveText('Paste a key first.');
  expect(server.posted).toEqual([]);

  await field.fill('test key not real');
  await field.press('Enter');
  await expect(status).toHaveText('A key has no spaces, line breaks or accents in it.');
  await expect(field).toHaveValue('');
  expect(server.posted).toHaveLength(1);
  await expect(row(options, 'OpenAI: House key ready, No key of yours')).toBeVisible();
});

test('a test says in words whether a key works', async ({ page }) => {
  const server = await mockServer(page);
  const options = await openKeys(page);
  await row(options, 'Anthropic: House key ready, Your key ends in wxyz').click();
  const status = panel(options, 'Anthropic').getByRole('status');

  await options.getByRole('button', { name: 'Test your key' }).click();
  await expect(status).toHaveText('claude-haiku-5-5 answered in 412 ms. Your key works.');
  expect(server.tests).toEqual([{ provider: 'anthropic', source: 'own' }]);

  // The provider said no: the server passes on why.
  server.answer = { status: 200, body: { ok: false, error: 'Anthropic turned that key down.' } };
  await options.getByRole('button', { name: 'Test your key' }).click();
  await expect(status).toHaveText('Anthropic turned that key down.');

  // A house test spends one free reading, and the allowance shows it.
  server.answer = { status: 200, body: { ok: true, ms: 1204 } };
  await options.getByRole('button', { name: 'Test house key' }).click();
  await expect(status).toHaveText('claude-haiku-5-5 answered in 1,204 ms. The house key works.');
  await expect(options.getByText('Free readings today: 121 of 5,000 used.')).toBeVisible();
  expect(server.tests.at(-1)).toEqual({ provider: 'anthropic', source: 'house' });

  // A request the server refuses outright reads the same way.
  server.answer = { status: 400, body: { ok: false, error: 'The free readings for today are used up.' } };
  await options.getByRole('button', { name: 'Test house key' }).click();
  await expect(status).toHaveText('The free readings for today are used up.');
});

test('removing a key forgets it', async ({ page }) => {
  const server = await mockServer(page);
  const options = await openKeys(page);
  await row(options, 'Anthropic: House key ready, Your key ends in wxyz').click();
  await expect(options.getByText('Your key ends in wxyz.')).toBeVisible();

  await options.getByRole('button', { name: 'Remove key' }).click();
  await expect(panel(options, 'Anthropic').getByRole('status')).toHaveText('Key removed.');
  expect(server.deleted).toEqual(['anthropic']);
  await expect(row(options, 'Anthropic: House key ready, No key of yours')).toBeVisible();
  await expect(options.getByRole('button', { name: 'Remove key' })).toHaveCount(0);
  await expect(options.getByRole('button', { name: 'Test your key' })).toHaveCount(0);
  // The keyboard is left in the field, ready for another key.
  await expect(options.getByLabel('Your Anthropic key')).toBeFocused();
});

test('with the server off, the section says so and the rest of the menu still works', async ({ page }) => {
  const server = await mockServer(page);
  server.online = false;
  const options = await openKeys(page);

  await expect(options.getByRole('alert')).toContainText(OFFLINE);
  await expect(options.getByRole('list', { name: 'Companies that run language models' })).toHaveCount(0);

  const grid = options.getByRole('switch', { name: 'Dot grid' });
  await expect(grid).toHaveAttribute('aria-checked', 'true');
  await grid.click();
  await expect(grid).toHaveAttribute('aria-checked', 'false');

  // Still off: the message stays.
  await options.getByRole('button', { name: 'Try again' }).click();
  await expect(options.getByRole('alert')).toContainText(OFFLINE);
  await expect(options.getByRole('button', { name: 'Try again' })).toBeEnabled();

  server.online = true;
  await options.getByRole('button', { name: 'Try again' }).click();
  await expect(row(options, 'OpenAI: House key ready, No key of yours')).toBeVisible();
  await expect(options.getByRole('alert')).toHaveCount(0);
});
