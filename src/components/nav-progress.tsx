'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

export const NAV_START_EVENT = 'app:nav-start';

export function dispatchNavStart(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(NAV_START_EVENT));
  }
}

export function NavProgress() {
  const pathname = usePathname();
  const [active, setActive] = useState(false);
  const [progress, setProgress] = useState(0);
  const stepTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const safetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    // Route transition finished -> clear bar immediately
    if (stepTimerRef.current) clearTimeout(stepTimerRef.current);
    if (safetyTimerRef.current) clearTimeout(safetyTimerRef.current);
    setActive(false);
    setProgress(0);
  }, [pathname]);

  useEffect(() => {
    function startBar() {
      if (stepTimerRef.current) clearTimeout(stepTimerRef.current);
      if (safetyTimerRef.current) clearTimeout(safetyTimerRef.current);
      setActive(true);
      setProgress(28);
      stepTimerRef.current = setTimeout(() => {
        setProgress(78);
      }, 90);
      safetyTimerRef.current = setTimeout(() => {
        setActive(false);
        setProgress(0);
      }, 8000);
    }

    function handleDocClick(e: MouseEvent) {
      if (e.defaultPrevented || e.button !== 0) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const anchor = (e.target as HTMLElement | null)?.closest('a');
      if (!anchor) return;
      if (anchor.target && anchor.target !== '_self') return;
      const rawHref = anchor.getAttribute('href');
      if (!rawHref || !rawHref.startsWith('/')) return;
      const targetPath = rawHref.split('?')[0].split('#')[0];
      if (targetPath !== pathname) {
        startBar();
      }
    }

    window.addEventListener(NAV_START_EVENT, startBar);
    document.addEventListener('click', handleDocClick, true);
    return () => {
      window.removeEventListener(NAV_START_EVENT, startBar);
      document.removeEventListener('click', handleDocClick, true);
      if (stepTimerRef.current) clearTimeout(stepTimerRef.current);
      if (safetyTimerRef.current) clearTimeout(safetyTimerRef.current);
    };
  }, [pathname]);

  if (!active) return null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed top-0 right-0 left-0 z-50 h-0.5 bg-transparent"
    >
      <div
        className="h-full bg-[#111111] transition-all duration-200 ease-out dark:bg-zinc-100"
        style={{ width: `${progress}%` }}
      />
    </div>
  );
}
