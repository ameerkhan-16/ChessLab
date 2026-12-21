import React from "react";
import { Chess } from "chess.js";
import { Star } from "lucide-react";
import { explainMoveLocally } from "../../lib/offlineCoach";

export type TrainingMode =
  | "daily"
  | "general"
  | "patterns"
  | "personal"
  | "guess_move"
  | "live";

export const DIFFICULTY_OPTIONS = [
  { id: "all", label: "All Difficulties" },
  { id: "beginner", label: "Beginner (< 1100)" },
  { id: "intermediate", label: "Intermediate (1100–1499)" },
  { id: "advanced", label: "Advanced (1500–1899)" },
  { id: "hard", label: "Hard (1900–2199)" },
  { id: "master", label: "Master (2200+)" },
] as const;

export const MODE_THEME_OPTIONS = [
  { id: "all", label: "All Modes & Themes" },
  { id: "mate:2_plus", label: "Find the Mate (2+ Moves)" },
  { id: "mate:1", label: "Mate in 1" },
  { id: "mate:2", label: "Mate in 2" },
  { id: "mate:3", label: "Mate in 3" },
  { id: "mate:4", label: "Mate in 4" },
  { id: "mate:5_plus", label: "Mate in 5+" },
  { id: "theme:fork", label: "Fork" },
  { id: "theme:pin", label: "Pin" },
  { id: "theme:skewer", label: "Skewer" },
  { id: "theme:discovered_attack", label: "Discovered Attack" },
  { id: "theme:back_rank", label: "Back Rank" },
  { id: "theme:deflection", label: "Deflection" },
  { id: "theme:hanging_piece", label: "Hanging Piece" },
  { id: "theme:promotion", label: "Promotion" },
  { id: "theme:endgame", label: "Endgame" },
  { id: "theme:sacrifice", label: "Sacrifice" },
] as const;

export const PUZZLE_PAGE_SIZE = 60;

export const MiniStars: React.FC<{ count: number; size?: "xs" | "sm" }> = ({
  count,
  size = "xs",
}) => {
  const cls = size === "sm" ? "w-3.5 h-3.5" : "w-2.5 h-2.5";
  return (
    <span className="inline-flex items-center gap-0.5 shrink-0" aria-label={`${count} of 3 stars`}>
      {[1, 2, 3].map((i) => (
        <Star
          key={i}
          className={`${cls} ${
            i <= count ? "text-amber-400 fill-amber-400" : "text-slate-600"
          }`}
        />
      ))}
    </span>
  );
};

export function getSanForUci(fen: string, uci: string): string {
  try {
    const c = new Chess(fen);
    const mv = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined });
    return mv?.san || uci;
  } catch {
    return uci;
  }
}

export function getPuzzleLine(puzzle: any): string[] {
  if (!puzzle) return [];
  if (Array.isArray(puzzle.solution_line_uci) && puzzle.solution_line_uci.length > 0) {
    return puzzle.solution_line_uci;
  }
  if (Array.isArray(puzzle.pv_uci) && puzzle.pv_uci.length > 0) {
    return puzzle.pv_uci;
  }
  return puzzle.best_move_uci ? [puzzle.best_move_uci] : [];
}

export function formatWrongMoveCoachNote(
  fenBefore: string,
  moveUci: string,
  moveSan: string,
  theme?: string
): string {
  const local = explainMoveLocally({ fenBefore, moveUci, moveSan });
  const chessAfter = new Chess(fenBefore);
  let detail = "";
  try {
    const mv = chessAfter.move({
      from: moveUci.slice(0, 2),
      to: moveUci.slice(2, 4),
      promotion: moveUci[4] || undefined,
    });
    if (mv) {
      if (chessAfter.inCheck()) {
        detail = `${moveSan} gives check, but the opponent can escape or capture safely without losing decisively.`;
      } else if (local.tags.includes("undefended_landing")) {
        detail = `${moveSan} places the piece on an undefended square where it misses the tactic.`;
      } else {
        detail = `${moveSan} does not force the ${(theme || "tactical").replace(/_/g, " ")} win — check for a more forcing check, capture, or double attack.`;
      }
    }
  } catch {
    detail = `${moveSan} misses the tactical motif.`;
  }
  return `${detail} Try another move on the board!`;
}
