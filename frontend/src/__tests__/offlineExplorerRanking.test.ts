import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Chess } from "chess.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleOfflineApiRequest } from "../lib/offlineBackend";
import { rankBookContinuations } from "../lib/offlineExplorerRanking";
import { fenToEpd } from "../lib/offlineReviewEngine";
import { setOfflineStandaloneMode } from "../lib/offlineStorage";

function fenAfter(moves: string[]): string {
  const c = new Chess();
  for (const m of moves) c.move(m);
  return c.fen();
}

describe("offline explorer book ranking", () => {
  let openingsJson: any;

  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, String(v)),
      removeItem: (k: string) => store.delete(k),
      clear: () => store.clear(),
    });
    setOfflineStandaloneMode(true);

    const openingsPath = resolve(__dirname, "../../public/offline-data/openings_bundle.json");
    openingsJson = JSON.parse(readFileSync(openingsPath, "utf-8"));

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("openings_bundle.json")) {
          return new Response(JSON.stringify(openingsJson), { status: 200 });
        }
        // Simulate offline / Lichess API unavailable
        throw new Error("Network offline");
      })
    );
  });

  const getRankedSans = (moves: string[]): string[] => {
    const fen = fenAfter(moves);
    const epd = fenToEpd(fen);
    const cont: string[] = openingsJson.book_continuations[epd] || [];
    return rankBookContinuations(
      cont,
      fen,
      openingsJson.book_edge_scores,
      openingsJson.eco_by_epd
    ).map((m) => m.san);
  };

  it("ranks start position with e4 and d4 in the top 2", () => {
    const top = getRankedSans([]);
    expect(top.slice(0, 2)).toEqual(expect.arrayContaining(["e4", "d4"]));
  });

  it("ranks 1.e4 with c5 first and e5, e6, c6 in the top 4", () => {
    const top = getRankedSans(["e4"]);
    expect(top[0]).toBe("c5");
    expect(top.slice(0, 4)).toEqual(expect.arrayContaining(["c5", "e5", "e6", "c6"]));
  });

  it("ranks 1.e4 e5 with Nf3 first", () => {
    const top = getRankedSans(["e4", "e5"]);
    expect(top[0]).toBe("Nf3");
  });

  it("ranks 1.e4 e5 2.Nf3 with Nc6 first", () => {
    const top = getRankedSans(["e4", "e5", "Nf3"]);
    expect(top[0]).toBe("Nc6");
  });

  it("ranks 1.d4 with Nf6 and d5 in the top 2", () => {
    const top = getRankedSans(["d4"]);
    expect(top.slice(0, 2)).toEqual(expect.arrayContaining(["Nf6", "d5"]));
  });

  it("uses ECO line counts for positions outside the popularity table", () => {
    // Ruy Lopez Morphy Defense: 1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 4.Ba4 -> Nf6 is main line
    const top = getRankedSans(["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Ba4"]);
    expect(top[0]).toBe("Nf6");
  });

  it("returns ranked book-estimate moves via /api/explorer/lichess offline fallback", async () => {
    const fen = fenAfter(["e4", "e5"]);
    const res = await handleOfflineApiRequest<any>(
      `/api/explorer/lichess?fen=${encodeURIComponent(fen)}&source=masters`
    );
    expect(res.fallback_used).toBe(true);
    expect(res.status_note.toLowerCase()).toContain("book estimate");
    expect(res.moves[0].san).toBe("Nf3");
    expect(res.moves[0].is_book_estimate).toBe(true);
    expect(res.moves[0].popularity_pct).toBeGreaterThan(0);
  });
});
