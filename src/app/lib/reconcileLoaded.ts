/**
 * THE SERVER COPY AND THE BROWSER COPY, WHEN BOTH EXIST.
 *
 * Split out of `database.ts` so that it can be tested: that file opens a
 * Supabase client at import time, and the rule deciding whether somebody's
 * pay rate survives a page load should not be untestable because of it.
 */
import { rowKeyOf } from '../../../supabase/functions/server/rosterMerge.ts';

/**
 * WHAT THE BROWSER HAS, read and parsed, or `null`.
 *
 * Lifted out of `loadDual`'s fallback so that the server path can see the
 * local copy too — which is the whole of what `reconcileLoaded` needs.
 * Corrupt or sentinel values are cleared, exactly as the fallback always did.
 */
export function readLocalValue(key: string): any | null {
  try {
    const stored = localStorage.getItem(key);
    if (!stored) return null;
    if (stored === 'undefined' || stored === 'null' || stored.trim() === '') {
      console.warn(`⚠️ Invalid localStorage value for ${key}: "${stored}" - clearing`);
      localStorage.removeItem(key);
      return null;
    }
    return JSON.parse(stored);
  } catch (error) {
    console.error(`❌ Failed to read localStorage data for ${key}:`, error);
    try { localStorage.removeItem(key); } catch {}
    return null;
  }
}

/**
 * THE SERVER COPY AND THE BROWSER COPY, RECONCILED RATHER THAN REPLACED.
 *
 * Eric chose this on 2026-12-12, when the read above was fixed. It matters
 * because of what the fix changes: thirteen keys go from browser-first to
 * server-first in one step, on live records. Production holds three employees
 * under `hr_employees_<eric>`; if his browser holds five, "the server wins"
 * would drop two from the screen and then overwrite them in localStorage,
 * pay rates and all.
 *
 * So:
 *
 *   an ARRAY   union, by the same identity `mergeRoster` uses on the write
 *              side — id, then email, then name. A row both sides know takes
 *              the SERVER's copy; a row only the browser knows survives. The
 *              caller writes the union back, so the server becomes complete
 *              rather than merely winning.
 *
 *   anything   the server's value. These are settings blobs, and a
 *   else       half-merged settings object is worse than either copy of it.
 *
 * THE COST, said plainly: a row somebody DELETED in a browser, while the
 * server still holds it, comes back. That is the same trade `mergeRoster`
 * already documents going the other way, and it is bounded — it can only
 * happen on the first read after this ships, because from then on the two
 * copies agree. A resurrected row is visible and can be deleted again; a
 * silently dropped employee and their pay rate is neither.
 */
export function reconcileLoaded(
  server: any,
  local: any,
): { value: any; changed: boolean } {
  if (server === null || server === undefined) return { value: local, changed: false };
  if (local === null || local === undefined) return { value: server, changed: false };
  if (!Array.isArray(server) || !Array.isArray(local)) return { value: server, changed: false };

  const seen = new Set<string>();
  for (const row of server) {
    const id = rowKeyOf(row);
    if (id) seen.add(id);
  }
  /* A row with no id, email or name cannot be matched by identity, so it is
     matched by being the same row. Without this an unkeyed row is appended on
     every single load, and the list grows for ever. */
  const serverBodies = new Set(server.map((row) => JSON.stringify(row)));

  const extra = local.filter((row) => {
    const id = rowKeyOf(row);
    return id ? !seen.has(id) : !serverBodies.has(JSON.stringify(row));
  });

  if (extra.length === 0) return { value: server, changed: false };
  console.log(`🔀 ${extra.length} row${extra.length === 1 ? '' : 's'} kept from this browser and pushed up`);
  return { value: [...server, ...extra], changed: true };
}
