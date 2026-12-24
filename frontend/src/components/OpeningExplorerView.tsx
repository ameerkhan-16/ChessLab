import React, { useEffect, useMemo, useRef, useState } from "react";
import { Chess } from "chess.js";
import { Arrow } from "react-chessboard";
import {
  ArrowLeft,
  BookOpen,
  Bot,
  ChevronDown,
  ChevronRight,
  Compass,
  Cpu,
  GitBranch,
  Globe,
  GraduationCap,
  Lightbulb,
  Pause,
  Play,
  RotateCcw,
  Search,
  Settings,
  Shuffle,
  Sparkles,
  Undo2,
  User,
} from "lucide-react";
import { apiRequest } from "../lib/api";
import { explainMoveLocally } from "../lib/offlineCoach";
import { getOrientationSides } from "../lib/material";
import { classifyMoveSound, playChessSound } from "../lib/soundAndVoice";
import { StockfishEngineClient, uciPvToSan } from "../lib/stockfishWorker";
import { normalizeSearchText } from "../lib/textUtils";
import { formatEvalScore } from "../lib/themes";
import { useResponsiveBoardSize } from "../lib/useResponsiveBoardSize";
import { useAppStore } from "../store/useAppStore";
import { AnalysisBoard } from "./AnalysisBoard";
import { CapturedMaterialStrip } from "./CapturedMaterialStrip";
import { EvalBar } from "./EvalBar";
import { OfflineCoachBubble } from "./OfflineCoachBubble";
import { OpeningTreeNodeData, OpeningTreePanel } from "./OpeningTreePanel";
import { WorkspaceSettingsSheet } from "./WorkspaceSettingsSheet";

interface ContinuationRow {
  san: string;
  uci?: string;
  games: number;
  white_wins: number;
  draws: number;
  black_wins: number;
  white_pct?: number;
  draw_pct?: number;
  black_pct?: number;
  average_rating?: number | null;
  opening_name?: string | null;
  eco?: string | null;
  is_book: boolean;
  popularity_pct?: number | null;
  is_book_estimate?: boolean;
}

interface ExplorerData {
  fen: string;
  eco?: string | null;
  opening_name?: string | null;
  total_games: number;
  white_wins: number;
  draws: number;
  black_wins: number;
  continuations: ContinuationRow[];
  matching_games: Array<{
    id: string;
    white_player: string;
    black_player: string;
    result: string;
    date_played: string;
    eco?: string | null;
    opening_name?: string | null;
  }>;
}

interface LichessExplorerResponse {
  source: string;
  fallback_used: boolean;
  cached: boolean;
  status_note: string;
  fen: string;
  eco?: string | null;
  opening_name?: string | null;
  total_games: number;
  white_wins: number;
  draws: number;
  black_wins: number;
  white_pct: number;
  draw_pct: number;
  black_pct: number;
  moves: Array<{
    uci: string;
    san: string;
    white: number;
    draws: number;
    black: number;
    total: number;
    white_pct: number;
    draw_pct: number;
    black_pct: number;
    average_rating?: number | null;
    opening?: { eco?: string; name?: string } | null;
    is_book: boolean;
    popularity_pct?: number | null;
    is_book_estimate?: boolean;
  }>;
}

interface OpeningFamilySummary {
  slug: string;
  name: string;
  eco_min: string;
  eco_max: string;
  side: "white" | "black";
  variation_count: number;
  sample_moves: string;
}

interface NamedVariationGroup {
  name: string;
  eco: string;
  node_id: string;
  moves: string[];
  ply: number;
  count: number;
  is_major: boolean;
  sub_variations: Array<{
    id: string;
    eco: string;
    name: string;
    full_name: string;
    node_id: string;
    moves: string[];
    ply: number;
  }>;
}

interface FamilyTreeResponse {
  family: OpeningFamilySummary;
  root: OpeningTreeNodeData;
  mainline_node_ids: string[];
  major_variations: NamedVariationGroup[];
  minor_variations: NamedVariationGroup[];
  total_variations: number;
  max_depth: number;
}

function findNodeAndPath(
  root: OpeningTreeNodeData | null,
  targetId: string
): { node: OpeningTreeNodeData | null; path: OpeningTreeNodeData[] } {
  if (!root) return { node: null, path: [] };
  if (root.id === targetId) return { node: root, path: [root] };
  for (const child of root.children || []) {
    const res = findNodeAndPath(child, targetId);
    if (res.node) {
      return { node: res.node, path: [root, ...res.path] };
    }
  }
  return { node: null, path: [] };
}

function graftNodeChildren(
  root: OpeningTreeNodeData,
  targetId: string,
  newChildren: OpeningTreeNodeData[]
): OpeningTreeNodeData {
  if (root.id === targetId) {
    const existingSans = new Set((root.children || []).map((c) => c.san));
    const merged = [...(root.children || [])];
    for (const nc of newChildren) {
      const idx = merged.findIndex((c) => c.san === nc.san);
      if (idx >= 0) {
        merged[idx] = {
          ...merged[idx],
          lichess_stats: nc.lichess_stats || merged[idx].lichess_stats,
          children: merged[idx].children?.length ? merged[idx].children : nc.children,
        };
      } else if (!existingSans.has(nc.san)) {
        merged.push(nc);
      }
    }
    return { ...root, children: merged };
  }
  if (!root.children?.length) return root;
  return {
    ...root,
    children: root.children.map((c) => graftNodeChildren(c, targetId, newChildren)),
  };
}

