/**
 * A stale browser must not delete somebody off the payroll.
 *
 * WHAT HAPPENED, 2026-12-02. Eric: "add him to the roster 1099" / "put him at
 * 30 an hour" / "bill out 65". Codey Parsons was appended to the roster as
 * `w9`, $30/hr pay, $65/hr billed. Read back a minute later the roster held a
 * different Codey — `w2`, $0, $0, started that day — which is the shape
 * `HREmployeeHub.tsx:245` produces from its own defaults. The page had rebuilt
 * its array and saved the lot over the top.
 *
 * `HREmployeeHub` holds the roster in React state and saves it like this:
 *
 *     useEffect(() => { saveDual('hr_employees', employees); }, [employees]);
 *
 * Every change posts THE WHOLE ARRAY to `/kv/set`, last write wins. So:
 *
 *   - a pay rate set anywhere other than that screen is reverted by somebody
 *     merely having the screen open;
 *   - two people editing the roster lose one edit entirely, silently, with no
 *     conflict and no message;
 *   - a browser whose copy predates a new hire DELETES that person.
 *
 * WHY MERGE HERE AND NOT RESTRUCTURE THE SCREEN
 *
 * The honest fix is per-person writes, and that means restructuring a live
 * screen's whole data flow — on live employee records, for a hazard that can
 * be removed where the write lands. Merging on the server turns the worst
 * failure ("your save deleted a colleague") into the tolerable one ("two
 * people edited the same row and the later one won"), with no change to the
 * screen at all.
 *
 * The per-person route is still the right end state and is written down in
 * `tasks/found-not-fixed.md`.
 *
 * Pure. The route does the reading and the writing.
 */

/** Keys this applies to: `hr_employees_<owner uuid>`, and nothing else. */
export function isRosterKey(key: unknown): boolean {
  return /^hr_employees(_|$)/.test(String(key ?? '').trim());
}

const str = (v: unknown): string => String(v ?? '').trim();

/**
 * How one row is recognised across two copies of the array.
 *
 * The id, which `HREmployeeHub` sets on every row it creates. Falling back to
 * the email and then the full name because a row typed in by hand before ids
 * were consistent still has to be matchable — Eric's own row carries
 * `firstName: 'ericerb555'`, an empty email and an id, and Codey's carries all
 * three.
 */
export function rowKeyOf(row: any): string {
  const id = str(row?.id);
  if (id) return `id:${id.toLowerCase()}`;
  const email = str(row?.email).toLowerCase();
  if (email) return `email:${email}`;
  const name = `${str(row?.firstName)} ${str(row?.lastName)}`.trim().toLowerCase();
  return name ? `name:${name}` : '';
}

export interface MergeOutcome {
  rows: any[];
  /** Rows the incoming array had never heard of, and which survive because of this. */
  kept: number;
  /** Rows the incoming array updated. */
  updated: number;
  /** Rows the incoming array added. */
  added: number;
}

/**
 * The array to store, given what is already there and what a browser just sent.
 *
 * THE INCOMING ROW WINS where both copies know a person: that is somebody
 * pressing save on an edit, and refusing it would make the screen feel broken.
 *
 * A ROW ONLY THE STORED COPY KNOWS IS KEPT. That is the whole point. A browser
 * that loaded before Codey existed sends an array without him, and before this
 * that array was simply written — deleting him, his pay rate and his bill rate
 * with no trace.
 *
 * ORDER FOLLOWS THE INCOMING ARRAY, with survivors appended. Somebody who has
 * just dragged or sorted the list should see their order; a row they could not
 * have known about has no place in it, so it goes on the end.
 *
 * AN EMPTY INCOMING ARRAY IS NOT A DELETE-ALL. React state initialises to `[]`
 * and that effect fires on mount, so the first save from a screen whose load
 * failed would otherwise wipe the roster. Clearing a roster deliberately is
 * not something this screen does, and if it ever needs to it should say so
 * explicitly rather than arrive as an empty array.
 */
export function mergeRoster(stored: unknown, incoming: unknown): MergeOutcome {
  const storedRows = (Array.isArray(stored) ? stored : []).filter(Boolean);
  const incomingRows = (Array.isArray(incoming) ? incoming : []).filter(Boolean);

  if (!incomingRows.length) {
    return { rows: storedRows, kept: storedRows.length, updated: 0, added: 0 };
  }

  const storedByKey = new Map<string, any>();
  for (const row of storedRows) {
    const key = rowKeyOf(row);
    if (key) storedByKey.set(key, row);
  }

  const seen = new Set<string>();
  const rows: any[] = [];
  let updated = 0;
  let added = 0;

  for (const row of incomingRows) {
    const key = rowKeyOf(row);
    /*
     * A row with nothing to match on is taken at face value. It cannot be
     * reconciled, and dropping it would lose whatever somebody just typed.
     */
    if (!key) { rows.push(row); added += 1; continue; }
    seen.add(key);
    if (storedByKey.has(key)) updated += 1; else added += 1;
    rows.push(row);
  }

  let kept = 0;
  for (const row of storedRows) {
    const key = rowKeyOf(row);
    if (!key || seen.has(key)) continue;
    rows.push(row);
    kept += 1;
  }

  return { rows, kept, updated, added };
}
