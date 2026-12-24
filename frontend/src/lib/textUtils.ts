/**
 * Text normalization, local date formatting, and ETA formatting helpers.
 */

/**
 * Strip Unicode combining diacritics and lowercase for accent-insensitive search.
 * Example: "Réti Opening" -> "reti opening", "Grünfeld Defense" -> "grunfeld defense".
 */
export function normalizeSearchText(input: string | null | undefined): string {
  if (!input) return "";
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/**
 * Return the user's current local device date formatted as YYYY-MM-DD.
 */
export function getLocalDateString(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

export function formatFriendlyDate(dateStr: string | null | undefined): string {
  const raw = (dateStr || "").trim();
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    return raw || formatFriendlyDate(getLocalDateString());
  }
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const dt = new Date(y, m - 1, d);
  if (Number.isNaN(dt.getTime())) return raw;
  return `${WEEKDAY_NAMES[dt.getDay()]}, ${d} ${MONTH_NAMES[dt.getMonth()]} ${y}`;
}

export function getDailyPuzzleDateLabel(
  puzzleDate: string | null | undefined,
  todayStr: string = getLocalDateString()
): string {
  const raw = (puzzleDate || "").trim();
  if (!raw || raw === todayStr) return "Today";
  return formatFriendlyDate(raw);
}

/**
 * Format an estimated remaining duration in milliseconds as a concise string (e.g. "~18s left").
 */
export function formatEtaLabel(remainingMs: number | null | undefined): string {
  if (remainingMs === null || remainingMs === undefined || !Number.isFinite(remainingMs) || remainingMs <= 0) {
    return "";
  }
  const totalSec = Math.max(1, Math.round(remainingMs / 1000));
  if (totalSec < 60) return `~${totalSec}s left`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins < 60) return secs > 0 ? `~${mins}m ${secs}s left` : `~${mins}m left`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `~${hrs}h ${remMins}m left` : `~${hrs}h left`;
}

const PIECE_LABELS: Record<string, string> = {
  p: "Pawn",
  n: "Knight",
  b: "Bishop",
  r: "Rook",
  q: "Queen",
  k: "King",
};

/**
 * Build a spoiler-free, piece-only hint nudge using only the origin square and piece type.
 * Never reveals the destination square or SAN.
 * Example: "Look at your Knight on f3"
 */
export function buildPieceOnlyHint(
  fen: string,
  fromSquare: string
): string {
  const sq = (fromSquare || "").slice(0, 2).toLowerCase();
  if (!sq || sq.length !== 2) return "Look closely at your active pieces.";
  const fileIdx = "abcdefgh".indexOf(sq[0]);
  const rankNum = Number(sq[1]);
  if (fileIdx < 0 || !Number.isInteger(rankNum) || rankNum < 1 || rankNum > 8) {
    return `Look closely at the square ${sq}.`;
  }
  const boardPart = (fen || "").split(" ")[0] || "";
  const ranks = boardPart.split("/");
  const rowStr = ranks[8 - rankNum] || "";
  let col = 0;
  let pieceChar = "";
  for (const ch of rowStr) {
    if (/\d/.test(ch)) {
      col += Number(ch);
    } else {
      if (col === fileIdx) {
        pieceChar = ch;
        break;
      }
      col += 1;
    }
  }
  const label = PIECE_LABELS[pieceChar.toLowerCase()];
  if (!label) return `Take a closer look at the piece on ${sq}.`;
  return `Look at your ${label} on ${sq}`;
}

export function calcPuzzleStars(opts: { usedHint: boolean; usedShowMove: boolean }): 1 | 2 | 3 {
  if (opts.usedShowMove) return 1;
  if (opts.usedHint) return 2;
  return 3;
}

export function calcBotVictoryStars(opts: {
  usedTakeback: boolean;
  usedHint: boolean;
  usedShowMove: boolean;
  usedEvalBar: boolean;
}): 1 | 2 | 3 {
  if (opts.usedShowMove) return 1;
  if (opts.usedTakeback || opts.usedHint || opts.usedEvalBar) return 2;
  return 3;
}

export function formatStarsText(stars: number): string {
  const clamped = Math.max(0, Math.min(3, Math.round(stars)));
  return `${"★".repeat(clamped)}${"☆".repeat(3 - clamped)}`;
}
