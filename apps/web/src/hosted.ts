/// <reference types="vite/client" />
/**
 * The hosted build: the game as a website, for the private alpha (`npm run build:alpha`, served by the
 * Worker in wrangler.jsonc). It is the whole single-player game, played in the browser, with the save
 * kept in that browser. What needs the game server on the player's own computer is left out:
 *
 *   - the Test arena, which trades real prices from the market-data vendor (they never leave the
 *     computer that records them), and
 *   - news readers that use a language model, with their keys (models are reached through that
 *     server's allowlist, and the house key is spent there).
 *
 * The local game, `npm run dev` with `npm run server`, keeps everything.
 */
// Node reads the lessons too (the narrator's recorder, the marks), and has no import.meta.env.
export const HOSTED = import.meta.env?.VITE_HOSTED === '1';

/** Said where a language model would have been offered. */
export const NO_MODELS =
  'Language models read news through a game server on your own computer, and this online alpha has none. The other models work as usual.';
