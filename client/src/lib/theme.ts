import { useCallback, useState } from 'react';

export type Theme = 'light' | 'dark';

/** Light is the default; dark is an opt-in kept across visits. index.html applies it before first paint. */
export const THEME_KEY = 'routescape:theme';

const BACKGROUND: Record<Theme, string> = { light: '#edf1f0', dark: '#0a1118' };

const current = (): Theme => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

export function useTheme() {
  const [theme, setState] = useState<Theme>(current);
  const setTheme = useCallback((next: Theme) => {
    document.documentElement.dataset.theme = next;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BACKGROUND[next]);
    try {
      if (next === 'dark') localStorage.setItem(THEME_KEY, 'dark');
      else localStorage.removeItem(THEME_KEY);
    } catch {
      // Storage unavailable: the choice lasts for this visit only.
    }
    setState(next);
  }, []);
  return { theme, setTheme };
}
