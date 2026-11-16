/**
 * The page the game is served in (index.html): it says something before the game has loaded and with
 * scripts switched off, in plain words, and carries no script of its own, which the hosted build's
 * headers would refuse.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (name: string) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const index = read('index.html');
const root = index.slice(index.indexOf('<div id="root">'), index.indexOf('<script'));

describe('the page before the game', () => {
  it('says it is loading, in the place the game then takes', () => {
    expect(root).toContain('<p class="boot boot-wait">Loading the game.</p>');
    expect(root).toContain('If the game does not appear, reload the page.');
    // The game is drawn into the same element, which empties it.
    expect(root).toMatch(/<\/p>\s*<\/div>\s*$/);
    expect(read('src/main.tsx')).toContain("document.getElementById('root')");
  });

  it('says what the game needs when scripts are switched off, and not that it is loading', () => {
    expect(root).toMatch(/<noscript>\s*<p class="boot">\s*Tickerbots is a game that runs in your browser/);
    // The lines about loading are left out then.
    expect(index).toContain('<noscript><style>.boot-wait { display: none; }</style></noscript>');
    for (const line of root.matchAll(/<p class="([^"]+)">(?!\s*Tickerbots is)/g)) {
      expect(line[1], line[0]).toContain('boot-wait');
    }
  });

  it('carries no script of its own: only the game’s, from its own file', () => {
    const scripts = [...index.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)];
    expect(scripts).toHaveLength(1);
    expect(scripts[0]![0]).toBe('<script type="module" src="/src/main.tsx"></script>');
    expect(index).not.toMatch(/\son[a-z]+=/);
    // The headers that hold the hosted build to this.
    expect(read('public/_headers')).toContain("script-src 'self';");
  });

  it('is styled from the game’s own tokens', () => {
    const css = read('src/styles/base.css');
    const boot = css.slice(css.indexOf('.boot {'), css.indexOf('@keyframes boot-late'));
    expect(boot).toContain('color: var(--muted);');
    expect(boot).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    // The line for a long wait is there from the start when motion is reduced.
    expect(css).toMatch(/\.boot-late \{\s*animation: boot-late 8s both;/);
  });
});
