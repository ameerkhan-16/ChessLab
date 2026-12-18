import { Chess } from "chess.js";
import { MoveRecord, VariationNode } from "../types/chess";

export const STANDARD_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

export function createInitialTree(initialFen: string, moves: MoveRecord[]): VariationNode {
  const root: VariationNode = {
    id: "root",
    ply: 0,
    move_number: 0,
    color: "black",
    san: "Start",
    uci: "",
    fen: initialFen || STANDARD_FEN,
    source: "mainline",
    children: [],
  };

  let current = root;
  for (const m of moves) {
    const child: VariationNode = {
      id: `main-${m.ply}`,
      ply: m.ply,
      move_number: m.move_number,
      color: m.color,
      san: m.san,
      uci: m.uci,
      fen: m.fen_after,
      comment: m.comment || undefined,
      source: "mainline",
      children: [],
    };
    current.children.push(child);
    current = child;
  }
  return root;
}

export function cloneTree(node: VariationNode): VariationNode {
  return {
    ...node,
    children: node.children.map(cloneTree),
  };
}

export function findNodeById(node: VariationNode, id: string): VariationNode | null {
  if (node.id === id) return node;
  for (const child of node.children) {
    const found = findNodeById(child, id);
    if (found) return found;
  }
  return null;
}

export function findParentById(
  node: VariationNode,
  targetId: string,
  parent: VariationNode | null = null
): VariationNode | null {
  if (node.id === targetId) return parent;
  for (const child of node.children) {
    const found = findParentById(child, targetId, node);
    if (found) return found;
  }
  return null;
}

export function findPathToNode(node: VariationNode, targetId: string): VariationNode[] {
  if (node.id === targetId) return [node];
  for (const child of node.children) {
    const sub = findPathToNode(child, targetId);
    if (sub.length > 0) return [node, ...sub];
  }
  return [];
}

export function findMainlineNodeAtPly(root: VariationNode, ply: number): VariationNode {
  let curr = root;
  while (curr.ply < ply && curr.children.length > 0) {
    curr = curr.children[0];
  }
  return curr;
}

export function insertMoveIntoTree(
  root: VariationNode,
  parentId: string,
  moveSpec: {
    uci: string;
    san: string;
    fenAfter: string;
    source?: "mainline" | "custom" | "engine";
    eval_cp?: number | null;
    mate?: number | null;
  }
): { tree: VariationNode; insertedNodeId: string } {
  const cloned = cloneTree(root);
  const parent = findNodeById(cloned, parentId);
  if (!parent) {
    return { tree: cloned, insertedNodeId: parentId };
  }

  const existing = parent.children.find((c) => c.uci === moveSpec.uci);
  if (existing) {
    if (moveSpec.eval_cp !== undefined) existing.eval_cp = moveSpec.eval_cp;
    if (moveSpec.mate !== undefined) existing.mate = moveSpec.mate;
    return { tree: cloned, insertedNodeId: existing.id };
  }

  const nextPly = parent.ply + 1;
  const color: "white" | "black" = nextPly % 2 === 1 ? "white" : "black";
  const newId = `var-${nextPly}-${moveSpec.uci}-${Math.random().toString(36).slice(2, 7)}`;
  const newNode: VariationNode = {
    id: newId,
    ply: nextPly,
    move_number: Math.ceil(nextPly / 2),
    color,
    san: moveSpec.san,
    uci: moveSpec.uci,
    fen: moveSpec.fenAfter,
    source: moveSpec.source || "custom",
    eval_cp: moveSpec.eval_cp ?? null,
    mate: moveSpec.mate ?? null,
    children: [],
  };
  parent.children.push(newNode);
  return { tree: cloned, insertedNodeId: newId };
}

export function insertEngineLineIntoTree(
  root: VariationNode,
  parentId: string,
  fen: string,
  pvUci: string[],
  evalCp: number | null,
  mate: number | null
): { tree: VariationNode; firstChildId: string } {
  let updated = cloneTree(root);
  let currParentId = parentId;
  let firstId = parentId;
  const chess = new Chess(fen);

  for (let i = 0; i < Math.min(pvUci.length, 6); i++) {
    const uci = pvUci[i];
    const from = uci.slice(0, 2);
    const to = uci.slice(2, 4);
    const promotion = uci.length > 4 ? uci[4] : undefined;
    try {
      const move = chess.move({ from, to, promotion });
      if (!move) break;
      const res = insertMoveIntoTree(updated, currParentId, {
        uci,
        san: move.san,
        fenAfter: chess.fen(),
        source: "engine",
        eval_cp: i === 0 ? evalCp : null,
        mate: i === 0 ? mate : null,
      });
      updated = res.tree;
      if (i === 0) firstId = res.insertedNodeId;
      currParentId = res.insertedNodeId;
    } catch {
      break;
    }
  }
  return { tree: updated, firstChildId: firstId };
}

export function annotateNodeInTree(
  root: VariationNode,
  nodeId: string,
  patch: { comment?: string; nag?: string; eval_cp?: number | null; mate?: number | null }
): VariationNode {
  const cloned = cloneTree(root);
  const target = findNodeById(cloned, nodeId);
  if (target) {
    if (patch.comment !== undefined) target.comment = patch.comment;
    if (patch.nag !== undefined) target.nag = patch.nag;
    if (patch.eval_cp !== undefined) target.eval_cp = patch.eval_cp;
    if (patch.mate !== undefined) target.mate = patch.mate;
  }
  return cloned;
}

export function deleteVariationBranch(root: VariationNode, nodeId: string): VariationNode {
  const cloned = cloneTree(root);
  if (nodeId === "root") return cloned;
  const parent = findParentById(cloned, nodeId);
  if (!parent) return cloned;
  const target = parent.children.find((c) => c.id === nodeId);
  // Preserve original game mainline nodes
  if (target && target.source === "mainline") return cloned;
  parent.children = parent.children.filter((c) => c.id !== nodeId);
  return cloned;
}

export function describeLine(node: VariationNode, maxMoves = 8): string[] {
  const sans: string[] = [];
  let curr: VariationNode | undefined = node;
  while (curr && sans.length < maxMoves) {
    const prefix = curr.color === "white" ? `${curr.move_number}. ` : sans.length === 0 ? `${curr.move_number}... ` : "";
    sans.push(`${prefix}${curr.san}`);
    curr = curr.children[0];
  }
  return sans;
}
