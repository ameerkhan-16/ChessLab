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
 * Keep explanations crisp, concise, and punchy (max 2 short sentences)
 * so the full coaching note fits inside the strictly fixed-height bubble.
 */
function sharpenExplanation(raw: string): string {
  const clean = (raw || "").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const sentences = clean.split(/(?<=[.!?])\s+/).filter(Boolean);
  const combined = sentences.length <= 2 ? clean : `${sentences[0]} ${sentences[1]}`;
  if (combined.length <= 165) return combined;
  // Prefer keeping just the first complete sentence when long
  if (sentences[0] && sentences[0].length <= 165) return sentences[0];
  return `${combined.slice(0, 162).replace(/\s+\S*$/, "")}…`;
}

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
      <div
        data-testid="coach-bubble"
        className="w-full max-w-full min-w-0 h-[108px] sm:h-[100px] overflow-hidden flex items-start gap-2.5 px-3 py-2.5 rounded-lg bg-slate-900 border border-emerald-500/35 shadow-sm box-border"
      >
        {/* Crisp Coach Avatar */}
        <div className="w-8 h-8 rounded-md bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center shrink-0 mt-0.5">
          <GraduationCap className="w-4 h-4 text-emerald-400" />
        </div>

        {/* Fixed-height single top row + 2-3 line clamped note so the board NEVER jumps */}
        <div className="flex-1 min-w-0 h-full flex flex-col gap-1 overflow-hidden">
          <div className="flex items-center gap-1.5 min-w-0 shrink-0 h-7 overflow-hidden">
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

          <p className="text-[12.5px] sm:text-[13px] font-medium text-slate-100 leading-snug break-words line-clamp-3 sm:line-clamp-2 overflow-hidden">
            {crispExplanation}
          </p>
        </div>
      </div>
    );
  }
);
