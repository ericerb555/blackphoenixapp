/**
 * A WEEK OF HOURS SOMEBODY CAN FILL IN, AND SPLIT ACROSS JOBS.
 *
 * Eric, 2026-12-09: *"can we make it easier and show the week calander and
 * then allow them to enter how many hours and then if they need to split time
 * on muliple job on a single day that can do that to"*.
 *
 * WHY SEVEN ROWS AND NOT SEVEN COLUMNS
 *
 * This is used on an iPhone, in a truck, at the end of a day. Seven columns of
 * input boxes is a spreadsheet, and a spreadsheet on a phone is pinch, scroll,
 * mistype. So the week is seven rows, each one a day with its hours on it, and
 * only the day being filled in opens up. The two read-only week grids in this
 * app (`MasterScheduling`, `CalendarScheduleView`) are columns because they are
 * for a desk and they only display.
 *
 * NO SECOND SOURCE OF TRUTH
 *
 * It renders the entries the Timesheet tab has already loaded and writes
 * through the two routes that already existed — `/entries/manual` for a day
 * and `/entries/:id/allocations` for the split — so what this screen shows is
 * what payroll will read. The shift list below it still holds the punch times,
 * the review state and the payroll state; this is the week, not a replacement
 * for the record.
 *
 * MONDAY
 *
 * The week starts Monday, which is what this portal's own weekly-hours chart
 * and overtime line already use. The arithmetic is in `lib/weekDays` with the
 * argument for it — it is wrong in two other files in this app, and the Sunday
 * case is the one that bites, so it is tested on its own rather than through
 * this component.
 */
import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Clock, Plus, AlertTriangle, Check } from 'lucide-react';
import { toast } from 'sonner';
import { localDay, mondayOf, weekDays, shiftWeek } from '../../lib/weekDays';

interface WorkOrder { id: string | number; title?: string; customer?: string }

