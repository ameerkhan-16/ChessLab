import React, { useEffect, useMemo } from "react";
import { GraduationCap, Volume2, VolumeX } from "lucide-react";
import { explainMoveLocally } from "../lib/offlineCoach";
import { speakText } from "../lib/soundAndVoice";
import { useAppStore } from "../store/useAppStore";
import { MoveAnalysis } from "../types/chess";
import { ClassificationBadge } from "./ClassificationBadge";

interface OfflineCoachBubbleProps {
  fenBefore: string;
  moveUci?: string | null;
  moveSan?: string | null;
  ply?: number;
  moveAnalysis?: MoveAnalysis | null;
  openingName?: string | null;
  bestMoveUci?: string | null;
  customHeadline?: string | null;
  customMessage?: string | null;
  voiceChannel?: "coach" | "opening";
}

/**
 * Keep explanations concise (up to 2 complete sentences) without EVER slicing mid-word.
 */
function sharpenExplanation(raw: string): string {
  const clean = (raw || "").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const sentences = clean.split(/(?<=[.!?])\s+/).filter(Boolean);
  if (sentences.length <= 2) return clean;
  return `${sentences[0]} ${sentences[1]}`;
}

/**
 * Bottom-anchored Coach Bubble:
 * Sits inside a `min-h-[112px] flex flex-col justify-end` wrapper so whenever a coaching note
 * wraps to extra lines, the bubble expands UPWARD instead of pushing the chessboard down (Δy = 0px).
 * Full sentence is always readable with zero clipping or internal scrollbars.
 */
export const OfflineCoachBubble: React.FC<OfflineCoachBubbleProps> = React.memo(
  ({
    fenBefore,
    moveUci,
    moveSan,
    ply,
    moveAnalysis,
    openingName,
    bestMoveUci,
    customHeadline,
    customMessage,
    voiceChannel,
  }) => {
    const coachVoiceEnabled = useAppStore((s) => s.coachVoiceEnabled);
    const openingVoiceEnabled = useAppStore((s) => s.openingVoiceEnabled);
    const setCoachVoiceEnabledPref = useAppStore((s) => s.setCoachVoiceEnabledPref);
    const setOpeningVoiceEnabledPref = useAppStore((s) => s.setOpeningVoiceEnabledPref);

    const activeChannel: "coach" | "opening" = voiceChannel || "coach";
    const voiceEnabled =
      activeChannel === "opening" ? openingVoiceEnabled : coachVoiceEnabled;

    const info = useMemo(() => {
      if (customMessage) {
        return {
          headline: customHeadline || moveSan || "Coach Tip",
          explanation: customMessage,
          tags: [],
          opening_name: openingName,
          best_move_san: moveAnalysis?.best_move_san || null,
        };
      }
      return explainMoveLocally({
        fenBefore,
        moveUci,
        moveSan,
        ply,
        moveAnalysis,
        openingName,
        bestMoveUci,
      });
    }, [
      fenBefore,
      moveUci,
      moveSan,
      ply,
      moveAnalysis,
      openingName,
      bestMoveUci,
      customHeadline,
      customMessage,
    ]);

    const crispExplanation = useMemo(
      () => sharpenExplanation(info.explanation),
      [info.explanation]
    );

    useEffect(() => {
      if (!voiceChannel || !voiceEnabled) return;
      const text = `${info.headline}. ${crispExplanation}`;
      const dedupKey = `${activeChannel}:${fenBefore}:${moveUci || ""}:${ply || 0}:${info.headline}`;
      speakText(text, activeChannel, dedupKey);
    }, [voiceChannel, activeChannel, voiceEnabled, fenBefore, moveUci, ply, info.headline, crispExplanation]);

    const handleToggleVoice = () => {
      const next = !voiceEnabled;
      if (activeChannel === "opening") {
        setOpeningVoiceEnabledPref(next);
      } else {
        setCoachVoiceEnabledPref(next);
      }
      if (next) {
        speakText(`${info.headline}. ${crispExplanation}`, activeChannel, undefined, { force: true });
      }
    };

    return (
      <div className="w-full max-w-full min-w-0 min-h-[112px] flex flex-col justify-end">
        <div
          data-testid="coach-bubble"
          className="w-full max-w-full min-w-0 flex items-start gap-2.5 px-3 py-2.5 rounded-lg bg-slate-900 border border-emerald-500/35 shadow-sm box-border"
        >
          {/* Crisp Coach Avatar */}
          <div className="w-8 h-8 rounded-md bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center shrink-0 mt-0.5">
            <GraduationCap className="w-4 h-4 text-emerald-400" />
          </div>

          {/* Single-line header row + full untruncated explanation that expands upward */}
          <div className="flex-1 min-w-0 flex flex-col gap-1">
            <div className="flex items-center gap-1.5 min-w-0 shrink-0 min-h-[26px]">
              {moveAnalysis && (
                <ClassificationBadge
                  classification={moveAnalysis.classification}
                  size="sm"
                  title={moveAnalysis.classification}
                />
              )}
              <span className="text-[13.5px] sm:text-[14.5px] font-bold text-white tracking-tight truncate min-w-0 flex-1">
                {info.headline}
              </span>
              {info.opening_name && (
                <span className="hidden sm:inline-block text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-emerald-500/12 border border-emerald-500/30 text-emerald-400 max-w-[140px] truncate shrink-0">
                  {info.opening_name}
                </span>
              )}
              <button
                type="button"
                onClick={handleToggleVoice}
                title={
                  voiceEnabled
                    ? `Mute ${activeChannel === "opening" ? "Opening" : "Coach"} Voice`
                    : `Read ${activeChannel === "opening" ? "Opening" : "Coach"} Bubble Aloud`
                }
                aria-label={voiceEnabled ? "Mute coach voice" : "Enable coach voice"}
                className={`w-7 h-7 rounded-md border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                  voiceEnabled
                    ? "bg-emerald-600 border-emerald-500 text-white"
                    : "bg-slate-950 border-slate-800 text-slate-400 hover:text-white hover:border-slate-700"
                }`}
              >
                {voiceEnabled ? (
                  <Volume2 className="w-3.5 h-3.5" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5" />
                )}
              </button>
            </div>

            <p className="text-[12.5px] sm:text-[13px] font-medium text-slate-100 leading-snug break-words">
              {crispExplanation}
            </p>
          </div>
        </div>
      </div>
    );
  }
);
