import { create } from "zustand";
import { ApiError, apiRequest, ensureArray, setAuthToken } from "../lib/api";
import {
  flushMirroredPersistenceToIdb,
  getDefaultOfflineUser,
  hydratePersistenceFromIdb,
  isOfflineStandaloneMode,
  saveOfflineUser,
  setLocalPinAsync,
  setOfflineStandaloneMode,
  writePersistedValue,
} from "../lib/offlineStorage";
import { hydrateStoredGeminiApiKey, setStoredGeminiApiKey } from "../lib/geminiClient";
import {
  getSoundVolume,
  getVoiceVolume,
  isCoachVoiceEnabled,
  isHapticsEnabled,
  isOpeningVoiceEnabled,
  isSoundEnabled,
  setCoachVoiceEnabled,
  setHapticsEnabled,
  setOpeningVoiceEnabled,
  setSoundEnabled,
  setSoundVolume,
  setVoiceVolume,
} from "../lib/soundAndVoice";
import { getAppTheme } from "../lib/themes";
import { createInitialTree, STANDARD_FEN } from "../lib/variationTree";
import {
  AppThemeId,
  Collection,
  EngineEvalResult,
  EngineSettings,
  GameDetail,
  GameReview,
  GameSummary,
  SavedVariation,
  User,
  VariationNode,
} from "../types/chess";

export type AppTab =
  | "analysis"
  | "library"
  | "play"
  | "explorer"
  | "analytics"
  | "training"
  | "tools";

export interface ToastItem {
  id: string;
  type: "info" | "success" | "error";
  message: string;
}

export interface RegisterPayload {
  email?: string;
  phone?: string;
  username: string;
  password: string;
  confirm_password: string;
}

export interface RegisterResult {
  verificationRequired: boolean;
  devVerificationCode?: string | null;
  deliveryMode?: string | null;
  contact: string;
}

interface AppState {
  user: User | null;
  authChecked: boolean;
  pendingVerification: {
    contact: string;
    devCode?: string | null;
    deliveryMode?: string | null;
  } | null;

  activeTab: AppTab;
  theme: "dark" | "light";
  appThemeId: AppThemeId;
  boardThemeId: string;
  pieceThemeId: string;

  collections: Collection[];
  games: GameSummary[];
  activeGame: GameDetail | null;
  activeReview: GameReview | null;
  variationTree: VariationNode;
  activeNodeId: string;
  savedVariations: SavedVariation[];
  boardOrientation: "white" | "black";

  engineSettings: EngineSettings;
  liveEval: EngineEvalResult | null;
  engineAnalyzing: boolean;
  reviewProgress: { running: boolean; done: number; total: number; startedAtMs?: number; etaMs?: number | null };

  soundEnabled: boolean;
  soundVolume: number;
  coachVoiceEnabled: boolean;
  openingVoiceEnabled: boolean;
  voiceVolume: number;
  hapticsEnabled: boolean;

  settingsOpen: boolean;
  settingsFocusSection: string | null;
  profileModalOpen: boolean;
  analysisFocusMode: boolean;
  inWorkspace: boolean;
  openSettings: (section?: string | null) => void;
  closeSettings: () => void;
  setProfileModalOpen: (open: boolean) => void;
  setAnalysisFocusMode: (open: boolean) => void;
  setInWorkspace: (active: boolean) => void;

  toasts: ToastItem[];
  pushToast: (message: string, type?: "info" | "success" | "error") => void;
  dismissToast: (id: string) => void;

