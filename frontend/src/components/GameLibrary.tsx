import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownUp,
  CheckCircle2,
  Download,
  ExternalLink,
  Folder,
  FolderPlus,
  Search,
  Share2,
  Tag,
  Trash2,
} from "lucide-react";
import { Share } from "@capacitor/share";
import { apiRequest, downloadFileFromApi } from "../lib/api";
import { isCapacitorNative, isOfflineStandaloneMode } from "../lib/offlineStorage";
import { useAppStore } from "../store/useAppStore";
import { GameSummary } from "../types/chess";

interface GameLibraryProps {
  onOpenImport: () => void;
}

type SortBy = "date_played" | "time_control" | "white_player" | "black_player" | "created_at";

const PAGE_STEP = 50;

export const GameLibrary: React.FC<GameLibraryProps> = ({ onOpenImport }) => {
  const {
    games,
    collections,
    activeGame,
    fetchGames,
    fetchCollections,
    selectGame,
    setActiveTab,
    setAnalysisFocusMode,
    pushToast,
  } = useAppStore();

  const [selectedCollection, setSelectedCollection] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState("");
  const [timeClass, setTimeClass] = useState("all");
  const [resultFilter, setResultFilter] = useState("");
  const [reviewedOnly, setReviewedOnly] = useState(false);
  const [unreviewedOnly, setUnreviewedOnly] = useState(false);
  const [botGamesOnly, setBotGamesOnly] = useState(false);
  const [sortBy, setSortBy] = useState<SortBy>("date_played");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [visibleLimit, setVisibleLimit] = useState(PAGE_STEP);

  const isBotGame = (g: GameSummary) =>
    ["bot", "vs_engine", "engine_vs_engine", "opening_bot"].includes(g.source) ||
    (Array.isArray(g.tags) ? g.tags : []).some((t) => String(t).toLowerCase() === "bot");

  const safeGames = Array.isArray(games) ? games : [];
  const safeCollections = Array.isArray(collections) ? collections : [];

  const [newColName, setNewColName] = useState("");
  const [editingGame, setEditingGame] = useState<GameSummary | null>(null);
  const [tagsDraft, setTagsDraft] = useState("");
  const [colDraft, setColDraft] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<{
    kind: "game" | "collection";
    id: string;
    label: string;
  } | null>(null);
  const searchMountedRef = useRef(false);

  // Debounced live search as user types
  useEffect(() => {
    if (!searchMountedRef.current) {
      searchMountedRef.current = true;
      return;
    }
    const timer = window.setTimeout(() => {
      void applyFilters();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const applyFilters = async (
    colOverride?: string,
    sortFieldOverride?: SortBy,
    sortDirOverride?: "asc" | "desc"
  ) => {
    const params: Record<string, string> = {};
    const colId = colOverride !== undefined ? colOverride : selectedCollection;
    if (colId) params.collection_id = colId;
    if (searchQuery.trim()) params.q = searchQuery.trim();
    if (timeClass !== "all") params.time_class = timeClass;
    if (resultFilter) params.result = resultFilter;
    if (reviewedOnly) params.reviewed_only = "true";
    if (botGamesOnly) params.source = "bot";
    params.sort_by = sortFieldOverride || sortBy;
    params.sort_dir = sortDirOverride || sortDir;
    setVisibleLimit(PAGE_STEP);
    await fetchGames(params);
  };

  const filteredGames = useMemo(() => {
    let base = safeGames;
    if (unreviewedOnly) base = base.filter((g) => !g.is_reviewed);
    if (reviewedOnly) base = base.filter((g) => g.is_reviewed);
    if (botGamesOnly) base = base.filter(isBotGame);
    return base;
  }, [safeGames, unreviewedOnly, reviewedOnly, botGamesOnly]);

  const visibleGames = useMemo(() => {
    return filteredGames.slice(0, visibleLimit);
  }, [filteredGames, visibleLimit]);

  const createCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newColName.trim()) return;
    await apiRequest("/api/collections", {
      method: "POST",
      body: JSON.stringify({ name: newColName.trim() }),
    });
    setNewColName("");
    await fetchCollections();
    pushToast("Collection created", "success");
  };

  const deleteCollection = async (id: string) => {
    await apiRequest(`/api/collections/${id}`, { method: "DELETE" });
    if (selectedCollection === id) setSelectedCollection("");
    await Promise.all([fetchCollections(), applyFilters("")]);
    pushToast("Collection deleted", "info");
  };

  const togglePublicShare = async (game: GameSummary) => {
    if (isOfflineStandaloneMode()) {
      try {
        const detail = await apiRequest<{ pgn?: string }>(`/api/games/${game.id}`);
        const pgnText = detail?.pgn || "";
        const title = `${game.white_player} vs ${game.black_player}`;
        if (isCapacitorNative()) {
          await Share.share({ title, text: pgnText, dialogTitle: "Share Game PGN" });
          return;
        }
        if (typeof navigator !== "undefined" && typeof (navigator as any).share === "function") {
          await (navigator as any).share({ title, text: pgnText });
          return;
        }
        await navigator.clipboard?.writeText(pgnText);
        pushToast("PGN copied to clipboard", "success");
      } catch (err: any) {
        if (err?.name !== "AbortError") {
          pushToast("Couldn't share game PGN", "error");
        }
      }
      return;
    }
    const updated = await apiRequest<GameSummary>(`/api/games/${game.id}`, {
      method: "PATCH",
      body: JSON.stringify({ is_public: !game.is_public }),
    });
    await applyFilters();
    if (updated.is_public && updated.share_slug) {
      const shareUrl = `${window.location.origin}/?share=${updated.share_slug}`;
      await navigator.clipboard?.writeText(shareUrl).catch(() => {});
      pushToast(`Public share link copied: ?share=${updated.share_slug}`, "success");
    } else {
      pushToast("Analysis set to private", "info");
    }
  };

  const deleteGame = async (id: string) => {
    await apiRequest(`/api/games/${id}`, { method: "DELETE" });
    await Promise.all([applyFilters(), fetchCollections()]);
    pushToast("Game deleted", "info");
  };

  const saveGameMetadata = async () => {
    if (!editingGame) return;
    const tags = tagsDraft
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    await apiRequest(`/api/games/${editingGame.id}`, {
      method: "PATCH",
      body: JSON.stringify({
        collection_id: colDraft,
        tags,
      }),
    });
    setEditingGame(null);
    await Promise.all([applyFilters(), fetchCollections()]);
    pushToast("Game metadata updated", "success");
  };

  return (
    <div className="grid lg:grid-cols-[240px_1fr] gap-4">
      {/* Collections Sidebar */}
      <div className="rounded-2xl bg-slate-900/90 border border-slate-800 p-4 space-y-4 h-fit">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">Collections</h3>
          <button
            type="button"
            onClick={onOpenImport}
            title="Import games or positions"
            className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white cursor-pointer"
          >
            + Import
          </button>
        </div>

        <div className="space-y-1">
          <button
            type="button"
            onClick={() => {
              setSelectedCollection("");
              applyFilters("");
            }}
            className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs transition cursor-pointer ${
              selectedCollection === ""
                ? "bg-emerald-600/20 text-emerald-300 border border-emerald-500/30 font-semibold"
                : "hover:bg-slate-800 text-slate-300"
            }`}
          >
            <span className="flex items-center gap-2">
              <Folder className="w-3.5 h-3.5" />
              All Games
            </span>
          </button>

          {safeCollections.map((c) => (
            <div
              key={c.id}
              className={`flex items-center justify-between px-3 py-2 rounded-xl text-xs transition ${
                selectedCollection === c.id
                  ? "bg-emerald-600/20 text-emerald-300 border border-emerald-500/30 font-semibold"
                  : "hover:bg-slate-800 text-slate-300"
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  setSelectedCollection(c.id);
                  applyFilters(c.id);
                }}
                className="flex-1 flex items-center justify-between text-left cursor-pointer"
              >
                <span className="flex items-center gap-2 truncate">
                  <Folder className="w-3.5 h-3.5 shrink-0" style={{ color: c.color }} />
                  <span className="truncate">{c.name}</span>
                </span>
                <span className="text-[11px] text-slate-400 ml-2">{c.game_count}</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  setConfirmDelete({ kind: "collection", id: c.id, label: c.name })
                }
                className="ml-2 text-slate-500 hover:text-rose-400 cursor-pointer"
                title="Delete folder"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>

        <form onSubmit={createCollection} className="flex gap-1.5 pt-2 border-t border-slate-800">
          <input
            type="text"
            value={newColName}
            onChange={(e) => setNewColName(e.target.value)}
            placeholder="New folder..."
            className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs"
          />
          <button
            type="submit"
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-emerald-600 text-slate-200 cursor-pointer"
            title="Create folder"
          >
            <FolderPlus className="w-4 h-4" />
          </button>
        </form>
      </div>

      {/* Main Game Library Table */}
      <div className="rounded-lg bg-slate-900 border border-slate-800 p-4 space-y-3 min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && applyFilters()}
              placeholder="Search players, openings, ECO..."
              className="w-full h-8 pl-8 pr-3 rounded-md bg-slate-950 border border-slate-800 text-xs"
            />
          </div>
          <select
            value={timeClass}
            onChange={(e) => setTimeClass(e.target.value)}
            className="h-8 px-2.5 rounded-md bg-slate-950 border border-slate-800 text-xs"
          >
            <option value="all">All Speeds</option>
            <option value="bullet">Bullet</option>
            <option value="blitz">Blitz</option>
            <option value="rapid">Rapid</option>
            <option value="classical">Classical</option>
          </select>
          <select
            value={resultFilter}
            onChange={(e) => setResultFilter(e.target.value)}
            className="h-8 px-2.5 rounded-md bg-slate-950 border border-slate-800 text-xs"
          >
            <option value="">Any Result</option>
            <option value="1-0">1-0</option>
            <option value="0-1">0-1</option>
            <option value="1/2-1/2">Draw</option>
          </select>

          {/* Sorting Controls */}
          <select
            value={sortBy}
            onChange={(e) => {
              const nextSort = e.target.value as SortBy;
              setSortBy(nextSort);
              applyFilters(undefined, nextSort, sortDir);
            }}
            title="Sort games by"
            className="px-2.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs"
          >
            <option value="date_played">Sort: Date</option>
            <option value="time_control">Sort: Time Control</option>
            <option value="white_player">Sort: White Player</option>
            <option value="black_player">Sort: Black Player</option>
            <option value="created_at">Sort: Recently Added</option>
          </select>
          <button
            type="button"
            onClick={() => {
              const nextDir = sortDir === "desc" ? "asc" : "desc";
              setSortDir(nextDir);
              applyFilters(undefined, sortBy, nextDir);
            }}
            title={`Direction: ${sortDir === "asc" ? "Ascending" : "Descending"}`}
            className="p-2 rounded-xl bg-slate-950 border border-slate-800 hover:bg-slate-800 text-xs flex items-center gap-1 cursor-pointer"
          >
            <ArrowDownUp className="w-3.5 h-3.5 text-emerald-400" />
            <span className="uppercase font-mono text-[10px]">{sortDir}</span>
          </button>

          <label className="flex items-center gap-1.5 text-xs text-slate-300 px-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={reviewedOnly}
              onChange={(e) => {
                setReviewedOnly(e.target.checked);
                if (e.target.checked) setUnreviewedOnly(false);
              }}
              className="accent-emerald-500"
            />
            Analyzed
          </label>
          <label className="flex items-center gap-1.5 text-xs text-amber-300 px-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={unreviewedOnly}
              onChange={(e) => {
                setUnreviewedOnly(e.target.checked);
                if (e.target.checked) setReviewedOnly(false);
              }}
              className="accent-amber-500"
            />
            Unanalyzed ({safeGames.filter((g) => !g.is_reviewed).length})
          </label>
          <label className="flex items-center gap-1.5 text-xs text-sky-300 px-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={botGamesOnly}
              onChange={(e) => {
                setBotGamesOnly(e.target.checked);
                setVisibleLimit(PAGE_STEP);
              }}
              className="accent-sky-500"
            />
            Bot Games ({safeGames.filter(isBotGame).length})
          </label>
          <button
            type="button"
            onClick={() => applyFilters()}
            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white cursor-pointer"
          >
            Apply
          </button>
        </div>

        <div className="flex items-center justify-between text-[11px] text-slate-400">
          <span>
            Showing <strong className="text-white">{visibleGames.length}</strong> of{" "}
            <strong className="text-white">{filteredGames.length}</strong> games
          </span>
          <span className="text-emerald-400">
            ● Highlighted border = Analyzed Game
          </span>
        </div>

        {editingGame && (
          <div className="p-3 rounded-xl bg-slate-950 border border-slate-700 flex flex-wrap items-center gap-3 text-xs">
            <span className="font-semibold text-white">
              Edit: {editingGame.white_player} vs {editingGame.black_player}
            </span>
            <select
              value={colDraft}
              onChange={(e) => setColDraft(e.target.value)}
              className="px-2 py-1 rounded bg-slate-900 border border-slate-800"
            >
              <option value="">No Folder</option>
              {safeCollections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={tagsDraft}
              onChange={(e) => setTagsDraft(e.target.value)}
              placeholder="Tags (comma-separated)"
              className="px-2.5 py-1 rounded bg-slate-900 border border-slate-800 flex-1 min-w-[160px]"
            />
            <button
              type="button"
              onClick={saveGameMetadata}
              className="px-3 py-1 rounded bg-emerald-600 text-white font-medium cursor-pointer"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => setEditingGame(null)}
              className="px-2 py-1 text-slate-400"
            >
              Cancel
            </button>
          </div>
        )}

        <div className="space-y-2">
          {safeGames.length === 0 ? (
            <div className="text-center py-12 text-sm text-slate-400">
              No games match your filters. Click <strong className="text-emerald-400">+ Import</strong> to add PGNs, FENs, Chess.com, or Lichess games.
            </div>
          ) : (
            visibleGames.map((g) => (
              <div
                key={g.id}
                className={`p-3 rounded-md border transition-colors flex flex-wrap items-center justify-between gap-3 ${
                  activeGame?.id === g.id
                    ? "bg-emerald-950/30 border-emerald-500/45 border-l-2 border-l-emerald-500"
                    : g.is_reviewed
                    ? "bg-emerald-950/12 border-emerald-500/30 border-l-2 border-l-emerald-400 hover:border-emerald-400/50"
                    : "bg-slate-950/70 border-slate-800 hover:border-slate-700"
                }`}
              >
                <div className="min-w-[220px] flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-white">
                    <span>
                      {g.white_player} {g.white_elo ? `(${g.white_elo})` : ""} vs{" "}
                      {g.black_player} {g.black_elo ? `(${g.black_elo})` : ""}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[11px] font-mono text-emerald-300">
                      {g.result}
                    </span>
                    {g.is_reviewed && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-mono text-[10px]">
                        <CheckCircle2 className="w-3 h-3" />
                        {g.white_accuracy?.toFixed(0)}% / {g.black_accuracy?.toFixed(0)}%
                      </span>
                    )}
                    {["bot", "vs_engine", "engine_vs_engine", "opening_bot"].includes(g.source) && (
                      <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 font-mono text-[10px]">
                        {g.source === "engine_vs_engine" ? "Engine Match" : "Bot / Local"}
                      </span>
                    )}
                    {g.include_in_analytics === false && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-500/10 border border-amber-500/25 text-amber-300 font-mono text-[10px]">
                        Excluded from Stats
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1 flex flex-wrap items-center gap-2">
                    <span>{g.eco || "—"} {g.opening_name || g.event}</span>
                    <span>•</span>
                    <span className="font-mono">{g.date_played}</span>
                    <span>•</span>
                    <span className="capitalize">
                      {g.time_class} <span className="font-mono">({g.time_control})</span>
                    </span>
                    <span>•</span>
                    <span className="font-mono">{Math.ceil(g.ply_count / 2)} moves</span>
                    {(Array.isArray(g.tags) ? g.tags : []).map((t) => (
                      <span
                        key={t}
                        className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] text-sky-300"
                      >
                        #{t}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={async () => {
                      await selectGame(g.id);
                      setAnalysisFocusMode(true);
                      setActiveTab("analysis");
                    }}
                    title="Open in Analysis Board"
                    className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white flex items-center gap-1 cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Analyze
                  </button>
                  {g.is_reviewed && (
                    <>
                      <button
                        type="button"
                        onClick={async () => {
                          await selectGame(g.id);
                          setActiveTab("analysis");
                          window.dispatchEvent(
                            new CustomEvent("chesslab:open-review-step", { detail: { step: "summary" } })
                          );
                        }}
                        title="Open saved Game Review Summary"
                        className="px-2 py-1.5 rounded-lg bg-sky-600/20 hover:bg-sky-600/35 border border-sky-500/35 text-xs font-semibold text-sky-300 cursor-pointer"
                      >
                        Summary
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await selectGame(g.id);
                          setActiveTab("analysis");
                          window.dispatchEvent(
                            new CustomEvent("chesslab:open-review-step", { detail: { step: "board" } })
                          );
                        }}
                        title="Jump straight into Move-by-Move Review (no re-analysis needed)"
                        className="px-2 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-xs font-semibold text-amber-300 cursor-pointer"
                      >
                        Move-by-Move
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setEditingGame(g);
                      setTagsDraft((g.tags || []).join(", "));
                      setColDraft(g.collection_id || "");
                    }}
                    title="Edit collection & tags"
                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                  >
                    <Tag className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => togglePublicShare(g)}
                    title={g.is_public ? "Public (click to make private)" : "Share public link"}
                    className={`p-1.5 rounded-lg cursor-pointer ${
                      g.is_public
                        ? "bg-sky-600/25 text-sky-300 border border-sky-500/40"
                        : "bg-slate-800 hover:bg-slate-700 text-slate-300"
                    }`}
                  >
                    <Share2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadFileFromApi(`/api/games/${g.id}/export/pgn`, `game-${g.id.slice(0, 8)}.pgn`)
                    }
                    title="Export PGN"
                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmDelete({
                        kind: "game",
                        id: g.id,
                        label: `${g.white_player} vs ${g.black_player}`,
                      })
                    }
                    title="Delete game"
                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-600/30 text-slate-400 hover:text-rose-300 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {visibleLimit < filteredGames.length && (
          <div className="flex justify-center pt-2">
            <button
              type="button"
              onClick={() => setVisibleLimit((v) => v + PAGE_STEP)}
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 cursor-pointer"
            >
              Show More ({filteredGames.length - visibleLimit} remaining)
            </button>
          </div>
        )}
      </div>

      {confirmDelete && (
        <div
          className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-delete-title"
        >
          <div className="w-full max-w-sm rounded-xl bg-slate-900 border border-slate-700 p-5 space-y-4 shadow-xl">
            <div className="space-y-1.5">
              <h4 id="confirm-delete-title" className="text-sm font-semibold text-white">
                {confirmDelete.kind === "game"
                  ? "Delete this game? This can't be undone."
                  : "Delete this folder?"}
              </h4>
              <p className="text-xs text-slate-400 break-words">
                {confirmDelete.kind === "game"
                  ? confirmDelete.label
                  : `Folder "${confirmDelete.label}" will be removed. Games inside it will be kept.`}
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="h-8 px-3 rounded-md bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const target = confirmDelete;
                  setConfirmDelete(null);
                  if (target.kind === "game") {
                    await deleteGame(target.id);
                  } else {
                    await deleteCollection(target.id);
                  }
                }}
                className="h-8 px-3 rounded-md bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white cursor-pointer"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
