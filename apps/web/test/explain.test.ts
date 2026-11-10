/**
 * The cards on tickets and their settings: every setting of every action has one, every choice in a
 * list has a line of its own, and a ticket's card works its size out in shares.
 */
import { ACTIONS, act, playbook, s, when } from '@tb/playbook';
import { describe, expect, it } from 'vitest';
import { argInfo, choiceInfo, fieldInfo, settingInfo, ticketInfo, valueInfo } from '../src/editor/explain.ts';

describe('the cards of the ticket editor', () => {
  it('explain every setting of every action, and every choice a list offers', () => {
    for (const def of ACTIONS) {
      for (const spec of def.params) {
        const info = settingInfo(def.id, spec.name, spec.def, 'pct', 2_000);
        expect(info, `${def.id}.${spec.name}`).not.toBeNull();
        expect(info!.what.trim().endsWith('.'), `${def.id}.${spec.name}`).toBe(true);
        const choices =
          spec.kind === 'mode'
            ? (spec.options ?? [])
            : spec.kind === 'side'
              ? ['buy', 'sell']
              : spec.kind === 'sideOrBoth'
                ? ['both', 'buy', 'sell']
                : [];
        for (const choice of choices) {
          expect(info!.options?.[choice], `${def.id}.${spec.name}: ${choice}`).toBeTruthy();
          // The card for the choice made is headed by the setting and the choice.
          expect(choiceInfo(info, choice, choice)?.title).toBe(`${info!.title}: ${choice}`);
        }
      }
    }
  });

  it('work a size out in shares of the cap, or say it in shares when it is counted that way', () => {
    expect(settingInfo('take', 'size', '25', 'pct', 1_923)!.what).toContain(
      'the cap is about 1,923 shares. So 25% is about 481 shares.',
    );
    expect(settingInfo('post', 'size', '200', 'shares', 1_923)!.what).toContain('200 shares');
    // With no cap to go by, the card still says what the size is a share of.
    expect(settingInfo('quote', 'size', '3', 'pct', null)!.what).toContain('percentage of your cap');
  });

  it('explain the fields that are not an action’s settings', () => {
    for (const name of [
      'Against',
      'Times',
      'Invert',
      'Muted',
      'Note',
      'Chance',
      'Memory',
      'Slot',
      'Operation',
    ])
      expect(fieldInfo(name), name).not.toBeNull();
    expect(fieldInfo('MemoryValue')?.title).toBe('Value');
    expect(fieldInfo('no such field')).toBeNull();
    expect(valueInfo(s('upnl')).what).toContain('basis points');
    expect(argInfo('side', 'side').options?.['-1']).toContain('Asks');
    expect(argInfo('int', 'ticks').what).toContain('How many ticks back');
  });
});

describe('a ticket’s card', () => {
  const pb = playbook('t', 'T', 'scalper', [
    when(s('upnl'), '<', '-20', [act('close')]),
    when(s('position'), '==', '0', [act('take', { side: 'buy', size: '50' })], { not: true }),
    act('post', { side: 'sell', size: '300', unit: 'shares', off: '2', ttl: '4' }),
  ]);
  const card = (id: string) => ticketInfo(pb.nodes[id]!, 2_000)!;

  it('says what an action does, with its size in shares', () => {
    expect(card('n4').what).toBe(
      'Buys 50% of your cap, about 1,000 shares here, at once, at the Street price. Whatever cannot trade at that price is dropped.',
    );
    expect(card('n5').what).toBe(
      'Leaves an order to sell 300 shares waiting in the book, 2¢ over the real price, and removes itself after 4 ticks.',
    );
    expect(card('n2').what).toBe('Trades away 100% of what the bot holds, at once, at the Street price.');
    expect(card('n4').title).toBe('Take: buy 50% at the Street');
    expect(card('n5').title).toBe('Post: sell 300 sh, 2¢ behind real');
  });

  it('says when a check passes, and that an inverted one passes the other way', () => {
    expect(card('n1').also).toBe(
      'This check passes on every tick when Open P&L is below -20bp. The tickets under it are read only then.',
    );
    expect(card('n3').also).toContain(
      'inverted: it passes on every tick when it is not true that Position equals 0%',
    );
  });
});
