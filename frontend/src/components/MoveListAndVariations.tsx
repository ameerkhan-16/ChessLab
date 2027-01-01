import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  Cpu,
  Download,
  GitBranch,
  MessageSquare,
  MessageSquarePlus,
  Plus,
  Save,
  Trash2,
} from "lucide-react";
import {
  CLASSIFICATION_META,
  formatEvalScore,
} from "../lib/themes";
import { ENGINE_CATALOG, sharedEngine, uciPvToSan } from "../lib/stockfishWorker";
import { useAppStore } from "../store/useAppStore";
import { ClassificationBadge } from "./ClassificationBadge";
import {
  describeLine,
  findNodeById,
  findParentById,
} from "../lib/variationTree";
import {
  EngineEvalResult,
  GameReview,
  MoveAnalysis,
  SavedVariation,
  VariationNode,
} from "../types/chess";

interface MoveListAndVariationsProps {
  tree: VariationNode;
  activeNodeId: string;
  activeFen: string;
  liveEval: EngineEvalResult | null;
  engineAnalyzing: boolean;
  review: GameReview | null;
  showClassification?: boolean;
  customMoveAnalyses?: Record<string, MoveAnalysis>;
  savedVariations: SavedVariation[];
  onSelectNode: (nodeId: string) => void;
  onAddEngineLine: (pvUci: string[], evalCp: number | null, mate: number | null) => void;
  onAnnotateNode: (nodeId: string, comment: string, nag: string) => void;
  onDeleteBranch: (nodeId: string) => void;
  onSaveVariationTree: (name: string) => Promise<void>;
  onLoadSavedVariation: (variation: SavedVariation) => void;
  onExportVariationPgn: (variationId: string) => void;
  onToggleEngine: () => void;
}

const NAGS = ["", "!", "!!", "?", "??", "!?", "?!"];

