/**
 * A player who strays. At every step of every locked lesson (the tutorial's four, and the tours of a
 * screen) a restless hand presses things the step did not ask for: buttons, tickets, parts, tabs, fields
 * and keys, anywhere outside the lesson's own strip. Then the lesson is carried on the way a player
 * would: close what is open, take the way back if the coach offers one, and press "Show me" or Next.
 * When a step that was shown is still not done, the coach offers to start it again, and the hand takes
 * that once.
 *
 * Now and then the hand also puts the lesson down and picks it up again, from the main menu's Tutorial
 * or, for a tour, from the screen it is about. It begins its step with the fund the lesson expects
 * there (guide/marks.ts).
 *
 * A level's hints lock nothing, so there is nothing to stray from: they are tried in hints.spec.ts.
 *
 * Some of what it presses answers: the tools that are free at every step (guide/lock.ts), such as the
 * board's zoom and view, the analyst's cards and the pit's transport. In the pit it also, now and then,
 * runs the session out to its closing bell at a thousand times, whatever step is open.
 *
 * A lesson passes when it still reaches its last step, every step once and in order. So whatever a
 * player can reach while a lesson is on, none of it may leave the lesson unable to go on.
 *
 * The hand is not random from run to run: it is seeded by the lesson's name, and STRAY_SEED picks
 * another hand. STRAYS sets how many things it presses at each step (4 unless told otherwise), and
 * STRAY_LOG=1 prints every press with the board as it was left.
 */
import { expect, type Page, test } from '@playwright/test';
import { LESSONS, mockServer, openLesson } from './lessonkit.ts';

const STRAYS = Number(process.env.STRAYS ?? 4);
const SEED = Number(process.env.STRAY_SEED ?? 1);

test.use({ reducedMotion: 'reduce' });

/** A small seeded generator (mulberry32): the same hand every run. */
function hand(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const seedOf = (id: string) => [...id].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) >>> 0, SEED * 7919);

/** Keys a hand finds without looking: the workshop's shortcuts, and the ones every program has. */
const KEYS = [
  'Escape',
  'Delete',
  'Backspace',
  'Enter',
  'Space',
  'Control+z',
  'Control+Shift+z',
  'Control+c',
  'Control+x',
  'Control+v',
  'Control+d',
  'ArrowLeft',
  'ArrowDown',
  'Tab',
];

interface Spot {
  x: number;
  y: number;
  what: string;
}

