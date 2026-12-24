import React, { useEffect, useState } from "react";
import { Chess } from "chess.js";
import { Star } from "lucide-react";
import { Arrow } from "react-chessboard";
import { apiRequest } from "../../lib/api";
import { explainMoveLocally } from "../../lib/offlineCoach";
import {
  markPuzzleIdSolved,
  markPuzzlePending,
  recordPuzzleStars,
  removePuzzlePending,
  StarCount,
} from "../../lib/offlineStorage";
import { classifyMoveSound, playChessSound } from "../../lib/soundAndVoice";
import { calcPuzzleStars, formatStarsText } from "../../lib/textUtils";

export interface PuzzleFeedback {
  solved: boolean;
  headline?: string;
  text: string;
}

export function useMoveHistoryNav(
  resetKey: string | number | undefined,
  liveFen: string | null | undefined
) {
  const [state, setState] = useState<{ key: string; fens: string[]; cursor: number | null }>({
    key: String(resetKey ?? ""),
    fens: liveFen ? [liveFen] : [],
    cursor: null,
  });

  useEffect(() => {
    const k = String(resetKey ?? "");
    setState((prev) => {
      if (prev.key !== k) {
        return { key: k, fens: liveFen ? [liveFen] : [], cursor: null };
      }
      if (!liveFen) return prev;
      if (prev.fens[prev.fens.length - 1] === liveFen) return prev;
      return { ...prev, fens: [...prev.fens, liveFen], cursor: null };
    });
  }, [resetKey, liveFen]);

  const activeFen =
    state.cursor !== null && state.fens[state.cursor]
      ? state.fens[state.cursor]
      : liveFen || state.fens[state.fens.length - 1] || new Chess().fen();

  const isReviewingPast = state.cursor !== null && state.cursor < state.fens.length - 1;

  const navigate = (dir: "first" | "prev" | "next" | "last") => {
    setState((prev) => {
      const len = prev.fens.length;
      if (len <= 1) return prev;
      const current = prev.cursor === null ? len - 1 : prev.cursor;
      let next = current;
      if (dir === "first") next = 0;
      else if (dir === "prev") next = Math.max(0, current - 1);
      else if (dir === "next") next = Math.min(len - 1, current + 1);
      else if (dir === "last") next = len - 1;
      return { ...prev, cursor: next === len - 1 ? null : next };
    });
  };

  return { activeFen, isReviewingPast, navigate, historyLength: state.fens.length };
}

