import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askGeminiDirect, testGeminiApiKey } from "../lib/geminiClient";
import {
  getLocalPinHash,
  setLocalPin,
  setLocalPinAsync,
  verifyLocalPinAsync,
} from "../lib/offlineStorage";

describe("Phase 2 security hardening", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, String(v)),
      removeItem: (k: string) => store.delete(k),
      clear: () => store.clear(),
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("hashes local PIN with PBKDF2-SHA256 (>= 100k iterations, random salt)", async () => {
    await setLocalPinAsync("4321");
    const h1 = getLocalPinHash();
    expect(h1.startsWith("pbkdf2$100000$")).toBe(true);
    expect(await verifyLocalPinAsync("4321")).toBe(true);
    expect(await verifyLocalPinAsync("9999")).toBe(false);

    // Random salt guarantees different hashes for the same PIN
    await setLocalPinAsync("4321");
    const h2 = getLocalPinHash();
    expect(h2).not.toBe(h1);
    expect(await verifyLocalPinAsync("4321")).toBe(true);
  });

  it("migrates legacy FNV-1a PIN to PBKDF2 on correct entry", async () => {
    setLocalPin("2468");
    const legacy = getLocalPinHash();
    expect(legacy.startsWith("p_")).toBe(true);

    // Wrong PIN must not migrate
    expect(await verifyLocalPinAsync("0000")).toBe(false);
    expect(getLocalPinHash()).toBe(legacy);

    // Correct PIN verifies and migrates to PBKDF2
    expect(await verifyLocalPinAsync("2468")).toBe(true);
    const upgraded = getLocalPinHash();
    expect(upgraded.startsWith("pbkdf2$100000$")).toBe(true);
    expect(await verifyLocalPinAsync("2468")).toBe(true);
  });

  it("sends Gemini API key in x-goog-api-key header, never in URL query string", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: "Play e4." }] } }],
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const apiKey = "AIzaTestSecretKey123456";
    await testGeminiApiKey(apiKey);
    const [testUrl, testInit] = fetchMock.mock.calls[0];
    expect(String(testUrl)).not.toContain("key=");
    expect(String(testUrl)).not.toContain(apiKey);
    expect(testInit.headers["x-goog-api-key"]).toBe(apiKey);

    await askGeminiDirect({
      apiKey,
      fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
      question: "Best opening move?",
      skillLevel: "intermediate",
    });
    const [genUrl, genInit] = fetchMock.mock.calls[1];
    expect(String(genUrl)).not.toContain("key=");
    expect(String(genUrl)).not.toContain(apiKey);
    expect(genInit.headers["x-goog-api-key"]).toBe(apiKey);
  });
});
