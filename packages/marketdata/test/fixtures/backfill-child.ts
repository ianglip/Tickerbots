/**
 * Child process for the kill -9 test: runs a backfill against the fake server and
 * SIGKILLs itself at a chosen point (no cleanup, no finally blocks).
 *
 *   node backfill-child.ts <dataRoot> fetch:<n> | part:<n>
 */
import { backfillSymbolDay } from '../../src/alpaca/backfill.ts';
import { FakeClock } from '../../src/clock.ts';
import { AFTER, fakeClient, fakeServer, makeDay, SESSION } from '../fake-alpaca.ts';

const [root, how] = process.argv.slice(2);
if (!root || !how) throw new Error('usage: backfill-child.ts <root> fetch:<n>|part:<n>');
const [kind, at] = how.split(':');
const n = Number(at);
const die = () => process.kill(process.pid, 'SIGKILL');

const srv = fakeServer(makeDay(2_350));
if (kind === 'fetch') srv.onCall = (call) => call === n && die();
const clock = new FakeClock(AFTER);
await backfillSymbolDay({
  http: fakeClient(srv, clock),
  root,
  feed: 'sip',
  symbol: 'SPY',
  session: SESSION,
  clock,
  limit: 500,
  ...(kind === 'part' ? { afterPart: (part: number) => part === n && die() } : {}),
});
console.log('finished without being killed');
