/**
 * A JOB THE READER COULD NOT PRICE MUST NOT LEAVE SILENTLY.
 *
 * Eric, 2026-12-20, after the phone app's first real run: *"what can we do to
 * make sure the app store app will always give a price and send it to me?"*
 *
 * THE DECISION THIS HAD TO RESPECT
 *
 * He had already ruled the obvious version out. `/read` used to raise the
 * `estimate` event, the office heard twice about one job, and he said: *"lets
 * just have one send when they want a conformation."* That reasoning is still
 * right — somebody trying the pricer can make five estimates in a minute while
 * they photograph different corners of a garage, and buzzing on each makes the
 * real confirmation easier to miss.
 *
 * But an estimate that could NOT be priced is the opposite of somebody trying
 * the tool. It is a person who wanted a number, photographed their junk, and
 * got nothing — and they will never ask for a confirmation, because there is
 * nothing to confirm. So the one notification he kept can never fire for them,
 * and the job leaves without anybody knowing it was there.
 *
 * Silent when it priced, told when it did not. These tests hold both halves,
 * because either one coming undone is invisible from the outside.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8').split('\r\n').join('\n');

const route = read('supabase/functions/server/trash-estimator.tsx');
const app = read('apps/junk/App.tsx');
const reporter = read('apps/junk/src/report.ts');

/** The body of POST /read, which is where both halves live. */
const readRoute = route.slice(
  route.indexOf('trashEstimatorRouter.post("/read"'),
  route.indexOf('trashEstimatorRouter.post("/links"'),
);

/* ── told when it could not be priced ────────────────────────────────────── */

test('an estimate that could not be priced notifies the office', () => {
  assert.match(readRoute, /const couldNotPrice = !\(Number\(estimate\.cost\?\.high\) > 0\);/);
  assert.match(readRoute, /if \(couldNotPrice\) \{/);
  assert.match(readRoute, /notifyStaffInBackground\("estimate", \{/);
  assert.match(readRoute, /could not be priced/);
});

test('and stays silent when it DID price, which was Eric\'s earlier decision', () => {
  /*
   * Checked by position: the only notify in this route must sit inside the
   * `couldNotPrice` branch. A second one outside it would restore the double
   * alert he asked us to remove.
   */
  const notifies = [...readRoute.matchAll(/notifyStaffInBackground\(/g)];
  assert.equal(notifies.length, 1, 'more than one notification in the read route');
  const guard = readRoute.indexOf('if (couldNotPrice) {');
  assert.ok(guard > 0 && notifies[0].index! > guard,
    'the notification is outside the could-not-price guard');
});

test('the reason he wanted one send is still written down', () => {
  /* So the next person to read this does not "fix" it back. Matched on the
     half that does not wrap — the quote runs across two comment lines, and a
     regex spanning `\n     * ` is a regex that breaks on a re-indent. */
  assert.match(readRoute, /have one send when they want a conformation/);
});

test('a notification failure never fails the estimate', () => {
  /* The customer's answer matters more than our telling. */
  const branch = readRoute.slice(readRoute.indexOf('if (couldNotPrice) {'));
  assert.match(branch, /try \{/);
  assert.match(branch, /could not notify on an unpriced estimate/);
});

test('the notice carries what a person needs to quote it by hand', () => {
  const branch = readRoute.slice(readRoute.indexOf('if (couldNotPrice) {'));
  for (const field of ['Customer', 'Estimate', 'Photographs', 'They said', 'ZIP']) {
    assert.ok(branch.includes(`["${field}"`) || branch.includes(`["${field}",`),
      `the notice does not carry ${field}`);
  }
});

/* ── the app stops being invisible when it fails ─────────────────────────── */

test('a failed price is reported, so it is not only words on a screen', () => {
  /*
   * The website reports its failures to `app_error_log`; the phone app
   * reported nothing, so an hour of "why isn't it working" had no evidence
   * behind it at all — production showed, truthfully and uselessly, that
   * nothing had happened.
   */
  assert.match(app, /import \{ reportFailure, installAppReporting \} from '\.\/src\/report';/);
  assert.match(app, /feature: 'junk-app price'/);
  assert.match(app, /installAppReporting\(\);/);
});

test('the reporter is installed before anything renders', () => {
  /* A crash during the first render is the one most worth having. */
  const atLoad = app.slice(0, app.indexOf('export default function App'));
  assert.match(atLoad, /installAppReporting\(\);/);
});

test('a crash outside React is caught too', () => {
  /* React Native has no window.onerror; ErrorUtils is the equivalent. */
  assert.match(reporter, /ErrorUtils/);
  assert.match(reporter, /setGlobalHandler/);
  /* And the red box must still appear in development. */
  assert.match(reporter, /previous\?\.\(error, isFatal\)/);
});

test('no photograph and no customer text is ever reported', () => {
  /* A failure report is a sentence about the app, not a copy of what somebody
     was doing. The price path sends a COUNT of photographs, not the images. */
  assert.match(app, /\$\{shots\.length\} photo\(s\)/);
  /*
   * The PRICE reporter only — sliced from its own `feature` line, not from
   * the first `reportFailure(` in the file, which belongs to the camera and
   * sits above the whole price() body. The first version of this assertion
   * spanned both and failed on `shot.dataUri` in code it was never meant to
   * be reading.
   */
  const priceReport = app.slice(
    app.indexOf("feature: 'junk-app price'"),
    app.indexOf('} finally {'),
  );
  assert.ok(priceReport.length > 0, 'the price reporter could not be isolated');
  assert.ok(!/dataUri|images:/.test(priceReport), 'an image reached the error reporter');
  assert.match(reporter, /Never a photograph, never customer text/);
});

test('the reporter obeys the website\'s three rules', () => {
  assert.match(reporter, /const MAX_PER_LAUNCH = 20;/);
  assert.match(reporter, /const SAME_AGAIN_MS = 60_000;/);
  /* Never throw, and never report a failure to report. */
  assert.ok(!/throw /.test(reporter.replace(/\/\*[\s\S]*?\*\//g, '')), 'the reporter throws');
  assert.match(reporter, /\.catch\(\(\) => \{ \/\* rule 2 \*\/ \}\)/);
});

test('a refused camera permission is not reported as a defect', () => {
  /* It is the user's choice, and a row per refusal would be noise. */
  assert.match(app, /if \(!refused\) \{/);
});
