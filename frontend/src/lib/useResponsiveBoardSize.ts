import { useEffect, useState } from "react";

/**
 * Dynamically computes an optimal square chessboard size (px) that keeps the board,
 * eval bar, coach bubble, and primary action buttons above the fold on both
 * half-screen desktop windows (680-1100px) and shorter laptop viewports.
 */
export function useResponsiveBoardSize(maxWidth = 480, reservedHeight = 250): number {
  const compute = () => {
    if (typeof window === "undefined") return maxWidth;
    const vhCap = window.innerHeight - reservedHeight;
    const isSplitLayout = window.innerWidth >= 768;
    const vwCap = isSplitLayout
      ? Math.floor(window.innerWidth * 0.45) - 48
      : window.innerWidth - 60;
    return Math.max(220, Math.min(maxWidth, vhCap, vwCap));
  };

  const [size, setSize] = useState<number>(compute);

  useEffect(() => {
    const onResize = () => setSize(compute());
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [maxWidth, reservedHeight]);

  return size;
}
