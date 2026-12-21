import {
  handleOfflineApiRequest,
  handleOfflineDownload,
  handleOfflineNdjsonImport,
} from "./offlineBackend";
import { getServerUrl, isOfflineStandaloneMode } from "./offlineStorage";

let authToken: string | null = localStorage.getItem("chesslab_token");

export function setAuthToken(token: string | null) {
  authToken = token;
  if (token) {
    localStorage.setItem("chesslab_token", token);
  } else {
    localStorage.removeItem("chesslab_token");
  }
}

export function getAuthToken(): string | null {
  return authToken;
}

export function ensureArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

export async function pingServerHealth(
  baseUrl: string,
  timeoutMs = 4000
): Promise<{ ok: boolean; error?: string }> {
  const clean = baseUrl.trim().replace(/\/+$/, "");
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(`${clean}/api/health`, {
      method: "GET",
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (!resp.ok) {
      return { ok: false, error: `Server responded with HTTP ${resp.status}.` };
    }
    const contentType = resp.headers.get("content-type") || "";
    if (!contentType.includes("application/json")) {
      return { ok: false, error: "Can't reach that server" };
    }
    const data = await resp.json().catch(() => null);
    if (!data || typeof data !== "object") {
      return { ok: false, error: "Can't reach that server" };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: "Can't reach that server" };
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function apiRequest<T = any>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  if (isOfflineStandaloneMode()) {
    return handleOfflineApiRequest<T>(path, options);
  }

  const base = getServerUrl();
  const headers = new Headers(options.headers || {});
  if (!(options.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (authToken) {
    headers.set("Authorization", `Bearer ${authToken}`);
  }

  const resp = await fetch(`${base}${path}`, {
    ...options,
    headers,
  });

  if (resp.status === 204) {
    return undefined as T;
  }

  const contentType = resp.headers.get("content-type") || "";
  if (!resp.ok) {
    let msg = `Request failed (${resp.status})`;
    if (contentType.includes("application/json")) {
      const errData = await resp.json().catch(() => null);
      if (errData?.detail) {
        msg = typeof errData.detail === "string" ? errData.detail : JSON.stringify(errData.detail);
      }
    } else {
      const txt = await resp.text().catch(() => "");
      if (txt) msg = txt;
    }
    throw new ApiError(msg, resp.status);
  }

  if (contentType.includes("application/json")) {
    return (await resp.json()) as T;
  }
  return (await resp.text()) as T;
}

export async function runNdjsonStreamRequest(
  path: string,
  fetchInit: RequestInit,
  onEvent: (ev: any) => void
): Promise<void> {
  if (isOfflineStandaloneMode()) {
    await handleOfflineNdjsonImport(path, fetchInit, onEvent);
    return;
  }

  const base = getServerUrl();
  const headers = new Headers(fetchInit.headers || {});
  if (authToken) headers.set("Authorization", `Bearer ${authToken}`);
  const resp = await fetch(`${base}${path}`, { ...fetchInit, headers });
  if (!resp.ok || !resp.body) {
    throw new Error(`Stream import failed (${resp.status})`);
  }
  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      onEvent(JSON.parse(trimmed));
    }
  }
}

export async function downloadFileFromApi(path: string, filename: string) {
  if (isOfflineStandaloneMode()) {
    await handleOfflineDownload(path, filename);
    return;
  }

  const base = getServerUrl();
  const headers = new Headers();
  if (authToken) {
    headers.set("Authorization", `Bearer ${authToken}`);
  }
  const resp = await fetch(`${base}${path}`, { headers });
  if (!resp.ok) {
    throw new ApiError(`Download failed (${resp.status})`, resp.status);
  }
  const blob = await resp.blob();
  if (!(blob instanceof Blob)) {
    throw new ApiError("Download failed: invalid response payload", 500);
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