  setActiveTab: (tab: AppTab) => void;
  setTheme: (theme: "dark" | "light") => void;
  setAppThemeId: (id: AppThemeId) => void;
  setBoardThemeId: (id: string) => void;
  setPieceThemeId: (id: string) => void;
  setBoardOrientation: (o: "white" | "black") => void;
  setEngineSettings: (patch: Partial<EngineSettings>) => void;
  setSoundEnabledPref: (enabled: boolean) => void;
  setSoundVolumePref: (vol: number) => void;
  setCoachVoiceEnabledPref: (enabled: boolean) => void;
  setOpeningVoiceEnabledPref: (enabled: boolean) => void;
  setVoiceVolumePref: (vol: number) => void;
  setHapticsEnabledPref: (enabled: boolean) => void;
  setLiveEval: (ev: EngineEvalResult | null) => void;
  setEngineAnalyzing: (v: boolean) => void;
  setReviewProgress: (p: { running: boolean; done: number; total: number; startedAtMs?: number; etaMs?: number | null }) => void;
  setVariationTree: (tree: VariationNode) => void;
  setActiveNodeId: (id: string) => void;

  bootstrapAuth: () => Promise<void>;
  enterOfflineMode: (profile?: {
    username?: string;
    pin?: string;
    geminiApiKey?: string;
    skipPinUpdate?: boolean;
    silentToast?: boolean;
  }) => Promise<void>;
  login: (emailOrUsername: string, password: string) => Promise<void>;
  register: (payload: RegisterPayload) => Promise<RegisterResult>;
  verifyAccount: (contactOrUsername: string, code: string) => Promise<void>;
  clearPendingVerification: () => void;
  logout: () => void;

  fetchCollections: () => Promise<void>;
  fetchGames: (params?: Record<string, string>) => Promise<void>;
  selectGame: (gameId: string) => Promise<void>;
  refreshActiveReview: (gameId: string) => Promise<void>;
  refreshSavedVariations: (gameId: string) => Promise<void>;
  setActiveReview: (rev: GameReview | null) => void;
}

const DEFAULT_TREE = createInitialTree(STANDARD_FEN, []);

function applyDomTheme(theme: "dark" | "light", appThemeId: AppThemeId) {
  const root = document.documentElement;
  root.setAttribute("data-app-theme", appThemeId);
  if (theme === "light") {
    root.classList.remove("dark");
    root.classList.add("light");
  } else {
    root.classList.remove("light");
    root.classList.add("dark");
  }
}

if (!localStorage.getItem("chesslab_v3_theme_init")) {
  localStorage.setItem("chesslab_app_theme", "daylight");
  localStorage.setItem("chesslab_theme", "light");
  localStorage.setItem("chesslab_board_theme", "walnut");
  localStorage.setItem("chesslab_v3_theme_init", "1");
}

const INITIAL_APP_THEME =
  (localStorage.getItem("chesslab_app_theme") as AppThemeId) || "daylight";
const INITIAL_MODE =
  (localStorage.getItem("chesslab_theme") as "dark" | "light") ||
  getAppTheme(INITIAL_APP_THEME).mode;

const VALID_APP_TABS: AppTab[] = [
  "analysis",
  "library",
  "play",
  "explorer",
  "analytics",
  "training",
  "tools",
];

