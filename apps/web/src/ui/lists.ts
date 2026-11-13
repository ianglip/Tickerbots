/**
 * Every list on the page as wide as its widest choice.
 *
 * A browser's own list is as wide as its widest choice, whichever one is chosen. A styled list (base.css,
 * Lists: `appearance: base-select`) is only as wide as the choice it shows, so it would grow and shrink as
 * the choice changed and move the fields beside it: the ticket editor's sentence would shift under the
 * pointer, and under the lesson's ghost. This puts the old width back. It measures every choice's words
 * in the list's own type, adds what the list draws besides its words (padding, border, the gap and the
 * chevron), and hands that to base.css as `--list-w`. A list's own `max-width` still caps it.
 *
 * It watches the page for lists coming and going and for their choices changing, so a list added later
 * needs nothing of its own. A browser that draws its own lists is left alone.
 */

const VAR = '--list-w';

let ruler: CanvasRenderingContext2D | null = null;

/** How wide a line of text is in a list's type. */
function measure(list: HTMLSelectElement, text: string): number {
  ruler ??= document.createElement('canvas').getContext('2d');
  if (!ruler) return 0;
  const cs = getComputedStyle(list);
  ruler.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  return ruler.measureText(text).width;
}

const px = (v: string) => Number.parseFloat(v) || 0;

/** Set one list's width from its widest choice. */
function fit(list: HTMLSelectElement): void {
  if (list.options.length === 0) {
    list.style.removeProperty(VAR);
    return;
  }
  let widest = 0;
  for (const o of list.options) widest = Math.max(widest, measure(list, o.label));
  const cs = getComputedStyle(list);
  const icon = getComputedStyle(list, '::picker-icon');
  const rest =
    px(cs.paddingLeft) +
    px(cs.paddingRight) +
    px(cs.borderLeftWidth) +
    px(cs.borderRightWidth) +
    px(cs.columnGap) +
    px(icon.width) +
    px(icon.marginLeft) +
    px(icon.marginRight) +
    px(icon.borderRightWidth);
  // Two pixels to spare: the type's figures are tabular on the page, and a canvas cannot say so.
  const w = `${Math.ceil(widest + rest + 2)}px`;
  if (list.style.getPropertyValue(VAR) !== w) list.style.setProperty(VAR, w);
}

/** Fit every list on the page now, and every list that comes or changes from here on. */
export function fitLists(): void {
  if (typeof CSS === 'undefined' || !CSS.supports('appearance', 'base-select')) return;
  const due = new Set<HTMLSelectElement>();
  let queued = false;
  const later = (list: HTMLSelectElement) => {
    due.add(list);
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      for (const l of due) if (l.isConnected) fit(l);
      due.clear();
    });
  };
  const all = () => {
    for (const l of document.querySelectorAll('select')) later(l);
  };
  const listOf = (n: Node | null): HTMLSelectElement | null => {
    const el = n instanceof Element ? n : (n?.parentElement ?? null);
    return el?.closest('select') ?? null;
  };
  new MutationObserver((records) => {
    for (const r of records) {
      // Words changed inside a choice, or choices came or went.
      const list = listOf(r.target);
      if (list) {
        later(list);
        continue;
      }
      for (const n of r.addedNodes) {
        if (!(n instanceof Element)) continue;
        if (n instanceof HTMLSelectElement) later(n);
        else if (n.firstElementChild) for (const l of n.querySelectorAll('select')) later(l);
      }
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
  all();
  // The game's type loads after the first draw: measure again once it has.
  void document.fonts?.ready.then(all);
}
