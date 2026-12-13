/**
 * WHAT THE PRINTED LINES ADD UP TO, when that is not the total.
 *
 * Eric, 2026-12-12: *"reciept scanned in higher that it really is"*. A reader
 * that misreads 1,860.00 as 18,600.00 is only ever caught by somebody holding
 * the paper, so wherever both printed lines were captured, the screen says
 * what they make. It is a NOTE and never a refusal: plenty of real receipts
 * carry a deposit, a rounding line or a second tax, and a form that argued
 * with the paper would be wrong more often than the reader is.
 *
 * Returns the subtotal plus tax when it disagrees with the total by more than
 * a cent, and null when there is nothing to say.
 *
 * A MISSING LINE IS NOT A ZERO. An unreadable tax line read as 0 would turn
 * every tax-bearing receipt into a warning, which is how a useful note becomes
 * one more thing nobody looks at. Tax printed AS zero is a figure and counts;
 * blank, null and absent do not.
 */
const given = (v: unknown): boolean => v != null && String(v).trim() !== '';

export function printedLinesTotal(subtotal: unknown, tax: unknown, total: unknown): number | null {
  if (!given(subtotal) || !given(tax)) return null;
  const sub = Number(subtotal);
  const t = Number(tax);
  if (!Number.isFinite(sub) || sub <= 0) return null;
  if (!Number.isFinite(t) || t < 0) return null;
  const sum = Math.round((sub + t) * 100) / 100;
  const got = Math.abs(Number(total) || 0);
  return Math.abs(sum - got) > 0.02 ? sum : null;
}
