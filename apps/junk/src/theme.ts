/** Black Phoenix Builds: black and orange. The same two the website ships. */
export const theme = {
  bg: '#0a0a0a',
  card: '#161616',
  line: '#2a2a2a',
  text: '#f5f5f5',
  dim: '#a1a1a1',
  orange: '#ea580c',
  orangeDim: '#7c2d12',
  warn: '#fbbf24',
  bad: '#ef4444',
} as const;

/**
 * THE SERVER'S FIGURES ARE WHOLE DOLLARS, NOT CENTS.
 *
 * `trashTakeoff.ts` works in dollars throughout — `cost: Band<number>` and
 * `TakeoffLine.cost` are dollar figures — and the website renders them with
 * exactly this, `$${Math.round(n).toLocaleString()}` (TrashEstimatePanel.tsx).
 * So this app must NOT divide by a hundred, and there is deliberately no
 * cents helper here to reach for by mistake: getting it wrong in either
 * direction is a hundredfold error on a price somebody is reading off a phone
 * in a driveway.
 */
export const dollars = (amount: number): string =>
  `$${Math.round(amount).toLocaleString('en-US')}`;

/** One decimal place, for cubic yards and hours. */
export const amount = (n: number): string =>
  (Math.round(n * 10) / 10).toLocaleString('en-US');
