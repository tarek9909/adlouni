import { useEffect, useState } from 'react';

export const GRID_KEY = 'adl:grid';

/** The photos-per-row the shopper chose last (2, 3 or 4), or 0 for "the page's own default". */
export function readGrid(): number {
  try {
    const n = Number(sessionStorage.getItem(GRID_KEY));
    return n === 2 || n === 3 || n === 4 ? n : 0;
  } catch {
    return 0;
  }
}

/**
 * The 2 / 3 / 4 per row choice. The first render always uses the default, which is what the server
 * drew; the saved choice is read after the page has mounted, so the browser's first render matches
 * the server's HTML (reading storage in the initial state made React hydrate a different grid).
 */
export function useGridChoice(): [number, (n: number) => void] {
  const [grid, setGrid] = useState(0);
  useEffect(() => setGrid(readGrid()), []);
  const pick = (n: number) => {
    setGrid(n);
    try {
      sessionStorage.setItem(GRID_KEY, String(n));
    } catch {
      /* private mode: the choice lasts until the page is left */
    }
  };
  return [grid, pick];
}
