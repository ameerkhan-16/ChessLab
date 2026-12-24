import React, { useEffect, useRef, useState } from "react";
import { Chess } from "chess.js";
import { Radio, RefreshCw } from "lucide-react";
import { apiRequest } from "../../lib/api";
import { StockfishEngineClient } from "../../lib/stockfishWorker";
import { EngineSettings } from "../../types/chess";
import { AnalysisBoard } from "../AnalysisBoard";
import { CapturedMaterialStrip } from "../CapturedMaterialStrip";
import { EvalBar } from "../EvalBar";
import { OfflineCoachBubble } from "../OfflineCoachBubble";

interface LiveBroadcastPanelProps {
  boardSize: number;
  boardThemeId: string;
  pieceThemeId: string;
  engineSettings: EngineSettings;
}

export const LiveBroadcastPanel: React.FC<LiveBroadcastPanelProps> = ({
  boardSize,
  boardThemeId,
  pieceThemeId,
  engineSettings,
}) => {
  const [broadcasts, setBroadcasts] = useState<any[]>([]);
  const [broadcastSource, setBroadcastSource] = useState<string>("");
  const [selectedRoundId, setSelectedRoundId] = useState<string>("");
  const [liveGames, setLiveGames] = useState<any[]>([]);
  const [selectedLiveGameIdx, setSelectedLiveGameIdx] = useState(0);
  const [liveMoveIdx, setLiveMoveIdx] = useState(0);
  const [liveEvalCp, setLiveEvalCp] = useState<number | null>(0);
  const [liveMate, setLiveMate] = useState<number | null>(null);
  const [liveLoading, setLiveLoading] = useState(false);
  const liveEngineRef = useRef<StockfishEngineClient | null>(null);

  const loadBroadcasts = async () => {
    setLiveLoading(true);
    try {
      const res = await apiRequest<{ source: string; broadcasts: any[] }>("/api/training/live-broadcasts");
      setBroadcastSource(res.source);
      setBroadcasts(res.broadcasts || []);
      const firstRound = res.broadcasts?.[0]?.rounds?.[0]?.id;
      if (firstRound && !selectedRoundId) {
        setSelectedRoundId(firstRound);
      }
    } catch {
      // ignore
    } finally {
      setLiveLoading(false);
    }
  };

  useEffect(() => {
    if (broadcasts.length === 0) {
      loadBroadcasts();
    }
  }, []);

  useEffect(() => {
    if (!selectedRoundId) return;
    setLiveLoading(true);
    apiRequest<{ games: any[] }>(`/api/training/live-broadcasts/round/${encodeURIComponent(selectedRoundId)}`)
      .then((res) => {
        const list = res.games || [];
        setLiveGames(list);
        setSelectedLiveGameIdx(0);
        setLiveMoveIdx(list[0]?.moves?.length || 0);
      })
      .catch(() => {})
      .finally(() => setLiveLoading(false));
  }, [selectedRoundId]);

  useEffect(() => {
    if (!liveEngineRef.current) {
      liveEngineRef.current = new StockfishEngineClient(false, engineSettings.engineId);
    }
    const g = liveGames[selectedLiveGameIdx];
    if (!g) return;
    const fen =
      liveMoveIdx === 0
        ? g.initial_fen
        : g.moves?.[liveMoveIdx - 1]?.fen_after || g.current_fen || g.initial_fen;

    const t = window.setTimeout(() => {
      liveEngineRef.current
        ?.analyzePosition(fen, { depth: 12, movetimeMs: 650, multiPv: 1 })
        .then((res) => {
          setLiveEvalCp(res.eval_cp);
          setLiveMate(res.mate);
        })
        .catch(() => {});
    }, 150);
    return () => window.clearTimeout(t);
  }, [liveGames, selectedLiveGameIdx, liveMoveIdx, engineSettings.engineId]);

  useEffect(() => {
    return () => {
      liveEngineRef.current?.terminate();
    };
  }, []);

  const activeLiveGame = liveGames[selectedLiveGameIdx] || null;
  const activeLiveFen = activeLiveGame
    ? liveMoveIdx === 0
      ? activeLiveGame.initial_fen
      : activeLiveGame.moves?.[liveMoveIdx - 1]?.fen_after || activeLiveGame.current_fen
    : new Chess().fen();

  return (
    <div className="grid md:grid-cols-[auto_1fr] gap-4 items-start w-full max-w-full min-w-0">
      <div className="space-y-1 w-full max-w-full min-w-0" style={{ maxWidth: boardSize + 36 }}>
        <CapturedMaterialStrip fen={activeLiveFen} side="black" label={activeLiveGame?.black_player || "Black"} />
        <div className="flex items-start gap-2 justify-center w-full max-w-full min-w-0">
          <EvalBar evalCp={liveEvalCp} mate={liveMate} orientation="white" heightPx={boardSize} fen={activeLiveFen} />
          <div style={{ maxWidth: boardSize }} className="flex-1 max-w-full min-w-0">
            <AnalysisBoard
              fen={activeLiveFen}
              orientation="white"
              boardThemeId={boardThemeId}
              pieceThemeId={pieceThemeId}
              onMoveAttempt={() => false}
              onFlip={() => {}}
              onNavigate={(dir) => {
                const max = activeLiveGame?.moves?.length || 0;
                if (dir === "first") setLiveMoveIdx(0);
                else if (dir === "prev") setLiveMoveIdx((i) => Math.max(0, i - 1));
                else if (dir === "next") setLiveMoveIdx((i) => Math.min(max, i + 1));
                else if (dir === "last") setLiveMoveIdx(max);
              }}
              lastMoveUci={liveMoveIdx > 0 ? activeLiveGame?.moves?.[liveMoveIdx - 1]?.uci : null}
              interactive={false}
              boardWidth={boardSize}
            />
          </div>
        </div>
        <CapturedMaterialStrip fen={activeLiveFen} side="white" label={activeLiveGame?.white_player || "White"} />
      </div>

      <div className="rounded-lg bg-slate-900 border border-slate-800 p-3.5 space-y-3 min-w-0">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Radio className="w-4 h-4 text-rose-400" />
              Live &amp; Top Tournament Broadcasts
            </h3>
            <div className="text-[11px] text-slate-400">
              Powered by Lichess Broadcasts API ({broadcastSource || "loading"})
            </div>
          </div>
          <button
            type="button"
            onClick={loadBroadcasts}
            className="h-8 px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${liveLoading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        <select
          value={selectedRoundId}
          onChange={(e) => setSelectedRoundId(e.target.value)}
          className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs"
        >
          {broadcasts.map((b) =>
            (b.rounds || []).map((r: any) => (
              <option key={r.id} value={r.id}>
                {b.tour?.name} — {r.name} {r.ongoing ? "(LIVE)" : ""}
              </option>
            ))
          )}
        </select>

        <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
          {liveGames.map((lg, idx) => (
            <button
              key={lg.id}
              type="button"
              onClick={() => {
                setSelectedLiveGameIdx(idx);
                setLiveMoveIdx(lg.moves?.length || 0);
              }}
              className={`w-full p-2 rounded-lg border text-left text-xs flex items-center justify-between gap-2 cursor-pointer ${
                selectedLiveGameIdx === idx
                  ? "border-emerald-500 bg-emerald-500/10"
                  : "border-slate-800 bg-slate-950 hover:border-slate-700"
              }`}
            >
              <span className="truncate font-medium text-white">
                {lg.white_player} {lg.white_elo ? `(${lg.white_elo})` : ""} vs {lg.black_player}{" "}
                {lg.black_elo ? `(${lg.black_elo})` : ""}
              </span>
              <span className="font-mono text-emerald-400 shrink-0">{lg.status}</span>
            </button>
          ))}
        </div>

        {activeLiveGame && liveMoveIdx > 0 && activeLiveGame.moves?.[liveMoveIdx - 1] && (
          <OfflineCoachBubble
            fenBefore={activeLiveGame.moves[liveMoveIdx - 1].fen_before}
            moveUci={activeLiveGame.moves[liveMoveIdx - 1].uci}
            moveSan={activeLiveGame.moves[liveMoveIdx - 1].san}
            ply={liveMoveIdx}
            openingName={activeLiveGame.opening_name}
          />
        )}
      </div>
    </div>
  );
};