export const OpeningExplorerView: React.FC = () => {
  const { boardThemeId, pieceThemeId, engineSettings, selectGame, setActiveTab, setInWorkspace, pushToast } =
    useAppStore();

  const boardSize = useResponsiveBoardSize(460, 295);
  const [mode, setMode] = useState<"explorer" | "learner" | "practice_bot">("explorer");
  const [modeSettingsOpen, setModeSettingsOpen] = useState(false);

  useEffect(() => {
    setInWorkspace(mode === "learner");
    return () => setInWorkspace(false);
  }, [mode, setInWorkspace]);

  // Explorer state
  const [fenHistory, setFenHistory] = useState<string[]>([new Chess().fen()]);
  const [sanHistory, setSanHistory] = useState<string[]>([]);
  const [uciHistory, setUciHistory] = useState<string[]>([]);
  const [explorerRedo, setExplorerRedo] = useState<Array<{ fen: string; san: string; uci: string }>>([]);
  const [orientation, setOrientation] = useState<"white" | "black">("white");
  const [explorerSource, setExplorerSource] = useState<"masters" | "lichess" | "personal">("masters");
  const [personalData, setPersonalData] = useState<ExplorerData | null>(null);
  const [lichessData, setLichessData] = useState<LichessExplorerResponse | null>(null);
  const [explorerLoading, setExplorerLoading] = useState(false);

  // Live Stockfish Engine Eval + Depth Selector for Explorer & Learner
  const [evalEnabled, setEvalEnabled] = useState(true);
  const [targetDepth, setTargetDepth] = useState(14);
  const [liveDepth, setLiveDepth] = useState(0);
  const [liveEvalCp, setLiveEvalCp] = useState<number | null>(0);
  const [liveMate, setLiveMate] = useState<number | null>(null);
  const [livePvUci, setLivePvUci] = useState<string[]>([]);
  const [evalRunning, setEvalRunning] = useState(false);
  const evalEngineRef = useRef<StockfishEngineClient | null>(null);

  // Families & Nested Tree State
  const [families, setFamilies] = useState<OpeningFamilySummary[]>([]);
  const [familyQuery, setFamilyQuery] = useState("");
  const [sideFilter, setSideFilter] = useState<"all" | "white" | "black">("all");
  const [selectedFamilySlug, setSelectedFamilySlug] = useState("");

  const [familyTree, setFamilyTree] = useState<FamilyTreeResponse | null>(null);
  const [treeRoot, setTreeRoot] = useState<OpeningTreeNodeData | null>(null);
  const [activeNodeId, setActiveNodeId] = useState<string>("root");
  const [expandedVarGroup, setExpandedVarGroup] = useState<string>("Main Line");
  const [minorVarsOpen, setMinorVarsOpen] = useState(false);
  const [learnerViewTab, setLearnerViewTab] = useState<"variations" | "tree">("variations");
  const [learnCoachNote, setLearnCoachNote] = useState<{ title: string; body: string } | null>(null);
  const [learnArrows, setLearnArrows] = useState<Arrow[]>([]);
  const [nodeLichess, setNodeLichess] = useState<LichessExplorerResponse | null>(null);
  const [extendingTree, setExtendingTree] = useState(false);
  const [lichessSource, setLichessSource] = useState<"masters" | "lichess">("masters");

  // Opening Practice Bot state
  const practiceChessRef = useRef<Chess>(new Chess());
  const practiceEngineRef = useRef<StockfishEngineClient | null>(null);
  const practiceBoardRef = useRef<HTMLDivElement | null>(null);
  const [practiceFen, setPracticeFen] = useState<string>(new Chess().fen());
  const [practicePrevFen, setPracticePrevFen] = useState<string>(new Chess().fen());
  const [practiceLastUci, setPracticeLastUci] = useState<string | null>(null);
  const [practiceMoves, setPracticeMoves] = useState<string[]>([]);
  const [practiceLineSans, setPracticeLineSans] = useState<string[]>([]);
  const [practiceSide, setPracticeSide] = useState<"white" | "black">("white");
  const [practiceSelectedLineId, setPracticeSelectedLineId] = useState<string>("");
  const [practiceRedoStack, setPracticeRedoStack] = useState<string[]>([]);
  const [practiceThinking, setPracticeThinking] = useState(false);
  const [practiceStatus, setPracticeStatus] = useState("Select any opening line to spar");

  const currentFen = fenHistory[fenHistory.length - 1];
  const prevExplorerFen = fenHistory.length > 1 ? fenHistory[fenHistory.length - 2] : currentFen;

  useEffect(() => {
    apiRequest<OpeningFamilySummary[]>("/api/explorer/families")
      .then((list) => {
        setFamilies(list);
      })
      .catch(() => {});
    return () => {
      setSelectedFamilySlug("");
    };
  }, []);

  useEffect(() => {
    if (!selectedFamilySlug) {
      setFamilyTree(null);
      setTreeRoot(null);
      return;
    }
    apiRequest<FamilyTreeResponse>(`/api/explorer/families/${encodeURIComponent(selectedFamilySlug)}/tree`)
      .then((res) => {
        setFamilyTree(res);
        setTreeRoot(res.root);
        setLearnArrows([]);
        setMinorVarsOpen(false);
        setExpandedVarGroup(res.major_variations?.[0]?.name || "Main Line");

        const firstMain = res.root.children?.[0];
        if (res.family.side === "black" && firstMain) {
          setActiveNodeId(firstMain.id);
          setOrientation("black");
          setLearnCoachNote({
            title: `${firstMain.eco || res.family.eco_min} • ${firstMain.opening_name || res.family.name}`,
            body:
              firstMain.coach_note ||
              `White opened with 1. ${firstMain.san}. Pick a named variation or play on the board!`,
          });
        } else {
          setActiveNodeId(res.root.id);
          setOrientation(res.family.side);
          setLearnCoachNote({
            title: `${res.family.name} (${res.family.eco_min}–${res.family.eco_max})`,
            body:
              res.root.coach_note ||
              `Browse Main Line & Major Named Variations or click moves along the tree.`,
          });
        }
      })
      .catch(() => {});
  }, [selectedFamilySlug]);

  useEffect(() => {
    if (mode !== "explorer") return;
    setExplorerLoading(true);
    if (explorerSource === "personal") {
      apiRequest<ExplorerData>(`/api/explorer/opening?fen=${encodeURIComponent(currentFen)}`)
        .then(setPersonalData)
        .catch(() => {})
        .finally(() => setExplorerLoading(false));
    } else {
      apiRequest<LichessExplorerResponse>(
        `/api/explorer/lichess?fen=${encodeURIComponent(currentFen)}&source=${explorerSource}`
      )
        .then(setLichessData)
        .catch(() => {})
        .finally(() => setExplorerLoading(false));
    }
  }, [currentFen, mode, explorerSource]);

  useEffect(() => {
    practiceEngineRef.current = new StockfishEngineClient(false, engineSettings.engineId);
    evalEngineRef.current = new StockfishEngineClient(false, engineSettings.engineId);
    return () => {
      practiceEngineRef.current?.terminate();
      evalEngineRef.current?.terminate();
    };
  }, [engineSettings.engineId]);

  const activeFamily = useMemo(
    () => families.find((f) => f.slug === selectedFamilySlug) || families[0],
    [families, selectedFamilySlug]
  );

  const filteredFamilies = useMemo(() => {
    const q = normalizeSearchText(familyQuery);
    return families.filter((f) => {
      if (sideFilter !== "all" && f.side !== sideFilter) return false;
      if (!q) return true;
      return (
        normalizeSearchText(f.name).includes(q) ||
        normalizeSearchText(f.eco_min).includes(q) ||
        normalizeSearchText(f.eco_max).includes(q) ||
        normalizeSearchText(f.sample_moves).includes(q)
      );
    });
  }, [families, familyQuery, sideFilter]);

  const { node: activeNode, path: activePath } = useMemo(
    () => findNodeAndPath(treeRoot, activeNodeId),
    [treeRoot, activeNodeId]
  );
  const activePathIds = useMemo(() => new Set(activePath.map((n) => n.id)), [activePath]);
  const activeParentNode = activePath.length >= 2 ? activePath[activePath.length - 2] : treeRoot;
  const learnFen = activeNode?.fen || new Chess().fen();
  const learnPrevFen = activeParentNode?.fen || new Chess().fen();

  // Live Stockfish Evaluation for Explorer & Opening Learner
  const analyzedFen = mode === "explorer" ? currentFen : mode === "learner" ? learnFen : null;

  useEffect(() => {
    if (!evalEnabled || !analyzedFen || !evalEngineRef.current) {
      setEvalRunning(false);
      return;
    }
    let cancelled = false;
    setEvalRunning(true);
    setLiveDepth(0);
    const t = window.setTimeout(() => {
      evalEngineRef.current
        ?.analyzePosition(analyzedFen, {
          depth: targetDepth,
          movetimeMs: 0,
          multiPv: 1,
          skillLevel: 20,
          engineId: engineSettings.engineId,
          onUpdate: (partial) => {
            if (cancelled) return;
            if (partial.depth > 0) {
              setLiveDepth(partial.depth);
              setLiveEvalCp(partial.eval_cp);
              setLiveMate(partial.mate);
              setLivePvUci(partial.pv_uci || []);
            }
          },
        })
        .then((res) => {
          if (cancelled) return;
          if (res.depth > 0 || res.best_move_uci) {
            setLiveDepth(res.depth);
            setLiveEvalCp(res.eval_cp);
            setLiveMate(res.mate);
            setLivePvUci(res.pv_uci || []);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setEvalRunning(false);
        });
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(t);
      evalEngineRef.current?.stopSearch();
    };
  }, [analyzedFen, evalEnabled, targetDepth, engineSettings.engineId]);

  // Fetch Lichess continuations for active learner node
  useEffect(() => {
    if (mode !== "learner" || !activeNode?.fen) return;
    apiRequest<LichessExplorerResponse>(
      `/api/explorer/lichess?fen=${encodeURIComponent(activeNode.fen)}&source=${lichessSource}&moves=8`
    )
      .then(setNodeLichess)
      .catch(() => {});
  }, [mode, activeNode?.fen, lichessSource]);

  const selectTreeNode = (node: OpeningTreeNodeData) => {
    setActiveNodeId(node.id);
    setLearnArrows([]);
    const moveLabel =
      node.ply > 0
        ? `${node.move_number}${node.color === "white" ? "." : "..."} ${node.san}`
        : activeFamily?.name || "Starting Position";
    setLearnCoachNote({
      title: `${moveLabel}${node.eco ? ` • ${node.eco}` : ""}`,
      body:
        node.coach_note ||
        `${node.opening_name || "Theory continuation"}. Explore the next move or expand a sideline.`,
    });
  };

  const jumpToNodeId = (targetId: string, fallbackMoves?: string[], fallbackTitle?: string) => {
    const found = findNodeAndPath(treeRoot, targetId);
    if (found.node) {
      selectTreeNode(found.node);
      return;
    }
    if (fallbackMoves?.length && treeRoot) {
      // Walk tree by SAN sequence as far as possible
      let curr: OpeningTreeNodeData | undefined = treeRoot;
      for (const san of fallbackMoves) {
        const next: OpeningTreeNodeData | undefined = curr?.children?.find((c) => c.san === san);
        if (!next) break;
        curr = next;
      }
      if (curr) {
        selectTreeNode(curr);
        if (fallbackTitle) {
          setLearnCoachNote((prev) => ({
            title: fallbackTitle,
            body: prev?.body || "",
          }));
        }
      }
    }
  };

  const extendTreeWithLichess = async () => {
    if (!activeNode || !treeRoot) return;
    setExtendingTree(true);
    try {
      const deep = await apiRequest<{
        source: string;
        fallback_used: boolean;
        steps: Array<{
          san: string;
          uci: string;
          fen_before: string;
          fen: string;
          epd: string;
          total: number;
          white_pct: number;
          draw_pct: number;
          black_pct: number;
          eco?: string | null;
          opening_name?: string | null;
        }>;
      }>(
        `/api/explorer/lichess/deep-line?fen=${encodeURIComponent(activeNode.fen)}&source=${lichessSource}&steps=10`
      );

      if (!deep.steps?.length) {
        pushToast("No deeper continuations available from this position.", "info");
        return;
      }

      const startPly = activeNode.ply;
      let chainNode: OpeningTreeNodeData | null = null;
      for (let i = deep.steps.length - 1; i >= 0; i--) {
        const st = deep.steps[i];
        const ply = startPly + i + 1;
        const exp = explainMoveLocally({
          fenBefore: st.fen_before,
          moveUci: st.uci,
          moveSan: st.san,
          ply,
          openingName: st.opening_name || activeNode.opening_name,
        });
        chainNode = {
          id: `lich-${activeNode.id}-${ply}-${st.san}`,
          ply,
          move_number: Math.floor((ply + 1) / 2),
          color: ply % 2 === 1 ? "white" : "black",
          san: st.san,
          uci: st.uci,
          fen: st.fen,
          epd: st.epd,
          eco: st.eco || activeNode.eco,
          opening_name: st.opening_name || activeNode.opening_name,
          variation_label: deep.fallback_used ? "ECO Extension" : "Master Theory",
          is_mainline: true,
          line_count: 1,
          max_depth: startPly + deep.steps.length,
          coach_note: exp.explanation,
          lichess_stats:
            st.total > 0
              ? { total: st.total, white_pct: st.white_pct, draw_pct: st.draw_pct, black_pct: st.black_pct }
              : null,
          children: chainNode ? [chainNode] : [],
        };
      }

      if (chainNode) {
        setTreeRoot((prev) => (prev ? graftNodeChildren(prev, activeNode.id, [chainNode!]) : prev));
        setLearnerViewTab("tree");
        pushToast(
          deep.fallback_used
            ? `Extended ${deep.steps.length} plies from local ECO tree.`
            : `Extended ${deep.steps.length} plies via Lichess ${lichessSource === "masters" ? "Masters" : "Players"}!`,
          "success"
        );
      }
    } catch (err: any) {
      pushToast(err?.message || "Could not extend line", "error");
    } finally {
      setExtendingTree(false);
    }
  };

  const playLichessMoveInLearner = (m: LichessExplorerResponse["moves"][number]) => {
    if (!activeNode || !treeRoot) return;
    const existing = activeNode.children?.find((c) => c.san === m.san);
    if (existing) {
      selectTreeNode(existing);
      return;
    }
    const chess = new Chess(activeNode.fen);
    try {
      const mv = chess.move(m.san);
      if (!mv) return;
      const ply = activeNode.ply + 1;
      const exp = explainMoveLocally({
        fenBefore: activeNode.fen,
        moveUci: `${mv.from}${mv.to}${mv.promotion || ""}`,
        moveSan: mv.san,
        ply,
        openingName: m.opening?.name || activeNode.opening_name,
      });
      const newNode: OpeningTreeNodeData = {
        id: `lich-${activeNode.id}-${ply}-${mv.san}`,
        ply,
        move_number: Math.floor((ply + 1) / 2),
        color: ply % 2 === 1 ? "white" : "black",
        san: mv.san,
        uci: `${mv.from}${mv.to}${mv.promotion || ""}`,
        fen: chess.fen(),
        epd: "",
        eco: m.opening?.eco || activeNode.eco,
        opening_name: m.opening?.name || activeNode.opening_name,
        variation_label: m.total > 0 ? "Lichess Line" : "ECO Line",
        is_mainline: false,
        line_count: 1,
        max_depth: ply,
        coach_note: exp.explanation,
        lichess_stats:
          m.total > 0
            ? { total: m.total, white_pct: m.white_pct, draw_pct: m.draw_pct, black_pct: m.black_pct }
            : null,
        children: [],
      };
      setTreeRoot((prev) => (prev ? graftNodeChildren(prev, activeNode.id, [newNode]) : prev));
      selectTreeNode(newNode);
    } catch {
      // ignore
    }
  };

  const onLearnerBoardMove = (from: string, to: string, promotion?: string): boolean => {
    if (!activeNode || !treeRoot) return false;
    const chess = new Chess(activeNode.fen);
    try {
      const mv = chess.move({ from, to, promotion: promotion || "q" });
      if (!mv) return false;

      const matchedChild = activeNode.children?.find((c) => c.san === mv.san);
      if (matchedChild) {
        selectTreeNode(matchedChild);
        return true;
      }

      const ply = activeNode.ply + 1;
      const exp = explainMoveLocally({
        fenBefore: activeNode.fen,
        moveUci: `${mv.from}${mv.to}${mv.promotion || ""}`,
        moveSan: mv.san,
        ply,
        openingName: activeNode.opening_name,
      });
      const expectedChild = activeNode.children?.[0];
      const customNode: OpeningTreeNodeData = {
        id: `custom-${activeNode.id}-${ply}-${mv.san}`,
        ply,
        move_number: Math.floor((ply + 1) / 2),
        color: ply % 2 === 1 ? "white" : "black",
        san: mv.san,
        uci: `${mv.from}${mv.to}${mv.promotion || ""}`,
        fen: chess.fen(),
        epd: "",
        eco: activeNode.eco,
        opening_name: activeNode.opening_name,
        variation_label: "Explored Sideline",
        is_mainline: false,
        line_count: 1,
        max_depth: ply,
        coach_note: expectedChild
          ? `${exp.explanation} (Main line continues with ${expectedChild.san}.)`
          : exp.explanation,
        children: [],
      };
      setTreeRoot((prev) => (prev ? graftNodeChildren(prev, activeNode.id, [customNode]) : prev));
      selectTreeNode(customNode);
      return true;
    } catch {
      return false;
    }
  };

  const stepLearnerForward = () => {
    if (!activeNode?.children?.length) return;
    selectTreeNode(activeNode.children[0]);
  };

  const restartLearner = () => {
    if (!treeRoot) return;
    setLearnArrows([]);
    if (familyTree?.family.side === "black" && treeRoot.children?.[0]) {
      selectTreeNode(treeRoot.children[0]);
    } else {
      selectTreeNode(treeRoot);
    }
  };

  // Opening Practice Bot logic
  const getActiveTreeLineSans = (): string[] => {
    const pathSans = activePath.filter((n) => n.ply > 0).map((n) => n.san);
    let cursor = activeNode;
    while (cursor?.children?.length) {
      const next = cursor.children[0];
      pathSans.push(next.san);
      cursor = next;
    }
    return pathSans;
  };

  const triggerOpeningBotMove = async (bookSans: string[], botColor: "white" | "black") => {
    const chess = practiceChessRef.current;
    if (chess.isGameOver()) return;
    const ply = chess.history().length;

    if (ply < bookSans.length) {
      const history = chess.history();
      const onBook = history.every((s, idx) => s === bookSans[idx]);
      if (onBook) {
        const fenBeforeMove = chess.fen();
        const mv = chess.move(bookSans[ply]);
        if (mv) {
          setPracticePrevFen(fenBeforeMove);
          setPracticeFen(chess.fen());
          setPracticeLastUci(`${mv.from}${mv.to}${mv.promotion || ""}`);
          setPracticeMoves(chess.history());
          setPracticeStatus(`Bot played theory (${activeFamily?.eco_min || "ECO"}): ${mv.san}`);
          return;
        }
      }
    }

    if (!practiceEngineRef.current) return;
    setPracticeThinking(true);
    try {
      const res = await practiceEngineRef.current.analyzePosition(chess.fen(), {
        depth: 10,
        movetimeMs: 650,
        multiPv: 1,
        skillLevel: 12,
        engineId: engineSettings.engineId,
      });
      if (res.best_move_uci) {
        const fenBeforeMove = chess.fen();
        const m = chess.move({
          from: res.best_move_uci.slice(0, 2),
          to: res.best_move_uci.slice(2, 4),
          promotion: res.best_move_uci[4] || undefined,
        });
        if (m) {
          playChessSound(
            classifyMoveSound({
              san: m.san,
              flags: m.flags,
              captured: m.captured,
              isCheck: chess.inCheck(),
              isGameOver: chess.isGameOver(),
            })
          );
          setPracticePrevFen(fenBeforeMove);
          setPracticeFen(chess.fen());
          setPracticeLastUci(res.best_move_uci);
          setPracticeMoves(chess.history());
          setPracticeStatus(
            chess.isCheckmate()
              ? `Checkmate! ${botColor} wins.`
              : `Out of book — bot played ${m.san}`
          );
        }
      }
    } catch (err: any) {
      pushToast(err?.message || "Practice bot failed", "error");
    } finally {
      setPracticeThinking(false);
    }
  };

  const availablePracticeLines = useMemo(() => {
    if (!familyTree) return [] as Array<{ id: string; label: string; moves: string[] }>;
    const out: Array<{ id: string; label: string; moves: string[] }> = [];
    const groups = [
      ...(familyTree.major_variations || []),
      ...(familyTree.minor_variations || []),
    ];
    for (const grp of groups) {
      if (grp.moves?.length) {
        out.push({
          id: `grp:${grp.node_id || grp.name}`,
          label: `${grp.name}${grp.eco ? ` (${grp.eco})` : ""}`,
          moves: grp.moves,
        });
      }
      for (const sub of grp.sub_variations || []) {
        if (sub.moves?.length) {
          out.push({
            id: `sub:${sub.id || sub.node_id || sub.name}`,
            label: `${sub.full_name || sub.name}${sub.eco ? ` (${sub.eco})` : ""}`,
            moves: sub.moves,
          });
        }
      }
    }
    return out;
  }, [familyTree]);

  const startPracticeBotGame = async (lineMovesOverride?: string[]) => {
    // Auto-assign side from the opening's intended side (never show Play As selector)
    const resolvedSide: "white" | "black" = activeFamily?.side === "black" ? "black" : "white";
    setPracticeSide(resolvedSide);

    const chosenLine = availablePracticeLines.find((l) => l.id === practiceSelectedLineId);
    const lineSans = lineMovesOverride || chosenLine?.moves || getActiveTreeLineSans();
    setPracticeLineSans(lineSans);

    const fresh = new Chess();
    practiceChessRef.current = fresh;
    setPracticePrevFen(fresh.fen());
    setPracticeFen(fresh.fen());
    setPracticeLastUci(null);
    setPracticeMoves([]);
    setPracticeRedoStack([]);
    setPracticeStatus(
      `Sparring ${activeFamily?.name || "Opening"} as ${resolvedSide === "white" ? "White" : "Black"}`
    );
    window.setTimeout(() => {
      practiceBoardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 40);
    if (resolvedSide === "black") {
      await triggerOpeningBotMove(lineSans, "white");
    }
  };

  const stepPracticeBack = () => {
    if (practiceThinking) return;
    const chess = practiceChessRef.current;
    const undone = chess.undo();
    if (!undone) return;
    setPracticeRedoStack((prev) => [undone.san, ...prev]);
    const hist = chess.history();
    const last = chess.history({ verbose: true }).slice(-1)[0];
    setPracticeFen(chess.fen());
    setPracticePrevFen(chess.fen());
    setPracticeMoves(hist);
    setPracticeLastUci(last ? `${last.from}${last.to}${last.promotion || ""}` : null);
    setPracticeStatus(`Stepped back to move ${Math.ceil(hist.length / 2)}. Play a different move or step forward.`);
  };

  const stepPracticeForward = () => {
    if (practiceThinking || practiceRedoStack.length === 0) return;
    const [nextSan, ...rest] = practiceRedoStack;
    const chess = practiceChessRef.current;
    const m = chess.move(nextSan);
    if (!m) return;
    setPracticeRedoStack(rest);
    setPracticeFen(chess.fen());
    setPracticeMoves(chess.history());
    setPracticeLastUci(`${m.from}${m.to}${m.promotion || ""}`);
  };

  const onPracticeBotHumanMove = (from: string, to: string, promotion?: string): boolean => {
    if (practiceThinking) return false;
    const chess = practiceChessRef.current;
    const turnSide = chess.turn() === "w" ? "white" : "black";
    if (turnSide !== practiceSide || chess.isGameOver()) return false;
    const fenBeforeMove = chess.fen();
    try {
      const m = chess.move({ from, to, promotion: promotion || "q" });
      if (!m) return false;
      playChessSound(
        classifyMoveSound({
          san: m.san,
          flags: m.flags,
          captured: m.captured,
          isCheck: chess.inCheck(),
          isGameOver: chess.isGameOver(),
        })
      );
      setPracticePrevFen(fenBeforeMove);
      setPracticeFen(chess.fen());
      setPracticeRedoStack([]);
      setPracticeLastUci(`${m.from}${m.to}${m.promotion || ""}`);
      setPracticeMoves(chess.history());
      if (!chess.isGameOver()) {
        window.setTimeout(() => {
          triggerOpeningBotMove(practiceLineSans, practiceSide === "white" ? "black" : "white");
        }, 160);
      } else {
        setPracticeStatus("Game complete!");
      }
      return true;
    } catch {
      return false;
    }
  };

  const playSan = (san: string) => {
    const chess = new Chess(currentFen);
    try {
      const m = chess.move(san);
      if (m) {
        setFenHistory((prev) => [...prev, chess.fen()]);
        setSanHistory((prev) => [...prev, m.san]);
        setUciHistory((prev) => [...prev, `${m.from}${m.to}${m.promotion || ""}`]);
        setExplorerRedo([]);
      }
    } catch {
      // ignore
    }
  };

  const onExplorerBoardMove = (from: string, to: string, promotion?: string) => {
    const chess = new Chess(currentFen);
    try {
      const m = chess.move({ from, to, promotion: promotion || "q" });
      if (!m) return false;
      setFenHistory((prev) => [...prev, chess.fen()]);
      setSanHistory((prev) => [...prev, m.san]);
      setUciHistory((prev) => [...prev, `${m.from}${m.to}${m.promotion || ""}`]);
      setExplorerRedo([]);
      return true;
    } catch {
      return false;
    }
  };

  const loadTreeToExplorer = (pathNodes: OpeningTreeNodeData[]) => {
    const fens = [new Chess().fen()];
    const sans: string[] = [];
    const ucis: string[] = [];
    for (const n of pathNodes) {
      if (n.ply > 0) {
        fens.push(n.fen);
        sans.push(n.san);
        ucis.push(n.uci);
      }
    }
    setFenHistory(fens);
    setSanHistory(sans);
    setUciHistory(ucis);
    setExplorerRedo([]);
  };

  const navigateExplorer = (dir: "first" | "prev" | "next" | "last") => {
    if (dir === "prev" && fenHistory.length > 1) {
      const lastFen = fenHistory[fenHistory.length - 1];
      const lastSan = sanHistory[sanHistory.length - 1];
      const lastUci = uciHistory[uciHistory.length - 1];
      setFenHistory((p) => p.slice(0, -1));
      setSanHistory((p) => p.slice(0, -1));
      setUciHistory((p) => p.slice(0, -1));
      if (lastFen && lastSan && lastUci) {
        setExplorerRedo((r) => [{ fen: lastFen, san: lastSan, uci: lastUci }, ...r]);
      }
    } else if (dir === "first" && fenHistory.length > 1) {
      const popped = sanHistory.map((san, i) => ({
        fen: fenHistory[i + 1],
        san,
        uci: uciHistory[i],
      })).filter((item) => item.fen && item.san && item.uci);
      setExplorerRedo((r) => [...popped, ...r]);
      setFenHistory([fenHistory[0] || new Chess().fen()]);
      setSanHistory([]);
      setUciHistory([]);
    } else if (dir === "next" && explorerRedo.length > 0) {
      const [head, ...rest] = explorerRedo;
      setFenHistory((p) => [...p, head.fen]);
      setSanHistory((p) => [...p, head.san]);
      setUciHistory((p) => [...p, head.uci]);
      setExplorerRedo(rest);
    } else if (dir === "last" && explorerRedo.length > 0) {
      setFenHistory((p) => [...p, ...explorerRedo.map((e) => e.fen)]);
      setSanHistory((p) => [...p, ...explorerRedo.map((e) => e.san)]);
      setUciHistory((p) => [...p, ...explorerRedo.map((e) => e.uci)]);
      setExplorerRedo([]);
    }
  };

  const explorerContinuations: ContinuationRow[] = useMemo(() => {
    if (explorerSource === "personal") {
      return personalData?.continuations || [];
    }
    return (lichessData?.moves || []).map((m) => ({
      san: m.san,
      uci: m.uci,
      games: m.total,
      white_wins: m.white,
      draws: m.draws,
      black_wins: m.black,
      white_pct: m.white_pct,
      draw_pct: m.draw_pct,
      black_pct: m.black_pct,
      average_rating: m.average_rating,
      opening_name: m.opening?.name || null,
      eco: m.opening?.eco || null,
      is_book: m.is_book,
      popularity_pct: m.popularity_pct ?? null,
      is_book_estimate: m.is_book_estimate,
    }));
  }, [explorerSource, personalData, lichessData]);

  const activeExplorerOpening =
    explorerSource === "personal"
      ? personalData?.eco
        ? `${personalData.eco} — ${personalData.opening_name}`
        : null
      : lichessData?.eco || lichessData?.opening_name
      ? `${lichessData?.eco || ""} ${lichessData?.opening_name ? `— ${lichessData.opening_name}` : ""}`.trim()
      : null;

  const livePvSans = useMemo(() => {
    if (!analyzedFen || !livePvUci.length) return [];
    return uciPvToSan(analyzedFen, livePvUci, 5);
  }, [analyzedFen, livePvUci]);

  const renderEngineBar = () => (
    <div
      className="w-full max-w-full min-w-0 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px]"
      style={{ maxWidth: boardSize + 28 }}
    >
      <div className="flex items-center gap-1.5 min-w-0 flex-1">
        <button
          type="button"
          onClick={() => setEvalEnabled((v) => !v)}
          title={evalEnabled ? "Pause Stockfish" : "Start Stockfish"}
          className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer shrink-0"
        >
          {evalEnabled && evalRunning ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
        </button>
        <Cpu className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
        <span className="font-mono font-semibold text-white shrink-0">
          {formatEvalScore(liveEvalCp, liveMate)}
        </span>
        <span className="font-mono text-slate-400 shrink-0">
          d{liveDepth}/{targetDepth}
        </span>
        {livePvSans.length > 0 && (
          <span className="font-mono text-slate-300 truncate">{livePvSans.join(" ")}</span>
        )}
      </div>
      <select
        value={targetDepth}
        onChange={(e) => setTargetDepth(Number(e.target.value))}
        aria-label="Opening engine depth"
        className="px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 text-[11px] font-mono shrink-0"
      >
        {[10, 12, 14, 16, 18, 20].map((d) => (
          <option key={d} value={d}>
            Depth {d}
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <div className="space-y-3">
      {/* Compact Header Mode Switch — hidden in Isolated Opening Learner Focus Mode */}
      {mode !== "learner" && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-900 border border-slate-800 px-3.5 py-2.5">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-emerald-400" />
            <div>
              <h2 className="text-sm font-semibold text-white">
                Openings (<span className="font-mono">{families.length}</span> Families •{" "}
                <span className="font-mono">3,865+</span> Lines)
              </h2>
            </div>
          </div>
          <div className="cl-tab-group">
            <button
              type="button"
              onClick={() => setMode("explorer")}
              className={`h-7 px-2.5 rounded-md text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                mode === "explorer" ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              <Compass className="w-3.5 h-3.5" />
              Explorer
            </button>
            <button
              type="button"
              onClick={() => setMode("learner")}
              className="h-7 px-2.5 rounded-md text-xs font-medium flex items-center gap-1.5 cursor-pointer text-slate-400 hover:text-white"
            >
              <GraduationCap className="w-3.5 h-3.5" />
              Opening Learner
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("practice_bot");
                setPracticeStatus("Select an opening and side, then tap Play");
              }}
              className={`h-7 px-2.5 rounded-md text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                mode === "practice_bot" ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              <Bot className="w-3.5 h-3.5" />
              Opening Bot
            </button>
          </div>
        </div>
      )}

      {/* MODE 1: OPENING EXPLORER */}
      {mode === "explorer" && (
        <div className="grid md:grid-cols-[auto_1fr] gap-4 items-start w-full max-w-full min-w-0">
          <div className="pt-[152px] sm:pt-[136px] space-y-2 flex flex-col items-center w-full max-w-full min-w-0">
            <div className="relative w-full max-w-full min-w-0 space-y-1" style={{ maxWidth: boardSize + 36 }}>
              <div className="absolute bottom-[calc(100%+8px)] left-0 right-0 z-10">
                <OfflineCoachBubble
                  fenBefore={prevExplorerFen}
                  moveUci={uciHistory.length ? uciHistory[uciHistory.length - 1] : null}
                  moveSan={sanHistory.length ? sanHistory[sanHistory.length - 1] : null}
                  ply={sanHistory.length}
                  openingName={activeExplorerOpening}
                  voiceChannel="opening"
                />
              </div>
              {renderEngineBar()}
              {(() => {
                const { topSide, bottomSide } = getOrientationSides(orientation);
                return (
                  <>
                    <CapturedMaterialStrip fen={currentFen} side={topSide} label={topSide === "white" ? "White" : "Black"} />
                    <div className="w-full max-w-full min-w-0 flex items-start gap-2 justify-center">
                      <EvalBar
                        evalCp={liveEvalCp}
                        mate={liveMate}
                        orientation={orientation}
                        heightPx={boardSize}
                        fen={currentFen}
                      />
                      <div style={{ maxWidth: boardSize }} className="flex-1 min-w-0 max-w-full">
                        <AnalysisBoard
                          fen={currentFen}
                          orientation={orientation}
                          boardThemeId={boardThemeId}
                          pieceThemeId={pieceThemeId}
                          onMoveAttempt={onExplorerBoardMove}
                          onFlip={() => setOrientation((o) => (o === "white" ? "black" : "white"))}
                          onNavigate={navigateExplorer}
                          showPlayback={true}
                          boardWidth={boardSize}
                        />
                      </div>
                    </div>
                    <CapturedMaterialStrip fen={currentFen} side={bottomSide} label={bottomSide === "white" ? "White" : "Black"} />
                  </>
                );
              })()}
            </div>
            <div
              className="w-full max-w-full min-w-0 flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs"
              style={{ maxWidth: boardSize + 28 }}
            >
              <span className="font-mono text-slate-300 truncate">
                {sanHistory.length ? sanHistory.join(" ") : "Starting Position"}
              </span>
              <div className="flex gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => navigateExplorer("prev")}
                  disabled={fenHistory.length <= 1}
                  className="p-1.5 rounded-md bg-slate-800 hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
                  title="Step back"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => navigateExplorer("next")}
                  disabled={explorerRedo.length === 0}
                  className="p-1.5 rounded-md bg-slate-800 hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
                  title="Step forward"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFenHistory([new Chess().fen()]);
                    setSanHistory([]);
                    setUciHistory([]);
                    setExplorerRedo([]);
                  }}
                  className="p-1.5 rounded-md bg-slate-800 hover:bg-slate-700 cursor-pointer"
                  title="Reset"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-3 min-w-0 min-h-0 md:max-h-[calc(100dvh-130px)] overflow-y-auto pr-0.5">
            <div className="rounded-lg bg-slate-900 border border-slate-800 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs text-emerald-400 font-semibold flex items-center gap-1.5">
                    <BookOpen className="w-4 h-4" />
                    {activeExplorerOpening || "Opening Explorer"}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5 flex flex-wrap items-center gap-2">
                    {explorerSource === "personal" ? (
                      <span>
                        Personal games: <strong className="font-mono text-white">{personalData?.total_games ?? 0}</strong>
                      </span>
                    ) : (
                      <>
                        <span>
                          {lichessData?.fallback_used ? (
                            <span className="text-amber-300 font-medium">Book estimate (offline)</span>
                          ) : (
                            <>
                              Games:{" "}
                              <strong className="font-mono text-white">
                                {(lichessData?.total_games ?? 0).toLocaleString()}
                              </strong>
                            </>
                          )}
                        </span>
                        {lichessData?.status_note && (
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] border ${
                              lichessData.fallback_used
                                ? "bg-amber-500/10 border-amber-500/30 text-amber-300"
                                : "bg-sky-500/10 border-sky-500/30 text-sky-300"
                            }`}
                          >
                            {lichessData.status_note}
                          </span>
                        )}
                      </>
                    )}
                  </div>
                </div>

                <div className="cl-tab-group text-[11px]">
                  <button
                    type="button"
                    onClick={() => setExplorerSource("masters")}
                    className={`px-2 py-1 rounded flex items-center gap-1 cursor-pointer ${
                      explorerSource === "masters" ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-white"
                    }`}
                  >
                    <Globe className="w-3 h-3" />
                    Masters
                  </button>
                  <button
                    type="button"
                    onClick={() => setExplorerSource("lichess")}
                    className={`px-2 py-1 rounded flex items-center gap-1 cursor-pointer ${
                      explorerSource === "lichess" ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-white"
                    }`}
                  >
                    <Globe className="w-3 h-3" />
                    Lichess
                  </button>
                  <button
                    type="button"
                    onClick={() => setExplorerSource("personal")}
                    className={`px-2 py-1 rounded flex items-center gap-1 cursor-pointer ${
                      explorerSource === "personal" ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-white"
                    }`}
                  >
                    <User className="w-3 h-3" />
                    My Games
                  </button>
                </div>
              </div>

              <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-300">
                  <span>Continuations &amp; Win / Draw / Black %</span>
                  {explorerLoading && <span className="text-[11px] font-mono text-emerald-400">Loading…</span>}
                </div>
                {explorerContinuations.length ? (
                  explorerContinuations.map((c) => {
                    const total = Math.max(1, c.games);
                    const wPct = c.white_pct ?? (c.white_wins / total) * 100;
                    const dPct = c.draw_pct ?? (c.draws / total) * 100;
                    const bPct = c.black_pct ?? (c.black_wins / total) * 100;
                    return (
                      <button
                        key={c.san}
                        type="button"
                        onClick={() => playSan(c.san)}
                        className="w-full p-2 rounded-lg bg-slate-950 hover:bg-slate-800/80 border border-slate-800 flex items-center gap-3 text-xs transition cursor-pointer"
                      >
                        <span className="w-20 text-left font-mono font-bold text-white flex items-center gap-1 shrink-0">
                          {c.san}
                          {c.is_book && (
                            <span className="text-[10px] px-1 rounded bg-amber-500/20 text-amber-300">
                              ECO
                            </span>
                          )}
                        </span>
                        <span className="w-16 text-left text-slate-400 font-mono text-[11px] shrink-0">
                          {c.games > 0
                            ? c.games.toLocaleString()
                            : c.popularity_pct != null && c.popularity_pct > 0
                            ? `~${c.popularity_pct}%`
                            : "Theory"}
                        </span>
                        <div className="flex-1 h-2.5 rounded-full overflow-hidden bg-slate-800 flex">
                          {c.games > 0 ? (
                            <>
                              <div className="bg-emerald-500 cl-wdl-win" style={{ width: `${wPct}%` }} />
                              <div className="bg-slate-500" style={{ width: `${dPct}%` }} />
                              <div className="bg-rose-500" style={{ width: `${bPct}%` }} />
                            </>
                          ) : (
                            <div
                              className="bg-amber-500/50"
                              style={{ width: `${Math.max(8, Math.min(100, c.popularity_pct || 25))}%` }}
                            />
                          )}
                        </div>
                        <span className="w-24 text-right font-mono text-[11px] text-slate-400 shrink-0">
                          {c.games > 0
                            ? `${Math.round(wPct)}/${Math.round(dPct)}/${Math.round(bPct)}%`
                            : "book estimate"}
                        </span>
                      </button>
                    );
                  })
                ) : (
                  <div className="text-xs text-slate-500 py-3">
                    No recorded continuations from this position yet.
                  </div>
                )}
              </div>
            </div>

            {/* Family Browser with pinned mobile search above scrollable results */}
            <div className="rounded-lg bg-slate-900 border border-slate-800 overflow-hidden flex flex-col max-h-[340px]">
              <div className="sticky top-0 z-10 bg-slate-900 border-b border-slate-800 p-3 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <span className="text-xs font-semibold text-white">
                  Browse All {families.length} Opening Families
                </span>
                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                  <div className="cl-tab-group text-[11px]">
                    {(["all", "white", "black"] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setSideFilter(s)}
                        className={`px-1.5 py-0.5 rounded capitalize cursor-pointer ${
                          sideFilter === s ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-white"
                        }`}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                  <div className="relative flex-1 sm:w-44">
                    <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2" />
                    <input
                      type="text"
                      value={familyQuery}
                      onChange={(e) => setFamilyQuery(e.target.value)}
                      placeholder="Search opening (e.g. Reti, Grunfeld)..."
                      className="w-full h-7 pl-8 pr-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setMode("learner")}
                    className="h-7 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer shrink-0"
                  >
                    Learner →
                  </button>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-1.5 overflow-y-auto p-3 flex-1 min-h-0">
                {filteredFamilies.map((f) => (
                  <div
                    key={f.slug}
                    className={`p-2 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                      selectedFamilySlug === f.slug
                        ? "border-emerald-500 bg-emerald-500/10 text-white"
                        : "border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedFamilySlug(f.slug);
                        setOrientation(f.side === "black" ? "black" : "white");
                        // Explore directly inside Explorer mode
                        setMode("explorer");
                      }}
                      className="min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <div className="truncate font-medium">{f.name}</div>
                      <div className="text-[10px] font-mono text-slate-500">
                        {f.eco_min}–{f.eco_max} • {f.side} • {f.variation_count} lines
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedFamilySlug(f.slug);
                        setMode("learner");
                      }}
                      className="h-6 px-2 rounded bg-emerald-600/20 hover:bg-emerald-600 border border-emerald-500/35 text-emerald-300 hover:text-white text-[10px] font-semibold shrink-0 cursor-pointer"
                    >
                      Learn
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {explorerSource === "personal" && personalData && personalData.matching_games.length > 0 && (
              <div className="rounded-lg bg-slate-900 border border-slate-800 p-3.5 space-y-2">
                <div className="text-xs font-semibold text-white">Your Games Reaching This Position</div>
                <div className="space-y-1.5 max-h-36 overflow-y-auto">
                  {personalData.matching_games.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={async () => {
                        await selectGame(g.id);
                        setActiveTab("analysis");
                      }}
                      className="w-full px-3 py-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 flex justify-between items-center text-xs cursor-pointer"
                    >
                      <span>
                        {g.white_player} vs {g.black_player}
                      </span>
                      <span className="font-mono text-emerald-300">{g.result}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODE 2: ISOLATED OPENING LEARNER FOCUS MODE (locked strictly to selected opening family) */}
      {mode === "learner" && (
        <div className="space-y-2.5 w-full max-w-full min-w-0">
          {/* Clean Two-Row Isolated Focus Header — never crushes opening title or wraps metadata vertically */}
          <div className="rounded-lg bg-slate-900 border border-slate-800 px-3 py-2.5 space-y-2 text-xs cl-safe-top">
            {/* Row 1: ← Back | Opening Name (truncate cleanly) | ⚙️ Mode Settings */}
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setMode("explorer")}
                className="h-8 px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer whitespace-nowrap"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </button>
              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                <GraduationCap className="w-4 h-4 text-emerald-400 shrink-0" />
                <select
                  aria-label="Switch opening"
                  value={selectedFamilySlug}
                  onChange={(e) => {
                    setSelectedFamilySlug(e.target.value);
                    setActiveNodeId("root");
                  }}
                  className="h-8 px-2 rounded-md bg-slate-950 border border-slate-800 font-semibold text-white text-xs sm:text-sm truncate min-w-0 flex-1 max-w-[320px]"
                >
                  <option value="" disabled>
                    Select an opening…
                  </option>
                  {families.map((f) => (
                    <option key={f.slug} value={f.slug}>
                      {f.name} ({f.side})
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={() => setModeSettingsOpen(true)}
                aria-label="Opening Learner Settings"
                title="Opening Learner Settings"
                className="w-8 h-8 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <Settings className="w-4 h-4" />
              </button>
            </div>

            {/* Row 2: Compact Metadata Pills + Spar Button */}
            <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                {activeFamily && (
                  <span className="font-mono text-[10.5px] px-2 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-emerald-400 whitespace-nowrap">
                    {activeFamily.eco_min}–{activeFamily.eco_max}
                  </span>
                )}
                {familyTree && (
                  <span className="font-mono text-[10.5px] px-2 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-slate-300 whitespace-nowrap">
                    {familyTree.total_variations} lines
                  </span>
                )}
                {activeFamily && (
                  <span className="text-[10.5px] px-2 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-slate-300 whitespace-nowrap">
                    {activeFamily.side === "black" ? "Black repertoire" : "White repertoire"}
                  </span>
                )}
                <span className="font-mono text-[10.5px] px-2 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-slate-400 whitespace-nowrap">
                  Ply {activeNode?.ply || 0}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMode("practice_bot");
                  startPracticeBotGame();
                }}
                className="h-7 px-3 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer whitespace-nowrap"
              >
                <Bot className="w-3.5 h-3.5" />
                Spar
              </button>
            </div>
          </div>

          <div className="grid md:grid-cols-[auto_1fr] gap-3.5 items-stretch w-full max-w-full min-w-0">
          {/* Left Column: True upward-only Coach Bubble + Material Strips + EvalBar + Board */}
          <div className="pt-[152px] sm:pt-[136px] space-y-2 flex flex-col items-center w-full max-w-full min-w-0">
            <div
              className="relative w-full max-w-full min-w-0 space-y-1"
              style={{ maxWidth: evalEnabled ? boardSize + 36 : boardSize }}
            >
              <div className="absolute bottom-[calc(100%+8px)] left-0 right-0 z-10">
                <OfflineCoachBubble
                  fenBefore={learnPrevFen}
                  moveUci={activeNode && activeNode.ply > 0 ? activeNode.uci : null}
                  moveSan={activeNode && activeNode.ply > 0 ? activeNode.san : null}
                  ply={activeNode?.ply || 0}
                  voiceChannel="opening"
                  customHeadline={
                    learnCoachNote?.title ||
                    (activeNode?.ply ? `${activeNode.move_number}. ${activeNode.san}` : activeFamily?.name)
                  }
                  customMessage={
                    learnCoachNote?.body ||
                    "Select any Named Variation or click moves along the tree."
                  }
                  openingName={
                    activeNode?.eco
                      ? `${activeNode.eco} ${activeNode.opening_name || ""}`
                      : activeFamily?.name || null
                  }
                />
              </div>

              {evalEnabled && renderEngineBar()}

              {(() => {
                const { topSide, bottomSide } = getOrientationSides(orientation);
                return (
                  <>
                    <CapturedMaterialStrip fen={learnFen} side={topSide} label={topSide === "white" ? "White" : "Black"} />
                    <div className="w-full max-w-full min-w-0 flex items-start gap-2 justify-center">
                      {evalEnabled && (
                        <EvalBar
                          evalCp={liveEvalCp}
                          mate={liveMate}
                          orientation={orientation}
                          heightPx={boardSize}
                          fen={learnFen}
                        />
                      )}
                      <div style={{ maxWidth: boardSize }} className="flex-1 min-w-0 max-w-full">
                        <AnalysisBoard
                          fen={learnFen}
                          orientation={orientation}
                          boardThemeId={boardThemeId}
                          pieceThemeId={pieceThemeId}
                          onMoveAttempt={onLearnerBoardMove}
                          onFlip={() => setOrientation((o) => (o === "white" ? "black" : "white"))}
                          onNavigate={(dir) => {
                            if (dir === "prev" && activePath.length >= 2) {
                              selectTreeNode(activePath[activePath.length - 2]);
                            } else if (dir === "first") {
                              restartLearner();
                            } else if (dir === "next") {
                              stepLearnerForward();
                            } else if (dir === "last") {
                              let node = activeNode;
                              while (node?.children?.length) {
                                node = node.children[0];
                              }
                              if (node && node !== activeNode) selectTreeNode(node);
                            }
                          }}
                          arrows={learnArrows}
                          lastMoveUci={activeNode?.uci || null}
                          showPlayback={true}
                          boardWidth={boardSize}
                        />
                      </div>
                    </div>
                    <CapturedMaterialStrip fen={learnFen} side={bottomSide} label={bottomSide === "white" ? "White" : "Black"} />
                  </>
                );
              })()}
            </div>

            {/* Compact Sticky Action Controls Right Beneath Board */}
            <div
              className="w-full max-w-full min-w-0 flex flex-wrap items-center gap-1.5"
              style={{ maxWidth: boardSize + 28 }}
            >
              <button
                type="button"
                onClick={() => {
                  if (activePath.length >= 2) selectTreeNode(activePath[activePath.length - 2]);
                }}
                disabled={activePath.length < 2}
                className="h-8 px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-xs font-medium cursor-pointer"
              >
                ← Prev
              </button>
              <button
                type="button"
                onClick={stepLearnerForward}
                disabled={!activeNode?.children?.length}
                className="h-8 px-3 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-medium flex items-center gap-1 cursor-pointer"
              >
                Next Move
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  const nextChild = activeNode?.children?.[0];
                  if (!nextChild) return;
                  setLearnArrows([
                    {
                      startSquare: nextChild.uci.slice(0, 2),
                      endSquare: nextChild.uci.slice(2, 4),
                      color: "#f59e0b",
                    },
                  ]);
                }}
                disabled={!activeNode?.children?.length}
                className="h-8 px-2.5 rounded-md bg-amber-500/12 border border-amber-500/25 hover:bg-amber-500/20 disabled:opacity-40 text-amber-300 text-xs font-medium flex items-center gap-1 cursor-pointer"
              >
                <Lightbulb className="w-3.5 h-3.5" />
                Hint
              </button>
              <button
                type="button"
                onClick={restartLearner}
                className="h-8 px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 text-xs font-medium flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("practice_bot");
                  startPracticeBotGame();
                }}
                className="h-8 px-2.5 rounded-md bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium flex items-center gap-1 ml-auto cursor-pointer"
              >
                <Bot className="w-3.5 h-3.5" />
                Spar
              </button>
            </div>
          </div>

          {/* Right Column: ONLY Selected Opening's Main Line, Named Variations & Move Tree */}
          <div className="rounded-lg bg-slate-900 border border-slate-800 p-3 space-y-2.5 min-w-0 min-h-0 h-full md:max-h-[calc(100dvh-118px)] flex flex-col">
            <div className="space-y-2 shrink-0">
              {/* Switch between Named Variations Hierarchy and Full Move Tree */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="cl-tab-group text-[11px]">
                  <button
                    type="button"
                    onClick={() => setLearnerViewTab("variations")}
                    className={`px-2.5 py-1 rounded cursor-pointer font-medium ${
                      learnerViewTab === "variations"
                        ? "bg-emerald-600 text-white"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    Named Variations
                  </button>
                  <button
                    type="button"
                    onClick={() => setLearnerViewTab("tree")}
                    className={`px-2.5 py-1 rounded cursor-pointer font-medium ${
                      learnerViewTab === "tree"
                        ? "bg-emerald-600 text-white"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    Interactive Move Tree
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={extendTreeWithLichess}
                    disabled={extendingTree}
                    className="h-7 px-2.5 rounded-md bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                  >
                    <Sparkles className="w-3 h-3" />
                    {extendingTree ? "Extending…" : "Extend +10 Plies"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      loadTreeToExplorer(activePath);
                      setMode("explorer");
                    }}
                    className="h-7 px-2 rounded-md bg-slate-800 hover:bg-slate-700 text-[11px] font-medium cursor-pointer"
                  >
                    Explorer
                  </button>
                </div>
              </div>
            </div>

            {/* Scrollable Body: Named Variations Hierarchy OR Nested Move Tree */}
            <div className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-3">
              {learnerViewTab === "variations" ? (
                <div className="space-y-3">
                  {/* Major Named Variations at Top */}
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
                      Main Line &amp; Major Variations ({familyTree?.major_variations?.length || 0})
                    </div>
                    {(familyTree?.major_variations || []).map((grp) => {
                      const isExpanded = expandedVarGroup === grp.name;
                      return (
                        <div
                          key={grp.name}
                          className="rounded-lg bg-slate-950 border border-slate-800 overflow-hidden"
                        >
                          <div className="flex items-center justify-between gap-2 p-2">
                            <button
                              type="button"
                              onClick={() => {
                                setExpandedVarGroup(isExpanded ? "" : grp.name);
                                jumpToNodeId(grp.node_id, grp.moves, `${grp.eco} • ${grp.name}`);
                              }}
                              className="flex-1 text-left flex items-center gap-2 min-w-0 cursor-pointer"
                            >
                              {grp.sub_variations.length > 1 ? (
                                isExpanded ? (
                                  <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                ) : (
                                  <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                )
                              ) : (
                                <GitBranch className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              )}
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-xs font-semibold text-white truncate">
                                    {grp.name}
                                  </span>
                                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-emerald-400 shrink-0">
                                    {grp.eco}
                                  </span>
                                  {grp.count > 1 && (
                                    <span className="text-[10px] text-slate-400 shrink-0">
                                      ({grp.count} lines)
                                    </span>
                                  )}
                                </div>
                                <div className="font-mono text-[10.5px] text-slate-400 truncate mt-0.5">
                                  {grp.moves.join(" ")}
                                </div>
                              </div>
                            </button>
                          </div>

                          {isExpanded && grp.sub_variations.length > 0 && (
                            <div className="border-t border-slate-800/80 px-2.5 py-1.5 space-y-1 bg-slate-900/40">
                              {grp.sub_variations.map((sv) => (
                                <button
                                  key={sv.id}
                                  type="button"
                                  onClick={() => jumpToNodeId(sv.node_id, sv.moves, `${sv.eco} • ${sv.full_name}`)}
                                  className={`w-full px-2 py-1 rounded text-left text-[11px] flex items-center justify-between gap-2 cursor-pointer ${
                                    activeNodeId === sv.node_id
                                      ? "bg-emerald-600 text-white"
                                      : "hover:bg-slate-800 text-slate-300"
                                  }`}
                                >
                                  <span className="truncate font-medium">
                                    {sv.eco} • {sv.name}
                                  </span>
                                  <span className="font-mono text-[10px] opacity-80 truncate max-w-[50%]">
                                    {sv.moves.slice(0, 8).join(" ")}
                                    {sv.moves.length > 8 ? "…" : ""}
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Collapsible Other / Minor Variations Below */}
                  {(familyTree?.minor_variations?.length || 0) > 0 && (
                    <div className="space-y-1.5 pt-1 border-t border-slate-800">
                      <button
                        type="button"
                        onClick={() => setMinorVarsOpen((v) => !v)}
                        className="w-full flex items-center justify-between px-2 py-1.5 rounded-md bg-slate-950 border border-slate-800 text-xs font-medium text-slate-300 hover:text-white cursor-pointer"
                      >
                        <span className="flex items-center gap-1.5">
                          {minorVarsOpen ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                          Other / Minor Variations ({familyTree?.minor_variations.length})
                        </span>
                        <span className="text-[10px] text-slate-500">Click to expand</span>
                      </button>

                      {minorVarsOpen && (
                        <div className="grid sm:grid-cols-2 gap-1.5 pl-1">
                          {familyTree?.minor_variations.map((grp) => (
                            <button
                              key={grp.name}
                              type="button"
                              onClick={() => jumpToNodeId(grp.node_id, grp.moves, `${grp.eco} • ${grp.name}`)}
                              className={`p-2 rounded-lg border text-left text-[11px] cursor-pointer ${
                                activeNodeId === grp.node_id
                                  ? "border-emerald-500 bg-emerald-500/15"
                                  : "border-slate-800 bg-slate-950 hover:border-slate-700"
                              }`}
                            >
                              <div className="font-semibold text-white truncate">
                                {grp.eco} • {grp.name}
                              </div>
                              <div className="font-mono text-[10px] text-slate-400 truncate mt-0.5">
                                {grp.moves.join(" ")}
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <OpeningTreePanel
                  root={treeRoot}
                  activeNodeId={activeNodeId}
                  activePathIds={activePathIds}
                  onSelectNode={selectTreeNode}
                />
              )}

              {/* Deep Theory Lichess Stats Strip */}
              <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-semibold text-slate-200 flex items-center gap-1.5">
                    <Globe className="w-3.5 h-3.5 text-sky-400" />
                    Deep Theory Continuations
                  </span>
                  <div className="flex items-center gap-1.5">
                    {nodeLichess?.status_note && (
                      <span className="text-[10px] text-slate-400 truncate max-w-[160px]">
                        {nodeLichess.status_note}
                      </span>
                    )}
                    <select
                      value={lichessSource}
                      onChange={(e) => setLichessSource(e.target.value as "masters" | "lichess")}
                      className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-[10px]"
                    >
                      <option value="masters">Masters</option>
                      <option value="lichess">Lichess DB</option>
                    </select>
                  </div>
                </div>
                <div className="grid sm:grid-cols-2 gap-1">
                  {(nodeLichess?.moves || []).slice(0, 6).map((m) => (
                    <button
                      key={m.san}
                      type="button"
                      onClick={() => playLichessMoveInLearner(m)}
                      className="p-1.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-800 flex items-center gap-2 text-[11px] cursor-pointer"
                    >
                      <span className="font-mono font-bold text-white w-10 text-left">{m.san}</span>
                      <div className="flex-1 h-2 rounded-full overflow-hidden bg-slate-800 flex">
                        {m.total > 0 ? (
                          <>
                            <div className="bg-emerald-500 cl-wdl-win" style={{ width: `${m.white_pct}%` }} />
                            <div className="bg-slate-500" style={{ width: `${m.draw_pct}%` }} />
                            <div className="bg-rose-500" style={{ width: `${m.black_pct}%` }} />
                          </>
                        ) : (
                          <div
                            className="bg-amber-500/50"
                            style={{ width: `${Math.max(8, Math.min(100, m.popularity_pct || 25))}%` }}
                          />
                        )}
                      </div>
                      <span className="font-mono text-[10px] text-slate-400 shrink-0">
                        {m.total > 0
                          ? `${Math.round(m.white_pct)}/${Math.round(m.draw_pct)}/${Math.round(m.black_pct)}%`
                          : m.popularity_pct != null && m.popularity_pct > 0
                          ? `~${m.popularity_pct}% book estimate`
                          : "book estimate"}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
          </div>
        </div>
      )}

      {/* MODE 3: OPENING PRACTICE BOT */}
      {mode === "practice_bot" && (
        <div className="grid md:grid-cols-[auto_1fr] gap-4 items-start w-full max-w-full min-w-0">
          <div ref={practiceBoardRef} className="pt-[152px] sm:pt-[136px] space-y-2 flex flex-col items-center w-full max-w-full min-w-0 scroll-mt-14">
            <div className="relative w-full max-w-full min-w-0 space-y-1" style={{ maxWidth: boardSize }}>
              <div className="absolute bottom-[calc(100%+8px)] left-0 right-0 z-10">
                <OfflineCoachBubble
                  fenBefore={practicePrevFen}
                  moveUci={practiceLastUci}
                  moveSan={practiceMoves.length ? practiceMoves[practiceMoves.length - 1] : null}
                  ply={practiceMoves.length}
                  openingName={activeFamily ? `${activeFamily.eco_min} ${activeFamily.name}` : null}
                  voiceChannel="opening"
                />
              </div>
              {(() => {
                const { topSide, bottomSide } = getOrientationSides(practiceSide);
                return (
                  <>
                    <CapturedMaterialStrip fen={practiceFen} side={topSide} label="Opening Bot" />
                    <AnalysisBoard
                      fen={practiceFen}
                      orientation={practiceSide}
                      boardThemeId={boardThemeId}
                      pieceThemeId={pieceThemeId}
                      onMoveAttempt={onPracticeBotHumanMove}
                      onFlip={() => setPracticeSide((s) => (s === "white" ? "black" : "white"))}
                      onNavigate={(dir) => {
                        if (dir === "prev") stepPracticeBack();
                        else if (dir === "next") stepPracticeForward();
                        else if (dir === "first") startPracticeBotGame();
                      }}
                      showPlayback={true}
                      boardWidth={boardSize}
                    />
                    <CapturedMaterialStrip fen={practiceFen} side={bottomSide} label="You" />
                  </>
                );
              })()}
            </div>
          </div>

          <div className="rounded-lg bg-slate-900 border border-slate-800 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                <Bot className="w-4 h-4 text-emerald-400" />
                Spar vs Opening Practice Bot
              </h3>
              {practiceThinking && (
                <span className="text-[11px] font-mono text-emerald-400">Thinking…</span>
              )}
            </div>

            <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200">
              {practiceStatus}
            </div>

            <div className="text-xs space-y-2">
              <div>
                <label className="block text-slate-400 mb-1">Opening Family</label>
                <select
                  value={selectedFamilySlug}
                  onChange={(e) => {
                    setSelectedFamilySlug(e.target.value);
                    setPracticeSelectedLineId("");
                  }}
                  className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800"
                >
                  <option value="">Choose an opening…</option>
                  {families.map((f) => (
                    <option key={f.slug} value={f.slug}>
                      {f.name} ({f.eco_min}–{f.eco_max}) [{f.side}]
                    </option>
                  ))}
                </select>
              </div>

              {availablePracticeLines.length > 0 && (
                <div>
                  <label className="block text-slate-400 mb-1">Variation / Line</label>
                  <select
                    value={practiceSelectedLineId}
                    onChange={(e) => setPracticeSelectedLineId(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800"
                  >
                    <option value="">Active Line / Main Line</option>
                    {availablePracticeLines.map((ln) => (
                      <option key={ln.id} value={ln.id}>
                        {ln.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="space-y-2 text-xs">
              <button
                type="button"
                disabled={!selectedFamilySlug}
                onClick={() => startPracticeBotGame()}
                className="w-full py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-semibold flex items-center justify-center gap-2 cursor-pointer"
              >
                <Play className="w-4 h-4 fill-current" />
                Play {activeFamily?.name || "Opening"} as{" "}
                {activeFamily?.side === "black" ? "Black" : "White"}
              </button>

              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={stepPracticeBack}
                  disabled={practiceThinking || practiceMoves.length === 0}
                  className="h-8 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  Prev
                </button>
                <button
                  type="button"
                  onClick={stepPracticeForward}
                  disabled={practiceThinking || practiceRedoStack.length === 0}
                  className="h-8 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  Next
                </button>
                <button
                  type="button"
                  onClick={() => startPracticeBotGame()}
                  disabled={practiceThinking}
                  className="h-8 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset
                </button>
              </div>
            </div>

            {practiceLineSans.length > 0 && (
              <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-400">
                <span className="font-semibold text-slate-300">Book Target:</span>{" "}
                <span className="font-mono">{practiceLineSans.join(" ")}</span>
              </div>
            )}

            <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 max-h-36 overflow-y-auto font-mono text-xs text-slate-300">
              {practiceMoves.length === 0
                ? "Make your opening move on the board to begin."
                : practiceMoves.map((m, i) => (
                    <span key={i} className="mr-1.5">
                      {i % 2 === 0 ? `${Math.floor(i / 2) + 1}. ` : ""}
                      {m}
                    </span>
                  ))}
            </div>
          </div>
        </div>
      )}
      <WorkspaceSettingsSheet
        open={modeSettingsOpen}
        onClose={() => setModeSettingsOpen(false)}
        title="Opening Learner Settings"
        voiceChannel="opening"
        showEvalToggle
        evalEnabled={evalEnabled}
        onToggleEval={() => setEvalEnabled((v) => !v)}
        showEngineDepth
        engineDepth={targetDepth}
        onChangeEngineDepth={(d) => setTargetDepth(d)}
      />
    </div>
  );
};
