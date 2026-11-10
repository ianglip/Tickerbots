/**
 * Browser-safe subset of @tb/marketdata (no node: imports): the frame archive
 * codec, frame builder, trade conditions, session clock and volume scaling,
 * plus the shape of a day of news.
 * Import as '@tb/marketdata/browser' from the web client.
 */
export * from './archive.ts';
export * from './conditions.ts';
export * from './frames.ts';
// Types only: the news archive itself is read with node:fs.
export type { NewsDay, NewsItem, NewsRecord } from './news.ts';
export * from './rawcodec.ts';
export * from './session.ts';
export * from './universe.ts';
export * from './volscale.ts';
