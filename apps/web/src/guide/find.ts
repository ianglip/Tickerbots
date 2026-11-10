/**
 * Locators: how a lesson names a control on the page. A locator is a CSS selector, or one of:
 *
 *   label:Test                 the field labelled "Test"
 *   label:Test@.inspector      the same, looked for inside `.inspector`
 *   text:Run session           the button, tab, link or menu entry whose text is exactly that
 *   text:Maker@.fund-tabs      the same, looked for inside `.fund-tabs`
 *   text:Duplicate@.menu       an entry of the open menu
 *   switch:Compact tickets     the on/off switch with that name (the options menu)
 *   ticket:Open P&L            the ticket on the board whose sentence contains that
 *   part:Open P&L              the part in the parts list with that name
 *
 * Labels and texts are what the player reads, so a lesson's steps stay true when a class name changes.
 */

function scope(at: string): [string, ParentNode] {
  const cut = at.lastIndexOf('@');
  if (cut < 0) return [at, document];
  return [at.slice(0, cut), document.querySelector(at.slice(cut + 1)) ?? document];
}

const clean = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();

/** A label's own words, without the text of a field it wraps (a list's options, say). */
function wordsOf(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
  if (!(node instanceof Element) || node.matches('input, select, textarea, button')) return '';
  return [...node.childNodes].map(wordsOf).join(' ');
}

export function find(at: string): Element | null {
  if (at.startsWith('label:')) {
    const [want, root] = scope(at.slice(6));
    for (const label of root.querySelectorAll('label')) {
      // A label names its field by `for`, or by wrapping it.
      if (clean(wordsOf(label)) !== want) continue;
      const field = label.htmlFor
        ? document.getElementById(label.htmlFor)
        : label.querySelector('input, select, textarea');
      if (field) return field;
    }
    return null;
  }
  if (at.startsWith('text:')) {
    const [want, root] = scope(at.slice(5));
    for (const el of root.querySelectorAll<HTMLElement>('button, [role="tab"], a, summary')) {
      // A menu entry carries its name apart from its shortcut; an icon button is named by its label.
      const name = el.dataset.label ?? el.getAttribute('aria-label') ?? clean(el.textContent);
      if (name === want || clean(el.textContent) === want) return el;
    }
    return null;
  }
  if (at.startsWith('switch:')) {
    const [want, root] = scope(at.slice(7));
    for (const el of root.querySelectorAll('[role="switch"]')) {
      const named = el.getAttribute('aria-labelledby');
      const name = named ? document.getElementById(named)?.textContent : el.getAttribute('aria-label');
      if (clean(name) === want) return el;
    }
    return null;
  }
  if (at.startsWith('ticket:')) {
    const want = at.slice(7);
    for (const el of document.querySelectorAll('.playbook .tree-canvas .ticket')) {
      if ((el.getAttribute('aria-label') ?? '').includes(want)) return el;
    }
    return null;
  }
  if (at.startsWith('part:')) {
    const want = at.slice(5);
    for (const el of document.querySelectorAll('.parts .part')) {
      if (clean(el.querySelector('.part-name')?.textContent) === want) return el;
    }
    return null;
  }
  try {
    return document.querySelector(at);
  } catch {
    return null;
  }
}