export function attemptCuratedPuzzle(params: {
  puzzle: any;
  currentFen: string | null;
  isSolved: boolean;
  isBusy: boolean;
  stepIdx: number;
  from: string;
  to: string;
  promotion: string | undefined;
  usedHint: boolean;
  usedShowMove: boolean;
  puzzleStreak: number;
  solvedIds: Set<string>;
  bumpStreak: (won: boolean) => void;
  setPendingIds: (ids: Set<string>) => void;
  setSolvedIds: (ids: Set<string>) => void;
  setPuzzleStarsMap: (map: Record<string, StarCount>) => void;
  setFenFn: (f: string | null) => void;
  setSolvedFn: (v: boolean) => void;
  setBusyFn: (v: boolean) => void;
  setStepFn: (n: number) => void;
  setLastUciFn: (u: string | null) => void;
  setArrowsFn: (a: Arrow[]) => void;
  setHighlightSqsFn: (s: string[]) => void;
  setFb: (v: PuzzleFeedback) => void;
}): boolean {
  const {
    puzzle,
    currentFen,
    isSolved,
    isBusy,
    stepIdx,
    from,
    to,
    promotion,
    usedHint,
    usedShowMove,
    puzzleStreak,
    solvedIds,
    bumpStreak,
    setPendingIds,
    setSolvedIds,
    setPuzzleStarsMap,
    setFenFn,
    setSolvedFn,
    setBusyFn,
    setStepFn,
    setLastUciFn,
    setArrowsFn,
    setHighlightSqsFn,
    setFb,
  } = params;
  if (!puzzle || isSolved || isBusy) return false;
  const activeBoardFen = currentFen || puzzle.fen;
  const chess = new Chess(activeBoardFen);
  try {
    const m = chess.move({ from, to, promotion: promotion || "q" });
    if (!m) return false;
    const uci = `${from}${to}${m.promotion || ""}`;
    const nextFenAfterMove = chess.fen();

    const line = getPuzzleLine(puzzle);
    const expectedUci = line[stepIdx] || puzzle.best_move_uci;
    const isCorrectMove = uci === expectedUci || chess.isCheckmate();

    if (!isCorrectMove) {
      playChessSound("puzzle_wrong");
      bumpStreak(false);
      if (puzzle.puzzle_key) {
        setPendingIds(markPuzzlePending(puzzle.puzzle_key));
      }
      const oppLabel = m.color === "w" ? "Black" : "White";
      const nonSpoilerReason = chess.inCheck()
        ? `That gives check, but ${oppLabel} has a safe escape or capture.`
        : `That leaves ${oppLabel} a defense.`;
      setFb({
        solved: false,
        headline: `Not quite — ${m.san}`,
        text: `${nonSpoilerReason} Try checking forcing moves, captures, or mating threats first!`,
      });
      apiRequest<any>(`/api/training/general-puzzles/${puzzle.puzzle_key}/attempt`, {
        method: "POST",
        body: JSON.stringify({ move_uci: uci, step_idx: stepIdx, completed_line: false }),
      }).catch(() => {});
      return false;
    }

    setFenFn(nextFenAfterMove);
    setLastUciFn(uci);
    setArrowsFn([]);
    setHighlightSqsFn([]);

    if (stepIdx + 1 < line.length && !chess.isCheckmate()) {
      playChessSound(
        classifyMoveSound({
          san: m.san,
          flags: m.flags,
          captured: m.captured,
          isCheck: chess.inCheck(),
          isGameOver: chess.isGameOver(),
        })
      );
      const oppUci = line[stepIdx + 1];
      const totalMoves = Math.ceil(line.length / 2);
      const currentMoveNum = Math.floor(stepIdx / 2) + 1;
      setBusyFn(true);
      setFb({
        solved: false,
        headline: `Nice! Move ${currentMoveNum}/${totalMoves} found (${m.san})`,
        text: `Keep the pressure on — opponent is replying…`,
      });
      window.setTimeout(() => {
        try {
          const oppChess = new Chess(nextFenAfterMove);
          const oppMove = oppChess.move({
            from: oppUci.slice(0, 2),
            to: oppUci.slice(2, 4),
            promotion: oppUci[4] || undefined,
          });
          if (oppMove) {
            setFenFn(oppChess.fen());
            setLastUciFn(oppUci);
            setStepFn(stepIdx + 2);
            setFb({
              solved: false,
              headline: `Opponent played ${oppMove.san} — Move ${currentMoveNum + 1}/${totalMoves}`,
              text: `Finish the ${(puzzle.theme || "tactical").replace(/_/g, " ")} sequence!`,
            });
          }
        } finally {
          setBusyFn(false);
        }
      }, 350);
      return true;
    }

    playChessSound("puzzle_correct");
    setSolvedFn(true);
    bumpStreak(true);
    const nextStreak = puzzleStreak + 1;
    const earnedStars = calcPuzzleStars({ usedHint, usedShowMove });
    const updatedSet = puzzle.puzzle_key ? markPuzzleIdSolved(puzzle.puzzle_key) : solvedIds;
    if (puzzle.puzzle_key) {
      setSolvedIds(updatedSet);
      setPendingIds(removePuzzlePending(puzzle.puzzle_key));
      const updatedStars = recordPuzzleStars(puzzle.puzzle_key, earnedStars);
      setPuzzleStarsMap(updatedStars);
    }
    const patternLabel = puzzle.mate_in
      ? `Mate in ${puzzle.mate_in}`
      : (puzzle.theme || "Tactical Win").replace(/_/g, " ");
    const starReason =
      earnedStars === 3
        ? "Clean solve — zero help!"
        : earnedStars === 2
        ? "Solved with piece-only Hint."
        : "Solved after Show Move.";
    setFb({
      solved: true,
      headline: `Solved! ${formatStarsText(earnedStars)} ${puzzle.title || patternLabel}`,
      text: `${starReason} ${puzzle.explanation || `Clean finish with ${m.san}!`} Streak: ${nextStreak} • Solved: ${updatedSet.size}`,
    });

    apiRequest<any>(`/api/training/general-puzzles/${puzzle.puzzle_key}/attempt`, {
      method: "POST",
      body: JSON.stringify({
        move_uci: uci,
        step_idx: stepIdx,
        completed_line: true,
        stars: earnedStars,
      }),
    }).catch(() => {});
    return true;
  } catch {
    return false;
  }
}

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
