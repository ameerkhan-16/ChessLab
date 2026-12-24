import React, { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatFriendlyDate, getDailyPuzzleDateLabel } from "../lib/textUtils";

vi.mock("react-chessboard", () => ({
  Chessboard: () => <div data-testid="mock-chessboard" />,
}));

vi.mock("../lib/api", () => ({
  apiRequest: vi.fn(async (_path: string, opts?: any) => {
    const body = opts?.body ? JSON.parse(opts.body) : {};
    if (!body.fen_a || !body.fen_b || String(body.fen_a).includes("invalid") || String(body.fen_b).includes("invalid")) {
      throw new Error("Invalid FEN");
    }
    return {
      delta: {
        material_cp_diff: 100,
        center_control_diff: 2,
        legal_moves_diff: 4,
        same_epd: false,
      },
    };
  }),
}));

vi.mock("../store/useAppStore", () => ({
  useAppStore: () => ({
    games: [],
    boardThemeId: "classic",
    selectGame: vi.fn(),
    setActiveTab: vi.fn(),
    pushToast: vi.fn(),
  }),
}));

import { ToolsAndCompareView } from "../components/ToolsAndCompareView";

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("Pass 5 bug fixes", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("clears Position Compare results when FEN input changes and after a failed compare", async () => {
    await act(async () => {
      root.render(<ToolsAndCompareView />);
    });

    const compareBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Compare Positions")
    )!;
    expect(compareBtn).toBeTruthy();

    // 1. Run a valid comparison
    await act(async () => {
      compareBtn.click();
    });
    expect(container.textContent).toContain("Material Delta");
    expect(container.textContent).toContain("Same EPD");

    // 2. Edit Position A -> old result clears immediately
    const fenAInput = container.querySelector('input[aria-label="Position A (FEN)"]') as HTMLInputElement;
    await act(async () => {
      setInputValue(fenAInput, "rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1");
    });
    expect(container.textContent).not.toContain("Material Delta");

    // 3. Re-run valid comparison, then enter garbage FEN in Position B and fail compare
    await act(async () => {
      compareBtn.click();
    });
    expect(container.textContent).toContain("Material Delta");

    const fenBInput = container.querySelector('input[aria-label="Position B (FEN)"]') as HTMLInputElement;
    await act(async () => {
      setInputValue(fenBInput, "   garbage-fen   ");
    });
    expect(container.textContent).not.toContain("Material Delta");

    await act(async () => {
      compareBtn.click();
    });
    expect(container.textContent).not.toContain("Material Delta");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Invalid FEN");

    // 4. Editing Position B clears the error
    await act(async () => {
      setInputValue(fenBInput, "");
    });
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it("shows the viewed date for an older Daily Puzzle and 'Today' for today", () => {
    expect(formatFriendlyDate("2026-12-21")).toBe("Mon, 21 Dec 2026");
    expect(getDailyPuzzleDateLabel("2026-12-24", "2026-12-24")).toBe("Today");
    expect(getDailyPuzzleDateLabel("2026-12-21", "2026-12-24")).toBe("Mon, 21 Dec 2026");
    expect(getDailyPuzzleDateLabel(null, "2026-12-24")).toBe("Today");
  });
});
