import React, { useEffect, useState } from "react";
import { Chessboard } from "react-chessboard";
import { Award, Crown } from "lucide-react";
import { apiRequest } from "../lib/api";
import { BOARD_THEMES, CLASSIFICATION_META } from "../lib/themes";
import { GameDetail, GameReview } from "../types/chess";

interface SharedAnalysisViewProps {
  slug: string;
  onExitShare: () => void;
}

export const SharedAnalysisView: React.FC<SharedAnalysisViewProps> = ({
  slug,
  onExitShare,
}) => {
  const [data, setData] = useState<{
    game: GameDetail;
    review: GameReview | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [plyIdx, setPlyIdx] = useState(0);

  useEffect(() => {
    apiRequest<{ game: GameDetail; review: GameReview | null }>(
      `/api/games/shared/${encodeURIComponent(slug)}`
    )
      .then((res) => {
        setData(res);
        setPlyIdx(0);
      })
      .catch((err: any) => setError(err?.message || "Shared game not found"));
  }, [slug]);

  if (error) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-2xl p-6 text-center space-y-4">
          <div className="text-rose-400 font-semibold">{error}</div>
          <button
            type="button"
            onClick={onExitShare}
            className="px-4 py-2 rounded-xl bg-emerald-600 text-xs font-semibold text-white cursor-pointer"
          >
            Go to ChessLab
          </button>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-300 flex items-center justify-center text-sm">
        Loading shared analysis...
      </div>
    );
  }

  const { game, review } = data;
  const moves = game.moves_json;
  const currentFen = plyIdx === 0 ? game.initial_fen : moves[plyIdx - 1]?.fen_after || game.initial_fen;
  const theme = BOARD_THEMES[0];

  return (
    <div className="min-h-screen cl-app-shell bg-slate-950 text-slate-100 p-4 sm:p-6">
      <div className="max-w-5xl mx-auto space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Crown className="w-4 h-4 text-emerald-400" />
            <span className="font-semibold text-sm text-white">ChessLab Shared Analysis</span>
          </div>
          <button
            type="button"
            onClick={onExitShare}
            className="h-8 px-3 rounded-md bg-slate-800 hover:bg-slate-700 text-xs font-medium cursor-pointer"
          >
            Open ChessLab App
          </button>
        </div>

        <div className="grid md:grid-cols-[460px_1fr] gap-6 items-start">
          <div className="space-y-3">
            <div className="rounded-xl overflow-hidden border border-slate-800">
              <Chessboard
                options={{
                  position: currentFen,
                  allowDragging: false,
                  darkSquareStyle: { backgroundColor: theme.dark },
                  lightSquareStyle: { backgroundColor: theme.light },
                }}
              />
            </div>
            <div className="flex justify-center gap-2">
              <button
                type="button"
                onClick={() => setPlyIdx(0)}
                className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs cursor-pointer"
              >
                Start
              </button>
              <button
                type="button"
                onClick={() => setPlyIdx((p) => Math.max(0, p - 1))}
                className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs cursor-pointer"
              >
                ← Prev
              </button>
              <button
                type="button"
                onClick={() => setPlyIdx((p) => Math.min(moves.length, p + 1))}
                className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs cursor-pointer"
              >
                Next →
              </button>
              <button
                type="button"
                onClick={() => setPlyIdx(moves.length)}
                className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs cursor-pointer"
              >
                End
              </button>
            </div>
          </div>

          <div className="rounded-lg bg-slate-900 border border-slate-800 p-5 space-y-4">
            <div>
              <h1 className="text-base font-semibold text-white">
                {game.white_player} vs {game.black_player} ({game.result})
              </h1>
              <p className="text-xs text-slate-400">
                {game.eco || "—"} {game.opening_name || ""} • {game.date_played}
              </p>
            </div>

            {review && (
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                  <div className="text-slate-400 flex items-center gap-1">
                    <Award className="w-3.5 h-3.5 text-emerald-400" />
                    White Accuracy
                  </div>
                  <div className="text-xl font-bold text-white mt-0.5">
                    {review.summary.white_accuracy}%
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                  <div className="text-slate-400">Black Accuracy</div>
                  <div className="text-xl font-bold text-white mt-0.5">
                    {review.summary.black_accuracy}%
                  </div>
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-1.5 max-h-64 overflow-y-auto">
              {moves.map((m, idx) => {
                const ma = review?.moves_analysis?.[idx];
                const meta = ma ? CLASSIFICATION_META[ma.classification] : null;
                return (
                  <button
                    key={m.ply}
                    type="button"
                    onClick={() => setPlyIdx(m.ply)}
                    className={`px-2 py-1 rounded text-xs font-mono cursor-pointer ${
                      plyIdx === m.ply
                        ? "bg-emerald-600 text-white"
                        : "bg-slate-950 text-slate-300 hover:bg-slate-800"
                    }`}
                  >
                    {m.color === "white" ? `${m.move_number}. ` : ""}
                    {m.san}
                    {meta ? ` ${meta.symbol}` : ""}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
