import React, { useEffect, useState } from "react";
import { Chess } from "chess.js";
import { Chessboard, ChessboardProvider, SparePiece } from "react-chessboard";
import { FileUp, Globe, Grid3x3, ClipboardPaste, X, Check } from "lucide-react";
import { apiRequest, runNdjsonStreamRequest } from "../lib/api";
import {
  getSavedChesscomUsername,
  getSavedLichessUsername,
  setSavedChesscomUsername,
  setSavedLichessUsername,
} from "../lib/offlineStorage";
import { useAppStore } from "../store/useAppStore";

interface ImportModalProps {
  open: boolean;
  onClose: () => void;
}

type ImportMode = "pgn_paste" | "pgn_file" | "fen" | "manual" | "chesscom" | "lichess";

const SPARE_PIECES = [
  "wK", "wQ", "wR", "wB", "wN", "wP",
  "bK", "bQ", "bR", "bB", "bN", "bP",
];

function positionObjectToFen(
  pos: Record<string, { pieceType: string }>,
  turn: "w" | "b",
  castling: string
): string {
  const rows: string[] = [];
  for (let rank = 8; rank >= 1; rank--) {
    let empty = 0;
    let row = "";
    for (let fileIdx = 0; fileIdx < 8; fileIdx++) {
      const sq = `${"abcdefgh"[fileIdx]}${rank}`;
      const p = pos[sq]?.pieceType;
      if (!p) {
        empty++;
      } else {
        if (empty > 0) {
          row += String(empty);
          empty = 0;
        }
        const color = p[0];
        const pieceChar = p[1];
        row += color === "w" ? pieceChar.toUpperCase() : pieceChar.toLowerCase();
      }
    }
    if (empty > 0) row += String(empty);
    rows.push(row);
  }
  return `${rows.join("/")} ${turn} ${castling || "-"} - 0 1`;
}

function fenToPositionObject(fen: string): Record<string, { pieceType: string }> {
  const out: Record<string, { pieceType: string }> = {};
  const boardPart = fen.split(" ")[0];
  const ranks = boardPart.split("/");
  for (let r = 0; r < 8; r++) {
    let file = 0;
    for (const ch of ranks[r] || "") {
      if (/\d/.test(ch)) {
        file += parseInt(ch, 10);
      } else {
        const sq = `${"abcdefgh"[file]}${8 - r}`;
        const color = ch === ch.toUpperCase() ? "w" : "b";
        out[sq] = { pieceType: `${color}${ch.toUpperCase()}` };
        file++;
      }
    }
  }
  return out;
}

