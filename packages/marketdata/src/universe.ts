/** The symbols we record and backfill (the free IEX stream allows up to 30). */
export const UNIVERSE: readonly string[] = Object.freeze([
  'SPY',
  'QQQ',
  'AAPL',
  'MSFT',
  'NVDA',
  'AMD',
  'GOOGL',
  'META',
  'AMZN',
  'TSLA',
  'JPM',
  'XOM',
]);

/** Free-plan IEX stream symbol limit. */
export const IEX_STREAM_SYMBOL_LIMIT = 30;

/** The test stream's only symbol. */
export const FAKE_SYMBOL = 'FAKEPACA';

if (UNIVERSE.length > IEX_STREAM_SYMBOL_LIMIT)
  throw new Error('universe exceeds the IEX stream symbol limit');