export const MoveListAndVariations: React.FC<MoveListAndVariationsProps> = React.memo(({
  tree,
  activeNodeId,
  activeFen,
  liveEval,
  engineAnalyzing,
  review,
  showClassification = true,
  customMoveAnalyses,
  savedVariations,
  onSelectNode,
  onAddEngineLine,
  onAnnotateNode,
  onDeleteBranch,
  onSaveVariationTree,
  onLoadSavedVariation,
  onExportVariationPgn,
  onToggleEngine,
}) => {
  const { engineSettings, setEngineSettings } = useAppStore();
  const [treeName, setTreeName] = useState("Analysis Tree");
  const [editingComment, setEditingComment] = useState(false);
  const [commentDraft, setCommentDraft] = useState("");
  const [nagDraft, setNagDraft] = useState("");
  const [compareMode, setCompareMode] = useState(false);

  const activeNode = useMemo(() => findNodeById(tree, activeNodeId) || tree, [tree, activeNodeId]);
  const parentNode = useMemo(
    () => findParentById(tree, activeNode.id),
    [tree, activeNode.id]
  );

  const reviewByPly = useMemo(() => {
    const map = new Map<number, (typeof review extends null ? never : NonNullable<typeof review>["moves_analysis"][number])>();
    if (review?.moves_analysis) {
      for (const m of review.moves_analysis) {
        map.set(m.ply, m);
      }
    }
    return map;
  }, [review]);

  // Extract mainline pairs for clean 2-column chess move display
  const mainlineRows = useMemo(() => {
    const mainline: VariationNode[] = [];
    let curr: VariationNode | undefined = tree.children[0];
    while (curr) {
      mainline.push(curr);
      curr = curr.children[0];
    }
    const rows: Array<{ moveNumber: number; white?: VariationNode; black?: VariationNode }> = [];
    for (const node of mainline) {
      if (node.color === "white") {
        rows.push({ moveNumber: node.move_number, white: node });
      } else {
        const last = rows[rows.length - 1];
        if (last && last.moveNumber === node.move_number && !last.black) {
          last.black = node;
        } else {
          rows.push({ moveNumber: node.move_number, black: node });
        }
      }
    }
    return rows;
  }, [tree]);

  // Collect branching points for Variation Explorer
  const branchPoints = useMemo(() => {
    const branches: Array<{ parent: VariationNode; variants: VariationNode[] }> = [];
    const walk = (n: VariationNode) => {
      if (n.children.length > 1) {
        branches.push({ parent: n, variants: n.children });
      }
      for (const c of n.children) walk(c);
    };
    walk(tree);
    return branches;
  }, [tree]);

  const renderMovePill = (node: VariationNode) => {
    const isActive = node.id === activeNodeId;
    const rev =
      node.source === "mainline"
        ? reviewByPly.get(node.ply)
        : customMoveAnalyses?.[node.id];
    const meta = rev ? CLASSIFICATION_META[rev.classification] : null;
    const hasChildrenBranch =
      (findParentById(tree, node.id)?.children.length || 0) > 1;

    return (
      <button
        key={node.id}
        type="button"
        onClick={() => onSelectNode(node.id)}
        className={`w-full text-left px-2 py-1 rounded-md text-xs font-mono flex items-center justify-between gap-1 transition cursor-pointer ${
          isActive
            ? "bg-emerald-600/25 text-emerald-300 border border-emerald-500/40 font-semibold"
            : "hover:bg-slate-800/80 text-slate-200 border border-transparent"
        }`}
      >
        <span className="flex items-center gap-1 truncate">
          <span>{node.san}</span>
          {node.nag && <span className="text-amber-300 font-bold">{node.nag}</span>}
          {node.comment && (
            <span title={node.comment} className="inline-flex items-center shrink-0">
              <MessageSquare className="w-3 h-3 text-sky-400" />
            </span>
          )}
          {hasChildrenBranch && <GitBranch className="w-3 h-3 text-amber-400 shrink-0" />}
        </span>
        {showClassification && meta && rev && (
          <ClassificationBadge classification={rev.classification} size="sm" title={meta.label} />
        )}
      </button>
    );
  };

  const engineStatus = sharedEngine.getEngineStatus();
  const reachedDepth = liveEval?.depth ?? 0;

  return (
    <div className="flex flex-col gap-3 h-full w-full max-w-full min-w-0 overflow-x-hidden">
      {/* Live Multi-Engine MultiPV Panel */}
      <div className="rounded-lg bg-slate-900 border border-slate-800 p-3 space-y-2 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <Cpu className={`w-3.5 h-3.5 shrink-0 ${engineAnalyzing ? "text-emerald-400" : "text-slate-400"}`} />
            <select
              value={engineSettings.engineId}
              onChange={(e) => setEngineSettings({ engineId: e.target.value as any })}
              title="Select chess engine"
              className="px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 text-[11px] font-medium text-slate-200 max-w-[132px]"
            >
              {ENGINE_CATALOG.map((eng) => (
                <option key={eng.id} value={eng.id}>
                  {eng.shortName}
                </option>
              ))}
            </select>
            {engineStatus.uciOk && (
              <span
                className="px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-[9px] font-mono text-emerald-400 shrink-0"
                title={`Verified UCI engine: ${engineStatus.loadedIdName} (${engineStatus.scriptPath})`}
              >
                Engine ready
              </span>
            )}
            <span className="text-[11px] font-mono text-emerald-400 shrink-0 tabular-nums">
              Depth {reachedDepth} / {engineSettings.depth}
            </span>
          </div>
          <button
            type="button"
            onClick={onToggleEngine}
            title="Start or pause engine analysis (Space)"
            className={`h-7 px-2.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
              engineAnalyzing
                ? "bg-emerald-600/15 text-emerald-300 border border-emerald-500/30"
                : "bg-slate-800 text-slate-300 hover:bg-slate-700"
            }`}
          >
            {engineAnalyzing ? "Stop" : "Analyze"}
          </button>
        </div>

        {/* Direct Depth Slider (up to 60) */}
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-[10px] min-w-0">
            <span className="text-slate-400 shrink-0">Depth:</span>
            <input
              type="range"
              min={6}
              max={60}
              value={engineSettings.depth}
              onChange={(e) => setEngineSettings({ depth: Number(e.target.value) })}
              className="flex-1 min-w-[90px] accent-emerald-500 h-1.5"
              title="Adjust engine analysis depth (6–60)"
            />
            <div className="flex flex-wrap gap-1 shrink-0">
              {[14, 20, 30, 45, 60].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setEngineSettings({ depth: d })}
                  className={`px-1.5 py-0.5 rounded font-mono cursor-pointer ${
                    engineSettings.depth === d
                      ? "bg-emerald-600 text-white"
                      : "bg-slate-950 text-slate-400 hover:text-white border border-slate-800"
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>
          {engineSettings.depth >= 25 && (
            <div className="px-2 py-1 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-300 text-[10px] flex items-center gap-1.5">
              <AlertTriangle className="w-3 h-3 shrink-0" />
              High depth ({engineSettings.depth}) may take longer on low-RAM devices.
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          {liveEval?.multipv?.length ? (
            liveEval.multipv.map((line) => {
              const sanMoves = uciPvToSan(activeFen, line.pv_uci, 7);
              const scoreText = formatEvalScore(line.eval_cp, line.mate, 2);
              const positive = (line.mate ?? 0) > 0 || (line.mate === null && (line.eval_cp ?? 0) >= 0);
              return (
                <div
                  key={line.multipv}
                  className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-slate-950/70 border border-slate-800/80 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`px-1.5 py-0.5 rounded font-mono font-bold text-[11px] shrink-0 ${
                        positive
                          ? "bg-slate-100 text-slate-950"
                          : "bg-slate-800 text-slate-200"
                      }`}
                    >
                      {scoreText}
                    </span>
                    <span className="font-mono text-slate-300 truncate text-[11px]">
                      {sanMoves.join(" ")}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onAddEngineLine(line.pv_uci, line.eval_cp, line.mate)}
                    title="Insert engine line as variation branch"
                    className="p-1 rounded hover:bg-slate-800 text-emerald-400 shrink-0 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })
          ) : (
            <div className="text-xs text-slate-500 py-1">
              Click Analyze or press Space to stream MultiPV lines.
            </div>
          )}
        </div>
      </div>

      {/* Mainline Move Table */}
      <div className="rounded-lg bg-slate-900 border border-slate-800 p-3 flex-1 min-h-[220px] flex flex-col">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-semibold text-slate-200">Move List &amp; Variations</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setCommentDraft(activeNode.comment || "");
                setNagDraft(activeNode.nag || "");
                setEditingComment((v) => !v);
              }}
              title="Annotate selected move"
              className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 text-xs flex items-center gap-1 cursor-pointer"
            >
              <MessageSquarePlus className="w-3.5 h-3.5" />
              Annotate
            </button>
            {branchPoints.length > 0 && (
              <button
                type="button"
                onClick={() => setCompareMode((v) => !v)}
                className={`p-1.5 rounded-lg text-xs flex items-center gap-1 cursor-pointer ${
                  compareMode ? "bg-sky-600/25 text-sky-300" : "hover:bg-slate-800 text-slate-300"
                }`}
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                Compare
              </button>
            )}
          </div>
        </div>

        {editingComment && activeNode.id !== "root" && (
          <div className="mb-2.5 p-2.5 rounded-lg bg-slate-950 border border-slate-800 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-slate-300">
                Annotate {activeNode.move_number}
                {activeNode.color === "white" ? "." : "..."} {activeNode.san}
              </span>
              <select
                value={nagDraft}
                onChange={(e) => setNagDraft(e.target.value)}
                className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-xs"
              >
                {NAGS.map((n) => (
                  <option key={n} value={n}>
                    {n || "No Symbol"}
                  </option>
                ))}
              </select>
            </div>
            <textarea
              rows={2}
              value={commentDraft}
              onChange={(e) => setCommentDraft(e.target.value)}
              placeholder="Add move annotation or strategic note..."
              className="w-full px-2.5 py-1.5 rounded bg-slate-900 border border-slate-700 text-xs focus:outline-none focus:border-emerald-500"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingComment(false)}
                className="px-2 py-1 text-xs text-slate-400 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  onAnnotateNode(activeNode.id, commentDraft, nagDraft);
                  setEditingComment(false);
                }}
                className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white cursor-pointer"
              >
                Save Note
              </button>
            </div>
          </div>
        )}

        <div className="overflow-y-auto max-h-[250px] pr-1 space-y-0.5">
          {mainlineRows.length === 0 ? (
            <div className="text-xs text-slate-500 py-4 text-center">
              Play moves on the board or select a game from your library.
            </div>
          ) : (
            mainlineRows.map((row) => (
              <div
                key={row.moveNumber}
                className="grid grid-cols-[34px_1fr_1fr] items-center gap-1"
              >
                <span className="text-[11px] font-mono text-slate-500 text-right pr-1">
                  {row.moveNumber}.
                </span>
                <div>{row.white ? renderMovePill(row.white) : <span />}</div>
                <div>{row.black ? renderMovePill(row.black) : <span />}</div>
              </div>
            ))
          )}
        </div>

        {/* Active custom variations / branches */}
        {branchPoints.length > 0 && (
          <div className="mt-3 pt-2.5 border-t border-slate-800 space-y-2">
            <div className="text-[11px] font-semibold text-amber-300 flex items-center gap-1.5">
              <GitBranch className="w-3.5 h-3.5" />
              Variation Branches ({branchPoints.length})
            </div>
            <div className="max-h-36 overflow-y-auto space-y-1.5">
              {branchPoints.map(({ parent, variants }) => (
                <div
                  key={parent.id}
                  className="p-2 rounded-lg bg-slate-950/70 border border-slate-800 text-[11px]"
                >
                  <div className="text-slate-400 mb-1">
                    After {parent.ply === 0 ? "Start" : `${parent.move_number}. ${parent.san}`}:
                  </div>
                  <div className="space-y-1">
                    {variants.map((v, idx) => (
                      <div key={v.id} className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onSelectNode(v.id)}
                          className={`text-left font-mono truncate cursor-pointer ${
                            v.id === activeNodeId
                              ? "text-emerald-300 font-semibold"
                              : "text-slate-300 hover:text-white"
                          }`}
                        >
                          <span className="text-slate-500 mr-1">
                            {idx === 0 ? "[Main]" : `[Var ${idx}]`}
                          </span>
                          {describeLine(v, 5).join(" ")}
                        </button>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {(v.eval_cp !== null && v.eval_cp !== undefined) && (
                            <span className="px-1 rounded bg-slate-800 text-slate-300 font-mono text-[10px]">
                              {formatEvalScore(v.eval_cp, v.mate)}
                            </span>
                          )}
                          {v.source !== "mainline" && (
                            <button
                              type="button"
                              onClick={() => onDeleteBranch(v.id)}
                              title="Remove variation branch"
                              className="text-slate-500 hover:text-rose-400 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Variation Comparison Drawer */}
        {compareMode && parentNode && parentNode.children.length > 1 && (
          <div className="mt-2 p-2.5 rounded-lg bg-sky-950/30 border border-sky-500/30 text-xs">
            <div className="font-semibold text-sky-300 mb-1.5">
              Variation Comparison at ply {parentNode.ply}
            </div>
            <div className="space-y-1">
              {parentNode.children.map((v, i) => (
                <div key={v.id} className="flex justify-between font-mono text-[11px]">
                  <span className="truncate">
                    {i === 0 ? "Main" : `Alt ${i}`}: {describeLine(v, 4).join(" ")}
                  </span>
                  <span className="text-sky-300 font-semibold">
                    {formatEvalScore(v.eval_cp, v.mate)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Save / Export Variations (preserves original game) */}
        <div className="mt-3 pt-2.5 border-t border-slate-800 space-y-2">
          <div className="flex gap-1.5">
            <input
              type="text"
              value={treeName}
              onChange={(e) => setTreeName(e.target.value)}
              placeholder="Variation tree name"
              className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs"
            />
            <button
              type="button"
              onClick={() => onSaveVariationTree(treeName)}
              className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white flex items-center gap-1 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              Save
            </button>
          </div>
          {savedVariations.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {savedVariations.map((sv) => (
                <div
                  key={sv.id}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-950 border border-slate-800 text-[11px]"
                >
                  <button
                    type="button"
                    onClick={() => onLoadSavedVariation(sv)}
                    className="hover:text-emerald-300 cursor-pointer"
                  >
                    {sv.name}
                  </button>
                  <button
                    type="button"
                    onClick={() => onExportVariationPgn(sv.id)}
                    title="Export variation PGN"
                    className="text-slate-400 hover:text-white cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
});
