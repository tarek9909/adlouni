import { useEffect } from 'react';

/** Keeps the tab title and description right as shoppers move between pages (the server sets them on first load). */
export function useSeo(title: string | undefined, description?: string | null, store = 'Adlouni Stores') {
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