export const ImportModal: React.FC<ImportModalProps> = ({ open, onClose }) => {
  const { user, collections, fetchGames, fetchCollections, selectGame, pushToast, setActiveTab } =
    useAppStore();

  const [mode, setMode] = useState<ImportMode>("pgn_paste");
  const [collectionId, setCollectionId] = useState<string>("");
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [busy, setBusy] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [streamStatus, setStreamStatus] = useState<{
    message: string;
    processed: number;
    imported: number;
    skipped: number;
    invalid: number;
    target: number;
    startedAtMs: number;
  } | null>(null);

  // PGN paste / upload
  const [pgnText, setPgnText] = useState("");
  const [pgnFile, setPgnFile] = useState<File | null>(null);

  // FEN
  const [fenInput, setFenInput] = useState(
    "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"
  );
  const [fenEvent, setFenEvent] = useState("Custom Position");

  // Manual setup
  const [manualPos, setManualPos] = useState<Record<string, { pieceType: string }>>(() =>
    fenToPositionObject("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1")
  );
  const [manualTurn, setManualTurn] = useState<"w" | "b">("w");
  const [manualCastling, setManualCastling] = useState("KQkq");

  // External usernames (up to 10,000 games) — persisted across restarts
  const [ccUsername, setCcUsername] = useState(
    () => getSavedChesscomUsername() || user?.chesscom_username || ""
  );
  const [ccMax, setCcMax] = useState(100);
  const [ccMonthsBack, setCcMonthsBack] = useState<string>("");
  const [ccYear, setCcYear] = useState<string>("");
  const [ccMonth, setCcMonth] = useState<string>("");

  const [lcUsername, setLcUsername] = useState(
    () => getSavedLichessUsername() || user?.lichess_username || ""
  );
  const [lcMax, setLcMax] = useState(100);
  const [lcPerf, setLcPerf] = useState("");
  const [lcRated, setLcRated] = useState<string>("");
  const [lcColor, setLcColor] = useState<string>("");

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleSuccess = async (res: {
    imported_count: number;
    duplicates_skipped: number;
    invalid_skipped?: number;
    failed_count?: number;
    games?: Array<{ id: string }>;
  }) => {
    setImportError(null);
    await Promise.all([fetchGames(), fetchCollections()]);
    if (res.games && res.games.length > 0) {
      await selectGame(res.games[0].id);
      setActiveTab("analysis");
    }
    const importedCount = res.imported_count;
    const duplicatesCount = res.duplicates_skipped || 0;
    const invalidCount = res.invalid_skipped || 0;
    const failedCount = res.failed_count || 0;
    const parts: string[] = [];
    if (importedCount > 0) parts.push(`Imported ${importedCount} game${importedCount !== 1 ? "s" : ""}`);
    if (duplicatesCount > 0) parts.push(`${duplicatesCount} duplicate${duplicatesCount !== 1 ? "s" : ""} skipped`);
    if (invalidCount > 0) parts.push(`${invalidCount} invalid game${invalidCount !== 1 ? "s" : ""} skipped`);
    if (failedCount > 0 && invalidCount === 0) parts.push(`${failedCount} game${failedCount !== 1 ? "s" : ""} couldn't be read`);
    const toastMessage = parts.join(" • ");
    const toastType =
      importedCount === 0 && (invalidCount > 0 || failedCount > 0)
        ? "error"
        : importedCount > 0
        ? "success"
        : "info";
    pushToast(toastMessage, toastType);
    setStreamStatus(null);
    if (importedCount > 0 || (invalidCount === 0 && failedCount === 0)) {
      onClose();
    } else {
      setImportError("No valid PGN games found. Check the text and try again.");
    }
  };

  const runNdjsonStream = async (url: string, fetchInit: RequestInit, targetFallback = 0) => {
    let finalRes: any = null;
    const startedAtMs = Date.now();
    await runNdjsonStreamRequest(url, fetchInit, (ev) => {
      if (ev.type === "error") {
        throw new Error(ev.detail || "Import failed");
      } else if (ev.type === "status") {
        setStreamStatus((prev) => ({
          message: ev.message,
          processed: prev?.processed || 0,
          imported: prev?.imported || 0,
          skipped: prev?.skipped || 0,
          invalid: prev?.invalid || 0,
          target: ev.target || prev?.target || targetFallback,
          startedAtMs: prev?.startedAtMs || startedAtMs,
        }));
      } else if (ev.type === "progress") {
        const tgt = ev.target || targetFallback || 0;
        const totalSkipped = (ev.skipped || 0) + (ev.invalid || 0);
        const scanningOlder = tgt > 0 && ev.imported < tgt && totalSkipped > 0;
        setStreamStatus({
          message: scanningOlder
            ? "Scanning older games to backfill skipped…"
            : "Importing games…",
          processed: ev.processed,
          imported: ev.imported,
          skipped: totalSkipped,
          invalid: ev.invalid || 0,
          target: tgt,
          startedAtMs,
        });
      } else if (ev.type === "done") {
        finalRes = ev;
      }
    });

    if (finalRes) {
      await handleSuccess(finalRes);
    }
  };

  const runImport = async () => {
    setBusy(true);
    setImportError(null);
    setStreamStatus(null);
    try {
      if (mode === "pgn_paste") {
        const res = await apiRequest("/api/games/import/pgn-paste", {
          method: "POST",
          body: JSON.stringify({
            pgn: pgnText,
            collection_id: collectionId || null,
            skip_duplicates: skipDuplicates,
          }),
        });
        await handleSuccess(res);
      } else if (mode === "pgn_file") {
        if (!pgnFile) throw new Error("Choose a .pgn file first");
        const fd = new FormData();
        fd.append("file", pgnFile);
        if (collectionId) fd.append("collection_id", collectionId);
        fd.append("skip_duplicates", String(skipDuplicates));
        await runNdjsonStream("/api/games/import/pgn-upload-stream", {
          method: "POST",
          body: fd,
        });
      } else if (mode === "fen") {
        try {
          new Chess(fenInput.trim());
        } catch {
          throw new Error("That doesn't look like a FEN");
        }
        const res = await apiRequest("/api/games/import/fen", {
          method: "POST",
          body: JSON.stringify({
            fen: fenInput.trim(),
            event: fenEvent || "FEN Import",
            collection_id: collectionId || null,
            source: "fen_import",
          }),
        });
        await handleSuccess(res);
      } else if (mode === "manual") {
        const builtFen = positionObjectToFen(manualPos, manualTurn, manualCastling);
        new Chess(builtFen);
        const res = await apiRequest("/api/games/import/fen", {
          method: "POST",
          body: JSON.stringify({
            fen: builtFen,
            event: "Manual Board Setup",
            collection_id: collectionId || null,
            source: "manual",
          }),
        });
        await handleSuccess(res);
      } else if (mode === "chesscom") {
        const cleanCc = ccUsername.trim();
        const ccTarget = Math.max(1, Math.min(10000, ccMax));
        if (cleanCc) setSavedChesscomUsername(cleanCc);
        await runNdjsonStream(
          "/api/games/import/chesscom-stream",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              username: cleanCc,
              max_games: ccTarget,
              year: ccYear ? Number(ccYear) : null,
              month: ccMonth ? Number(ccMonth) : null,
              months_back: ccMonthsBack ? Number(ccMonthsBack) : null,
              collection_id: collectionId || null,
              skip_duplicates: skipDuplicates,
            }),
          },
          ccTarget
        );
      } else if (mode === "lichess") {
        const cleanLc = lcUsername.trim();
        const lcTarget = Math.max(1, Math.min(10000, lcMax));
        if (cleanLc) setSavedLichessUsername(cleanLc);
        await runNdjsonStream(
          "/api/games/import/lichess-stream",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              username: cleanLc,
              max_games: lcTarget,
              perf_type: lcPerf || null,
              rated: lcRated === "" ? null : lcRated === "true",
              color: lcColor || null,
              collection_id: collectionId || null,
              skip_duplicates: skipDuplicates,
            }),
          },
          lcTarget
        );
      }
    } catch (err: any) {
      setStreamStatus(null);
      const raw = String(err?.message || "Import failed");
      const friendly =
        mode === "fen" && /fen|castling|piece|rank|king|turn/i.test(raw)
          ? "That doesn't look like a FEN"
          : /failed to fetch|networkerror/i.test(raw)
          ? "Couldn't reach the server to fetch games. Check your connection and username."
          : raw;
      setImportError(friendly);
      pushToast(friendly, "error");
    } finally {
      setBusy(false);
    }
  };

  const IMPORT_LIMIT_LABEL = "10,000";

  const tabs: Array<{ id: ImportMode; label: string; icon: React.ReactNode }> = [
    { id: "pgn_paste", label: "Paste PGN", icon: <ClipboardPaste className="w-3.5 h-3.5" /> },
    { id: "pgn_file", label: `Bulk .PGN (${IMPORT_LIMIT_LABEL})`, icon: <FileUp className="w-3.5 h-3.5" /> },
    { id: "fen", label: "FEN", icon: <Grid3x3 className="w-3.5 h-3.5" /> },
    { id: "manual", label: "Board Setup", icon: <Grid3x3 className="w-3.5 h-3.5" /> },
    { id: "chesscom", label: "Chess.com", icon: <Globe className="w-3.5 h-3.5" /> },
    { id: "lichess", label: "Lichess", icon: <Globe className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4">
      <div className="w-full max-w-3xl bg-slate-900 border border-slate-800 rounded-lg overflow-hidden max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-3 border-b border-slate-800">
          <h2 className="text-sm font-semibold text-white">
            Import Games or Position (Up to {IMPORT_LIMIT_LABEL})
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-wrap gap-1 px-5 pt-2.5 pb-2 border-b border-slate-800 bg-slate-950">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setMode(t.id);
                setImportError(null);
                setStreamStatus(null);
              }}
              className={`h-7 px-2.5 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                mode === t.id
                  ? "bg-emerald-600 text-white"
                  : "bg-slate-800/80 text-slate-300 hover:bg-slate-800"
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>

        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          {importError && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-rose-500/15 border border-rose-500/35 text-xs text-rose-200"
            >
              {importError}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <label className="text-xs text-slate-400">Target Collection:</label>
              <select
                value={collectionId}
                onChange={(e) => setCollectionId(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs"
              >
                <option value="">Default (Uncategorized)</option>
                {collections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            {(mode === "pgn_paste" || mode === "pgn_file" || mode === "chesscom" || mode === "lichess") && (
              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={skipDuplicates}
                  onChange={(e) => setSkipDuplicates(e.target.checked)}
                  className="accent-emerald-500"
                />
                Skip duplicate games automatically
              </label>
            )}
          </div>

          {streamStatus && (() => {
            const pct =
              streamStatus.target > 0
                ? Math.min(100, Math.round((streamStatus.imported / streamStatus.target) * 100))
                : 35;
            const elapsedMs = Date.now() - streamStatus.startedAtMs;
            const rem = Math.max(0, streamStatus.target - streamStatus.imported);
            const etaSec =
              streamStatus.imported >= 5 && rem > 0
                ? Math.max(1, Math.round(((elapsedMs / streamStatus.imported) * rem) / 1000))
                : 0;
            return (
              <div className="p-3 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-xs space-y-1.5">
                <div className="flex flex-wrap justify-between gap-1 font-medium text-emerald-300">
                  <span>{streamStatus.message}</span>
                  <span className="font-mono">
                    Imported: {streamStatus.imported}
                    {streamStatus.target > 0 ? ` / ${streamStatus.target}` : ""} | Skipped:{" "}
                    {streamStatus.skipped}
                    {streamStatus.invalid > 0 ? ` • ${streamStatus.invalid} invalid` : ""}
                    {etaSec > 0 ? ` | ~${etaSec}s left` : ""}
                  </span>
                </div>
                <div className="w-full h-1.5 rounded bg-slate-950 overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 transition-all duration-200"
                    style={{ width: `${Math.max(4, pct)}%` }}
                  />
                </div>
              </div>
            );
          })()}

          {mode === "pgn_paste" && (
            <div className="space-y-2">
              <p className="text-xs text-slate-400">
                Paste a single game or multiple PGN games separated by blank lines.
              </p>
              <textarea
                rows={10}
                value={pgnText}
                onChange={(e) => setPgnText(e.target.value)}
                placeholder='[Event "Example"]&#10;[White "Player1"]&#10;[Black "Player2"]&#10;[Result "1-0"]&#10;&#10;1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0'
                className="w-full p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono focus:outline-none focus:border-emerald-500"
              />
            </div>
          )}

          {mode === "pgn_file" && (
            <div className="p-8 rounded-xl border-2 border-dashed border-slate-700 bg-slate-950/60 text-center space-y-3">
              <FileUp className="w-8 h-8 text-emerald-400 mx-auto" />
              <div className="text-sm font-medium">
                {pgnFile ? pgnFile.name : "Select a .pgn file (chunked streaming up to 5,000 games)"}
              </div>
              <input
                type="file"
                accept=".pgn,text/plain"
                onChange={(e) => setPgnFile(e.target.files?.[0] || null)}
                className="text-xs text-slate-400 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-emerald-600 file:text-white file:cursor-pointer"
              />
            </div>
          )}

          {mode === "fen" && (
            <div className="space-y-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">FEN String</label>
                <input
                  type="text"
                  value={fenInput}
                  onChange={(e) => setFenInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Title / Event Label</label>
                <input
                  type="text"
                  value={fenEvent}
                  onChange={(e) => setFenEvent(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs"
                />
              </div>
            </div>
          )}

          {mode === "manual" && (
            <div className="grid md:grid-cols-[280px_1fr] gap-4 items-start">
              <ChessboardProvider
                options={{
                  position: manualPos,
                  allowDragOffBoard: true,
                  onPieceDrop: ({ piece, sourceSquare, targetSquare }) => {
                    const updated = { ...manualPos };
                    if (!piece.isSparePiece && sourceSquare) {
                      delete updated[sourceSquare];
                    }
                    if (targetSquare) {
                      updated[targetSquare] = { pieceType: piece.pieceType };
                    }
                    setManualPos(updated);
                    return true;
                  },
                }}
              >
                <div className="w-[280px] rounded-xl overflow-hidden border border-slate-800">
                  <Chessboard />
                </div>
                <div className="space-y-3">
                  <div className="text-xs font-medium text-slate-300">
                    Drag pieces onto the board (drag off-board to remove)
                  </div>
                  <div className="grid grid-cols-6 gap-1.5 p-2.5 rounded-xl bg-slate-950 border border-slate-800">
                    {SPARE_PIECES.map((sp) => (
                      <div key={sp} className="w-10 h-10 flex items-center justify-center">
                        <SparePiece pieceType={sp} />
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setManualPos(
                          fenToPositionObject(
                            "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"
                          )
                        )
                      }
                      className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs cursor-pointer"
                    >
                      Start Position
                    </button>
                    <button
                      type="button"
                      onClick={() => setManualPos({ e1: { pieceType: "wK" }, e8: { pieceType: "bK" } })}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs cursor-pointer"
                    >
                      Clear (Kings Only)
                    </button>
                  </div>
                  <div className="flex gap-3 items-center text-xs">
                    <label className="flex items-center gap-1.5">
                      <span>Turn:</span>
                      <select
                        value={manualTurn}
                        onChange={(e) => setManualTurn(e.target.value as "w" | "b")}
                        className="px-2 py-1 rounded bg-slate-950 border border-slate-800"
                      >
                        <option value="w">White</option>
                        <option value="b">Black</option>
                      </select>
                    </label>
                    <label className="flex items-center gap-1.5">
                      <span>Castling:</span>
                      <input
                        type="text"
                        value={manualCastling}
                        onChange={(e) => setManualCastling(e.target.value)}
                        className="w-20 px-2 py-1 rounded bg-slate-950 border border-slate-800 font-mono"
                      />
                    </label>
                  </div>
                </div>
              </ChessboardProvider>
            </div>
          )}

          {mode === "chesscom" && (
            <div className="space-y-3">
              <p className="text-xs text-slate-400">
                Fetch up to 5,000 games across monthly Chess.com archives with automatic deduplication.
              </p>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Chess.com Username</label>
                  <input
                    type="text"
                    value={ccUsername}
                    onChange={(e) => setCcUsername(e.target.value)}
                    placeholder="e.g. hikaru"
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Max Games (1–5,000)</label>
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    value={ccMax}
                    onChange={(e) => setCcMax(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs"
                  />
                </div>
              </div>
              <div className="grid sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Recent Months (optional)</label>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={ccMonthsBack}
                    onChange={(e) => setCcMonthsBack(e.target.value)}
                    placeholder="e.g. 6"
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Specific Year (optional)</label>
                  <input
                    type="number"
                    value={ccYear}
                    onChange={(e) => setCcYear(e.target.value)}
                    placeholder="2026"
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Specific Month (1–12)</label>
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={ccMonth}
                    onChange={(e) => setCcMonth(e.target.value)}
                    placeholder="12"
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs"
                  />
                </div>
              </div>
            </div>
          )}

          {mode === "lichess" && (
            <div className="space-y-3">
              <p className="text-xs text-slate-400">
                Stream up to 5,000 public Lichess games with speed, rated, and color filters.
              </p>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Lichess Username</label>
                  <input
                    type="text"
                    value={lcUsername}
                    onChange={(e) => setLcUsername(e.target.value)}
                    placeholder="e.g. DrNykterstein"
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Max Games (1–5,000)</label>
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    value={lcMax}
                    onChange={(e) => setLcMax(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs"
                  />
                </div>
              </div>
              <div className="grid sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Speed</label>
                  <select
                    value={lcPerf}
                    onChange={(e) => setLcPerf(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs"
                  >
                    <option value="">All speeds</option>
                    <option value="bullet">Bullet</option>
                    <option value="blitz">Blitz</option>
                    <option value="rapid">Rapid</option>
                    <option value="classical">Classical</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Rated Filter</label>
                  <select
                    value={lcRated}
                    onChange={(e) => setLcRated(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs"
                  >
                    <option value="">Rated &amp; Casual</option>
                    <option value="true">Rated Only</option>
                    <option value="false">Casual Only</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Color</label>
                  <select
                    value={lcColor}
                    onChange={(e) => setLcColor(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs"
                  >
                    <option value="">Both Colors</option>
                    <option value="white">White</option>
                    <option value="black">Black</option>
                  </select>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-slate-800 flex justify-end gap-2 bg-slate-950">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3.5 rounded-md bg-slate-800 hover:bg-slate-700 text-xs font-medium cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={runImport}
            className="h-8 px-3.5 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
          >
            <Check className="w-3.5 h-3.5" />
            {busy ? "Importing..." : "Import into Library"}
          </button>
        </div>
      </div>
    </div>
  );
};
