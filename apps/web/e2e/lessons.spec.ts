/**
 * Every hands-on lesson and every level's hints, played from the first step to the last by the game's
 * own "Show me".
 *
 * A step that asks for something is done by the ghost on the real controls, and counts only when the
 * step's own checks hold; a step that only shows something is passed with Next. So a lesson that goes
 * through here can be finished by a player who follows it, and by one who asks to be shown every step.
 * In a locked lesson (the tutorial's four, and the tours) each control the ghost uses must also be one
 * the step's lock lets a player use (guide/lock.ts), so no step shows a move that the player is kept
 * from making.
 *
 * A level's hints are played where a player reads them: the level is opened from the campaign with
 * nothing built on it, its Hints switch is pressed, and the steps build on the campaign's own fund for
 * that level. Nothing of them is kept in a lesson's save space.
 *
 * At every step of a locked lesson the lock can also be seen (guide/dim.ts): whatever the ring is on
 * is at full strength, so are the tools that always answer and the lesson's own strip, and every control
 * the step does not let through is dimmed. When the lesson is over nothing is. At every step of a
 * level's hints nothing is dimmed and nothing is marked at all.
 *
 * Nothing here reaches the game server: its routes and its socket are stood in for, so no language model
 * is asked anything and no bot is locked in for a real session. The dev server's voice lab is shut out
 * too, so a line that has not been recorded yet is never sent to be spoken.
 *
 * At every step the lesson's fund is held against its mark (guide/marks.ts): the fund a lesson picked up
 * at that step, or a step started again, is given. `npm run marks` writes the marks afresh: it runs
 * this file with LESSON_MARKS=<folder>, where each lesson's marks are written, and puts them together
 * as apps/web/src/guide/marks.json.
 *
 * LESSON_SHOTS=<folder> saves, under <folder>/<lesson>/, a picture of every step, a report.txt with the
 * height of the strip and the place of the ring at each step, and the saved game the lesson leaves
 * (LESSON_SHOTS=1 uses test-results/lessons, which the next run of any test clears).
 */
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import {
  dimFaults,
  dimming,
  dimTraces,
  HINTS,
  LESSONS,
  type Mark,
  mockServer,
  openHints,
  openLesson,
  spaceNow,
  WALKS,
} from './lessonkit.ts';

const SHOTS = !process.env.LESSON_SHOTS
  ? null
  : process.env.LESSON_SHOTS === '1'
    ? 'test-results/lessons'
    : process.env.LESSON_SHOTS;

const MARKS = process.env.LESSON_MARKS || null;

// The ghost glides and presses at once, so a lesson plays in seconds.
test.use({ reducedMotion: 'reduce' });

