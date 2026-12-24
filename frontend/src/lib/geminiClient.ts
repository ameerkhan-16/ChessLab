/**
 * Optional client-side Gemini API key helpers.
 * Key is stored strictly in local device storage and never hardcoded or committed.
 * Sent in the `x-goog-api-key` header (never in query URLs).
 */

import { Preferences } from "@capacitor/preferences";
import { isCapacitorNative, writePersistedValue } from "./offlineStorage";

export const GEMINI_STORAGE_KEY = "chesslab_gemini_api_key";

let cachedNativeKey: string | null = null;

export async function hydrateStoredGeminiApiKey(): Promise<string> {
  if (isCapacitorNative()) {
    try {
      const res = await Preferences.get({ key: GEMINI_STORAGE_KEY });
      let val = (res?.value || "").trim();
      if (!val && typeof window !== "undefined") {
        const legacy = (localStorage.getItem(GEMINI_STORAGE_KEY) || "").trim();
        if (legacy) {
          val = legacy;
          await Preferences.set({ key: GEMINI_STORAGE_KEY, value: legacy }).catch(() => {});
        }
      }
      if (typeof window !== "undefined") {
        try {
          localStorage.removeItem(GEMINI_STORAGE_KEY);
        } catch {
          // ignore
        }
      }
      cachedNativeKey = val;
      return cachedNativeKey;
    } catch {
      return cachedNativeKey || "";
    }
  }
  return getStoredGeminiApiKey();
}

export function getStoredGeminiApiKey(): string {
  if (isCapacitorNative()) return cachedNativeKey || "";
  if (typeof window === "undefined") return "";
  try {
    return (localStorage.getItem(GEMINI_STORAGE_KEY) || "").trim();
  } catch {
    return "";
  }
}

export function setStoredGeminiApiKey(key: string): void {
  if (typeof window === "undefined") return;
  const clean = key.trim();
  cachedNativeKey = clean;
  if (isCapacitorNative()) {
    if (clean) {
      Preferences.set({ key: GEMINI_STORAGE_KEY, value: clean }).catch(() => {});
    } else {
      Preferences.remove({ key: GEMINI_STORAGE_KEY }).catch(() => {});
    }
    try {
      localStorage.removeItem(GEMINI_STORAGE_KEY);
    } catch {
      // ignore
    }
    return;
  }
  writePersistedValue(GEMINI_STORAGE_KEY, clean ? clean : null);
}

export function hasLocalGeminiApiKey(): boolean {
  return getStoredGeminiApiKey().length >= 10;
}

export async function testGeminiApiKey(apiKey: string): Promise<{ ok: boolean; message: string }> {
  const clean = apiKey.trim();
  if (!clean) return { ok: false, message: "Enter a Gemini API key first." };
  try {
    const resp = await fetch("https://generativelanguage.googleapis.com/v1beta/models", {
      method: "GET",
      headers: {
        "x-goog-api-key": clean,
      },
    });
    if (resp.ok) {
      return { ok: true, message: "Gemini API key verified and ready." };
    }
    const body = await resp.json().catch(() => null);
    const msg = body?.error?.message || `HTTP ${resp.status}`;
    return { ok: false, message: `Validation failed: ${msg}` };
  } catch (err: any) {
    return { ok: false, message: err?.message || "Network error while checking API key." };
  }
}

export async function askGeminiDirect(params: {
  apiKey: string;
  fen: string;
  question: string;
  skillLevel: string;
  facts?: Record<string, any>;
  moveHistorySan?: string[];
  selectedMove?: {
    san?: string;
    classification?: string;
    cp_loss?: number;
    best_move_san?: string;
  } | null;
  stockfishData?: {
    depth?: number;
    eval_cp?: number | null;
    mate?: number | null;
    best_move_uci?: string | null;
  } | null;
}): Promise<string> {
  const { apiKey, fen, question, skillLevel, facts, moveHistorySan, selectedMove, stockfishData } = params;
  const sysPrompt =
    `You are a concise, accurate chess coach speaking to a ${skillLevel} player. ` +
    `Ground every claim strictly in the verified board & Stockfish data provided.`;

  const contextLines = [
    `FEN: ${fen}`,
    moveHistorySan?.length ? `Moves so far: ${moveHistorySan.slice(-30).join(" ")}` : "",
    stockfishData
      ? `Stockfish depth=${stockfishData.depth ?? "?"} eval_cp=${stockfishData.eval_cp ?? "?"} mate=${stockfishData.mate ?? "none"} best_uci=${stockfishData.best_move_uci ?? "?"}`
      : "",
    selectedMove?.san
      ? `Selected move: ${selectedMove.san} (${selectedMove.classification || "analyzed"}, cp_loss=${selectedMove.cp_loss ?? 0}, best=${selectedMove.best_move_san || "?"})`
      : "",
    facts ? `Verified facts: ${JSON.stringify(facts)}` : "",
    `User question: ${question}`,
  ]
    .filter(Boolean)
    .join("\n");

  const model = "gemini-2.0-flash";
  const resp = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey.trim(),
      },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: sysPrompt }] },
        contents: [{ role: "user", parts: [{ text: contextLines }] }],
        generationConfig: { temperature: 0.4, maxOutputTokens: 500 },
      }),
    }
  );
  if (!resp.ok) {
    const errBody = await resp.json().catch(() => null);
    throw new Error(errBody?.error?.message || `Gemini API error (${resp.status})`);
  }
  const data = await resp.json();
  const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!reply) throw new Error("Gemini returned an empty response.");
  return reply;
}
