/**
 * What an action button looks like in this application, defined once.
 *
 * Eric, 2026-11-30: *"WHY DIDNT the buttons in the editor change in the editor
 * like i asked to look like the button in the unified dash"*.
 *
 * WHY THIS IS A MODULE AND NOT A CONSTANT IN THE EDITOR
 *
 * Because that is how it went wrong the first time. The row at the top of
 * `QuoteToContractEditor` was fixed on its own; nineteen buttons in the body of
 * the same file were not; and six more in `QuoteProcessEnhancements`, which
 * renders INSIDE that editor, were not either. Three passes to reach one
 * screen, because the look lived in whichever file somebody happened to open.
 *
 * It lives here now - in lib, not beside one screen - because the pipeline asked
 * for the same thing within the hour: Eric, 2026-11-30, "lets change the
 * pipeline top buttons as well they dont look good". A look that lives beside
 * one screen is a look the next screen will not find.
 *
 * WHERE THE FIGURES COME FROM
 *
 * Eric, 2026-11-30, naming the model: *"can we make them look like the buttons
 * on the unified dash revenue owed to you overdue active job but make them half
 * the size"*. Those are `StatCard` on the unified dashboard — a bordered,
 * gradient-tinted tile with the accent in the border and the fill. So:
 * `rounded-lg border bg-gradient-to-br`, with the tint carried by the border at
 * 30% and a gradient fill from 15% to 5%, and `hover:brightness-125` rather
 * than a coloured glow.
 *
 * The glow is what it replaces: `hover:shadow-[0_0_10px_rgba(...)]` on
 * twenty-five buttons in six accents and two strengths, which nothing else in
 * this application uses and nobody chose on purpose.
 *
 * AND THE COLOUR MEANS SOMETHING, which is the half worth keeping from the
 * dashboard — there, green is money collected and red is overdue, so the
 * colour is the reading rather than the decoration:
 *
 *   quiet     views, copies, opens, refreshes, recalculates
 *   go        adds, sends, saves: the job or the money moving forward
 *   primary   what a screen is mostly there to do
 *   danger    destroys something
 *
 * Blue for "view", cyan for "copy", purple for "generate" and yellow for
 * "recalculate" were none of those things, and with five accents in a row
 * nothing read as emphasis because everything did.
 */

/** One shape. Body size, for buttons with real labels. */
export const ACTION_CARD =
  'inline-flex items-center gap-2 rounded-lg border bg-gradient-to-br px-3 py-1.5 text-sm font-bold transition hover:brightness-125 disabled:opacity-50';

/**
 * The same shape at the size the bigger actions already were.
 *
 * Save, Send, Re-price and Edit are `px-4 py-2`. Shrinking them would be a
 * second change nobody asked for: the complaint was the mismatch, not the
 * dimensions.
 */
export const ACTION_CARD_LG =
  'inline-flex items-center justify-center gap-2 rounded-lg border bg-gradient-to-br px-4 py-2 text-sm font-bold transition hover:brightness-125 disabled:opacity-50';

/** Smaller still, for the chips inside a row that is already dense. */
export const ACTION_CARD_SM =
  'inline-flex items-center gap-1 rounded-lg border bg-gradient-to-br px-3 py-1 text-xs font-bold transition hover:brightness-125 disabled:opacity-50';

const QUIET = 'border-[#2A2A2A] from-[#1A1A1A] to-[#141414] text-gray-300';
const GO = 'border-green-500/30 from-green-600/15 to-green-700/5 text-green-300';
const PRIMARY = 'border-orange-500/30 from-orange-600/15 to-orange-700/5 text-orange-300';
const DANGER = 'border-red-500/30 from-red-600/15 to-red-700/5 text-red-300';

export const ACTION_QUIET = `${ACTION_CARD} ${QUIET}`;
export const ACTION_QUIET_LG = `${ACTION_CARD_LG} ${QUIET}`;
export const ACTION_QUIET_SM = `${ACTION_CARD_SM} ${QUIET}`;

export const ACTION_GO = `${ACTION_CARD} ${GO}`;
export const ACTION_GO_LG = `${ACTION_CARD_LG} ${GO}`;
export const ACTION_GO_SM = `${ACTION_CARD_SM} ${GO}`;

export const ACTION_PRIMARY = `${ACTION_CARD_LG} ${PRIMARY}`;
export const ACTION_PRIMARY_SM = `${ACTION_CARD_SM} ${PRIMARY}`;

export const ACTION_DANGER = `${ACTION_CARD} ${DANGER}`;

/** The icon-only remove, which has no label to sit beside. */
export const ACTION_ICON_DANGER =
  'inline-flex items-center justify-center rounded-lg border border-red-500/30 bg-gradient-to-br from-red-600/15 to-red-700/5 p-1.5 text-red-300 transition hover:brightness-125 disabled:opacity-50';
