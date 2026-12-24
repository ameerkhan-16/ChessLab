import React, { useEffect, useState } from "react";
import { Chess } from "chess.js";
import { Target } from "lucide-react";
import { apiRequest } from "../../lib/api";
import { getOrientationSides } from "../../lib/material";
import { GameSummary } from "../../types/chess";
import { AnalysisBoard } from "../AnalysisBoard";
import { CapturedMaterialStrip } from "../CapturedMaterialStrip";

interface GuessMovePanelProps {
  games: GameSummary[];
  boardSize: number;
  boardThemeId: string;
  pieceThemeId: string;
}

export const GuessMovePanel: React.FC<GuessMovePanelProps> = ({
  games,
  boardSize,
  boardThemeId,
  pieceThemeId,
}) => {
  const [gtmSource, setGtmSource] = useState<"curated" | "personal">("curated");
  const [curatedGames, setCuratedGames] = useState<any[]>([]);
  const [gtmCuratedSlug, setGtmCuratedSlug] = useState("");
  const [gtmGameId, setGtmGameId] = useState("");
  const [gtmSide, setGtmSide] = useState<"white" | "black">("white");
  const [gtmSession, setGtmSession] = useState<any>(null);
  const [gtmIdx, setGtmIdx] = useState(0);
  const [gtmScore, setGtmScore] = useState({ right: 0, total: 0 });
  const [gtmFeedback, setGtmFeedback] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<any[]>("/api/training/curated-games")
      .then((list) => {
        setCuratedGames(list);
        if (list[0]) setGtmCuratedSlug(list[0].slug);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!gtmGameId && games.length > 0) {
      setGtmGameId(games[0].id);
    }
  }, [games, gtmGameId]);

  const startGuessTheMove = async () => {
    if (gtmSource === "curated") {
      if (!gtmCuratedSlug) return;
      const data = await apiRequest(
        `/api/training/guess-the-move/curated/${encodeURIComponent(gtmCuratedSlug)}?side=${gtmSide}`
      );
      setGtmSession(data);
      setGtmIdx(0);
      setGtmScore({ right: 0, total: 0 });
      setGtmFeedback(null);
    } else {
      if (!gtmGameId) return;
      const data = await apiRequest(`/api/training/guess-the-move/${gtmGameId}?side=${gtmSide}`);
      setGtmSession(data);
      setGtmIdx(0);
      setGtmScore({ right: 0, total: 0 });
      setGtmFeedback(null);
    }
  };

  const currentGtmPrompt = gtmSession?.prompts?.[gtmIdx] || null;

  const onGtmMove = (from: string, to: string, promotion?: string): boolean => {
    if (!currentGtmPrompt) return false;
    const chess = new Chess(currentGtmPrompt.fen_before);
    try {
      const m = chess.move({ from, to, promotion: promotion || "q" });
      if (!m) return false;
      const uci = `${from}${to}${m.promotion || ""}`;
      const match = uci === currentGtmPrompt.played_uci || uci === currentGtmPrompt.best_uci;
      setGtmScore((s) => ({ right: s.right + (match ? 1 : 0), total: s.total + 1 }));
      setGtmFeedback(
        match
          ? `Spot on! ${m.san} matches.`
          : `Played in game: ${currentGtmPrompt.played_san} (Best: ${currentGtmPrompt.best_san}).`
      );
      window.setTimeout(() => {
        if (gtmIdx + 1 < gtmSession.prompts.length) {
          setGtmIdx((i) => i + 1);
          setGtmFeedback(null);
        }
      }, 1050);
      return true;
    } catch {
      return false;
    }
  };

  const gtmFen = currentGtmPrompt?.fen_before || new Chess().fen();
  const { topSide, bottomSide } = getOrientationSides(gtmSide);

  return (
    <div className="grid md:grid-cols-[auto_1fr] gap-4 items-start">
      <div style={{ width: boardSize }} className="max-w-full space-y-1">
        <CapturedMaterialStrip fen={gtmFen} side={topSide} label={topSide === "white" ? "White" : "Black"} />
        <AnalysisBoard
          fen={gtmFen}
          orientation={gtmSide}
          boardThemeId={boardThemeId}
          pieceThemeId={pieceThemeId}
          onMoveAttempt={onGtmMove}
          onFlip={() => {}}
          onNavigate={(dir) => {
            const prompts = gtmSession?.prompts || [];
            if (!prompts.length) return;
            if (dir === "first") setGtmIdx(0);
            else if (dir === "prev") setGtmIdx((i) => Math.max(0, i - 1));
            else if (dir === "next") setGtmIdx((i) => Math.min(prompts.length - 1, i + 1));
            else if (dir === "last") setGtmIdx(prompts.length - 1);
          }}
          showPlayback={true}
          boardWidth={boardSize}
        />
        <CapturedMaterialStrip fen={gtmFen} side={bottomSide} label={bottomSide === "white" ? "White" : "Black"} />
      </div>
      <div className="rounded-lg bg-slate-900 border border-slate-800 p-4 space-y-3 min-w-0">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Target className="w-4 h-4 text-emerald-400" />
            Guess the Move
          </div>
          <div className="flex gap-1 p-1 rounded-lg bg-slate-950 border border-slate-800 text-xs">
            <button
              type="button"
              onClick={() => setGtmSource("curated")}
              className={`px-2.5 py-1 rounded cursor-pointer ${
                gtmSource === "curated" ? "bg-emerald-600 text-white" : "text-slate-400"
              }`}
            >
              Famous Master Games
            </button>
            <button
              type="button"
              onClick={() => setGtmSource("personal")}
              className={`px-2.5 py-1 rounded cursor-pointer ${
                gtmSource === "personal" ? "bg-emerald-600 text-white" : "text-slate-400"
              }`}
            >
              Personal Games
            </button>
          </div>
        </div>

        <div className="grid sm:grid-cols-3 gap-2 text-xs">
          {gtmSource === "curated" ? (
            <select
              value={gtmCuratedSlug}
              onChange={(e) => setGtmCuratedSlug(e.target.value)}
              className="sm:col-span-2 px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800"
            >
              {curatedGames.map((g) => (
                <option key={g.slug} value={g.slug}>
                  {g.title} ({g.result})
                </option>
              ))}
            </select>
          ) : (
            <select
              value={gtmGameId}
              onChange={(e) => setGtmGameId(e.target.value)}
              className="sm:col-span-2 px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800"
            >
              {games.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.white_player} vs {g.black_player} ({g.result})
                </option>
              ))}
            </select>
          )}
          <select
            value={gtmSide}
            onChange={(e) => setGtmSide(e.target.value as "white" | "black")}
            className="px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800"
          >
            <option value="white">Play White</option>
            <option value="black">Play Black</option>
          </select>
        </div>
        <button
          type="button"
          onClick={startGuessTheMove}
          className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white cursor-pointer"
        >
          Start Session
        </button>

        {gtmSession && (
          <div className="space-y-2 text-xs">
            <div className="flex justify-between text-slate-300">
              <span>
                Move {gtmIdx + 1} / {gtmSession.prompts.length}
              </span>
              <span className="font-mono text-emerald-400">
                Score: {gtmScore.right}/{gtmScore.total}
              </span>
            </div>
            {gtmFeedback && (
              <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-200">
                {gtmFeedback}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
