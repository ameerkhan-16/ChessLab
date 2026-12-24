/**
 * Chess-aware sentence splitter and shortener for coach bubbles, sidebars,
 * and opening/game review explanations.
 */

const ABBREVIATIONS = new Set([
  "e.g.",
  "i.e.",
  "vs.",
  "etc.",
  "no.",
  "cf.",
  "approx.",
  "fig.",
  "dr.",
  "mr.",
  "mrs.",
  "ms.",
  "prof.",
  "st.",
]);

const MOVE_NUMBER_RE = /^\d+\.{1,3}$/;
const SAN_CASTLE_RE = /^(?:O-O(?:-O)?|0-0(?:-0)?)[+#]?$/;
const SAN_PIECE_RE = /^[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?$/;
const SAN_PAWN_RE = /^(?:[a-h]x)?[a-h][1-8](?:=[QRBN])?[+#]?$/;

export function isMoveNumberToken(token: string): boolean {
  const clean = token.replace(/^[("'[]+|[)"'\],;:!?]+$/g, "");
  return MOVE_NUMBER_RE.test(clean);
}

export function isSanMoveToken(token: string): boolean {
  const clean = token.replace(/^[("'[]+|[)"'\],;:!?.]+$/g, "");
  if (!clean) return false;
  if (SAN_CASTLE_RE.test(clean)) return true;
  if (SAN_PIECE_RE.test(clean)) return true;
  if (SAN_PAWN_RE.test(clean)) return true;
  return false;
}

function isAbbreviationToken(token: string): boolean {
  const clean = token.replace(/^[("'[]+|[)"'\],;:]+$/g, "").toLowerCase();
  return ABBREVIATIONS.has(clean);
}

/**
 * Split coach/explanation text into real sentences without ever splitting
 * on chess move numbers (1., 12., 3..., 2...Nc6), abbreviations (e.g., i.e., vs., etc., No.),
 * or before SAN moves.
 */
export function splitCoachSentences(text: string): string[] {
  const clean = (text || "").replace(/\s+/g, " ").trim();
  if (!clean) return [];

  const tokens = clean.split(" ");
  const sentences: string[] = [];
  let current: string[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    current.push(tok);

    const isLast = i === tokens.length - 1;
    if (isLast) break;

    // Must end with sentence-ending punctuation (optionally followed by quote/paren)
    if (!/[.!?]["')\]]*$/.test(tok)) {
      continue;
    }

    // Never split after a move number ("1.", "12.", "3...") or abbreviation ("e.g.", "No.")
    if (isMoveNumberToken(tok) || isAbbreviationToken(tok)) {
      continue;
    }

    const nextTok = tokens[i + 1];
    // Never split before a chess move in SAN or a move number (e.g. "2.", "2...Nc6")
    const strippedNext = nextTok.replace(/^[("'[]+/, "");
    if (/^\d+\.{1,3}/.test(strippedNext) || isSanMoveToken(nextTok)) {
      continue;
    }

    // Only split when the next token starts a new sentence (uppercase letter)
    if (!/^[A-Z]/.test(strippedNext)) {
      continue;
    }

    sentences.push(current.join(" "));
    current = [];
  }

  if (current.length > 0) {
    sentences.push(current.join(" "));
  }

  return sentences;
}

/**
 * Shorten coach text to at most `maxSentences` complete sentences,
 * never cutting mid-sentence or adding "..." in the middle of a move.
 */
export function shortenCoachText(text: string, maxSentences = 2): string {
  const clean = (text || "").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const sentences = splitCoachSentences(clean);
  if (sentences.length <= maxSentences) return clean;
  return sentences.slice(0, Math.max(1, maxSentences)).join(" ");
}
