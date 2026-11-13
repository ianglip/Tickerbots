/**
 * The options menu: what you can do with the thing under the pointer. It opens
 * where you asked for it (right-click, the menu key, or an options button),
 * stays inside the window, and works from the keyboard: arrows move, Enter
 * picks, Escape closes and hands focus back. Long lists (every part you can
 * add) open as a second page with a way back, never as a hover submenu. A menu
 * about a ticket or a part opens with that ticket's head, in its kind's colour.
 */
import { type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import '../styles/menu.css';

export interface MenuItem {
  label: string;
  /** The keyboard shortcut, shown at the right edge. */
  hint?: string;
  /** A mark in front of the label (a part's icon). */
  mark?: ReactNode;
  disabled?: boolean;
  danger?: boolean;
  /** Present on toggles: the item is a checkbox and shows a tick when true. */
  checked?: boolean;
  /** Leave the menu open after running (toggles, zoom steps). */
  keepOpen?: boolean;
  run?: () => void;
  /** A second page of entries, opened in place. */
  sub?: MenuEntry[];
}

export type MenuEntry = MenuItem | { sep: true } | { head: string };

/** What a menu is about, when it is a ticket or a part: its kind, and the word its card leads with. */
export interface MenuAbout {
  kind: 'check' | 'action' | 'logic';
  /** "If", "Do", "Memory", or "Part". */
  lead: string;
}

export interface MenuPoint {
  x: number;
  y: number;
}

/** Where to open a menu for an event: the pointer, or the element itself when the keyboard asked. */
export function menuPoint(e: { clientX: number; clientY: number; currentTarget: Element }): MenuPoint {
  if (e.clientX || e.clientY) return { x: e.clientX, y: e.clientY };
  const r = e.currentTarget.getBoundingClientRect();
  return { x: r.left + Math.min(24, r.width / 2), y: r.top + r.height / 2 };
}

/** The keys that ask for an options menu: the menu key, or Shift+F10. */
export function isMenuKey(e: { key: string; shiftKey: boolean }): boolean {
  return e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10');
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** A shortcut as this platform writes it: keys('D') is "Ctrl+D" or "⌘D". */
export function keys(key: string, shift = false): string {
  return isMac ? `${shift ? '⇧' : ''}⌘${key}` : `Ctrl+${shift ? 'Shift+' : ''}${key}`;
}

const MARGIN = 8;

export function ContextMenu({
  at,
  label,
  title,
  about,
  items,
  onClose,
}: {
  at: MenuPoint;
  /** The menu's accessible name. */
  label: string;
  /** What the menu is about, shown along its top edge. */
  title?: string;
  /** The ticket or part the title names, so the title is drawn as that ticket's head. */
  about?: MenuAbout | null;
  items: MenuEntry[];
  onClose: () => void;
}) {
  const el = useRef<HTMLDivElement | null>(null);
  /** The index of the entry whose second page is open. */
  const [page, setPage] = useState<number | null>(null);
  const parent = page === null ? null : (items[page] as MenuItem | undefined);
  const entries = parent?.sub ?? items;
  const close = useRef(onClose);
  close.current = onClose;

  // Hand focus back to whatever opened the menu, if it is still there.
  useLayoutEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const node = el.current;
    return () => {
      if (opener?.isConnected && node?.contains(document.activeElement))
        opener.focus({ preventScroll: true });
    };
  }, []);

  // Keep the whole menu inside the window, on every page.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measured when the page or its length changes
  useLayoutEffect(() => {
    const node = el.current;
    if (!node) return;
    const r = node.getBoundingClientRect();
    const x = Math.max(MARGIN, Math.min(at.x, window.innerWidth - r.width - MARGIN));
    const y = Math.max(MARGIN, Math.min(at.y, window.innerHeight - r.height - MARGIN));
    node.style.left = `${x}px`;
    node.style.top = `${y}px`;
  }, [at.x, at.y, page, entries.length]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: focus moves when the page changes
  useEffect(() => {
    const node = el.current;
    if (!node) return;
    node.scrollTop = 0;
    const first = node.querySelector<HTMLElement>('.menu-item:not(:disabled)');
    (first ?? node).focus({ preventScroll: true });
  }, [page]);

  useEffect(() => {
    const away = (e: Event) => {
      if (!el.current?.contains(e.target as Node)) close.current();
    };
    const gone = () => close.current();
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('wheel', away, true);
    window.addEventListener('resize', gone);
    window.addEventListener('blur', gone);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('wheel', away, true);
      window.removeEventListener('resize', gone);
      window.removeEventListener('blur', gone);
    };
  }, []);

  const pick = (item: MenuItem, index: number) => {
    if (item.sub) {
      setPage(index);
      return;
    }
    item.run?.();
    if (!item.keepOpen) onClose();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const node = el.current;
    if (!node) return;
    const all = [...node.querySelectorAll<HTMLElement>('.menu-item:not(:disabled)')];
    const here = all.indexOf(document.activeElement as HTMLElement);
    const go = (k: number) => {
      e.preventDefault();
      all[(k + all.length) % all.length]?.focus();
    };
    if (e.key === 'ArrowDown') go(here + 1);
    else if (e.key === 'ArrowUp') go(here <= 0 ? all.length - 1 : here - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(all.length - 1);
    else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowLeft' && page !== null) {
      e.preventDefault();
      setPage(null);
    } else if (e.key === 'ArrowRight' && all[here]?.getAttribute('aria-haspopup')) {
      e.preventDefault();
      all[here]!.click();
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && e.key !== ' ') {
      // Type a letter to jump to the next entry that starts with it.
      const ch = e.key.toLowerCase();
      const from = here + 1;
      const hit = [...all.slice(from), ...all.slice(0, from)].find((b) =>
        (b.dataset.label ?? '').toLowerCase().startsWith(ch),
      );
      if (hit) {
        e.preventDefault();
        hit.focus();
      }
    }
  };

  const rows: ReactNode[] = [];
  for (let k = 0; k < entries.length; k += 1) {
    const entry = entries[k]!;
    if ('sep' in entry) rows.push(<hr className="menu-sep" key={`sep${k}`} />);
    else if ('head' in entry)
      rows.push(
        <div className="menu-head" key={`head${k}`}>
          {entry.head}
        </div>,
      );
    else {
      const face = (
        <>
          <span className="menu-tick" aria-hidden="true">
            {entry.checked ? '✓' : ''}
          </span>
          {entry.mark}
          <span className="menu-label">{entry.label}</span>
          {entry.sub ? (
            <span className="menu-more" aria-hidden="true" />
          ) : (
            entry.hint && <span className="menu-hint">{entry.hint}</span>
          )}
        </>
      );
      const props = {
        className: `menu-item${entry.danger ? ' danger' : ''}`,
        'data-label': entry.label,
        tabIndex: -1,
        disabled: entry.disabled,
        onClick: () => pick(entry, k),
      };
      rows.push(
        entry.checked === undefined ? (
          <button
            type="button"
            key={`item${k}`}
            role="menuitem"
            aria-haspopup={entry.sub ? 'menu' : undefined}
            {...props}
          >
            {face}
          </button>
        ) : (
          <button
            type="button"
            key={`item${k}`}
            role="menuitemcheckbox"
            aria-checked={entry.checked}
            {...props}
          >
            {face}
          </button>
        ),
      );
    }
  }

  return createPortal(
    <div
      className="menu pop"
      role="menu"
      aria-label={parent ? parent.label : label}
      tabIndex={-1}
      ref={el}
      style={{ left: at.x, top: at.y }}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
    >
      {parent ? (
        <button type="button" role="menuitem" className="menu-item menu-back" onClick={() => setPage(null)}>
          <span className="menu-tick" aria-hidden="true">
            <span className="menu-less" />
          </span>
          <span className="menu-label">{parent.label}</span>
          <span className="menu-hint">Back</span>
        </button>
      ) : (
        title && (
          <div className="menu-title" data-kind={about?.kind}>
            {about && <span className="menu-lead">{about.lead}</span>}
            <span className="menu-says">{title}</span>
          </div>
        )
      )}
      {rows}
    </div>,
    document.body,
  );
}
