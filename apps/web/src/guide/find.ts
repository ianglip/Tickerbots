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

/** Every element a locator finds, in the page's order. */
export function findAll(at: string): Element[] {
  if (at.startsWith('label:')) {
    const [want, root] = scope(at.slice(6));
    const out: Element[] = [];
    for (const label of root.querySelectorAll('label')) {
      // A label names its field by `for`, or by wrapping it.
      if (clean(wordsOf(label)) !== want) continue;
      const field = label.htmlFor
        ? document.getElementById(label.htmlFor)
        : label.querySelector('input, select, textarea');
      if (field) out.push(field);
    }
    return out;
  }
  if (at.startsWith('text:')) {
    const [want, root] = scope(at.slice(5));
    return [...root.querySelectorAll<HTMLElement>('button, [role="tab"], a, summary')].filter((el) => {
      // A menu entry carries its name apart from its shortcut; an icon button is named by its label.
      const name = el.dataset.label ?? el.getAttribute('aria-label') ?? clean(el.textContent);
      return name === want || clean(el.textContent) === want;
    });
  }
  if (at.startsWith('switch:')) {
    const [want, root] = scope(at.slice(7));
    return [...root.querySelectorAll('[role="switch"]')].filter((el) => {
      const named = el.getAttribute('aria-labelledby');
      const name = named ? document.getElementById(named)?.textContent : el.getAttribute('aria-label');
      return clean(name) === want;
    });
  }
  if (at.startsWith('ticket:')) {
    const want = at.slice(7);
    return [...document.querySelectorAll('.playbook .tree-canvas .ticket')].filter((el) =>
      (el.getAttribute('aria-label') ?? '').includes(want),
    );
  }
  if (at.startsWith('part:')) {
    const want = at.slice(5);
    return [...document.querySelectorAll('.parts .part')].filter(
      (el) => clean(el.querySelector('.part-name')?.textContent) === want,
    );
  }
  try {
    return [...document.querySelectorAll(at)];
  } catch {
    return [];
  }
}

/** The first element a locator finds, or null. */
export function find(at: string): Element | null {
  if (/^(label|text|switch|ticket|part):/.test(at)) return findAll(at)[0] ?? null;
  try {
    return document.querySelector(at);
  } catch {
    return null;
  }
}
