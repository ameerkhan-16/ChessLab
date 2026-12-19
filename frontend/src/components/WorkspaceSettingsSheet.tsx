import React from "react";
import { Volume2, X } from "lucide-react";
import { useAppStore } from "../store/useAppStore";

interface WorkspaceSettingsSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  voiceChannel?: "coach" | "opening";
  showAudioControls?: boolean;
  showEvalToggle?: boolean;
  evalEnabled?: boolean;
  onToggleEval?: () => void;
  showEngineDepth?: boolean;
  engineDepth?: number;
  onChangeEngineDepth?: (depth: number) => void;
  children?: React.ReactNode;
}

/**
 * Contextual Mode Settings Bottom Sheet.
 * Contains ONLY the controls relevant to the active isolated workspace.
 */
export const WorkspaceSettingsSheet: React.FC<WorkspaceSettingsSheetProps> = ({
  open,
  onClose,
  title,
  voiceChannel = "coach",
  showAudioControls = true,
  showEvalToggle = false,
  evalEnabled = false,
  onToggleEval,
  showEngineDepth = false,
  engineDepth = 14,
  onChangeEngineDepth,
  children,
}) => {
  const {
    soundEnabled,
    soundVolume,
    coachVoiceEnabled,
    openingVoiceEnabled,
    voiceVolume,
    setSoundEnabledPref,
    setSoundVolumePref,
    setCoachVoiceEnabledPref,
    setOpeningVoiceEnabledPref,
    setVoiceVolumePref,
  } = useAppStore();

  if (!open) return null;

  const isOpeningVoice = voiceChannel === "opening";
  const voiceOn = isOpeningVoice ? openingVoiceEnabled : coachVoiceEnabled;
  const toggleVoice = (v: boolean) => {
    if (isOpeningVoice) setOpeningVoiceEnabledPref(v);
    else setCoachVoiceEnabledPref(v);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        style={{ paddingBottom: "max(env(safe-area-inset-bottom, 0px), 16px)" }}
        className="w-full sm:max-w-md max-h-[82dvh] overflow-y-auto bg-slate-900 border-t sm:border border-slate-800 rounded-t-2xl sm:rounded-xl p-4 space-y-3.5 text-xs shadow-2xl"
      >
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800">
          <h3 className="text-sm font-semibold text-white truncate">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close mode settings"
            className="w-7 h-7 rounded-md flex items-center justify-center bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode-specific controls passed by parent workspace */}
        {children}

        {showEvalToggle && onToggleEval && (
          <label className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer">
            <span className="font-medium text-slate-200">Show Eval Bar</span>
            <input
              type="checkbox"
              checked={evalEnabled}
              onChange={onToggleEval}
              className="accent-emerald-500"
            />
          </label>
        )}

        {showEngineDepth && onChangeEngineDepth && (
          <div className="px-3 py-2.5 rounded-lg bg-slate-950 border border-slate-800 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-200">Engine Depth</span>
              <span className="font-mono text-emerald-400">Depth {engineDepth}</span>
            </div>
            <input
              type="range"
              min={8}
              max={24}
              step={2}
              value={Math.min(24, Math.max(8, engineDepth))}
              onChange={(e) => onChangeEngineDepth(Number(e.target.value))}
              className="w-full accent-emerald-500"
            />
          </div>
        )}

        {showAudioControls && (
          <div className="px-3 py-2.5 rounded-lg bg-slate-950 border border-slate-800 space-y-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
              Sound &amp; Voice
            </div>
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <span className="text-slate-200">
                {isOpeningVoice ? "Opening Voice Coach" : "Coach Voice"}
              </span>
              <input
                type="checkbox"
                checked={voiceOn}
                onChange={(e) => toggleVoice(e.target.checked)}
                className="accent-emerald-500"
              />
            </label>
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-slate-400">
                <span>Voice Volume</span>
                <span className="font-mono">{Math.round(voiceVolume * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(voiceVolume * 100)}
                onChange={(e) => setVoiceVolumePref(Number(e.target.value) / 100)}
                className="w-full accent-emerald-500"
              />
            </div>
            <label className="flex items-center justify-between gap-2 cursor-pointer pt-1 border-t border-slate-800/70">
              <span className="text-slate-200">Board Sound Effects</span>
              <input
                type="checkbox"
                checked={soundEnabled}
                onChange={(e) => setSoundEnabledPref(e.target.checked)}
                className="accent-emerald-500"
              />
            </label>
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-slate-400">
                <span>SFX Volume</span>
                <span className="font-mono">{Math.round(soundVolume * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(soundVolume * 100)}
                onChange={(e) => setSoundVolumePref(Number(e.target.value) / 100)}
                className="w-full accent-emerald-500"
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
