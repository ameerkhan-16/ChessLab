import React, { useEffect, useState } from "react";
import { KeyRound, LogOut, ShieldCheck, UserCircle2, X } from "lucide-react";
import { hasLocalGeminiApiKey } from "../lib/geminiClient";
import {
  getDefaultOfflineUser,
  getLocalPinHash,
  saveOfflineUser,
  setLocalPin,
  setLocalPinAsync,
} from "../lib/offlineStorage";
import { useAppStore } from "../store/useAppStore";

interface ProfileModalProps {
  open: boolean;
  onClose: () => void;
}

export const ProfileModal: React.FC<ProfileModalProps> = ({ open, onClose }) => {
  const { user, logout, openSettings, pushToast, enterOfflineMode } = useAppStore();
  const [username, setUsername] = useState(user?.username || "Player");
  const [newPin, setNewPin] = useState("");
  const [hasPin, setHasPin] = useState(() => Boolean(getLocalPinHash()));
  const [hasGemini, setHasGemini] = useState(() => hasLocalGeminiApiKey());

  useEffect(() => {
    if (open) {
      setUsername(user?.username || getDefaultOfflineUser().username || "Player");
      setNewPin("");
      setHasPin(Boolean(getLocalPinHash()));
      setHasGemini(hasLocalGeminiApiKey());
    }
  }, [open, user]);

  if (!open) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = username.trim() || "Player";
    const offline = getDefaultOfflineUser();
    offline.username = clean;
    saveOfflineUser(offline);
    if (newPin.trim()) {
      await setLocalPinAsync(newPin.trim());
      setHasPin(true);
    }
    await enterOfflineMode({
      username: clean,
      pin: newPin.trim() ? newPin.trim() : undefined,
      skipPinUpdate: !newPin.trim(),
      silentToast: true,
    });
    pushToast(`Profile saved for ${clean}`, "success");
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4 overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-slate-900 border border-slate-800 rounded-lg">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
          <h2 className="text-sm font-semibold text-white flex items-center gap-2">
            <UserCircle2 className="w-4 h-4 text-emerald-400" />
            Local Profile &amp; Login
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close profile"
            className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-4 space-y-3.5 text-xs">
          <div className="p-2.5 rounded-lg bg-emerald-500/8 border border-emerald-500/25 text-[11px] text-emerald-200 flex items-start gap-2 leading-relaxed">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>
              All games, puzzles, stats, and settings are stored locally on your device — no cloud
              account or internet required.
            </span>
          </div>

          <div>
            <label className="block text-slate-300 font-medium mb-1">Profile Username</label>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Player"
              className="w-full h-9 px-3 rounded-lg bg-slate-950 border border-slate-800 text-sm focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-slate-300 font-medium">
                {hasPin ? "Update Local PIN (optional)" : "Set Local PIN / Password (optional)"}
              </label>
              {hasPin && (
                <button
                  type="button"
                  onClick={() => {
                    setLocalPin("");
                    setHasPin(false);
                    pushToast("Local PIN removed", "info");
                  }}
                  className="text-[11px] text-rose-400 hover:underline cursor-pointer"
                >
                  Remove PIN
                </button>
              )}
            </div>
            <input
              type="password"
              value={newPin}
              onChange={(e) => setNewPin(e.target.value)}
              placeholder={hasPin ? "Leave blank to keep current PIN" : "Leave blank for no PIN"}
              className="w-full h-9 px-3 rounded-lg bg-slate-950 border border-slate-800 text-sm focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 flex items-center justify-between gap-2">
            <span className="text-slate-300 flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5 text-amber-400" />
              Gemini API Key:{" "}
              <strong className={hasGemini ? "text-emerald-400" : "text-slate-400"}>
                {hasGemini ? "Configured" : "Not set (optional)"}
              </strong>
            </span>
            <button
              type="button"
              onClick={() => {
                onClose();
                openSettings("api_key");
              }}
              className="text-emerald-400 hover:underline font-medium cursor-pointer"
            >
              Manage
            </button>
          </div>

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => {
                onClose();
                logout();
              }}
              className="h-8 px-3 rounded-md bg-slate-800 hover:bg-rose-500/20 text-slate-300 hover:text-rose-300 font-medium flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Switch / Login Screen
            </button>
            <button
              type="submit"
              className="h-8 px-4 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer"
            >
              Save Profile
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
