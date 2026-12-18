import React, { useMemo } from "react";
import { GraduationCap } from "lucide-react";
import { explainMoveLocally } from "../lib/offlineCoach";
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
  }) => {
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

    return (
      <div className="flex items-start gap-3 px-4 py-3 rounded-lg bg-slate-900 border border-slate-800">
        {/* Clean Coach Icon */}
        <div className="w-8 h-8 rounded-md bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center shrink-0 mt-0.5">
          <GraduationCap className="w-4 h-4 text-emerald-400" />
        </div>

        {/* Readable Editorial Coaching Note */}
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {moveAnalysis && (
              <ClassificationBadge
                classification={moveAnalysis.classification}
                size="sm"
                title={moveAnalysis.classification}
              />
            )}
            <span className="text-[14.5px] font-semibold text-white tracking-tight">
              {info.headline}
            </span>
            {info.opening_name && (
              <span className="text-[11px] font-mono font-medium px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-emerald-400 truncate max-w-[280px]">
                {info.opening_name}
              </span>
            )}
            {info.tags.slice(0, 3).map((tag) => (
              <span
                key={tag}
                className="text-[10px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 text-slate-400"
              >
                {tag.replace(/_/g, " ")}
              </span>
            ))}
          </div>
          <p className="text-[13.5px] text-slate-300 mt-1.5 leading-relaxed">{info.explanation}</p>
        </div>
      </div>
    );
  }
);
