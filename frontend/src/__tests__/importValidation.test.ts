import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleOfflineApiRequest } from "../lib/offlineBackend";
import { setOfflineStandaloneMode, validateServerUrl } from "../lib/offlineStorage";

const OPERA_GAME = `[Event "Paris"]
[Site "Paris FRA"]
[Date "1858.??.??"]
[White "Paul Morphy"]
[Black "Duke Karl / Count Isouard"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7
8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8
13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`;

const SECOND_VALID_GAME = `[Event "Short Test"]
[White "Alice"]
[Black "Bob"]
[Result "1-0"]

1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0`;

describe("import validation & server URL checks", () => {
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
    const openingsJson = JSON.parse(readFileSync(openingsPath, "utf-8"));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes("openings_bundle.json")) {
          return new Response(JSON.stringify(openingsJson), { status: 200 });
        }
        return new Response("Not found", { status: 404 });
      })
    );
  });

  it("1) empty library + non-chess text -> 0 imported, 0 duplicates, 1 invalid", async () => {
    const res = await handleOfflineApiRequest<any>("/api/games/import/pgn-paste", {
      method: "POST",
      body: JSON.stringify({ pgn: "hello this is not chess" }),
    });
    expect(res.imported_count).toBe(0);
    expect(res.duplicates_skipped).toBe(0);
    expect(res.invalid_skipped).toBe(1);
  });

  it("2) PGN with illegal move (1. e4 e5 2. Ke3) -> counted as invalid", async () => {
    const res = await handleOfflineApiRequest<any>("/api/games/import/pgn-paste", {
      method: "POST",
      body: JSON.stringify({
        pgn: `[Event "Illegal"]\n[White "A"]\n[Black "B"]\n[Result "*"]\n\n1. e4 e5 2. Ke3 *`,
      }),
    });
    expect(res.imported_count).toBe(0);
    expect(res.invalid_skipped).toBe(1);
  });

  it("3) same valid game (Morphy's Opera Game) imported twice -> 1 duplicate skipped", async () => {
    const first = await handleOfflineApiRequest<any>("/api/games/import/pgn-paste", {
      method: "POST",
      body: JSON.stringify({ pgn: OPERA_GAME }),
    });
    expect(first.imported_count).toBe(1);
    expect(first.duplicates_skipped).toBe(0);

    const second = await handleOfflineApiRequest<any>("/api/games/import/pgn-paste", {
      method: "POST",
      body: JSON.stringify({ pgn: OPERA_GAME }),
    });
    expect(second.imported_count).toBe(0);
    expect(second.duplicates_skipped).toBe(1);
  });

  it("4) file with 2 valid games + 1 broken game -> 2 imported, 1 invalid", async () => {
    const firstValid = `[Event "Ruy Lopez Test"]\n[White "Player1"]\n[Black "Player2"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0`;
    const brokenGame = `[Event "Broken"]\n[White "X"]\n[Black "Y"]\n\n1. e4 e5 2. Qh9 *`;
    const combined = `${firstValid}\n\n${brokenGame}\n\n${SECOND_VALID_GAME}`;
    const res = await handleOfflineApiRequest<any>("/api/games/import/pgn-paste", {
      method: "POST",
      body: JSON.stringify({ pgn: combined }),
    });
    expect(res.imported_count).toBe(2);
    expect(res.invalid_skipped).toBe(1);
  });

  it("blocks public http:// with clear https message and allows private home Wi-Fi http://", () => {
    const pub = validateServerUrl("http://example.com:8000");
    expect(pub.valid).toBe(false);
    expect(pub.error).toBe("Public servers must use https://. Only home network addresses can use http://.");

    const priv = validateServerUrl("http://192.168.1.99:8000");
    expect(priv.valid).toBe(true);
    expect(priv.normalized).toBe("http://192.168.1.99:8000");
  });
});
