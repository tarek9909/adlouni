import { useEffect } from 'react';

/** The store's name until the settings arrive: the one fallback every page and the footer use. */
export const DEFAULT_STORE_NAME = 'Adlouni';

/** Keeps the tab title and description right as shoppers move between pages (the server sets them on first load). */
export function useSeo(title: string | undefined, description?: string | null, store = DEFAULT_STORE_NAME) {
  useEffect(() => {
    if (!title) return;
    document.title = title === store ? store : `${title} · ${store}`;
    if (description) {
      let m = document.querySelector<HTMLMetaElement>('meta[name="description"]');
      if (!m) {
        m = document.createElement('meta');
        m.name = 'description';
        document.head.appendChild(m);
      }
      m.content = description.slice(0, 160);
    }
  }, [title, description, store]);
}
