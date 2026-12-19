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

/**
 * The lists this protects.
 *
 * Named one at a time rather than "every array", because the decision is per
 * list and not a property of the shape: a merge is right where losing a row is
 * worse than losing an edit, and that is a judgement about what the rows are.
 *
 *   hr_employees             somebody's pay rate, and the fault that started it
 *   customer_portal_clients  a customer's portal access. No screen can delete
 *                            one, so an absent row is ALWAYS a stale array
 *                            here — no removal list needed.
 *   media_library_items      written by TWO screens, MediaLibraryManager and
 *                            PhotoImporter, so the race is the normal path
 *
 *   hr_payroll               money records with a lifecycle, so they also
 *                            reconcile FORWARD ONLY — see `reconcilePayrollRow`
 *   companies                a company record, and `deleteCompany` is the only
 *                            path that removes one — it reports the id
 *   bp_properties            a property. `PropertyRevenueHub` adds and updates
 *                            and has NO delete path, checked rather than
 *                            assumed, so absence is always a stale array here
 *
 * Audited 2026-12-02 on Eric's "audit the saveDual keys", and finished
 * 2026-12-19 with the last two. They were held back because each needed its own
 * screen taught to report deletions first, and five at once with nobody to test
 * them is how a quiet bug gets five times bigger. The settings objects are not
 * here at all: last-write-wins on those loses a field, not a record.
 */
export const MERGED_LISTS = [
  'hr_employees',
  'customer_portal_clients',
  'media_library_items',
  'hr_payroll',
  'companies',
  'bp_properties',
] as const;

/**
 * HOW FAR A PAYROLL RUN HAS GOT, which may only ever increase.
 *
 * `hr_payroll` holds money records with a lifecycle — draft, approved, paid —
 * and merging by id with "the incoming row wins" is WRONG for them in a way it
 * is right for an employee. Two tabs: one marks a run paid, the other is still
 * showing it as a draft and saves for an unrelated reason. The stale copy
 * wins, and a run that has been paid reads as a draft again.
 *
 * That is the same shape as `ACTIVE_OR_LATER` on job activation: forward only,
 * because a second write must never drag a record backwards. An employee's pay
 * rate has no such order — a change is a change, in either direction — which
 * is why this is a per-list rule and not something the merge does to
 * everything.
 */
export const PAYROLL_STAGES = ['draft', 'approved', 'paid'];

/*
 * Exported since 2026-12-12, when payroll runs became server records with a
 * route that moves their status. The ladder was written here to stop a stale
 * browser dragging a paid run back to draft through a merge; a route that can
 * move a status needs the same ordering, and two copies of "which way is
 * forward" is how a paid run becomes editable again.
 */
export function payrollStage(row: any): number {
  return PAYROLL_STAGES.indexOf(str(row?.status).toLowerCase());
}

/**
 * The row to store when both copies know this payroll run.
 *
 * The incoming row, except that its status cannot go backwards: whichever copy
 * has got further wins the status, and a status nobody recognises never beats
 * one that is known.
 */
export function reconcilePayrollRow(incoming: any, stored: any): any {
  const ahead = payrollStage(stored);
  const behind = payrollStage(incoming);
  if (ahead > behind) {
    return { ...incoming, status: str(stored.status), statusHeldFrom: str(incoming.status) || null };
  }
  return incoming;
}

/** Which lists need a per-row rule beyond "the incoming row wins". */
export function reconcilerFor(key: unknown): ((incoming: any, stored: any) => any) | null {
  const name = String(key ?? '').trim();
  if (name === 'hr_payroll' || name.startsWith('hr_payroll_')) return reconcilePayrollRow;
  return null;
}

/** Is this one of the lists above, under any owner's suffix? */
export function isRosterKey(key: unknown): boolean {
  const name = String(key ?? '').trim();
  return MERGED_LISTS.some((list) => name === list || name.startsWith(`${list}_`));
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
export function mergeRoster(
  stored: unknown,
  incoming: unknown,
  /**
   * Ids the caller has DELETED, which a merge cannot infer.
   *
   * This is the half I missed when the merge first shipped. `deleteEmp` filters
   * a row out of React state and saves the array, so a deleted employee is
   * simply absent — indistinguishable from one the browser never knew about.
   * Keeping both meant deleting an employee silently failed: confirm the
   * dialog, watch the row vanish, reload, and there they are again.
   *
   * Only the client knows which it meant, so the client says. A row named here
   * is dropped; a row merely absent survives.
   */
  removedIds?: unknown,
  /**
   * An optional per-row rule for when both copies know a row.
   *
   * Default is "the incoming row wins", which is right for an employee: a rate
   * change is a change. `hr_payroll` needs more — see `reconcilePayrollRow` —
   * because a paid run must never read as a draft again.
   */
  reconcile?: (incoming: any, stored: any) => any,
): MergeOutcome {
  const storedRows = (Array.isArray(stored) ? stored : []).filter(Boolean);
  const incomingRows = (Array.isArray(incoming) ? incoming : []).filter(Boolean);

  const removed = new Set(
    (Array.isArray(removedIds) ? removedIds : [])
      .map((id) => str(id).toLowerCase())
      .filter(Boolean),
  );

  if (!incomingRows.length) {
    /*
     * An empty array is still not a delete-all — but an explicit removal is
     * honoured even then, which is the case of deleting the last employee on
     * the roster.
     */
    const rows = removed.size
      ? storedRows.filter((row) => !removed.has(str(row?.id).toLowerCase()))
      : storedRows;
    return { rows, kept: rows.length, updated: 0, added: 0 };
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
    const already = storedByKey.get(key);
    if (already) {
      updated += 1;
      /* The per-list rule decides, where there is one. */
      rows.push(reconcile ? reconcile(row, already) : row);
    } else {
      added += 1;
      rows.push(row);
    }
  }

  let kept = 0;
  for (const row of storedRows) {
    const key = rowKeyOf(row);
    if (!key || seen.has(key)) continue;
    /* Deliberately removed, so its absence means what it looks like. */
    if (removed.has(str(row?.id).toLowerCase())) continue;
    rows.push(row);
    kept += 1;
  }

  return { rows, kept, updated, added };
}
