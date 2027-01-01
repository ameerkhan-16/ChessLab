import React, { useEffect, useRef, useState } from "react";
import {
  X,
  Keyboard,
  Palette,
  Cpu,
  Shield,
  AlertTriangle,
  Server,
  WifiOff,
  Volume2,
  KeyRound,
  Trash2,
  CheckCircle2,
  Eye,
  Download,
  Upload,
} from "lucide-react";
import { pingServerHealth } from "../lib/api";
import { ENGINE_CATALOG } from "../lib/stockfishWorker";
import {
  getStoredGeminiApiKey,
  setStoredGeminiApiKey,
  testGeminiApiKey,
} from "../lib/geminiClient";
import { playChessSound, speakText } from "../lib/soundAndVoice";
import {
  clearAllLocalData,
  exportLocalBackup,
  getSavedUserRating,
  getServerUrl,
  isOfflineStandaloneMode,
  restoreLocalBackup,
  setOfflineStandaloneMode,
  setSavedUserRating,
  setServerUrl,
  validateServerUrl,
  isPrivateHost,
} from "../lib/offlineStorage";
import { APP_THEMES, BOARD_THEMES, PIECE_THEMES } from "../lib/themes";
import { useAppStore } from "../store/useAppStore";
import { EngineId, EngineProfile, ReviewSpeedPreset } from "../types/chess";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({ open, onClose }) => {
  const {
    theme,
    setTheme,
    appThemeId,
    setAppThemeId,
    boardThemeId,
    setBoardThemeId,
    pieceThemeId,
    setPieceThemeId,
    engineSettings,
    setEngineSettings,
    soundEnabled,
    setSoundEnabledPref,
    soundVolume,
    setSoundVolumePref,
    coachVoiceEnabled,
    setCoachVoiceEnabledPref,
    openingVoiceEnabled,
    setOpeningVoiceEnabledPref,
    voiceVolume,
    setVoiceVolumePref,
    hapticsEnabled,
    setHapticsEnabledPref,
    reviewShowArrows,
    setReviewShowArrows,
    reviewShowClassification,
    setReviewShowClassification,
    reviewShowCoachBubble,
    setReviewShowCoachBubble,
    settingsFocusSection,
    pushToast,
    bootstrapAuth,
    logout,
  } = useAppStore();
  const [offlineEnabled, setOfflineEnabled] = useState(() => isOfflineStandaloneMode());
  const [serverUrlInput, setServerUrlInput] = useState(() => getServerUrl());
  const [serverUrlError, setServerUrlError] = useState<string | null>(null);
  const [serverUrlChecking, setServerUrlChecking] = useState(false);
  const [geminiKeyInput, setGeminiKeyInput] = useState(() => getStoredGeminiApiKey());
  const [userRatingInput, setUserRatingInput] = useState<string>(() => {
    const r = getSavedUserRating();
    return r ? String(r) : "";
  });
  const [geminiTestStatus, setGeminiTestStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [geminiTesting, setGeminiTesting] = useState(false);
  const [confirmClearData, setConfirmClearData] = useState(false);
  const [clearingData, setClearingData] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);
  const apiKeySectionRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      setGeminiKeyInput(getStoredGeminiApiKey());
      const r = getSavedUserRating();
      setUserRatingInput(r ? String(r) : "");
      setGeminiTestStatus(null);
      setConfirmClearData(false);
      setRestoreError(null);
      if (settingsFocusSection === "api_key") {
        window.setTimeout(() => {
          apiKeySectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 60);
      }
    }
  }, [open, settingsFocusSection]);

  if (!open) return null;

  const crossOriginReady = Boolean(window.crossOriginIsolated);
  const maxDepth = 60;

  return (
    <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-lg overflow-hidden max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-3 border-b border-slate-800">
          <h2 className="text-sm font-semibold text-white">ChessLab Settings</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-6 text-xs">
          {/* App Color Themes */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Palette className="w-4 h-4 text-emerald-400" />
              App Color Theme &amp; Day/Night Mode
            </h3>
            <div className="flex items-center justify-between p-3 rounded-md bg-slate-950 border border-slate-800">
              <span>Quick Day / Night Toggle</span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setTheme("dark")}
                  className={`h-8 px-3 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer ${
                    theme === "dark" ? "bg-emerald-600 text-white" : "bg-slate-800 text-slate-300"
                  }`}
                >
                  Night
                </button>
                <button
                  type="button"
                  onClick={() => setTheme("light")}
                  className={`h-8 px-3 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer ${
                    theme === "light" ? "bg-emerald-600 text-white" : "bg-slate-800 text-slate-300"
                  }`}
                >
                  Day
                </button>
              </div>
            </div>

            <div>
              <div className="text-slate-400 mb-2">Selectable App Color Themes</div>
              <div className="grid sm:grid-cols-3 gap-2">
                {APP_THEMES.map((at) => (
                  <button
                    key={at.id}
                    type="button"
                    onClick={() => setAppThemeId(at.id)}
                    className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                      appThemeId === at.id
                        ? "border-emerald-500 bg-emerald-500/10"
                        : "border-slate-800 bg-slate-950 hover:border-slate-700"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="w-4 h-4 rounded-full border border-slate-500/40 shrink-0"
                        style={{
                          background: `linear-gradient(135deg, ${at.bgHex} 50%, ${at.accentHex} 50%)`,
                        }}
                      />
                      <span className="font-semibold text-slate-200 truncate">{at.name}</span>
                    </div>
                    <div className="text-[10px] text-slate-400 mt-1 line-clamp-1">
                      {at.mode === "light" ? "Day" : "Night"} • {at.description}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-slate-400 mb-2">Board Theme</div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {BOARD_THEMES.map((bt) => (
                  <button
                    key={bt.id}
                    type="button"
                    onClick={() => setBoardThemeId(bt.id)}
                    className={`p-2 rounded-xl border flex items-center gap-2 cursor-pointer ${
                      boardThemeId === bt.id
                        ? "border-emerald-500 bg-emerald-500/10"
                        : "border-slate-800 bg-slate-950"
                    }`}
                  >
                    <div className="flex rounded overflow-hidden w-6 h-6 shrink-0 border border-slate-700">
                      <div className="w-1/2 h-full" style={{ backgroundColor: bt.light }} />
                      <div className="w-1/2 h-full" style={{ backgroundColor: bt.dark }} />
                    </div>
                    <span className="truncate text-slate-200">{bt.name}</span>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-slate-400 mb-2">Piece Style</div>
              <div className="grid grid-cols-2 gap-2">
                {PIECE_THEMES.map((pt) => (
                  <button
                    key={pt.id}
                    type="button"
                    onClick={() => setPieceThemeId(pt.id)}
                    className={`px-3 py-2 rounded-xl border text-left cursor-pointer ${
                      pieceThemeId === pt.id
                        ? "border-emerald-500 bg-emerald-500/10 text-emerald-300"
                        : "border-slate-800 bg-slate-950 text-slate-300"
                    }`}
                  >
                    {pt.name}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Multi-Engine & Depth Settings */}
          <div className="space-y-3 pt-4 border-t border-slate-800">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Cpu className="w-4 h-4 text-sky-400" />
              Engine Selector &amp; Search Depth
            </h3>

            <div className="grid sm:grid-cols-2 gap-3">
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                <label className="block text-slate-400 mb-1">Active WASM Engine</label>
                <select
                  value={engineSettings.engineId}
                  onChange={(e) => setEngineSettings({ engineId: e.target.value as EngineId })}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-200"
                >
                  {ENGINE_CATALOG.map((eng) => (
                    <option
                      key={eng.id}
                      value={eng.id}
                      disabled={eng.requiresCrossOriginIsolation && !crossOriginReady}
                    >
                      {eng.name}
                      {eng.requiresCrossOriginIsolation && !crossOriginReady ? " (needs COOP/COEP)" : ""}
                    </option>
                  ))}
                </select>
                <div className="text-[10px] text-slate-400 mt-1">
                  {ENGINE_CATALOG.find((e) => e.id === engineSettings.engineId)?.description}
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                <label className="block text-slate-400 mb-1">Engine Style / Profile</label>
                <select
                  value={engineSettings.profile}
                  onChange={(e) => setEngineSettings({ profile: e.target.value as EngineProfile })}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-200"
                >
                  <option value="balanced">Balanced (Standard)</option>
                  <option value="aggressive">Aggressive / Attacking (Contempt +25)</option>
                  <option value="solid">Solid / Positional (Contempt -15)</option>
                  <option value="max_strength">Maximum Strength</option>
                </select>
                <div className="text-[10px] text-slate-400 mt-1">
                  Adjusts UCI contempt and evaluation bias.
                </div>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-medium text-slate-200">
                  Unlocked Engine Depth (Up to 60)
                </span>
                <span className="font-mono text-emerald-400 font-semibold">
                  Depth {engineSettings.depth} / {maxDepth}
                </span>
              </div>

              {engineSettings.depth >= 25 && (
                <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/35 text-amber-300 text-[11px] flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    <strong>Performance Warning:</strong> Depths 25–60 can take several minutes per
                    position and significantly increase CPU/RAM usage on 4 GB RAM / Intel i3 laptops.
                  </span>
                </div>
              )}

              <div className="grid sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-slate-400 mb-1">Review Speed Preset</label>
                  <select
                    value={engineSettings.reviewSpeedPreset || "balanced"}
                    onChange={(e) => {
                      const preset = e.target.value as ReviewSpeedPreset;
                      const presetDepth = preset === "fast" ? 16 : preset === "deep" ? 22 : 18;
                      setEngineSettings({ reviewSpeedPreset: preset, depth: presetDepth });
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-200"
                  >
                    <option value="fast">Fast (Quick 10 / Deep 16)</option>
                    <option value="balanced">Balanced (Quick 12 / Deep 18)</option>
                    <option value="deep">Deep (Quick 14 / Deep 22)</option>
                  </select>
                </div>
                <div>
                  <div className="flex justify-between mb-1">
                    <span>Review Time Cap / Pos</span>
                    <span className="font-mono text-emerald-400">
                      {engineSettings.reviewMovetimeMs ?? 3000} ms
                    </span>
                  </div>
                  <input
                    type="range"
                    min={500}
                    max={5000}
                    step={250}
                    value={engineSettings.reviewMovetimeMs ?? 3000}
                    onChange={(e) => setEngineSettings({ reviewMovetimeMs: Number(e.target.value) })}
                    className="w-full accent-emerald-500"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <div className="flex justify-between mb-1">
                    <span>Target Depth</span>
                    <span className="font-mono text-emerald-400">{engineSettings.depth}</span>
                  </div>
                  <input
                    type="range"
                    min={6}
                    max={maxDepth}
                    value={Math.min(maxDepth, engineSettings.depth)}
                    onChange={(e) => setEngineSettings({ depth: Number(e.target.value) })}
                    className="w-full accent-emerald-500"
                  />
                </div>
                <div>
                  <div className="flex justify-between mb-1">
                    <span>Thinking Time (ms)</span>
                    <span className="font-mono text-emerald-400">
                      {engineSettings.movetimeMs === 0 ? "Unlimited (Depth)" : `${engineSettings.movetimeMs} ms`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={10000}
                    step={250}
                    value={engineSettings.movetimeMs}
                    onChange={(e) => setEngineSettings({ movetimeMs: Number(e.target.value) })}
                    className="w-full accent-emerald-500"
                  />
                </div>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <label className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between">
                <span>MultiPV Lines</span>
                <select
                  value={engineSettings.multiPv}
                  onChange={(e) => setEngineSettings({ multiPv: Number(e.target.value) })}
                  className="px-2 py-1 rounded bg-slate-900 border border-slate-700"
                >
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n} line{n > 1 ? "s" : ""}
                    </option>
                  ))}
                </select>
              </label>

              <label className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between cursor-pointer">
                <span>Auto-analyze moves</span>
                <input
                  type="checkbox"
                  checked={engineSettings.autoAnalyze}
                  onChange={(e) => setEngineSettings({ autoAnalyze: e.target.checked })}
                  className="accent-emerald-500"
                />
              </label>
            </div>

            <label className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between">
              <div>
                <div className="text-slate-200 font-medium">Multithreaded WASM Mode</div>
                <div className="text-[11px] text-slate-400">
                  {crossOriginReady
                    ? "Cross-origin isolation active — Fairy-Stockfish & multi-threaded Stockfish supported."
                    : "Requires COOP/COEP headers (SharedArrayBuffer). Using single-threaded WASM."}
                </div>
              </div>
              <input
                type="checkbox"
                disabled={!crossOriginReady}
                checked={engineSettings.useMultiThread && crossOriginReady}
                onChange={(e) => setEngineSettings({ useMultiThread: e.target.checked })}
                className="accent-emerald-500"
              />
            </label>
          </div>

          {/* Game Review Display Toggles */}
          <div className="space-y-2.5 pt-4 border-t border-slate-800">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Eye className="w-4 h-4 text-emerald-400" />
              Game Review Display (Move-by-Move)
            </h3>
            <div className="space-y-2">
              <label className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <div className="text-slate-200 font-medium">Show arrows</div>
                  <div className="text-[11px] text-slate-400">
                    Show best-move and engine arrows on the board during move-by-move review.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={reviewShowArrows}
                  onChange={(e) => setReviewShowArrows(e.target.checked)}
                  className="accent-emerald-500"
                />
              </label>

              <label className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <div className="text-slate-200 font-medium">Show move classification</div>
                  <div className="text-[11px] text-slate-400">
                    Show the move badge/classification pill on the board and move list during move-by-move review.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={reviewShowClassification}
                  onChange={(e) => setReviewShowClassification(e.target.checked)}
                  className="accent-emerald-500"
                />
              </label>

              <label className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <div className="text-slate-200 font-medium">Show coach bubble</div>
                  <div className="text-[11px] text-slate-400">
                    Show the coach chat bubble above the board during move-by-move review.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={reviewShowCoachBubble}
                  onChange={(e) => setReviewShowCoachBubble(e.target.checked)}
                  className="accent-emerald-500"
                />
              </label>
            </div>
          </div>

          {/* Keyboard Shortcuts */}
          <div className="space-y-2 pt-4 border-t border-slate-800">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Keyboard className="w-4 h-4 text-amber-400" />
              Keyboard Shortcuts
            </h3>
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div className="p-2 rounded bg-slate-950 border border-slate-800 flex justify-between">
                <span>Previous / Next Move</span>
                <kbd className="font-mono text-emerald-300">← / →</kbd>
              </div>
              <div className="p-2 rounded bg-slate-950 border border-slate-800 flex justify-between">
                <span>Start / End of Game</span>
                <kbd className="font-mono text-emerald-300">Home / End</kbd>
              </div>
              <div className="p-2 rounded bg-slate-950 border border-slate-800 flex justify-between">
                <span>Flip Board</span>
                <kbd className="font-mono text-emerald-300">F</kbd>
              </div>
              <div className="p-2 rounded bg-slate-950 border border-slate-800 flex justify-between">
                <span>Toggle Engine</span>
                <kbd className="font-mono text-emerald-300">Space</kbd>
              </div>
            </div>
          </div>

          {/* Sound Effects & Voice (TTS) */}
          <div className="space-y-2.5 pt-4 border-t border-slate-800">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Volume2 className="w-4 h-4 text-emerald-400" />
              Sound Effects &amp; Voice Coaching (Offline TTS)
            </h3>
            <div className="space-y-2">
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5">
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <div>
                    <div className="text-slate-200 font-medium">Sound Effects</div>
                    <div className="text-[11px] text-slate-400">
                      Move, capture, castle, check, game over, and puzzle audio cues.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={soundEnabled}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setSoundEnabledPref(next);
                      if (next) playChessSound("capture");
                    }}
                    className="accent-emerald-500"
                  />
                </label>
                <div className="flex items-center gap-2 pt-1 border-t border-slate-800/60">
                  <span className="text-[11px] text-slate-400 shrink-0 w-24">
                    SFX Volume
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round(soundVolume * 100)}
                    onChange={(e) => setSoundVolumePref(Number(e.target.value) / 100)}
                    className="flex-1 accent-emerald-500"
                    aria-label="Sound effects volume"
                  />
                  <span className="font-mono text-[11px] text-emerald-400 w-9 text-right">
                    {Math.round(soundVolume * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() => playChessSound("capture", soundVolume)}
                    className="h-6 px-2 rounded bg-slate-800 hover:bg-slate-700 text-[10.5px] font-medium text-slate-200 cursor-pointer shrink-0"
                  >
                    Test
                  </button>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5">
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <div>
                    <div className="text-slate-200 font-medium">Coach Bubble Voice (Analysis)</div>
                    <div className="text-[11px] text-slate-400">
                      Reads Analysis Coach Bubble explanations aloud as moves change.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={coachVoiceEnabled}
                    onChange={(e) => setCoachVoiceEnabledPref(e.target.checked)}
                    className="accent-emerald-500"
                  />
                </label>
                <label className="flex items-center justify-between gap-3 cursor-pointer pt-2 border-t border-slate-800/60">
                  <div>
                    <div className="text-slate-200 font-medium">Opening Learner Voice</div>
                    <div className="text-[11px] text-slate-400">
                      Reads Opening Learner explanations aloud as theory lines change.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={openingVoiceEnabled}
                    onChange={(e) => setOpeningVoiceEnabledPref(e.target.checked)}
                    className="accent-emerald-500"
                  />
                </label>
                <div className="flex items-center gap-2 pt-2 border-t border-slate-800/60">
                  <span className="text-[11px] text-slate-400 shrink-0 w-24">
                    Voice Volume
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round(voiceVolume * 100)}
                    onChange={(e) => setVoiceVolumePref(Number(e.target.value) / 100)}
                    className="flex-1 accent-emerald-500"
                    aria-label="Voice TTS volume"
                  />
                  <span className="font-mono text-[11px] text-emerald-400 w-9 text-right">
                    {Math.round(voiceVolume * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      speakText("ChessLab coach voice ready.", "coach", undefined, {
                        force: true,
                        volumeOverride: voiceVolume,
                      })
                    }
                    className="h-6 px-2 rounded bg-slate-800 hover:bg-slate-700 text-[10.5px] font-medium text-slate-200 cursor-pointer shrink-0"
                  >
                    Test
                  </button>
                </div>
              </div>

              <label className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <div className="text-slate-200 font-medium">Haptic Feedback (Mobile)</div>
                  <div className="text-[11px] text-slate-400">
                    Subtle vibration on captures, checks, and puzzle solves.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={hapticsEnabled}
                  onChange={(e) => setHapticsEnabledPref(e.target.checked)}
                  className="accent-emerald-500"
                />
              </label>
            </div>
          </div>

          {/* Optional AI / Gemini API Key */}
          <div ref={apiKeySectionRef} className="space-y-2.5 pt-4 border-t border-slate-800">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-amber-400" />
              AI / Gemini API Key (Optional)
            </h3>
            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5">
              <div className="text-[11px] text-slate-400">
                Stored on this device in the browser (and secure app preferences on Android). Leave empty to use 100% offline coaching silently.
              </div>
              <div className="flex flex-wrap gap-2 items-center">
                <input
                  type="password"
                  value={geminiKeyInput}
                  onChange={(e) => setGeminiKeyInput(e.target.value)}
                  placeholder="Paste Gemini API key (AIza...)"
                  className="flex-1 min-w-[200px] h-8 px-2.5 rounded-md bg-slate-900 border border-slate-700 text-xs font-mono"
                />
                <button
                  type="button"
                  onClick={() => {
                    setStoredGeminiApiKey(geminiKeyInput);
                    setGeminiTestStatus(null);
                    pushToast(
                      geminiKeyInput.trim() ? "Gemini API key saved locally" : "Gemini API key cleared",
                      "success"
                    );
                  }}
                  className="h-8 px-3 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer"
                >
                  Save
                </button>
                <button
                  type="button"
                  disabled={geminiTesting || !geminiKeyInput.trim()}
                  onClick={async () => {
                    setGeminiTesting(true);
                    const res = await testGeminiApiKey(geminiKeyInput);
                    setGeminiTestStatus(res);
                    setGeminiTesting(false);
                  }}
                  className="h-8 px-3 rounded-md bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-xs font-medium cursor-pointer"
                >
                  {geminiTesting ? "Testing…" : "Test"}
                </button>
                {geminiKeyInput.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      setGeminiKeyInput("");
                      setStoredGeminiApiKey("");
                      setGeminiTestStatus(null);
                      pushToast("Gemini API key cleared", "info");
                    }}
                    className="h-8 px-2.5 rounded-md bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-xs font-medium flex items-center gap-1 cursor-pointer"
                    title="Clear API key"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Clear
                  </button>
                )}
              </div>
              {geminiTestStatus && (
                <div
                  className={`text-[11px] flex items-center gap-1.5 ${
                    geminiTestStatus.ok ? "text-emerald-400" : "text-rose-400"
                  }`}
                >
                  {geminiTestStatus.ok && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
                  <span>{geminiTestStatus.message}</span>
                </div>
              )}
            </div>
          </div>

          {/* Offline / Server Connection */}
          <div className="space-y-2.5 pt-4 border-t border-slate-800">
            <h3 className="text-sm font-semibold text-white">Review Profile Rating</h3>
            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-slate-200 font-medium">Your Rating (Elo)</div>
                <div className="text-[11px] text-slate-400">
                  Used for rating-aware expected points &amp; Game Rating when a PGN has no Elo header.
                </div>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={100}
                  max={3400}
                  step={10}
                  value={userRatingInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    setUserRatingInput(val);
                    const n = Number(val);
                    if (!val.trim()) {
                      setSavedUserRating(null);
                    } else if (Number.isFinite(n) && n >= 100 && n <= 3400) {
                      setSavedUserRating(n);
                    }
                  }}
                  placeholder="e.g. 1200"
                  className="w-28 h-8 px-2.5 rounded-md bg-slate-900 border border-slate-700 text-xs font-mono text-white"
                />
                {userRatingInput && (
                  <button
                    type="button"
                    onClick={() => {
                      setUserRatingInput("");
                      setSavedUserRating(null);
                    }}
                    className="h-8 px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Offline / Server Connection */}
          <div className="space-y-2.5 pt-4 border-t border-slate-800">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Server className="w-4 h-4 text-sky-400" />
              Storage &amp; Backend Connection
            </h3>
            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5">
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <div className="flex items-start gap-2">
                  <WifiOff className="w-4 h-4 text-sky-400 mt-0.5 shrink-0" />
                  <div>
                    <div className="text-slate-200 font-medium">Offline Standalone Mode</div>
                    <div className="text-[11px] text-slate-400">
                      Stores games, puzzles, drills, and reviews locally on your device (no server required).
                    </div>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={offlineEnabled}
                  onChange={async (e) => {
                    const next = e.target.checked;
                    setServerUrlError(null);
                    if (!next) {
                      const check = validateServerUrl(serverUrlInput);
                      if (!check.valid) {
                        setServerUrlError(check.error || "Invalid server URL.");
                        return;
                      }
                      if (check.normalized) {
                        setServerUrlChecking(true);
                        const ping = await pingServerHealth(check.normalized, 4000);
                        setServerUrlChecking(false);
                        if (!ping.ok) {
                          setServerUrlError(ping.error || "Can't reach that server");
                          setOfflineEnabled(true);
                          setOfflineStandaloneMode(true);
                          return;
                        }
                        setServerUrl(check.normalized);
                      }
                    }
                    setOfflineEnabled(next);
                    setOfflineStandaloneMode(next);
                    await bootstrapAuth();
                    pushToast(
                      next ? "Switched to Offline Standalone Mode" : "Switched to Server Mode",
                      "info"
                    );
                  }}
                />
              </label>
              <div className="space-y-1.5 pt-1">
                <div className="flex gap-2 items-center">
                  <input
                    type="url"
                    value={serverUrlInput}
                    onChange={(e) => {
                      setServerUrlInput(e.target.value);
                      if (serverUrlError) setServerUrlError(null);
                    }}
                    placeholder="Optional Server URL (e.g. http://192.168.1.50:8000)"
                    className="flex-1 h-8 px-2.5 rounded-md bg-slate-900 border border-slate-700 text-xs"
                  />
                  <button
                    type="button"
                    disabled={serverUrlChecking}
                    onClick={async () => {
                      setServerUrlError(null);
                      const check = validateServerUrl(serverUrlInput);
                      if (!check.valid) {
                        setServerUrlError(check.error || "Invalid server URL.");
                        return;
                      }
                      if (!check.normalized) {
                        setServerUrl("");
                        setOfflineEnabled(true);
                        setOfflineStandaloneMode(true);
                        await bootstrapAuth();
                        pushToast("Server URL cleared — staying in Offline Mode", "info");
                        return;
                      }
                      setServerUrlChecking(true);
                      const ping = await pingServerHealth(check.normalized, 4000);
                      setServerUrlChecking(false);
                      if (!ping.ok) {
                        let msg = "Can't reach that server.";
                        try {
                          const parsed = new URL(check.normalized);
                          const isPrivate = isPrivateHost(parsed.hostname);
                          if (parsed.protocol === "http:" && !isPrivate) {
                            msg = "Can't reach that server. Check that the server is running, your phone is on the same Wi‑Fi, and the IP and port are correct.";
                          } else if (!isPrivate) {
                            msg = "Can't reach that server. This server uses https — make sure the URL uses https://.";
                          }
                        } catch {
                          // ignore
                        }
                        setServerUrlError(msg);
                        setOfflineEnabled(true);
                        setOfflineStandaloneMode(true);
                        return;
                      }
                      setServerUrl(check.normalized);
                      setOfflineEnabled(false);
                      setOfflineStandaloneMode(false);
                      await bootstrapAuth();
                      pushToast("Connected to server", "success");
                    }}
                    className="h-8 px-3 rounded-md bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs font-medium cursor-pointer"
                  >
                    {serverUrlChecking ? "Checking…" : "Apply"}
                  </button>
                </div>
                {serverUrlError && (
                  <div className="text-[11px] text-rose-400" role="alert">
                    {serverUrlError}
                  </div>
                )}
                {!serverUrlError && (() => {
                  const check = validateServerUrl(serverUrlInput);
                  if (check.valid && check.normalized) {
                    try {
                      const p = new URL(check.normalized);
                      if (p.protocol === "http:" && isPrivateHost(p.hostname)) {
                        return (
                          <div className="text-[11px] text-amber-300">
                            Home network server. This connection is not encrypted, so only use it on your own Wi-Fi.
                          </div>
                        );
                      }
                    } catch {
                      // ignore
                    }
                  }
                  return null;
                })()}
              </div>
            </div>
          </div>

          {/* Local Data, Backup & Reset */}
          <div className="space-y-2.5 pt-4 border-t border-slate-800">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Trash2 className="w-4 h-4 text-rose-400" />
              Local Data, Backup &amp; Reset
            </h3>
            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-slate-200 font-medium">Backup, Restore &amp; Reset</div>
                  <div className="text-[11px] text-slate-400">
                    Export or restore local games, puzzle progress, and settings (API keys excluded), or wipe all device data.
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={backupBusy}
                    onClick={async () => {
                      setBackupBusy(true);
                      setRestoreError(null);
                      try {
                        const payload = await exportLocalBackup();
                        const blob = new Blob([JSON.stringify(payload, null, 2)], {
                          type: "application/json",
                        });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement("a");
                        a.href = url;
                        a.download = `chesslab-backup-${new Date().toISOString().slice(0, 10)}.json`;
                        document.body.appendChild(a);
                        a.click();
                        document.body.removeChild(a);
                        URL.revokeObjectURL(url);
                        pushToast(
                          `Exported backup (${payload.data.games.length} games)`,
                          "success"
                        );
                      } catch (err: any) {
                        pushToast(err?.message || "Failed to export backup", "error");
                      } finally {
                        setBackupBusy(false);
                      }
                    }}
                    className="h-8 px-3 rounded-md bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/35 text-emerald-300 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export Backup (JSON)
                  </button>
                  <input
                    ref={restoreInputRef}
                    type="file"
                    accept="application/json,.json"
                    aria-label="Restore Backup JSON file"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (!file) return;
                      setBackupBusy(true);
                      setRestoreError(null);
                      try {
                        const text = await file.text();
                        const counts = await restoreLocalBackup(text);
                        await bootstrapAuth();
                        pushToast(
                          `Restored ${counts.games} games and ${counts.reviews} reviews`,
                          "success"
                        );
                      } catch (err: any) {
                        const msg = err?.message || "Invalid backup file.";
                        setRestoreError(msg);
                        pushToast(msg, "error");
                      } finally {
                        setBackupBusy(false);
                      }
                    }}
                  />
                  <button
                    type="button"
                    disabled={backupBusy}
                    onClick={() => restoreInputRef.current?.click()}
                    className="h-8 px-3 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Restore Backup (JSON)
                  </button>
                  {!confirmClearData && (
                    <button
                      type="button"
                      onClick={() => setConfirmClearData(true)}
                      className="h-8 px-3 rounded-md bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-xs font-medium cursor-pointer"
                    >
                      Clear All Local Data
                    </button>
                  )}
                </div>
              </div>
              {restoreError && (
                <div role="alert" className="text-[11px] text-rose-400">
                  {restoreError}
                </div>
              )}
              {confirmClearData && (
                <div
                  role="alertdialog"
                  aria-label="Confirm clear all local data"
                  className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/35 space-y-2"
                >
                  <div className="text-[11px] text-rose-200">
                    This permanently deletes all local games, reviews, puzzles, settings, and
                    profile data from this device. This cannot be undone.
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={clearingData}
                      onClick={() => setConfirmClearData(false)}
                      className="h-7 px-2.5 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={clearingData}
                      onClick={async () => {
                        setClearingData(true);
                        await clearAllLocalData();
                        setClearingData(false);
                        setConfirmClearData(false);
                        onClose();
                        logout();
                        pushToast("All local data cleared", "info");
                      }}
                      className="h-7 px-3 rounded bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white cursor-pointer"
                    >
                      {clearingData ? "Clearing…" : "Confirm Wipe"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Privacy, Terms & Licenses */}
          <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-[11px] text-slate-400 flex items-start gap-2 leading-relaxed">
            <Shield className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <div className="space-y-1.5">
              <div className="font-semibold text-slate-200">
                Privacy, Terms &amp; Licenses • ChessLab v4.9.2
              </div>
              <p>
                <strong className="text-slate-300">Privacy:</strong> ChessLab is 100% local-first.
                Your games, reviews, puzzles, and profile stay on your device (localStorage /
                IndexedDB / Android app storage) with zero server tracking. If you optionally enter a
                Gemini API key, coaching prompts are sent directly from your device to Google&apos;s
                Gemini API.
              </p>
              <p>
                <strong className="text-slate-300">Terms:</strong> Provided &ldquo;as-is&rdquo;
                without warranty. Ratings and accuracy figures are estimates. ChessLab is an
                independent app and is not affiliated with or endorsed by Chess.com or Lichess.
              </p>
              <p>
                <strong className="text-slate-300">Open-Source Credits:</strong> Stockfish 19 WASM ({" "}
                <a
                  href="/stockfish/Copying.txt"
                  target="_blank"
                  rel="noreferrer"
                  className="text-emerald-400 underline"
                >
                  GPLv3
                </a>
                ), Fairy-Stockfish NNUE WASM ({" "}
                <a
                  href="/engines/fairy-stockfish/Copying.txt"
                  target="_blank"
                  rel="noreferrer"
                  className="text-emerald-400 underline"
                >
                  GPLv3
                </a>
                ), chess.js (BSD-2-Clause), react-chessboard &amp; board pieces, and Inter /
                JetBrains Mono fonts.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
