import React, { createContext, useContext, useEffect, useState } from 'react';

const ThemeContext = createContext(undefined);
const STORAGE_KEY = 'theme';
// The colour kit: 'mono' (view.md's black and white, the default) or 'beige' (the warm one OpenDeX had before).
const PALETTE_KEY = 'palette';
export const PALETTES = ['mono', 'beige'];

// Read synchronously: the first render already knows the saved theme (public/theme-init.js applied the class before the first
// paint; this keeps React's state in step with it instead of starting at 'light' and correcting itself after mount).
function readSavedTheme() {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

function readSavedPalette() {
  try {
    return window.localStorage.getItem(PALETTE_KEY) === 'beige' ? 'beige' : 'mono';
  } catch {
    return 'mono';
  }
}

/** One class per kit on <html>: `palette-mono` carries the black-and-white tokens (index.css), beige is the base set. */
function applyPalette(palette) {
  const root = document.documentElement;
  root.classList.toggle('palette-mono', palette === 'mono');
  root.classList.toggle('palette-beige', palette === 'beige');
}

export function ThemeProvider({ children }) {
  const [theme, setTheme] = useState(readSavedTheme);
  const [palette, setPaletteState] = useState(readSavedPalette);
  const setPalette = (next) => setPaletteState(next === 'beige' ? 'beige' : 'mono');

  useEffect(() => {
    try {
      window.localStorage.setItem(PALETTE_KEY, palette);
    } catch {
      /* storage blocked: the choice lasts for this run only */
    }
    applyPalette(palette);
  }, [palette]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      /* storage blocked: the choice lasts for this run only */
    }
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  // The other webview (main window ⇄ tray panel) changed it.
  useEffect(() => {
    const onStorage = (event) => {
      if (event.key === STORAGE_KEY) setTheme(readSavedTheme());
      if (event.key === PALETTE_KEY) setPaletteState(readSavedPalette());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  };

  return (
    <ThemeContext.Provider value={{ theme, setTheme, toggleTheme, isDark: theme === 'dark', palette, setPalette }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
}