/** Play the open lesson to its end: "Show me" where a step asks for something, Next where it does not. */
async function playThrough(page: Page, id: string): Promise<string[]> {
  const hints = id in HINTS;
  const played: string[] = [];
  const over = page.locator('.coach-over');
  const at = page.locator('[data-step]');
  const marks: { steps: Record<string, number>; funds: Mark[] } = { steps: {}, funds: [] };
  const stale: string[] = [];
  if (SHOTS) mkdirSync(`${SHOTS}/${id}`, { recursive: true });
  for (let n = 0; n < 80; n++) {
    await expect(at.or(over).first()).toBeVisible({ timeout: 15_000 });
    if (await over.count()) break;
    const step = (await at.getAttribute('data-step'))!;
    played.push(step);
    // The fund as this step begins: written down as its mark, or held against the mark that is kept.
    const now = await spaceNow(page, id, step);
    const text = JSON.stringify(now.mark);
    let k = marks.funds.findIndex((f) => JSON.stringify(f) === text);
    if (k < 0) k = marks.funds.push(now.mark) - 1;
    marks.steps[step] = k;
    if (!now.fresh) stale.push(step);
    // What the step is about is bright, and the rest of the game looks locked. The marks land within
    // a frame of the page changing, so this is asked until it holds. A level's hints lock nothing:
    // there the opposite holds, at once and at every step. Nothing is dimmed, and nothing is marked.
    if (hints) expect(await dimTraces(page), `step ${step} of the hints "${id}"`).toEqual([]);
    else
      await expect
        .poll(async () => dimFaults(await dimming(page)), {
          message: `the dimming at step ${step} of "${id}"`,
          timeout: 5_000,
        })
        .toEqual([]);
    const show = page.locator('.coach-show');
    const next = page.locator('.coach-next');
    if (SHOTS) {
      // The ring and the strip as the player sees them, before anything moves: a picture, and a line
      // in report.txt saying how tall the strip is and where the ring is.
      await page.waitForTimeout(800);
      await page.screenshot({ path: `${SHOTS}/${id}/${String(n + 1).padStart(2, '0')}-${step}.png` });
      const seen = await page.evaluate(() => {
        const strip = document.querySelector('.coach');
        const ring = document.querySelector<HTMLElement>('.coach-ring');
        const r = ring && !ring.hidden ? ring.getBoundingClientRect() : null;
        const box = r ? [r.left, r.top, r.width, r.height].map(Math.round).join(',') : 'none';
        const inside = !r || (r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth);
        const note = document.querySelector('.coach-note')?.textContent ?? '';
        return `strip ${strip ? Math.round(strip.getBoundingClientRect().height) : 0}px, ring ${box}${inside ? '' : ' OFF SCREEN'}${note ? `, note: ${note}` : ''}`;
      });
      appendFileSync(`${SHOTS}/${id}/report.txt`, `${step}: ${seen}\n`);
    }
    if ((await show.count()) > 0) await show.click();
    else {
      // A step that only shows something, or one that was already done on arrival.
      await expect(next, `step ${step} has nothing to press`).toBeEnabled({ timeout: 10_000 });
      await next.click();
    }
    // The step is finished when another one, or the end of the lesson, has taken its place.
    const moved = async () =>
      (await over.count()) > 0 ||
      (await at.getAttribute('data-step', { timeout: 2_000 }).catch(() => null)) !== step;
    try {
      await expect.poll(moved, { timeout: 60_000 }).toBe(true);
    } catch {
      // Say what the step was still waiting for.
      const strip = await page
        .locator('.coach-step')
        .textContent({ timeout: 1_000 })
        .catch(() => '');
      throw new Error(
        `Step ${step} of "${id}" was never finished. The strip said: ${(strip ?? '').replace(/\s+/g, ' ')}`,
      );
    }
  }
  await expect(over).toBeVisible();
  // The lesson is over: nothing is dimmed, and nothing is left marked.
  await expect
    .poll(async () => {
      const d = await dimming(page);
      return { marked: d.marked, wordmark: d.wordmark, wrong: d.wrong };
    })
    .toEqual({ marked: false, wordmark: 1, wrong: [] });
  if (MARKS) {
    // One file to a lesson (the tests run side by side); scripts/marks.ts puts them together. One
    // fund to a line, so a change to the marks reads as the lines that changed.
    mkdirSync(MARKS, { recursive: true });
    writeFileSync(
      `${MARKS}/${id}.json`,
      `{"steps": ${JSON.stringify(marks.steps)}, "funds": [\n${marks.funds.map((f) => JSON.stringify(f)).join(',\n')}\n]}\n`,
    );
  } else {
    expect(
      stale,
      'these steps no longer begin with the fund their marks say: write the marks afresh with `npm run marks`',
    ).toEqual([]);
  }
  if (SHOTS) {
    // The saved game the lesson leaves, for checking what its finished fund is worth.
    await page.waitForTimeout(400);
    const saved = await page.evaluate(
      () =>
        new Promise<unknown>((done) => {
          const open = indexedDB.open('keyval-store');
          open.onsuccess = () => {
            const get = open.result.transaction('keyval').objectStore('keyval').get('tickerbots/v1');
            get.onsuccess = () => done(get.result);
          };
        }),
    );
    writeFileSync(`${SHOTS}/${id}/saved.json`, JSON.stringify(saved));
  }
  return played;
}

