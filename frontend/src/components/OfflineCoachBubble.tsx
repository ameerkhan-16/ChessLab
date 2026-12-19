import React, { useEffect, useMemo } from "react";
import { GraduationCap } from "lucide-react";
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

    const voiceEnabled =
      voiceChannel === "coach"
        ? coachVoiceEnabled
        : voiceChannel === "opening"
        ? openingVoiceEnabled
        : false;

    useEffect(() => {
      if (!voiceChannel || !voiceEnabled) return;
      const text = `${info.headline}. ${info.explanation}`;
      const dedupKey = `${voiceChannel}:${fenBefore}:${moveUci || ""}:${ply || 0}:${info.headline}`;
      speakText(text, voiceChannel, dedupKey);
    }, [voiceChannel, voiceEnabled, fenBefore, moveUci, ply, info.headline, info.explanation]);

    return (
      <div className="flex items-start gap-3 px-3.5 py-2.5 rounded-lg bg-slate-900 border border-slate-800 h-[92px] overflow-hidden">
        {/* Clean Coach Icon */}
        <div className="w-8 h-8 rounded-md bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center shrink-0 mt-0.5">
          <GraduationCap className="w-4 h-4 text-emerald-400" />
        </div>

        {/* Fixed-height scrollable coaching note so board never shifts vertically */}
        <div className="flex-1 min-w-0 h-full flex flex-col">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
            {moveAnalysis && (
              <ClassificationBadge
                classification={moveAnalysis.classification}
                size="sm"
                title={moveAnalysis.classification}
              />
            )}
            <span className="text-[13.5px] font-semibold text-white tracking-tight truncate">
              {info.headline}
            </span>
            {info.opening_name && (
              <span className="text-[10.5px] font-mono font-medium px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 text-emerald-400 truncate max-w-[200px] shrink-0">
                {info.opening_name}
              </span>
            )}
            {info.tags.slice(0, 2).map((tag) => (
              <span
                key={tag}
                className="hidden sm:inline text-[9.5px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 text-slate-400 shrink-0"
              >
                {tag.replace(/_/g, " ")}
              </span>
            ))}
          </div>
          <p className="text-[12.5px] text-slate-300 mt-1 leading-snug overflow-y-auto flex-1 pr-1">
            {info.explanation}
          </p>
        </div>
      </div>
    );
  }
);
