/**
 * The language-model providers the game server knows, shared by every part of the page that shows
 * them: the AI keys section of Options and the news desk's model picker. One fetch feeds them all, and
 * a `refresh()` after a key is saved or removed updates them together.
 *
 * No key is ever held here. The server only says whether it has one, and how it ends.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import { AiError, listProviders, type ProvidersResponse } from './api.ts';

export interface ProvidersState {
  /** The last list the server sent: null until the first one arrives. A failed refresh keeps it. */
  data: ProvidersResponse | null;
  /** Why the latest fetch failed, in a sentence that is safe to show. Null when it worked. */
  error: string | null;
  loading: boolean;
  /** Fetch the list again. Resolves once the newest fetch has settled, and never rejects. */
  refresh(): Promise<void>;
}

/** Counts fetches, so an answer that a newer request overtook is dropped. */
let latest = 0;
let newest: Promise<void> = Promise.resolve();

const useProvidersStore = create<ProvidersState>((set) => ({
  data: null,
  error: null,
  loading: false,
  refresh: () => {
    latest += 1;
    const mine = latest;
    set({ loading: true });
    const done = listProviders()
      .then(
        (data) => {
          if (mine === latest) set({ data, error: null, loading: false });
        },
        (err: unknown) => {
          if (mine !== latest) return;
          const error = err instanceof AiError ? err.message : 'The list of providers did not load.';
          set({ error, loading: false });
        },
      )
      // Overtaken: the caller is waiting for the list as it is now, which the newer fetch brings.
      .then(() => (mine === latest ? undefined : newest));
    newest = done;
    return done;
  },
}));

/** The list right now, for code outside React. It fetches nothing. */
export function providersSnapshot(): ProvidersState {
  return useProvidersStore.getState();
}

/** Fetch the list again, for code outside React. Every `useProviders()` on the page sees the answer. */
export function refreshProviders(): Promise<void> {
  return useProvidersStore.getState().refresh();
}

/**
 * The shared list. The first component to use it fetches it; later ones get the same list without
 * asking again, unless the last fetch failed, which a new arrival retries.
 */
export function useProviders(): ProvidersState {
  const state = useProvidersStore();
  useEffect(() => {
    const s = useProvidersStore.getState();
    if ((s.data === null || s.error !== null) && !s.loading) void s.refresh();
  }, []);
  return state;
}