test('the Tutorial lists its lessons and the tours, and picks a lesson up where it was put down', async ({
  page,
  context,
}) => {
  await mockServer(context);
  await openLesson(page, LESSONS[0]!);
  // Leaving a lesson of the tutorial lands on the main menu, with the Tutorial's list open.
  await page.getByRole('button', { name: 'Leave lesson' }).click();
  const menu = page.getByRole('navigation', { name: 'Main menu' });
  const list = page.getByRole('region', { name: 'Tutorial' });
  await expect(list).toBeVisible();
  await expect(page.locator('.coach')).toHaveCount(0);
  // The list played below is the list the game has: a lesson added to one is added to the other. A
  // level's hints are not lessons, and are not listed here.
  const listed = await list
    .locator('[data-walk]')
    .evaluateAll((rows) => rows.map((r) => r.getAttribute('data-walk')));
  expect(listed).toEqual(LESSONS);
  // Nothing is locked, and the one to take next is marked.
  await expect(list.locator('[data-walk]:disabled')).toHaveCount(0);
  await expect(list.locator('[data-walk][data-next]')).toHaveAttribute('data-walk', LESSONS[0]!);
  await expect(list.getByRole('heading', { name: /^Screen tours/ })).toBeVisible();
  await expect(menu.getByRole('button', { name: /^Tutorial/ })).toContainText(
    'Lesson 1 of 4: Your first bot',
  );
  // A later lesson opens on the level it is played on.
  await list.locator('[data-walk="edit-faster"]').click();
  await expect(page.locator('[data-step]')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Level 1: Ring the Bell' })).toBeVisible();
  // Put down part-way, it keeps its place: its row says where it stopped, and carries on from there.
  await page
    .getByRole('region', { name: 'Lesson' })
    .getByRole('button', { name: 'Next', exact: true })
    .click();
  await expect(page.locator('[data-step="ef-out"]')).toBeVisible();
  await page.getByRole('button', { name: 'Leave lesson' }).click();
  const row = list.locator('[data-walk="edit-faster"]');
  await expect(row).toContainText('Stopped at step 2 of 13');
  await expect(row).toContainText('Carry on');
  await row.click();
  await expect(page.locator('[data-step="ef-out"]')).toBeVisible();
});

for (const id of WALKS) {
  const hints = id in HINTS;
  const level = HINTS[id] ?? '';
  const named = `${level.startsWith('C') ? 'crypto level' : 'level'} ${level.slice(1)}`;
  const what = hints ? `the hints "${id}" of ${named}` : `the lesson "${id}"`;
  test(`${what} can be played from the first step to the last`, async ({ page, context }) => {
    test.setTimeout(300_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    // The ghost may only use what the step's lock lets a player use: the coach says so when it does not.
    page.on('console', (m) => {
      if (m.type() === 'error' && m.text().startsWith('[lesson lock]')) errors.push(m.text());
    });
    await mockServer(context);
    if (hints) await openHints(page, id);
    else await openLesson(page, id);
    const played = await playThrough(page, id);
    expect(played.length).toBeGreaterThan(5);
    // Every step was reached once, in order: nothing looped and nothing was passed over twice.
    expect(new Set(played).size).toBe(played.length);
    expect(errors).toEqual([]);
    const over = page.locator('.coach-over');
    if (hints) {
      // The hints were read on the campaign's own fund: no lesson was played, and nothing is kept in a
      // lesson's save space.
      const kept = await page.evaluate(() => {
        const s = (
          window as unknown as {
            tickerbots: { useStore: { getState(): { drafts: object; setups: object; walk: unknown } } };
          }
        ).tickerbots.useStore.getState();
        return {
          walk: s.walk,
          spaces: [...Object.keys(s.drafts), ...Object.keys(s.setups)].filter((k) => k.startsWith('@')),
        };
      });
      expect(kept).toEqual({ walk: null, spaces: [] });
      await expect(over).toContainText('Those are the hints for this level.');
      await over.getByRole('button', { name: 'Hints off' }).click();
    } else {
      // Finishing hands the game back: the strip closes.
      await over
        .getByRole('button', { name: 'Keep playing here' })
        .or(over.getByRole('button', { name: 'Back to the tutorial' }))
        .first()
        .click();
    }
    await expect(page.locator('.coach')).toHaveCount(0);
  });
}
