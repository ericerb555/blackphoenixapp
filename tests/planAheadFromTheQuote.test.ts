/**
 * Planning work before it is sold, and seeing who is off before picking them.
 *
 * Eric, 2026-12-01, two requests in one breath:
 *
 *   *"can we add the work board link to the quote editor so we can plan works
 *   ahead of time?"*
 *   *"i should have a list of all employes to pick from it should tell me if
 *   they are off"*
 *
 * THE TRAP IN THE FIRST ONE
 *
 * Booking a crew set the work request to `in-progress` unconditionally. That
 * is right for a job somebody has bought and wrong for one still being quoted:
 * the dashboard's Active jobs would count it, the pipeline would move it past
 * the quote it is waiting on, and a customer who said no would leave a job on
 * the board that was never sold. A link from the quote editor would have made
 * that happen routinely rather than rarely.
 *
 * So a day held against an unsold job is PROVISIONAL: the diary and the
 * availability rule treat it as real, so nobody is double-booked by a plan, and
 * the job's status is left exactly where the sale left it.
 *
 * THE SECOND ONE WAS A GAP IN TWO PLACES
 *
 * The board's picker showed who was free. The pipeline's "Who is going" block
 * showed names only — so the first anybody knew of a call-out was the booking
 * being refused. Both now show it, from the same server answer, and neither
 * lets an unavailable person be ticked: the server refuses the WHOLE booking if
 * one person in it cannot work, so offering the tick is offering to lose the
 * lot.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');
const strip = (c: string) => c.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const server = read('supabase/functions/server/index.tsx');
const crew = strip(server.slice(
  server.indexOf("app.post('/make-server-3eae23a6/work-requests/:id/crew'"),
  server.indexOf("app.post('/make-server-3eae23a6/schedule/appointments'"),
));
const board = read('src/app/pages/WorkBoard.tsx');
const pipeline = read('src/app/pages/UnifiedProjectPipeline.tsx');
const editor = read('src/app/components/QuoteToContractEditor.tsx');

/* ── a plan is not a start ───────────────────────────────────────────────── */

test('a job that is not sold is not marked as started by being planned', () => {
  assert.match(crew, /const sold = soldStatuses\.includes/);
  assert.match(crew, /const provisional = !sold && !recordingThePast/);
  /* Status untouched, and a different stamp so the two can never be conflated. */
  assert.match(crew, /\? \{ \.\.\.wr, crewPlannedAt: now, crewBookingId, updated_at: now \}/);
  /*
   * The provisional branch, read as a branch rather than by proximity: the
   * object it writes must carry no `status` at all. (Proximity would fail here
   * for the right reason — the in-progress branch is the very next line, and
   * that is correct.)
   */
  const plannedBranch = crew.slice(
    crew.indexOf('? { ...wr, crewPlannedAt'),
    crew.indexOf('crewBookingId, updated_at: now }', crew.indexOf('? { ...wr, crewPlannedAt')),
  );
  assert.ok(plannedBranch.length > 10, 'the provisional branch is not there');
  assert.ok(
    !/status:/.test(plannedBranch),
    'a provisional booking must not advance the status',
  );
});

