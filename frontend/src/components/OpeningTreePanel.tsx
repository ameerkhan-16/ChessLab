import React, { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, GitBranch, Sparkles } from "lucide-react";

export interface OpeningTreeNodeData {
  id: string;
  ply: number;
  move_number: number;
  color: "white" | "black";
  san: string;
  uci: string;
  fen: string;
  epd: string;
  eco?: string | null;
  opening_name?: string | null;
  variation_label?: string | null;
  is_mainline: boolean;
  line_count: number;
  max_depth: number;
  coach_note?: string | null;
  lichess_stats?: {
    total: number;
    white_pct: number;
    draw_pct: number;
    black_pct: number;
  } | null;
  children: OpeningTreeNodeData[];
}

interface OpeningTreePanelProps {
  root: OpeningTreeNodeData | null;
  activeNodeId: string;
  activePathIds: Set<string>;
  onSelectNode: (node: OpeningTreeNodeData) => void;
}

const MovePill: React.FC<{
  node: OpeningTreeNodeData;
  isActive: boolean;
  isOnActivePath: boolean;
  showMoveNum: boolean;
  onSelect: (node: OpeningTreeNodeData) => void;
}> = ({ node, isActive, isOnActivePath, showMoveNum, onSelect }) => {
  const numPrefix = showMoveNum
    ? node.color === "white"
      ? `${node.move_number}.`
      : `${node.move_number}...`
    : "";

  return (
    <button
      type="button"
      onClick={() => onSelect(node)}
      title={`${node.eco || ""} ${node.opening_name || node.san}`}
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-mono transition cursor-pointer ${
        isActive
          ? "bg-emerald-600 text-white font-semibold shadow-sm"
          : isOnActivePath
          ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-semibold"
          : node.is_mainline
          ? "bg-slate-800/80 hover:bg-slate-700 text-slate-100 border border-slate-700/70"
          : "bg-slate-950 hover:bg-slate-800 text-slate-300 border border-slate-800"
      }`}
    >
      {numPrefix && <span className="opacity-65">{numPrefix}</span>}
      <span>{node.san}</span>
      {node.lichess_stats && node.lichess_stats.total > 0 && (
        <span className="text-[10px] opacity-75 font-sans">
          ({node.lichess_stats.total >= 1000
            ? `${(node.lichess_stats.total / 1000).toFixed(1)}k`
            : node.lichess_stats.total})
        </span>
      )}
    </button>
  );
};

const TreeBranchRow: React.FC<{
  startNode: OpeningTreeNodeData;
  activeNodeId: string;
  activePathIds: Set<string>;
  depth: number;
  onSelectNode: (node: OpeningTreeNodeData) => void;
}> = ({ startNode, activeNodeId, activePathIds, depth, onSelectNode }) => {
  // Collect linear spine (the primary continuation chain) + branch points
  const spine: Array<{
    node: OpeningTreeNodeData;
    sidelines: OpeningTreeNodeData[];
  }> = [];

  let cursor: OpeningTreeNodeData | undefined = startNode;
  while (cursor) {
    const children: OpeningTreeNodeData[] = cursor.children || [];
    const primary: OpeningTreeNodeData | undefined = children[0];
    const sidelines = children.slice(1);
    spine.push({ node: cursor, sidelines });
    cursor = primary;
  }

  return (
    <div className={depth > 0 ? "pl-3 border-l border-slate-800 space-y-1.5" : "space-y-2"}>
      <div className="flex flex-wrap items-center gap-1.5 leading-relaxed">
        {depth > 0 && startNode.variation_label && (
          <span className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 text-amber-300 mr-0.5">
            <GitBranch className="w-2.5 h-2.5" />
            {startNode.eco ? `${startNode.eco} ` : ""}
            {startNode.variation_label}
          </span>
        )}
        {spine.map((step, idx) => {
          const prevColor = idx > 0 ? spine[idx - 1].node.color : null;
          const showNum = idx === 0 || step.node.color === "white" || prevColor === "white" === false;
          const isActive = step.node.id === activeNodeId;
          const isOnPath = activePathIds.has(step.node.id);
          return (
            <React.Fragment key={step.node.id}>
              <MovePill
                node={step.node}
                isActive={isActive}
                isOnActivePath={isOnPath}
                showMoveNum={showNum || step.node.color === "white"}
                onSelect={onSelectNode}
              />
              {step.sidelines.length > 0 && (
                <SidelineGroup
                  parentSan={step.node.san}
                  sidelines={step.sidelines}
                  activeNodeId={activeNodeId}
                  activePathIds={activePathIds}
                  depth={depth}
                  onSelectNode={onSelectNode}
                />
              )}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
};

const SidelineGroup: React.FC<{
  parentSan: string;
  sidelines: OpeningTreeNodeData[];
  activeNodeId: string;
  activePathIds: Set<string>;
  depth: number;
  onSelectNode: (node: OpeningTreeNodeData) => void;
}> = ({ sidelines, activeNodeId, activePathIds, depth, onSelectNode }) => {
  const hasActiveChild = sidelines.some((s) => {
    const check = (n: OpeningTreeNodeData): boolean =>
      n.id === activeNodeId || activePathIds.has(n.id) || (n.children || []).some(check);
    return check(s);
  });

  const [expanded, setExpanded] = useState<boolean>(depth === 0 && sidelines.length <= 4 ? true : hasActiveChild);

  useEffect(() => {
    if (hasActiveChild) setExpanded(true);
  }, [hasActiveChild]);

  return (
    <div className="w-full my-1">
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 hover:text-white px-1.5 py-0.5 rounded bg-slate-950/70 border border-slate-800/80 cursor-pointer"
      >
        {expanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
        <span>
          {sidelines.length} {sidelines.length === 1 ? "sideline" : "sidelines"}
        </span>
        {!expanded && (
          <span className="font-mono text-[10px] text-slate-500 truncate max-w-[220px]">
            ({sidelines.slice(0, 3).map((s) => s.san).join(", ")}
            {sidelines.length > 3 ? "…" : ""})
          </span>
        )}
      </button>

      {expanded && (
        <div className="mt-1.5 space-y-1.5 pl-2">
          {sidelines.slice(0, 14).map((sideNode) => (
            <TreeBranchRow
              key={sideNode.id}
              startNode={sideNode}
              activeNodeId={activeNodeId}
              activePathIds={activePathIds}
              depth={depth + 1}
              onSelectNode={onSelectNode}
            />
          ))}
          {sidelines.length > 14 && (
            <div className="text-[11px] text-slate-500 pl-3">
              + {sidelines.length - 14} more rare sidelines (play moves on the board to explore)
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const OpeningTreePanel: React.FC<OpeningTreePanelProps> = ({
  root,
  activeNodeId,
  activePathIds,
  onSelectNode,
}) => {
  if (!root || !root.children?.length) {
    return (
      <div className="p-4 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-400">
        Select an opening family to load its interactive nested move tree.
      </div>
    );
  }

  const mainStart = root.children[0];
  const altRoots = root.children.slice(1);

  return (
    <div className="space-y-3">
      {/* Main Line Header */}
      <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-emerald-400 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5" />
            Main Line &amp; Nested Sidelines
          </span>
          <button
            type="button"
            onClick={() => onSelectNode(root)}
            className={`text-[11px] px-2 py-0.5 rounded border cursor-pointer ${
              activeNodeId === root.id
                ? "bg-emerald-600 text-white border-emerald-500"
                : "bg-slate-900 text-slate-300 border-slate-700 hover:text-white"
            }`}
          >
            Start Position
          </button>
        </div>

        <TreeBranchRow
          startNode={mainStart}
          activeNodeId={activeNodeId}
          activePathIds={activePathIds}
          depth={0}
          onSelectNode={onSelectNode}
        />

        {altRoots.length > 0 && (
          <div className="pt-2 border-t border-slate-800/80 space-y-1.5">
            <div className="text-[11px] font-semibold text-slate-400">
              Alternative Move-Order Branches
            </div>
            {altRoots.slice(0, 8).map((alt) => (
              <TreeBranchRow
                key={alt.id}
                startNode={alt}
                activeNodeId={activeNodeId}
                activePathIds={activePathIds}
                depth={1}
                onSelectNode={onSelectNode}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