function getInitialActiveTab(): AppTab {
  if (typeof window === "undefined") return "analysis";
  try {
    const hashTab = window.location.hash.replace(/^#\/?/, "").trim() as AppTab;
    if (VALID_APP_TABS.includes(hashTab)) return hashTab;
    const saved = localStorage.getItem("chesslab_active_tab") as AppTab | null;
    if (saved && VALID_APP_TABS.includes(saved)) return saved;
  } catch {
    // ignore
  }
  return "analysis";
}

export function defaultReviewMovetimeMs(): number {
  if (typeof navigator === "undefined") return 3000;
  const ua = navigator.userAgent || "";
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  return isMobile ? 1500 : 3000;
}

export const useAppStore = create<AppState>((set, get) => ({
  user: null,
  authChecked: false,
  pendingVerification: null,
  activeTab: getInitialActiveTab(),
  theme: INITIAL_MODE,
  appThemeId: INITIAL_APP_THEME,
  boardThemeId: localStorage.getItem("chesslab_board_theme") || "walnut",
  pieceThemeId: localStorage.getItem("chesslab_piece_theme") || "standard",

  collections: [],
  games: [],
  activeGame: null,
  activeReview: null,
  variationTree: DEFAULT_TREE,
  activeNodeId: "root",
  savedVariations: [],
  boardOrientation: "white",

  engineSettings: {
    engineId: (localStorage.getItem("chesslab_engine_id") as any) || "stockfish-19-lite",
    profile: (localStorage.getItem("chesslab_engine_profile") as any) || "balanced",
    depth: Number(localStorage.getItem("chesslab_engine_depth")) || 18,
    highDepthUnlocked: true,
    movetimeMs: 0,
    multiPv: 3,
    useMultiThread: false,
    autoAnalyze: true,
    reviewSpeedPreset: (localStorage.getItem("chesslab_review_speed_preset") as any) || "balanced",
    reviewMovetimeMs:
      Number(localStorage.getItem("chesslab_review_movetime_ms")) || defaultReviewMovetimeMs(),
  },
  liveEval: null,
  engineAnalyzing: false,
  reviewProgress: { running: false, done: 0, total: 0, startedAtMs: 0, etaMs: null },

  soundEnabled: isSoundEnabled(),
  soundVolume: getSoundVolume(),
  coachVoiceEnabled: isCoachVoiceEnabled(),
  openingVoiceEnabled: isOpeningVoiceEnabled(),
  voiceVolume: getVoiceVolume(),
  hapticsEnabled: isHapticsEnabled(),

  settingsOpen: false,
  settingsFocusSection: null,
  profileModalOpen: false,
  analysisFocusMode: false,
  inWorkspace: false,
  openSettings: (section = null) => set({ settingsOpen: true, settingsFocusSection: section }),
  closeSettings: () => set({ settingsOpen: false, settingsFocusSection: null }),
  setProfileModalOpen: (open) => set({ profileModalOpen: open }),
  setAnalysisFocusMode: (open) => set({ analysisFocusMode: open }),
  setInWorkspace: (inWorkspace) => set({ inWorkspace }),

  toasts: [],
  pushToast: (message, type = "info") => {
    const existing = get().toasts;
    const last = existing[existing.length - 1];
    if (last && last.message === message && last.type === type) {
      return;
    }
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({ toasts: [...s.toasts, { id, type, message }] }));
    window.setTimeout(() => {
      get().dismissToast(id);
    }, 3000);
  },
  dismissToast: (id) =>
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  setActiveTab: (activeTab) => {
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem("chesslab_active_tab", activeTab);
        if (window.location.hash !== `#/${activeTab}`) {
          window.history.replaceState(null, "", `#/${activeTab}`);
        }
      } catch {
        // ignore
      }
      window.scrollTo({ top: 0, behavior: "auto" });
    }
    set({ activeTab, inWorkspace: false });
  },
  setTheme: (theme) => {
    const currentApp = getAppTheme(get().appThemeId);
    const nextAppThemeId: AppThemeId =
      currentApp.mode === theme
        ? get().appThemeId
        : theme === "light"
        ? "daylight"
        : "midnight";
    writePersistedValue("chesslab_theme", theme);
    writePersistedValue("chesslab_app_theme", nextAppThemeId);
    applyDomTheme(theme, nextAppThemeId);
    set({ theme, appThemeId: nextAppThemeId });
    if (get().user) {
      apiRequest("/api/auth/preferences", {
        method: "PATCH",
        body: JSON.stringify({ preferences: { theme, app_theme: nextAppThemeId } }),
      }).catch(() => {});
    }
  },
  setAppThemeId: (appThemeId) => {
    const info = getAppTheme(appThemeId);
    writePersistedValue("chesslab_app_theme", appThemeId);
    writePersistedValue("chesslab_theme", info.mode);
    applyDomTheme(info.mode, appThemeId);
    set({ appThemeId, theme: info.mode });
    if (get().user) {
      apiRequest("/api/auth/preferences", {
        method: "PATCH",
        body: JSON.stringify({ preferences: { theme: info.mode, app_theme: appThemeId } }),
      }).catch(() => {});
    }
  },
  setBoardThemeId: (boardThemeId) => {
    writePersistedValue("chesslab_board_theme", boardThemeId);
    set({ boardThemeId });
    if (get().user) {
      apiRequest("/api/auth/preferences", {
        method: "PATCH",
        body: JSON.stringify({ preferences: { board_theme: boardThemeId } }),
      }).catch(() => {});
    }
  },
  setPieceThemeId: (pieceThemeId) => {
    writePersistedValue("chesslab_piece_theme", pieceThemeId);
    set({ pieceThemeId });
    if (get().user) {
      apiRequest("/api/auth/preferences", {
        method: "PATCH",
        body: JSON.stringify({ preferences: { piece_theme: pieceThemeId } }),
      }).catch(() => {});
    }
  },
  setBoardOrientation: (boardOrientation) => set({ boardOrientation }),
  setEngineSettings: (patch) =>
    set((s) => {
      const next = { ...s.engineSettings, ...patch };
      if (patch.engineId) writePersistedValue("chesslab_engine_id", patch.engineId);
      if (patch.profile) writePersistedValue("chesslab_engine_profile", patch.profile);
      if (patch.depth !== undefined) writePersistedValue("chesslab_engine_depth", String(patch.depth));
      if (patch.reviewSpeedPreset) writePersistedValue("chesslab_review_speed_preset", patch.reviewSpeedPreset);
      if (patch.reviewMovetimeMs !== undefined) {
        writePersistedValue("chesslab_review_movetime_ms", String(patch.reviewMovetimeMs));
      }
      return { engineSettings: next };
    }),
  setSoundEnabledPref: (enabled) => {
    setSoundEnabled(enabled);
    set({ soundEnabled: enabled });
  },
  setSoundVolumePref: (vol) => {
    const clamped = Math.max(0, Math.min(1, vol));
    setSoundVolume(clamped);
    set({ soundVolume: clamped });
  },
  setCoachVoiceEnabledPref: (enabled) => {
    setCoachVoiceEnabled(enabled);
    set({ coachVoiceEnabled: enabled });
  },
  setOpeningVoiceEnabledPref: (enabled) => {
    setOpeningVoiceEnabled(enabled);
    set({ openingVoiceEnabled: enabled });
  },
  setVoiceVolumePref: (vol) => {
    const clamped = Math.max(0, Math.min(1, vol));
    setVoiceVolume(clamped);
    set({ voiceVolume: clamped });
  },
  setHapticsEnabledPref: (enabled) => {
    setHapticsEnabled(enabled);
    set({ hapticsEnabled: enabled });
  },
  setLiveEval: (liveEval) => set({ liveEval }),
  setEngineAnalyzing: (engineAnalyzing) => set({ engineAnalyzing }),
  setReviewProgress: (reviewProgress) => set({ reviewProgress }),
  setVariationTree: (variationTree) => set({ variationTree }),
  setActiveNodeId: (activeNodeId) => set({ activeNodeId }),
  setActiveReview: (activeReview) => set({ activeReview }),

  bootstrapAuth: async () => {
    // Restore any missing persisted preferences/progress from IndexedDB & native Preferences
    await hydratePersistenceFromIdb();
    await hydrateStoredGeminiApiKey();

    const localAppTheme = localStorage.getItem("chesslab_app_theme") as AppThemeId | null;
    const localTheme = localStorage.getItem("chesslab_theme") as "dark" | "light" | null;
    const restoredAppTheme = localAppTheme || get().appThemeId || "daylight";
    const restoredTheme = localTheme || getAppTheme(restoredAppTheme).mode;
    applyDomTheme(restoredTheme, restoredAppTheme);
    set({
      theme: restoredTheme,
      appThemeId: restoredAppTheme,
      boardThemeId: localStorage.getItem("chesslab_board_theme") || get().boardThemeId,
      pieceThemeId: localStorage.getItem("chesslab_piece_theme") || get().pieceThemeId,
      soundEnabled: isSoundEnabled(),
      soundVolume: getSoundVolume(),
      coachVoiceEnabled: isCoachVoiceEnabled(),
      openingVoiceEnabled: isOpeningVoiceEnabled(),
      voiceVolume: getVoiceVolume(),
      hapticsEnabled: isHapticsEnabled(),
      engineSettings: {
        ...get().engineSettings,
        engineId: (localStorage.getItem("chesslab_engine_id") as any) || get().engineSettings.engineId,
        profile: (localStorage.getItem("chesslab_engine_profile") as any) || get().engineSettings.profile,
        depth: Number(localStorage.getItem("chesslab_engine_depth")) || get().engineSettings.depth,
      },
    });

    if (isOfflineStandaloneMode()) {
      setAuthToken("offline-local-token");
      try {
        const user = await apiRequest<User>("/api/auth/me");
        const prefAppTheme =
          localAppTheme || (user.preferences?.app_theme as AppThemeId) || "daylight";
        const prefTheme = localTheme || user.preferences?.theme || getAppTheme(prefAppTheme).mode;
        applyDomTheme(prefTheme, prefAppTheme);
        set({
          user,
          authChecked: true,
          theme: prefTheme,
          appThemeId: prefAppTheme,
        });
        await Promise.all([get().fetchCollections(), get().fetchGames()]);
        void flushMirroredPersistenceToIdb();
        return;
      } catch {
        set({ authChecked: true });
        return;
      }
    }
    const token = localStorage.getItem("chesslab_token");
    if (!token) {
      set({ authChecked: true });
      return;
    }
    setAuthToken(token);
    try {
      const user = await apiRequest<User>("/api/auth/me");
      if (!user || typeof user !== "object" || typeof user.id !== "string") {
        throw new Error("Invalid server response");
      }
      const localAppTheme = localStorage.getItem("chesslab_app_theme") as AppThemeId | null;
      const localTheme = localStorage.getItem("chesslab_theme") as "dark" | "light" | null;
      const prefAppTheme =
        localAppTheme || (user.preferences?.app_theme as AppThemeId) || "daylight";
      const prefTheme = localTheme || user.preferences?.theme || getAppTheme(prefAppTheme).mode;
      applyDomTheme(prefTheme, prefAppTheme);
      set({
        user,
        authChecked: true,
        theme: prefTheme,
        appThemeId: prefAppTheme,
        boardThemeId: localStorage.getItem("chesslab_board_theme") || user.preferences?.board_theme || get().boardThemeId,
        pieceThemeId: localStorage.getItem("chesslab_piece_theme") || user.preferences?.piece_theme || get().pieceThemeId,
      });
      await Promise.all([get().fetchCollections(), get().fetchGames()]);
    } catch (err) {
      // Only clear credentials on explicit auth rejection; keep local session safe on network errors.
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setAuthToken(null);
        set({ user: null, authChecked: true });
      } else {
        set({ authChecked: true });
      }
    }
  },

  enterOfflineMode: async (profile) => {
    if (profile?.username?.trim()) {
      const offlineUser = getDefaultOfflineUser();
      offlineUser.username = profile.username.trim();
      saveOfflineUser(offlineUser);
    }
    if (profile && !profile.skipPinUpdate && profile.pin !== undefined) {
      await setLocalPinAsync(profile.pin);
    }
    if (profile?.geminiApiKey !== undefined && profile.geminiApiKey.trim()) {
      setStoredGeminiApiKey(profile.geminiApiKey.trim());
    }
    setOfflineStandaloneMode(true);
    setAuthToken("offline-local-token");
    const user = await apiRequest<User>("/api/auth/me");
    set({ user, authChecked: true, pendingVerification: null });
    await Promise.all([get().fetchCollections(), get().fetchGames()]);
    await flushMirroredPersistenceToIdb();
    if (!profile?.silentToast) {
      get().pushToast(
        `Welcome, ${user.username}! (Local Offline Mode)`,
        "success"
      );
    }
  },

  login: async (emailOrUsername, password) => {
    setOfflineStandaloneMode(false);
    const res = await apiRequest<{
      access_token: string;
      user: User;
      verification_required?: boolean;
    }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email_or_username: emailOrUsername, password }),
    });
    setAuthToken(res.access_token);
    set({ user: res.user, authChecked: true, pendingVerification: null });
    await Promise.all([get().fetchCollections(), get().fetchGames()]);
    get().pushToast(`Welcome back, ${res.user.username}!`, "success");
  },

  register: async (payload) => {
    const res = await apiRequest<{
      access_token: string;
      user: User;
      verification_required?: boolean;
      delivery_mode?: string | null;
      dev_verification_code?: string | null;
    }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    setAuthToken(res.access_token);
    const contact = payload.email || payload.phone || payload.username;
    if (res.verification_required) {
      set({
        pendingVerification: {
          contact,
          devCode: res.dev_verification_code,
          deliveryMode: res.delivery_mode,
        },
        authChecked: true,
      });
      return {
        verificationRequired: true,
        devVerificationCode: res.dev_verification_code,
        deliveryMode: res.delivery_mode,
        contact,
      };
    }
    set({ user: res.user, authChecked: true });
    await Promise.all([get().fetchCollections(), get().fetchGames()]);
    get().pushToast(`Account created for ${res.user.username}!`, "success");
    return { verificationRequired: false, contact };
  },

  verifyAccount: async (contactOrUsername, code) => {
    const res = await apiRequest<{ verified: boolean; access_token: string; user: User }>(
      "/api/auth/verify",
      {
        method: "POST",
        body: JSON.stringify({ contact_or_username: contactOrUsername, code }),
      }
    );
    setAuthToken(res.access_token);
    set({ user: res.user, authChecked: true, pendingVerification: null });
    await Promise.all([get().fetchCollections(), get().fetchGames()]);
    get().pushToast(`Account verified! Welcome, ${res.user.username}!`, "success");
  },

  clearPendingVerification: () => set({ pendingVerification: null }),

  logout: () => {
    setOfflineStandaloneMode(false);
    setAuthToken(null);
    set({
      user: null,
      pendingVerification: null,
      collections: [],
      games: [],
      activeGame: null,
      activeReview: null,
      variationTree: createInitialTree(STANDARD_FEN, []),
      activeNodeId: "root",
      savedVariations: [],
    });
  },

  fetchCollections: async () => {
    try {
      const collections = ensureArray<Collection>(await apiRequest<Collection[]>("/api/collections"));
      set({ collections });
    } catch {
      set({ collections: [] });
    }
  },

  fetchGames: async (params) => {
    try {
      const merged = { limit: "10000", ...(params || {}) };
      const qs = `?${new URLSearchParams(merged).toString()}`;
      const games = ensureArray<GameSummary>(await apiRequest<GameSummary[]>(`/api/games${qs}`));
      set({ games });
      const currentActive = get().activeGame;
      if (!currentActive && games.length > 0) {
        await get().selectGame(games[0].id);
      } else if (currentActive) {
        await get().refreshActiveReview(currentActive.id);
      }
    } catch {
      set({ games: [] });
    }
  },

  selectGame: async (gameId: string) => {
    const game = await apiRequest<GameDetail>(`/api/games/${gameId}`);
    const tree = createInitialTree(game.initial_fen, game.moves_json);
    const firstNode = tree.children[0]?.id || "root";
    const orientation = game.user_color === "black" ? "black" : "white";

    set({
      activeGame: game,
      variationTree: tree,
      activeNodeId: firstNode,
      boardOrientation: orientation,
      activeReview: null,
      savedVariations: [],
    });

    await Promise.all([
      get().refreshActiveReview(gameId),
      get().refreshSavedVariations(gameId),
    ]);
  },

  refreshActiveReview: async (gameId: string) => {
    try {
      const res = await apiRequest<{ exists: boolean; review: GameReview | null }>(
        `/api/reviews/${gameId}`
      );
      set({ activeReview: res.exists ? res.review : null });
    } catch {
      set({ activeReview: null });
    }
  },

  refreshSavedVariations: async (gameId: string) => {
    try {
      const vars = ensureArray<SavedVariation>(
        await apiRequest<SavedVariation[]>(`/api/variations/${gameId}`)
      );
      set({ savedVariations: vars });
    } catch {
      set({ savedVariations: [] });
    }
  },
}));
