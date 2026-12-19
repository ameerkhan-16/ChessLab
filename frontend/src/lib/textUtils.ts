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
