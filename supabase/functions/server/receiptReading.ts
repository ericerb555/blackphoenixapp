/**
 * WHAT THE READER IS ALLOWED TO HAND BACK, AND WHAT IT MUST NOT.
 *
 * Eric, 2026-12-12: *"can we make sure the scanning of the document gets all
 * the detail it hasnt been getting the invoice numbers of the reciepts"*.
 *
 * The model was reporting them. WE were deleting them.
 *
 * `/job-financials/read-receipt` ran every free-text field through a belt that
 * removed "any run of four or more digits", to be certain a card number could
 * never come back. A receipt number IS a run of four or more digits — 11780,
 * 892720 — so the field arrived empty every time, and the rows already in
 * Michael's job show the wreckage: `-`, `Z6---`, `13`. The same rule ate
 * `2x4x8` out of a lumber line, because `x` was in the character class.
 *
 * So the belt is now shaped like the thing it guards against instead of like
 * everything that resembles it:
 *
 *   a masked PAN   `**** 1234`, `xxxx-xxxx-xxxx-4242`, `411111******1111`
 *   a bare PAN     13 to 19 digits, in one run or in groups
 *
 * Those two forms are what a receipt prints, and neither looks like a receipt
 * number, a SKU, a branch number or a board size. A card number is still never
 * carried — `tests/receiptReaderDetail` holds both halves: the card forms go,
 * the detail stays.
 */

/** Mask characters a receipt uses to hide the middle of a card number. */
const MASK = "[*xX\\u2022\\u00b7#]";

/*
 * A BARE CARD NUMBER, and nothing shorter.
 *
 * 13 to 19 digits is the real range (13 for an old Visa, 19 for some Maestro)
 * and the separators are what a receipt prints between groups. The lower bound
 * is what keeps a six-digit invoice number and a ten-digit phone number out of
 * it. A fourteen-digit order number would go, and that is the right way round
 * for the one field that must never carry a card.
 */
const BARE_PAN = /(?:\d[ -]?){13,19}/g;

/*
 * A MASKED PAN in the forms receipts actually print: a mask run then the last
 * digits, or the first digits then a mask run. TWO OR MORE mask characters are
 * required, so `#4` on a store line, `Store #417` and `2x4x8` on a lumber line
 * all survive.
 *
 * No word boundary anywhere in it: `*` is not a word character, so there is no
 * boundary before `**** 4242` and an anchored pattern matched nothing at all.
 */
const MASKED_PAN = new RegExp(
  `(?:\\d{1,6}[ -]?)?(?:${MASK}{2,}[ -]?){1,6}\\d{2,6}(?!\\d)`
  + `|\\d{2,6}[ -]?(?:${MASK}{2,}[ -]?){1,6}`,
  "g",
);

/** Nothing but punctuation left is not an invoice number — it is litter. */
const litter = (v: string): boolean => !/[0-9a-z]/i.test(v);

/**
 * A free-text field from the model, with card numbers taken out and the rest
 * left exactly as printed.
 */
export function redactCardNumbers(value: string | null | undefined): string | null {
  if (value == null) return null;
  const cleaned = String(value)
    .replace(MASKED_PAN, " ")
    .replace(BARE_PAN, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    /* A field left as `-` or `Z6---` by a redaction is worse than an empty
       one: it reads as a receipt number somebody typed. */
    .replace(/^[\s\-–—_.,:;/\\]+|[\s\-–—_.,:;/\\]+$/g, "")
    .trim();
  return cleaned === "" || litter(cleaned) ? null : cleaned;
}

/**
 * THE DATE, AND THE YEAR THE MODEL KEEPS INVENTING.
 *
 * Three rows in the live job carry 2020-12-08, 2012-08-26 and 2023-12-03 — all
 * read off receipts bought that same week. A till roll prints the year small;
 * the day and month come back right and the year is the part that goes wrong,
 * and a $45,493 lumber order filed under 2020 is in no month's costs at all.
 *
 * A date in the future, or one older than two years, is therefore not accepted
 * as read. It is REPORTED instead, so the screen can say it ignored one rather
 * than quietly keeping today's date with no explanation.
 *
 * Two years, and not two months, because a real receipt does turn up late — a
 * supplier statement being reconciled, a box of tickets from a finished job.
 * The year 2020 on a receipt bought last week is a misreading; last March is
 * a receipt.
 */
export function receiptDate(
  raw: unknown,
  today: string,
): { date: string | null; ignored: string | null } {
  const text = String(raw || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return { date: null, ignored: null };
  const read = Date.parse(`${text}T00:00:00Z`);
  const now = Date.parse(`${String(today).slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(read) || !Number.isFinite(now)) return { date: null, ignored: null };
  const days = (now - read) / 86400000;
  /* Tomorrow is allowed: a till a few hours ahead of this clock is a timezone,
     not a misreading. */
  if (days < -1) return { date: null, ignored: text };
  if (days > 730) return { date: null, ignored: text };
  return { date: text, ignored: null };
}