test('a sold job still goes in-progress when somebody is sent', () => {
  assert.match(crew, /: \{ \.\.\.wr, status: 'in-progress', crewAssignedAt: now/);
  assert.match(crew, /'approved', 'assigned', 'in-progress', 'completed', 'closed'/);
});

test('the appointment itself records that it is only pencilled in', () => {
  assert.match(crew, /\n        provisional,/);
  /* And the board passes it through, so every screen can say so. */
  const boardRoute = server.slice(
    server.indexOf("app.get('/make-server-3eae23a6/schedule/board'"),
    server.indexOf("app.post('/make-server-3eae23a6/work-requests/:id/crew'"),
  );
  assert.match(boardRoute, /provisional: Boolean\(a\.provisional\)/);
  assert.match(board, /pencilled in, not sold yet/);
});

test('availability is still enforced on a plan — a held day is a real day', () => {
  /* The check is before any write, and a provisional booking does not skip it:
     the only path that stands aside is recording a day that has gone. */
  assert.match(crew, /if \(recordingThePast\) \{/);
  assert.ok(
    !/if \(provisional\) \{\s*going\.push/.test(crew),
    'a plan that skipped the availability check would double-book people',
  );
  const checkAt = crew.indexOf('availabilityOn(');
  const writeAt = crew.indexOf('kv.set(appointmentKey');
  assert.ok(checkAt > 0 && checkAt < writeAt);
});

test('the office is told which of the three it was', () => {
  assert.match(crew, /Crew pencilled in/);
  assert.match(crew, /A day is held for a job that is not sold yet/);
});

/* ── who is off, where the picking happens ───────────────────────────────── */

test('the board lists everybody, free first, with the reason on the rest', () => {
  assert.match(board, /const available = useMemo\(\(\) => people\.filter\(\(p\) => p\.available\)/);
  assert.match(board, /const off = useMemo\(\(\) => people\.filter\(\(p\) => !p\.available\)/);
  assert.match(board, /\[\.\.\.available, \.\.\.off\]\.map/);
  assert.match(board, /OFF — \$\{p\.reason\}/);
  assert.match(board, /can work that day/, 'the count of who is free is not shown');
  /* Not tickable, because the server refuses the whole booking. */
  assert.match(board, /disabled=\{!p\.available\}/);
});

test('the pipeline block tells you too, instead of only names', () => {
  assert.match(pipeline, /const \[standing, setStanding\]/, 'the pipeline never asks who is off');
  assert.match(pipeline, /schedule\/board\?date=/);
  assert.match(pipeline, /OFF — \$\{how\?\.reason\}/);
  assert.match(pipeline, /disabled=\{cannot\}/);
  /* Re-read when the day changes, because that is when the answer changes. */
  assert.match(pipeline, /\}, \[crewDate\]\);/);
  /* And an unknown standing shows as unknown rather than as free. */
  assert.match(pipeline, /'Standing unknown for this day'/);
});

test('neither screen works out availability for itself', () => {
  /*
   * `availabilityOn` is deliberately the only copy of that rule. A browser
   * cannot import it, so both screens ask the server.
   */
  for (const [name, src] of [['board', board], ['pipeline', pipeline]] as const) {
    assert.ok(
      !/blocksDay|workingDays/.test(src),
      `${name} is reimplementing the availability rule`,
    );
  }
});

/* ── the link ────────────────────────────────────────────────────────────── */

test('the quote editor opens the board on this job and the day asked for', () => {
  assert.match(editor, /Plan the work/);
  assert.match(editor, /\/work-board\?/);
  assert.match(editor, /job: String\(workRequest\.id\)/);
  /* The customer's day beats today. */
  assert.match(editor, /preferredDate \|\| \(workRequest as any\)\.earliestDate/);
  /* And it says what a plan before the sale means. */
  assert.match(editor, /pencilled in, not booked/);
});

test('the board opens on what the link named', () => {
  assert.match(board, /function arrivedWith\(\)/);
  assert.match(board, /q\.get\('job'\)/);
  assert.match(board, /q\.get\('date'\)/);
  assert.match(board, /useState<string \| null>\(arrived\.job \|\| null\)/,
    'the job named in the link should arrive with its crew panel open');
  /* A junk date in the URL falls back to today rather than rendering nothing. */
  assert.match(board, /\/\^\\d\{4\}-\\d\{2\}-\\d\{2\}\$\/\.test\(asked\)/);
});

test('the pipeline can reach the whole board as well', () => {
  assert.match(pipeline, /Open the work board for this job/);
  assert.match(pipeline, /work-board\?/);
});

test('the unified dashboard has a button, and it carries the number', () => {
  /*
   * Eric, 2026-12-01: *"add a button in the unified dash"*. There was already a
   * tile in the module list — one of about forty, which is how a feature comes
   * to be asked for twice. This is a button in the sidebar, above Master
   * Schedule, because that screen answers "what is on Thursday" and this one
   * answers "who is going".
   */
  const dash = read('src/app/pages/UnifiedDashboard.tsx');
  assert.match(dash, /onNavigate\?\.\('work-board'\)/, 'the button goes nowhere');
  assert.match(dash, /Work Board/);
  /* The count comes from the board's own endpoint, so the button cannot
     disagree with the screen it opens. */
  assert.match(dash, /schedule\/board\?date=/);
  assert.match(dash, /json\.counts\?\.needingCrew/);
  /* Null until known: a zero nobody read would say "nothing to do". */
  assert.match(dash, /needingCrew === null/);
  assert.match(dash, /with nobody going/);
  assert.match(dash, /Every active job has a crew/);
});
