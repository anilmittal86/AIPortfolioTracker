'use client';

import { Moon, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';

function applyTheme(dark: boolean): void {
  const root = document.documentElement;
  root.classList.toggle('dark', dark);
  root.style.colorScheme = dark ? 'dark' : 'light';
}

export function ThemeToggle() {
  const [mounted, setMounted] = useState(false);
  const [isDark, setIsDark] = useState(false);

  useEffect(() => {
    setMounted(true);
    setIsDark(document.documentElement.classList.contains('dark'));

    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const handleMediaChange = (e: MediaQueryListEvent) => {
      try {
        const stored = localStorage.getItem('theme');
        if (stored === 'light' || stored === 'dark') return;
      } catch {
        // Ignore storage errors
      }
      applyTheme(e.matches);
      setIsDark(e.matches);
    };

    const handleStorage = (e: StorageEvent) => {
      if (e.key !== 'theme') return;
      const nextDark =
        e.newValue === 'dark' || (e.newValue !== 'light' && media.matches);
      applyTheme(nextDark);
      setIsDark(nextDark);
    };

    media.addEventListener('change', handleMediaChange);
    window.addEventListener('storage', handleStorage);
    return () => {
      media.removeEventListener('change', handleMediaChange);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  function toggleTheme() {
    const nextDark = !document.documentElement.classList.contains('dark');
    applyTheme(nextDark);
    setIsDark(nextDark);
    try {
      localStorage.setItem('theme', nextDark ? 'dark' : 'light');
    } catch {
      // Ignore storage errors
    }
  }

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={
        mounted
          ? isDark
            ? 'Switch to light mode'
            : 'Switch to dark mode'
          : 'Toggle color theme'
      }
      title={
        mounted
          ? isDark
            ? 'Switch to light mode'
            : 'Switch to dark mode'
          : 'Toggle color theme'
      }
      className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-transparent text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-950 sm:h-8 sm:w-8 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-50"
    >
      <Moon className="h-3.5 w-3.5 dark:hidden" aria-hidden="true" />
      <Sun className="hidden h-3.5 w-3.5 dark:block" aria-hidden="true" />
    </button>
  );
}