interface Props {
  /** Completed shifts, as `/time-tracking/entries` returns them. */
  entries: any[];
  /** The jobs this person may bill to — anything else the server refuses. */
  workOrders: WorkOrder[];
  employeeId: string;
  /** `${API_BASE_URL}/make-server-3eae23a6/time-tracking`, passed in so there
      is one definition of it on this screen rather than two. */
  api: string;
  headers: () => Record<string, string>;
  /** Reload the tab's data after a write; the grid holds no copy of its own. */
  onChanged: () => void | Promise<void>;
  loading?: boolean;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const hoursOf = (e: any) => Number(e?.totalHours) || 0;
const allocatedOf = (e: any) =>
  round2((Array.isArray(e?.allocations) ? e.allocations : [])
    .reduce((s: number, a: any) => s + (Number(a?.hours) || 0), 0));

/**
 * An entry typed as a number of hours rather than clocked.
 *
 * Exported because the shift list and the correction editor have to ask the
 * same question — a day with no finish time must not read as "still on the
 * clock", and it must be corrected with an hours box rather than two time
 * boxes. The flag is the record; the `punchOut` fallback below is only for a
 * completed shift that somehow has no finish time at all.
 */
export const isHoursOnly = (e: any) => Boolean(e?.hoursOnly) || (!e?.punchOut && e?.status === 'completed');

/** Anything payroll has taken is frozen, and the server refuses to move it. */
const isFrozen = (e: any) => Boolean(e?.approved);

const FIELD = 'min-h-11 w-full rounded-lg border border-gray-700 bg-[#111] px-3 text-sm text-white';
const LABEL = 'block text-xs font-semibold uppercase tracking-wide text-gray-500';

type Row = { workOrderId: string; hours: string };

export default function WeekTimesheet({
  entries, workOrders, employeeId, api, headers, onChanged, loading,
}: Props) {
  const [weekStart, setWeekStart] = useState<Date>(() => mondayOf(new Date()));
  /** The day whose panel is open, and what is being written into it. */
  const [openDay, setOpenDay] = useState<string | null>(null);
  /** `null` while adding a day; an entry id while correcting one. */
  const [editing, setEditing] = useState<string | null>(null);
  const [dayHours, setDayHours] = useState('');
  const [rows, setRows] = useState<Row[]>([{ workOrderId: '', hours: '' }]);
  const [saving, setSaving] = useState(false);

  const days = useMemo(() => weekDays(weekStart), [weekStart]);

  /** Shifts by local day, so a day's row is one lookup. */
  const byDay = useMemo(() => {
    const map = new Map<string, any[]>();
    for (const e of entries) {
      if (!e?.punchIn) continue;
      const d = new Date(e.punchIn);
      if (Number.isNaN(d.getTime())) continue;
      const key = localDay(d);
      const list = map.get(key);
      if (list) list.push(e);
      else map.set(key, [e]);
    }
    return map;
  }, [entries]);

  const weekTotal = useMemo(
    () => round2(days.reduce((n, d) => n + (byDay.get(d.key) || []).reduce((m, e) => m + hoursOf(e), 0), 0)),
    [days, byDay],
  );
  const unassignedThisWeek = useMemo(
    () => round2(days.reduce((n, d) => n + (byDay.get(d.key) || [])
      .reduce((m, e) => m + Math.max(0, hoursOf(e) - allocatedOf(e)), 0), 0)),
    [days, byDay],
  );
  /* Over forty in a week is overtime. Arithmetic, not a guess — the same line
     the portal's hours chart draws. */
  const overtime = round2(Math.max(0, weekTotal - 40));

  const thisWeek = localDay(mondayOf(new Date())) === localDay(weekStart);
  const todayKey = localDay(new Date());

  const openFor = (key: string, entry: any | null) => {
    setOpenDay(key);
    setEditing(entry ? String(entry.id) : null);
    setDayHours(entry ? String(hoursOf(entry) || '') : '');
    const existing = entry && Array.isArray(entry.allocations) && entry.allocations.length
      ? entry.allocations.map((a: any) => ({ workOrderId: String(a.workOrderId || ''), hours: String(a.hours ?? '') }))
      : [{ workOrderId: '', hours: '' }];
    setRows(existing);
  };

  const close = () => { setOpenDay(null); setEditing(null); setRows([{ workOrderId: '', hours: '' }]); setDayHours(''); };

  const total = round2(Number(dayHours) || 0);
  const splitTotal = round2(rows.reduce((n, r) => n + (Number(r.hours) || 0), 0));
  const filledRows = rows.filter((r) => r.workOrderId && Number(r.hours) > 0);
  /* A day may be saved with its hours not yet split — the gap is shown and
     payroll is the gate. What is refused is a split adding to MORE than the
     day, because billing hours nobody worked is never half-finished. */
  const overSplit = splitTotal - total > 0.01;
  const canSave = total > 0 && !overSplit && !saving;

  /** One row shortcut: typing the day's hours fills a single job line. */
  const useWholeDay = (i: number) => {
    setRows((cur) => cur.map((r, j) => (j === i ? { ...r, hours: String(total || '') } : r)));
  };

  const save = async () => {
    if (!canSave || !openDay) return;
    setSaving(true);
    try {
      const allocations = filledRows.map((r) => ({ workOrderId: r.workOrderId, hours: Number(r.hours) }));

      if (editing) {
        /*
         * An existing day. The hours move first and the split second, because
         * the server checks the split against the day's total — doing it the
         * other way round would be refused for not adding up to a number that
         * is about to change.
         */
        const entry = entries.find((e: any) => String(e.id) === editing);
        if (isHoursOnly(entry) && total !== hoursOf(entry)) {
          const res = await fetch(`${api}/entries/${encodeURIComponent(editing)}/times`, {
            method: 'POST', headers: headers(),
            body: JSON.stringify({ date: openDay, hours: total, reason: 'Corrected on the week timesheet' }),
          });
          const j = await res.json().catch(() => ({}));
          if (!res.ok || !j?.success) throw new Error(j?.error || 'Could not change those hours.');
        }
        const res = await fetch(`${api}/entries/${encodeURIComponent(editing)}/allocations`, {
          method: 'PATCH', headers: headers(),
          body: JSON.stringify({ allocations }),
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok || !j?.success) throw new Error(j?.error || 'Could not save that split.');
        toast.success('Day updated.');
      } else {
        /* A new day: the hours and the split in ONE write, so a split day
           cannot end up half-created. */
        const res = await fetch(`${api}/entries/manual`, {
          method: 'POST', headers: headers(),
          body: JSON.stringify({
            employeeId,
            date: openDay,
            hours: total,
            ...(allocations.length ? { allocations } : {}),
            note: 'Entered on the week timesheet',
          }),
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok || !j?.success) throw new Error(j?.error || 'Could not add those hours.');
        toast.success(`${total}h added — payroll has it to approve.`);
      }
      close();
      await onChanged();
    } catch (e: any) {
      toast.error(e?.message || 'Could not save that day.');
    } finally {
      setSaving(false);
    }
  };

  const jobName = (id: string) => {
    const w = workOrders.find((x) => String(x.id) === String(id));
    return w?.title || id;
  };

  const weekLabel = (() => {
    const end = new Date(weekStart);
    end.setDate(end.getDate() + 6);
    const sameMonth = end.getMonth() === weekStart.getMonth();
    const left = weekStart.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    const right = end.toLocaleDateString(undefined, sameMonth ? { day: 'numeric' } : { month: 'short', day: 'numeric' });
    return `${left} – ${right}`;
  })();

  return (
    <div className="rounded-xl border border-gray-800 bg-[#1a1a1a] p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-lg font-bold text-white">Your week</h3>
          <p className="mt-1 text-sm text-gray-400">
            Put the hours on the day you worked them, and split a day between jobs if it went to more than one.
          </p>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => { close(); setWeekStart((w) => shiftWeek(w, -1)); }}
            aria-label="The week before"
            className="flex h-11 w-11 items-center justify-center rounded-lg border border-gray-700 text-gray-300 transition hover:text-white"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="min-w-[7.5rem] text-center text-sm font-semibold text-white">
            {thisWeek ? 'This week' : weekLabel}
          </span>
          <button
            type="button"
            onClick={() => { close(); setWeekStart((w) => shiftWeek(w, 1)); }}
            disabled={thisWeek}
            aria-label="The week after"
            className="flex h-11 w-11 items-center justify-center rounded-lg border border-gray-700 text-gray-300 transition hover:text-white disabled:opacity-30"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {!employeeId && (
        <p className="mt-4 rounded-lg border border-yellow-500/20 bg-yellow-500/5 p-3 text-sm text-yellow-300">
          No employee record is linked to this account yet, so hours cannot be recorded.
        </p>
      )}

      <div className="mt-5 space-y-2">
        {days.map(({ key, date }) => {
          const list = byDay.get(key) || [];
          const dayTotal = round2(list.reduce((n, e) => n + hoursOf(e), 0));
          const dayAllocated = round2(list.reduce((n, e) => n + allocatedOf(e), 0));
          const gap = round2(dayTotal - dayAllocated);
          const future = key > todayKey;
          const open = openDay === key;

          return (
            <div
              key={key}
              className={`rounded-lg border ${open ? 'border-[#ea580c]/50' : 'border-gray-800'} bg-[#0f0f0f]`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3 p-3">
                <div className="flex min-w-0 items-center gap-3">
                  <div className={`w-12 shrink-0 text-center ${key === todayKey ? 'text-[#ea580c]' : 'text-gray-400'}`}>
                    <p className="text-xs font-bold uppercase">{date.toLocaleDateString(undefined, { weekday: 'short' })}</p>
                    <p className="text-lg font-bold leading-none text-white">{date.getDate()}</p>
                  </div>
                  <div className="min-w-0">
                    {dayTotal > 0 ? (
                      <>
                        <p className="text-sm font-semibold text-white tabular-nums">
                          {dayTotal}h
                          {gap > 0.01 && (
                            <span className="ml-2 text-xs font-semibold text-yellow-400">{gap}h not on a job</span>
                          )}
                          {gap <= 0.01 && (
                            <Check className="ml-2 inline h-3.5 w-3.5 text-green-400" />
                          )}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-gray-400">
                          {list.flatMap((e: any) => (Array.isArray(e.allocations) ? e.allocations : [])
                            .map((a: any) => a.workOrderTitle || jobName(a.workOrderId)))
                            .filter(Boolean).join(', ') || 'No job yet'}
                          {list.some((e: any) => !isHoursOnly(e)) && ' · clocked'}
                        </p>
                      </>
                    ) : (
                      <p className="text-sm text-gray-500">{future ? '—' : 'Nothing yet'}</p>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {/* One control per shift on the day, because a day can hold a
                      clocked shift and an entered one and they are corrected
                      differently. */}
                  {list.map((e: any) => (
                    isFrozen(e) ? (
                      <span key={e.id} className="rounded border border-green-500/20 bg-green-500/10 px-2 py-1 text-xs font-semibold text-green-400">
                        With payroll
                      </span>
                    ) : (
                      <button
                        key={e.id}
                        type="button"
                        onClick={() => (open && editing === String(e.id) ? close() : openFor(key, e))}
                        className="min-h-11 rounded-lg border border-gray-700 px-3 text-xs font-semibold text-gray-300 transition hover:text-white"
                      >
                        {open && editing === String(e.id)
                          ? 'Close'
                          : isHoursOnly(e) ? `Edit ${hoursOf(e)}h` : 'Split'}
                      </button>
                    )
                  ))}
                  {!future && (
                    <button
                      type="button"
                      onClick={() => (open && !editing ? close() : openFor(key, null))}
                      disabled={!employeeId}
                      className="flex min-h-11 items-center gap-1 rounded-lg bg-[#ea580c] px-3 text-xs font-bold text-white transition hover:bg-orange-600 disabled:opacity-40"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {open && !editing ? 'Cancel' : 'Hours'}
                    </button>
                  )}
                </div>
              </div>

              {open && (
                <div className="space-y-3 border-t border-gray-800 p-3">
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block">
                      <span className={LABEL}>Hours worked</span>
                      <input
                        type="number" min="0" max="16" step="0.25" inputMode="decimal"
                        value={dayHours}
                        onChange={(e) => setDayHours(e.target.value)}
                        disabled={Boolean(editing) && !isHoursOnly(entries.find((x: any) => String(x.id) === editing))}
                        className={`${FIELD} mt-1 text-right tabular-nums disabled:opacity-50`}
                      />
                    </label>
                    <div className="flex items-end">
                      <p className="text-xs text-gray-500">
                        {editing && !isHoursOnly(entries.find((x: any) => String(x.id) === editing))
                          ? 'These hours were clocked, so they are the record. Use Fix times below to change them.'
                          : 'A quarter of an hour at a time. Sixteen in a day is the ceiling.'}
                      </p>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <span className={LABEL}>Which job</span>
                    {workOrders.length === 0 && (
                      <p className="rounded border border-yellow-500/20 bg-yellow-500/5 p-3 text-sm text-yellow-300">
                        No jobs are assigned to you yet, so there is nothing to put these hours on. They can be
                        saved and assigned later.
                      </p>
                    )}
                    {rows.map((row, i) => (
                      <div key={i} className="flex flex-wrap items-center gap-2">
                        <select
                          value={row.workOrderId}
                          onChange={(e) => setRows((cur) => cur.map((r, j) => (j === i ? { ...r, workOrderId: e.target.value } : r)))}
                          className={`${FIELD} min-w-[12rem] flex-1`}
                        >
                          <option value="">Choose a job…</option>
                          {workOrders.map((w) => (
                            <option key={String(w.id)} value={String(w.id)}>
                              {w.title || String(w.id)}{w.customer ? ` — ${w.customer}` : ''}
                            </option>
                          ))}
                        </select>
                        <input
                          type="number" min="0" step="0.25" inputMode="decimal" placeholder="hrs"
                          value={row.hours}
                          onChange={(e) => setRows((cur) => cur.map((r, j) => (j === i ? { ...r, hours: e.target.value } : r)))}
                          onFocus={() => { if (!row.hours && rows.length === 1 && total > 0) useWholeDay(i); }}
                          className={`${FIELD} w-24 text-right tabular-nums`}
                        />
                        {rows.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setRows((cur) => cur.filter((_, j) => j !== i))}
                            className="min-h-11 rounded-lg border border-gray-700 px-3 text-xs text-gray-400 transition hover:text-white"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => setRows((cur) => [...cur, { workOrderId: '', hours: '' }])}
                      className="min-h-11 rounded-lg border border-gray-700 px-3 text-xs font-semibold text-gray-300 transition hover:text-white"
                    >
                      + another job
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    {/* The live reconciliation, in the same words the split
                        editor uses, because it is the same rule. */}
                    <span className={`text-sm font-semibold tabular-nums ${
                      overSplit ? 'text-red-400'
                        : Math.abs(splitTotal - total) <= 0.01 && total > 0 ? 'text-green-400'
                        : 'text-yellow-400'
                    }`}>
                      {total <= 0
                        ? 'How many hours?'
                        : overSplit
                          ? `${round2(splitTotal - total)}h more than the ${total}h worked`
                          : Math.abs(splitTotal - total) <= 0.01
                            ? `Balanced · ${total}h`
                            : `${round2(total - splitTotal)}h still to put on a job`}
                    </span>
                    <button
                      type="button"
                      onClick={save}
                      disabled={!canSave}
                      className="min-h-11 rounded-lg bg-[#ea580c] px-5 text-sm font-bold text-white transition hover:bg-orange-600 disabled:opacity-40"
                    >
                      {saving ? 'Saving…' : editing ? 'Save day' : 'Add hours'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-gray-800 pt-4">
        <p className="text-sm text-gray-400">
          <Clock className="mr-1.5 inline h-4 w-4" />
          <span className="font-bold tabular-nums text-white">{weekTotal}h</span> this week
          {overtime > 0 && <span className="ml-2 text-blue-300">{overtime}h over forty</span>}
          {loading && <span className="ml-2 text-gray-500">loading…</span>}
        </p>
        {unassignedThisWeek > 0.01 && (
          <p className="flex items-center gap-1.5 text-sm text-yellow-300">
            <AlertTriangle className="h-4 w-4" />
            <span className="font-bold tabular-nums">{unassignedThisWeek}h</span> not on a job — payroll cannot take those.
          </p>
        )}
      </div>
    </div>
  );
}
