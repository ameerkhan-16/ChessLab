import React, { useMemo, useState } from "react";
import { Chess } from "chess.js";
import { Chessboard } from "react-chessboard";
import {
  ArrowLeftRight,
  CheckCircle2,
  ExternalLink,
  FileCheck2,
  GitCompare,
  Play,
  Search,
  Wrench,
  XCircle,
} from "lucide-react";
import { apiRequest } from "../lib/api";
import { BOARD_THEMES } from "../lib/themes";
import { useAppStore } from "../store/useAppStore";
import { DrillArena } from "./DrillArena";
import { ErrorBoundary } from "./ErrorBoundary";

const FALLBACK_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

function safeBoardFen(fen: string | undefined | null): { fen: string; valid: boolean } {
  const trimmed = (fen || "").trim();
  if (!trimmed) return { fen: FALLBACK_FEN, valid: false };
  try {
    const c = new Chess(trimmed);
    return { fen: c.fen(), valid: true };
  } catch {
    return { fen: FALLBACK_FEN, valid: false };
  }
}

export const ToolsAndCompareView: React.FC = () => {
  const { games, boardThemeId, selectGame, setActiveTab, pushToast } = useAppStore();
  const theme = BOARD_THEMES.find((t) => t.id === boardThemeId) || BOARD_THEMES[0];

  const [toolTab, setToolTab] = useState<"compare" | "search" | "validator" | "drills">("compare");

  // Position Comparison
  const [fenA, setFenA] = useState("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1");
  const [fenB, setFenB] = useState("r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3");
  const [compareResult, setCompareResult] = useState<any>(null);
  const [compareError, setCompareError] = useState<string | null>(null);

  // Recurring Position Search & Game Similarity
  const [searchFen, setSearchFen] = useState(
    "rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2"
  );
  const [recurringResults, setRecurringResults] = useState<any>(null);
  const [simGameId, setSimGameId] = useState(games[0]?.id || "");
  const [similarGames, setSimilarGames] = useState<any[]>([]);

  // FEN / PGN Validator & Cleaner
  const [valKind, setValKind] = useState<"fen" | "pgn">("fen");
  const [valInput, setValInput] = useState(
    "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"
  );
  const [stripComments, setStripComments] = useState(true);
  const [valResult, setValResult] = useState<any>(null);

  const safeFenA = useMemo(() => safeBoardFen(fenA), [fenA]);
  const safeFenB = useMemo(() => safeBoardFen(fenB), [fenB]);

  const updateFenA = (val: string) => {
    setFenA(val);
    setCompareResult(null);
    setCompareError(null);
  };

  const updateFenB = (val: string) => {
    setFenB(val);
    setCompareResult(null);
    setCompareError(null);
  };

  const runCompare = async () => {
    const trimmedA = fenA.trim();
    const trimmedB = fenB.trim();
    if (!trimmedA || !trimmedB || !safeBoardFen(trimmedA).valid || !safeBoardFen(trimmedB).valid) {
      setCompareResult(null);
      setCompareError("Invalid FEN");
      pushToast("Invalid FEN", "error");
      return;
    }
    try {
      const res = await apiRequest("/api/explorer/positions/compare", {
        method: "POST",
        body: JSON.stringify({ fen_a: trimmedA, fen_b: trimmedB }),
      });
      setCompareError(null);
      setCompareResult(res);
    } catch (err: any) {
      const msg = err?.message || "Invalid FEN";
      setCompareResult(null);
      setCompareError(msg);
      pushToast(msg, "error");
    }
  };

  const runPositionSearch = async () => {
    try {
      const res = await apiRequest(
        `/api/explorer/positions/search?fen=${encodeURIComponent(searchFen.trim())}`
      );
      setRecurringResults(res);
    } catch (err: any) {
      pushToast(err?.message || "Invalid FEN", "error");
    }
  };

  const runSimilarity = async () => {
    const id = simGameId || games[0]?.id;
    if (!id) return;
    const res = await apiRequest<any[]>(`/api/explorer/games/${id}/similar`);
    setSimilarGames(res);
  };

  const runValidate = async () => {
    try {
      const res = await apiRequest("/api/explorer/validate-pgn-fen", {
        method: "POST",
        body: JSON.stringify({
          kind: valKind,
          text: valInput,
          strip_comments: stripComments,
        }),
      });
      setValResult(res);
    } catch (err: any) {
      pushToast(err?.message || "Validation failed", "error");
    }
  };

  const tabs = [
    { id: "compare", label: "Position Compare", icon: <ArrowLeftRight className="w-3.5 h-3.5" /> },
    { id: "search", label: "Position & Similarity", icon: <Search className="w-3.5 h-3.5" /> },
    { id: "validator", label: "FEN / PGN Cleaner", icon: <FileCheck2 className="w-3.5 h-3.5" /> },
    { id: "drills", label: "Drills Library", icon: <Play className="w-3.5 h-3.5" /> },
  ] as const;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-900 border border-slate-800 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <Wrench className="w-4 h-4 text-emerald-400" />
          <div>
            <h2 className="text-sm font-semibold text-white">Chess Utilities &amp; Compare Tools</h2>
            <p className="text-[11px] text-slate-400">
              Compare structures, find recurring positions/similar games, validate FEN/PGN, or drill classic endgames
            </p>
          </div>
        </div>
        <div className="cl-tab-group flex-wrap">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setToolTab(t.id)}
              className={`h-7 px-2.5 rounded-md text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                toolTab === t.id ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {toolTab === "compare" && (
        <div className="rounded-lg bg-slate-900 border border-slate-800 p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-white">Side-by-Side Position Comparison</h3>
              <p className="text-xs text-slate-400">
                Inspect material balance, center control, and mobility differences between two FENs.
              </p>
            </div>
            <button
              type="button"
              onClick={runCompare}
              className="h-8 px-3.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white cursor-pointer"
            >
              Compare Positions
            </button>
          </div>

          <div className="grid md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-xs text-slate-400">Position A (FEN)</label>
              <input
                type="text"
                aria-label="Position A (FEN)"
                value={fenA}
                onChange={(e) => updateFenA(e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs font-mono"
              />
              <div className="max-w-[260px] rounded-xl overflow-hidden border border-slate-800">
                <ErrorBoundary sectionName="Position A Preview">
                  <Chessboard
                    options={{
                      position: safeFenA.fen,
                      allowDragging: false,
                      darkSquareStyle: { backgroundColor: theme.dark },
                      lightSquareStyle: { backgroundColor: theme.light },
                    }}
                  />
                </ErrorBoundary>
              </div>
              {!safeFenA.valid && (
                <div className="text-[11px] text-amber-400">Enter a valid FEN to preview Position A.</div>
              )}
            </div>
            <div className="space-y-2">
              <label className="text-xs text-slate-400">Position B (FEN)</label>
              <input
                type="text"
                aria-label="Position B (FEN)"
                value={fenB}
                onChange={(e) => updateFenB(e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs font-mono"
              />
              <div className="max-w-[260px] rounded-xl overflow-hidden border border-slate-800">
                <ErrorBoundary sectionName="Position B Preview">
                  <Chessboard
                    options={{
                      position: safeFenB.fen,
                      allowDragging: false,
                      darkSquareStyle: { backgroundColor: theme.dark },
                      lightSquareStyle: { backgroundColor: theme.light },
                    }}
                  />
                </ErrorBoundary>
              </div>
              {!safeFenB.valid && (
                <div className="text-[11px] text-amber-400">Enter a valid FEN to preview Position B.</div>
              )}
            </div>
          </div>

          {compareError && (
            <div
              role="alert"
              className="text-xs text-rose-400 px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30"
            >
              {compareError}
            </div>
          )}

          {!compareError && compareResult?.delta && (
            <div className="grid sm:grid-cols-4 gap-3 text-xs p-3.5 rounded-xl bg-slate-950 border border-slate-800">
              <div>
                Material Delta (B − A):{" "}
                <strong className="font-mono text-white">
                  {((compareResult.delta.material_cp_diff || 0) / 100).toFixed(1)}
                </strong>
              </div>
              <div>
                Center Control Delta:{" "}
                <strong className="font-mono text-white">
                  {compareResult.delta.center_control_diff ?? 0}
                </strong>
              </div>
              <div>
                Legal Moves Delta:{" "}
                <strong className="font-mono text-white">
                  {compareResult.delta.legal_moves_diff ?? 0}
                </strong>
              </div>
              <div>
                Same EPD:{" "}
                <strong className="font-mono text-emerald-400">
                  {compareResult.delta.same_epd ? "Yes" : "No"}
                </strong>
              </div>
            </div>
          )}
        </div>
      )}

      {toolTab === "search" && (
        <div className="grid lg:grid-cols-2 gap-4">
          <div className="rounded-lg bg-slate-900 border border-slate-800 p-4 space-y-3">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Search className="w-4 h-4 text-sky-400" />
              Recurring Position Search
            </h3>
            <p className="text-xs text-slate-400">
              Find every game in your library where a specific board position occurred.
            </p>
            <div className="flex gap-2">
              <input
                type="text"
                value={searchFen}
                onChange={(e) => setSearchFen(e.target.value)}
                placeholder="Paste FEN..."
                className="flex-1 px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono"
              />
              <button
                type="button"
                onClick={runPositionSearch}
                className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs font-semibold text-white cursor-pointer"
              >
                Search
              </button>
            </div>
            {recurringResults && (
              <div className="space-y-1.5 max-h-60 overflow-y-auto text-xs">
                <div className="text-slate-400">
                  Found <strong className="text-white">{recurringResults.total_matches}</strong> matching position(s)
                </div>
                {recurringResults.matches.map((m: any, idx: number) => (
                  <button
                    key={`${m.game_id}-${idx}`}
                    type="button"
                    onClick={async () => {
                      await selectGame(m.game_id);
                      setActiveTab("analysis");
                    }}
                    className="w-full p-2.5 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 flex justify-between items-center cursor-pointer"
                  >
                    <span>
                      {m.white_player} vs {m.black_player} (ply {m.ply})
                    </span>
                    <span className="font-mono text-emerald-300">
                      Next: {m.next_san || "End"} • {m.result}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-lg bg-slate-900 border border-slate-800 p-4 space-y-3">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <GitCompare className="w-4 h-4 text-amber-400" />
              Game Similarity Finder
            </h3>
            <p className="text-xs text-slate-400">
              Match games in your library sharing overlapping pawn structures and ECO lines.
            </p>
            <div className="flex gap-2">
              <select
                value={simGameId || games[0]?.id || ""}
                onChange={(e) => setSimGameId(e.target.value)}
                className="flex-1 px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs"
              >
                {games.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.white_player} vs {g.black_player} ({g.eco || "—"})
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={runSimilarity}
                className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-xs font-semibold text-white cursor-pointer"
              >
                Find Similar
              </button>
            </div>
            <div className="space-y-1.5 max-h-60 overflow-y-auto text-xs">
              {similarGames.length === 0 ? (
                <div className="text-slate-500 py-4">
                  Select a game and click Find Similar to match overlapping positions.
                </div>
              ) : (
                similarGames.map((sg) => (
                  <button
                    key={sg.id}
                    type="button"
                    onClick={async () => {
                      await selectGame(sg.id);
                      setActiveTab("analysis");
                    }}
                    className="w-full p-2.5 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 flex justify-between items-center cursor-pointer"
                  >
                    <span className="truncate">
                      {sg.white_player} vs {sg.black_player} ({sg.eco || "—"})
                    </span>
                    <span className="flex items-center gap-2 shrink-0 font-mono text-amber-300">
                      {Math.round(sg.similarity_score * 100)}% ({sg.shared_positions} pos)
                      <ExternalLink className="w-3 h-3" />
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {toolTab === "validator" && (
        <div className="rounded-lg bg-slate-900 border border-slate-800 p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-white">FEN &amp; PGN Validator &amp; Cleaner</h3>
              <p className="text-xs text-slate-400">
                Verify legal syntax, normalize FEN/EPD, or strip messy clock/engine comments from PGNs.
              </p>
            </div>
            <div className="flex gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => setValKind("fen")}
                className={`px-3 py-1.5 rounded-lg cursor-pointer ${
                  valKind === "fen" ? "bg-emerald-600 text-white" : "bg-slate-800 text-slate-300"
                }`}
              >
                Validate FEN
              </button>
              <button
                type="button"
                onClick={() => setValKind("pgn")}
                className={`px-3 py-1.5 rounded-lg cursor-pointer ${
                  valKind === "pgn" ? "bg-emerald-600 text-white" : "bg-slate-800 text-slate-300"
                }`}
              >
                Clean &amp; Validate PGN
              </button>
            </div>
          </div>

          <textarea
            rows={valKind === "pgn" ? 7 : 2}
            value={valInput}
            onChange={(e) => setValInput(e.target.value)}
            className="w-full p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono"
          />

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            {valKind === "pgn" ? (
              <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={stripComments}
                  onChange={(e) => setStripComments(e.target.checked)}
                  className="accent-emerald-500"
                />
                Strip comments, clocks &amp; sub-variations
              </label>
            ) : (
              <span />
            )}
            <button
              type="button"
              onClick={runValidate}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer"
            >
              Run Validator
            </button>
          </div>

          {valResult && (
            <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 text-xs space-y-2">
              <div className="flex items-center gap-2 font-semibold">
                {valResult.valid ? (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    <span className="text-emerald-300">Valid {valResult.kind.toUpperCase()}</span>
                  </>
                ) : (
                  <>
                    <XCircle className="w-4 h-4 text-rose-400" />
                    <span className="text-rose-300">
                      Invalid: {valResult.error || valResult.errors?.join(", ")}
                    </span>
                  </>
                )}
              </div>
              {valResult.canonical && (
                <pre className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 font-mono text-[11px] overflow-x-auto whitespace-pre-wrap">
                  {valResult.canonical}
                </pre>
              )}
            </div>
          )}
        </div>
      )}

      {toolTab === "drills" && <DrillArena />}
    </div>
  );
};
