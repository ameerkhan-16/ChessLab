import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BOT_ROSTER, chooseBotMoveFromEval, getBotStrengthConfig } from "../lib/bots";
import { getStoredGeminiApiKey, hasLocalGeminiApiKey, setStoredGeminiApiKey } from "../lib/geminiClient";
import { handleOfflineApiRequest } from "../lib/offlineBackend";
import {
  getPuzzleResumeState,
  getSolvedPuzzleIds,
  markPuzzleIdSolved,
  savePuzzleResumeState,
  setLocalPin,
  setOfflineStandaloneMode,
  verifyLocalPin,
} from "../lib/offlineStorage";
import { formatEtaLabel, getLocalDateString, normalizeSearchText } from "../lib/textUtils";
import {
  getSoundVolume,
  getVoiceVolume,
  isHapticsEnabled,
  setHapticsEnabled,
  setSoundVolume,
  setVoiceVolume,
} from "../lib/soundAndVoice";

describe("v4 features & fixes", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, String(v)),
      removeItem: (k: string) => store.delete(k),
      clear: () => store.clear(),
    });
    setOfflineStandaloneMode(true);
    const trainingPath = resolve(__dirname, "../../public/offline-data/training_bundle.json");
    const openingsPath = resolve(__dirname, "../../public/offline-data/openings_bundle.json");
    const trainingJson = JSON.parse(readFileSync(trainingPath, "utf-8"));
    const openingsJson = JSON.parse(readFileSync(openingsPath, "utf-8"));

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("training_bundle.json")) {
          return new Response(JSON.stringify(trainingJson), { status: 200 });
        }
        if (url.includes("openings_bundle.json")) {
          return new Response(JSON.stringify(openingsJson), { status: 200 });
        }
        return new Response("Not found", { status: 404 });
      })
    );
  });

  it("normalizes accents so reti/ret/Réti return Réti Opening with variations", async () => {
    expect(normalizeSearchText("Réti Opening")).toBe("reti opening");
    expect(normalizeSearchText("Grünfeld Defense")).toBe("grunfeld defense");

    for (const q of ["reti", "Réti", "ret"]) {
      const fams = await handleOfflineApiRequest<any[]>(
        `/api/explorer/families?q=${encodeURIComponent(q)}`
      );
      const reti = fams.find((f) => normalizeSearchText(f.name).includes("reti opening"));
      expect(reti, `expected Réti Opening for query=${q}`).toBeTruthy();

      const tree = await handleOfflineApiRequest<any>(
        `/api/explorer/families/${encodeURIComponent(reti.slug)}/tree`
      );
      expect(tree.total_variations).toBeGreaterThanOrEqual(40);
      expect(tree.major_variations.some((v: any) => v.name.includes("Réti Gambit"))).toBe(true);
    }

    const grunfeld = await handleOfflineApiRequest<any[]>("/api/explorer/families?q=grunfeld");
    expect(grunfeld.some((f) => f.name.includes("Grünfeld"))).toBe(true);
  });

  it("calibrates beginner bots with MultiPV blunder pool and UCI_LimitStrength", () => {
    const rusty = BOT_ROSTER.find((b) => b.id === "bot-rusty")!;
    const rustyCfg = getBotStrengthConfig(rusty);
    expect(rustyCfg.limitStrength).toBe(true);
    expect(rustyCfg.skillLevel).toBe(0);
    expect(rustyCfg.multiPv).toBeGreaterThanOrEqual(4);
    expect(rustyCfg.blunderChance).toBeGreaterThan(0.3);

    const picked = chooseBotMoveFromEval(
      rusty,
      {
        best_move_uci: "e2e4",
        multipv: [
          { pv_uci: ["e2e4"] },
          { pv_uci: ["d2d4"] },
          { pv_uci: ["c2c4"] },
          { pv_uci: ["h2h4"] },
          { pv_uci: ["a2a4"] },
        ],
      },
      () => 0.1 // triggers blunder branch
    );
    expect(picked).not.toBe("e2e4");
    expect(["h2h4", "a2a4"]).toContain(picked);

    const carlsen = BOT_ROSTER.find((b) => b.id === "bot-carlsen")!;
    const carlsenCfg = getBotStrengthConfig(carlsen);
    expect(carlsenCfg.blunderChance).toBe(0);
    expect(carlsenCfg.skillLevel).toBe(20);
  });

  it("persists solved puzzle IDs, resume position, local PIN, and optional Gemini key", () => {
    markPuzzleIdSolved("cl-matein2-0001");
    expect(getSolvedPuzzleIds().has("cl-matein2-0001")).toBe(true);

    savePuzzleResumeState({ tier: "intermediate", modeTheme: "mate:2", genIdx: 7, genPuzzleKey: "abc" });
    expect(getPuzzleResumeState()).toEqual({
      tier: "intermediate",
      modeTheme: "mate:2",
      side: "all",
      genIdx: 7,
      genPuzzleKey: "abc",
    });

    setLocalPin("2468");
    expect(verifyLocalPin("2468")).toBe(true);
    expect(verifyLocalPin("0000")).toBe(false);

    expect(hasLocalGeminiApiKey()).toBe(false);
    setStoredGeminiApiKey("AIzaSyTESTKEY123456");
    expect(hasLocalGeminiApiKey()).toBe(true);
    expect(getStoredGeminiApiKey()).toBe("AIzaSyTESTKEY123456");
    setStoredGeminiApiKey("");
    expect(hasLocalGeminiApiKey()).toBe(false);
  });

  it("formats live ETA labels and local device date cleanly", () => {
    expect(formatEtaLabel(null)).toBe("");
    expect(formatEtaLabel(18000)).toBe("~18s left");
    expect(formatEtaLabel(75000)).toBe("~1m 15s left");
    expect(getLocalDateString(new Date(2026, 11, 19))).toBe("2026-12-19");
  });

  it("returns complete offline analytics schema with no null historical_comparison crash", async () => {
    const res = await handleOfflineApiRequest<any>("/api/analytics/player?time_class=all&color=all&player=all");
    expect(res.historical_comparison?.earlier?.games).toBeTypeOf("number");
    expect(res.historical_comparison?.recent?.games).toBeTypeOf("number");
    expect(res.blunder_stats?.reviewed_games).toBeTypeOf("number");
    expect(Array.isArray(res.available_players)).toBe(true);
  });

  it("persists boosted sound/voice volumes and haptics preference", () => {
    expect(getSoundVolume()).toBeCloseTo(0.9, 2);
    expect(getVoiceVolume()).toBeCloseTo(1.0, 2);
    setSoundVolume(0.65);
    setVoiceVolume(0.8);
    expect(getSoundVolume()).toBeCloseTo(0.65, 2);
    expect(getVoiceVolume()).toBeCloseTo(0.8, 2);
    setSoundVolume(2);
    expect(getSoundVolume()).toBe(1);
    setSoundVolume(-1);
    expect(getSoundVolume()).toBe(0);

    expect(isHapticsEnabled()).toBe(true);
    setHapticsEnabled(false);
    expect(isHapticsEnabled()).toBe(false);
  });

  it("imports continuous back-to-back games vs same opponent when unique URLs differ", async () => {
    const pgnA = `[Event "Live Chess"]\n[White "Ameerkhan16"]\n[Black "RematchBot"]\n[Result "1-0"]\n[Date "2026.12.19"]\n[StartTime "10:00:00"]\n[Link "https://www.chess.com/game/live/100001"]\n\n1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0`;
    const pgnB = `[Event "Live Chess"]\n[White "Ameerkhan16"]\n[Black "RematchBot"]\n[Result "1-0"]\n[Date "2026.12.19"]\n[StartTime "10:02:00"]\n[Link "https://www.chess.com/game/live/100002"]\n\n1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0`;

    const res1 = await handleOfflineApiRequest<any>("/api/games/import/pgn-paste", {
      method: "POST",
      body: JSON.stringify({ pgn: `${pgnA}\n\n${pgnB}`, skip_duplicates: true }),
    });
    expect(res1.imported_count).toBe(2);
    expect(res1.duplicates_skipped).toBe(0);

    // Re-importing game A should now be skipped cleanly
    const res2 = await handleOfflineApiRequest<any>("/api/games/import/pgn-paste", {
      method: "POST",
      body: JSON.stringify({ pgn: pgnA, skip_duplicates: true }),
    });
    expect(res2.imported_count).toBe(0);
    expect(res2.duplicates_skipped).toBe(1);
  });
});
