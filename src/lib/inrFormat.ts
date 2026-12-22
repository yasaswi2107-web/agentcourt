/**
 * Shared Indian-style number formatter (e.g. 5000 -> "5,000").
 * Cached once: per-call Number#toLocaleString builds a new formatter and is
 * ~25x slower on some Node/ICU builds (measured on Node 26, Windows).
 * Output is byte-identical to amount.toLocaleString('en-IN').
 */
const INR_NUMBER_FORMAT = new Intl.NumberFormat('en-IN');

export function formatInrNumber(amount: number): string {
  return INR_NUMBER_FORMAT.format(amount);
}