/** Everything on screen that can be pressed, outside the lesson's own strip. */
async function spots(page: Page): Promise<Spot[]> {
  return page.evaluate(() => {
    const out: { x: number; y: number; what: string }[] = [];
    // The pit's chart is here too: a click on it goes to a trade.
    const all = document.querySelectorAll<HTMLElement>(
      'button, [role="button"], [role="tab"], [role="switch"], [role="menuitem"], a[href], select, input, textarea, summary, .ticket, .part, .chart-canvas canvas',
    );
    for (const el of all) {
      // The lesson's own strip is not straying. Nor is the voice lab the game: it is a tool of the
      // dev server's, drawn over the strip.
      if (el.closest('.coach, .coach-scene-card, .vlab-wrap, .vlab')) continue;
      if ((el as HTMLButtonElement).disabled) continue;
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      if (r.width < 4 || r.height < 4 || x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
      // Something else may lie over it: a hand presses what is on top.
      const top = document.elementFromPoint(x, y);
      if (!top || !(el.contains(top) || top.contains(el))) continue;
      const name = el.getAttribute('aria-label') ?? el.textContent ?? '';
      out.push({
        x,
        y,
        what: `${el.tagName.toLowerCase()} "${name.replace(/\s+/g, ' ').trim().slice(0, 40)}"`,
      });
    }
    return out;
  });
}

/** Press one thing the step did not ask for. Returns what it was, for the report. */
async function stray(page: Page, rand: () => number): Promise<string> {
  if (rand() < 0.25) {
    const key = KEYS[Math.floor(rand() * KEYS.length)]!;
    // The lesson's own strip is not straying, by key either: Enter and Space press what has the focus,
    // and Tab may have put that on Leave lesson.
    const own =
      (key === 'Enter' || key === 'Space') &&
      (await page.evaluate(
        () =>
          document.activeElement?.closest('.coach, .coach-scene-card, .coach-map, .vlab-wrap, .vlab') != null,
      ));
    if (own) return `key ${key}, kept off the lesson's own strip`;
    await page.keyboard.press(key);
    return `key ${key}`;
  }
  const all = await spots(page);
  if (all.length === 0) return 'nothing to press';
  const s = all[Math.floor(rand() * all.length)]!;
  const how = rand();
  if (how < 0.7) {
    await page.mouse.click(s.x, s.y);
    return `click ${s.what}`;
  }
  if (how < 0.8) {
    await page.mouse.click(s.x, s.y, { button: 'right' });
    return `right-click ${s.what}`;
  }
  if (how < 0.9) {
    await page.mouse.dblclick(s.x, s.y);
    return `double-click ${s.what}`;
  }
  await page.mouse.click(s.x, s.y);
  await page.keyboard.type('7');
  await page.keyboard.press('ArrowDown');
  // A list that opened is shut again, as a hand would shut it.
  await page.keyboard.press('Escape');
  return `click, type 7, arrow down on ${s.what}`;
}

/**
 * In the pit: set the speed to a thousand times and play the session to its closing bell, in the middle
 * of whatever step is open. Says whether there was a session to run.
 */
async function runOut(page: Page): Promise<boolean> {
  const play = page.locator('.pit .transport .play');
  const fast = page.locator('.pit .speeds button', { hasText: '1000×' });
  if ((await play.count()) === 0 || (await fast.count()) === 0) return false;
  const label = () => play.textContent({ timeout: 1_000 }).catch(() => null);
  // The step may move on while this goes: a button that is gone by then is not a lesson that has stopped.
  await fast.click({ timeout: 2_000 }).catch(() => undefined);
  // Something may lie over the speeds (the options sheet a stray press opened): a hand cannot reach
  // them either, and at any other speed the bell is minutes away.
  const set = await fast.getAttribute('aria-pressed', { timeout: 1_000 }).catch(() => null);
  if (set !== 'true') return false;
  if ((await label()) !== 'Pause') await play.click({ timeout: 2_000 }).catch(() => undefined);
  await expect.poll(async () => (await label()) !== 'Pause', { timeout: 30_000 }).toBe(true);
  return true;
}

/** What a player does before carrying on: close what is open, and take the way back if one is offered. */
async function recover(page: Page): Promise<void> {
  const resume = page.locator('.options').getByRole('button', { name: /^(Resume|Done)$/ });
  if (await resume.count()) await resume.click();
  if (await page.locator('.menu').count()) await page.keyboard.press('Escape');
  const back = page.locator('.coach-note .btn');
  if (await back.count()) await back.first().click();
}

for (const id of LESSONS) {
  test(`straying from "${id}" at every step never stops the lesson`, async ({ page, context }) => {
    test.setTimeout(300_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    // Nothing a stray press opens may leave this machine.
    await context.route(/^https?:\/\/(?!localhost)/, (route) => route.abort());
    await mockServer(context);
    await openLesson(page, id);

    const rand = hand(seedOf(id));
    const played: string[] = [];
    const over = page.locator('.coach-over');
    const at = page.locator('[data-step]');
    const here = async () =>
      (await over.count()) > 0
        ? null
        : await at.getAttribute('data-step', { timeout: 2_000 }).catch(() => '');

    for (let n = 0; n < 120; n++) {
      await expect(
        at.or(over).first(),
        `the lesson is gone after: ${played.at(-1) ?? 'its start'}`,
      ).toBeVisible({
        timeout: 15_000,
      });
      const step = await here();
      if (step === null) break;
      if (!step) continue;
      if (played.at(-1) !== step) played.push(step);

      const did: string[] = [];
      for (let k = 0; k < STRAYS; k++) {
        did.push(await stray(page, rand));
        await page.waitForTimeout(60);
        if (process.env.STRAY_LOG) {
          const board = await page.evaluate(() =>
            [...document.querySelectorAll('.playbook .tree-canvas .ticket')]
              .map((t) => t.getAttribute('aria-label')?.slice(0, 28))
              .join(' | '),
          );
          console.log(`${step}: ${did.at(-1)}  =>  ${board}`);
        }
      }
      if (rand() < 0.3 && (await runOut(page))) did.push('ran the session out at 1000×');
      const why = () => `Step ${step} of "${id}", after: ${did.join('; ')}`;
      // The hand may have done the step, or the lesson may be over: then there is nothing to carry on.
      if ((await here()) !== step) continue;
      await recover(page);
      if ((await here()) !== step) continue;
      // Put the lesson down and pick it up again. (Not in the pit: picked up there, a lesson goes
      // back to the step that runs the session, which is right and is not this test's business.)
      if (rand() < 0.12 && (await page.locator('.pit, .live').count()) === 0) {
        await page.locator('.coach-leave').click();
        // A lesson of the tutorial is put down on the main menu, in the Tutorial's list. A tour is put
        // down on its own screen, which offers it again.
        await page.locator(`[data-walk="${id}"], .level-lesson`).first().click();
        did.push('left the lesson and picked it up again');
        await expect(at.first(), why()).toHaveAttribute('data-step', step, { timeout: 15_000 });
      }

      // A step just picked up holds its buttons for a moment, while it learns whether it applies.
      const show = page.locator('.coach-show:enabled');
      const next = page.locator('.coach-next:enabled');
      await expect(show.or(next).first(), why()).toBeVisible({ timeout: 15_000 });
      if ((await here()) !== step) continue;
      // The step may finish by itself in this very moment (a session the server has just started):
      // a button that is gone by the time it is pressed is not a lesson that has stopped.
      const press = (await show.count()) > 0 ? show : next;
      await press.click({ timeout: 5_000 }).catch(() => undefined);
      // The lesson has gone on when the step is another one. When a step that was shown is still not
      // done, the coach offers to start it again: a player takes that, and asks to be shown once more.
      const offered = page.locator('.coach-note .btn');
      const settled = async (ms: number, takeOffer: boolean): Promise<'moved' | 'offered' | 'stuck'> => {
        const until = Date.now() + ms;
        while (Date.now() < until) {
          if ((await here()) !== step) return 'moved';
          if (takeOffer && (await offered.count()) > 0) return 'offered';
          await page.waitForTimeout(150);
        }
        return 'stuck';
      };
      let how = await settled(45_000, true);
      if (how === 'offered') {
        await offered
          .first()
          .click({ timeout: 5_000 })
          .catch(() => undefined);
        did.push('took the way the coach offered');
        await show.click({ timeout: 5_000 }).catch(() => undefined);
        how = await settled(45_000, false);
      }
      if (how !== 'moved') {
        const strip = await page
          .locator('.coach-step')
          .textContent({ timeout: 1_000 })
          .catch(() => 'the strip is gone');
        throw new Error(
          `${why()}, it could not go on. The strip said: ${(strip ?? '').replace(/\s+/g, ' ')}`,
        );
      }
    }
    await expect(over, `the lesson never reached its end: ${played.join(' ')}`).toBeVisible();
    // Every step was reached once and in order: nothing looped and nothing was lost.
    expect(new Set(played).size).toBe(played.length);
    expect(errors).toEqual([]);
  });
}
