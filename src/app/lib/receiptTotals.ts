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

/**
 * A DATE THE READER GOT WRONG, ON A ROW THAT IS ALREADY RECORDED.
 *
 * The same rule the server now applies to a fresh reading
 * (`receiptReading.receiptDate`), applied to what is already in the job —
 * because three rows in Michael's job carry 2020-12-08, 2012-08-26 and
 * 2023-12-03 and nothing on the screen says so. A receipt filed six years ago
 * is in no month's costs, and the only person who can tell is the one holding
 * the paper.
 *
 * It is a FLAG, not a correction: the row says what it says, and a person
 * decides.
 */
export function dateLooksMisread(date: unknown, today: string): boolean {
  const text = String(date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const read = Date.parse(`${text}T00:00:00Z`);
  const now = Date.parse(`${String(today).slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(read) || !Number.isFinite(now)) return false;
  const days = (now - read) / 86400000;
  return days < -1 || days > 730;
}

/**
 * The day as somebody reads it, WITHOUT asking a clock what day it is.
 *
 * `new Date('2026-12-08').toLocaleDateString()` is 12/7/2026 anywhere west of
 * Greenwich — the string parses as UTC midnight and renders in local time. The
 * two read-only receipt lists did exactly that, which is why a receipt stored
 * as 2026-12-08 was reported as 12/7. Splitting the string has no timezone in
 * it at all.
 */
export function receiptDay(date: unknown): string {
  const text = String(date || '').slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return text;
  return `${Number(m[2])}/${Number(m[3])}/${m[1]}`;
}
