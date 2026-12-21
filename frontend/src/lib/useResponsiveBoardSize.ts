import { useEffect, useRef, useState } from "react";

/**
 * Dynamically computes an optimal square chessboard size (px) that keeps the board,
 * eval bar, header, player bars, and primary action buttons fitting within 100dvh.
 *
 * - Debounces resize updates (150ms) to avoid jitter.
 * - Ignores height changes smaller than 80px when width is unchanged (mobile browser URL bars).
 * - Accepts a measured `reservedHeight` (e.g. from ResizeObserver on surrounding chrome).
 */
export function useResponsiveBoardSize(maxWidth = 480, reservedHeight = 250): number {
  const lastStableRef = useRef<{ w: number; h: number } | null>(null);

  const computeFor = (w: number, h: number, reserved: number) => {
    const vhCap = h - reserved;
    const isSplitLayout = w >= 768;
    const vwCap = isSplitLayout
      ? Math.floor(w * 0.5) - 48
      : w - 32;
    return Math.max(220, Math.min(maxWidth, Math.floor(Math.min(vhCap, vwCap))));
  };

  const getViewport = () => {
    if (typeof window === "undefined") return { w: 1024, h: 768 };
    const w = window.innerWidth;
    // Prefer layout viewport height (matches 100dvh closely and avoids innerHeight bar flicker)
    const h = document.documentElement?.clientHeight || window.innerHeight;
    return { w, h };
  };

  const [size, setSize] = useState<number>(() => {
    const { w, h } = getViewport();
    lastStableRef.current = { w, h };
    return computeFor(w, h, reservedHeight);
  });

  useEffect(() => {
    const { w, h } = getViewport();
    lastStableRef.current = { w, h };
    setSize(computeFor(w, h, reservedHeight));
  }, [maxWidth, reservedHeight]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onResize = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        const { w, h } = getViewport();
        const prev = lastStableRef.current;
        if (prev && w === prev.w && Math.abs(h - prev.h) < 80) {
          // Ignore small height shifts (mobile browser URL bar showing/hiding)
          return;
        }
        lastStableRef.current = { w, h };
        setSize(computeFor(w, h, reservedHeight));
      }, 150);
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
    };
  }, [maxWidth, reservedHeight]);

  return size;
}
