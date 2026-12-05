/**
 * Mount every page and report which ones break.
 *
 *   node scripts/smoke.mjs             every page
 *   node scripts/smoke.mjs --batch 12  smaller batches
 *   node scripts/smoke.mjs --wait 25   longer per batch, on a slow machine
 *
 * WHY IT EXISTS
 *
 * `vite build` proves a bundle can be produced. It does not prove a screen
 * renders. Two failures this year got through a clean build and were found by
 * Eric using the app. This is the check that would have caught both.
 *
 * HOW IT WORKS
 *
 * Starts the dev server and a small listener, then opens headless Edge on the
 * harness once per batch. The page posts each verdict back as it lands, and the
 * batch ends when every page in it has reported or the deadline passes.
 *
 * WHY IT LISTENS RATHER THAN READING THE PAGE
 *
 * The first version read the verdict out of the DOM with --dump-dom, which
 * needs --virtual-time-budget to wait for lazy imports. That works until a page
 * polls, and several do, quite correctly — the owners' dashboard refreshes on a
 * thirty second interval. Under virtual time a repeating interval means the
 * page is never idle, the clock races ahead firing it, and the dump never
 * happens. A batch of three reported and a batch of six did not, which looked
 * like a broken page and was a broken measurement.
 */
import { spawn, spawnSync } from 'node:child_process';
import { changedFiles, affectedRoutes } from './affected.mjs';

/**
 * The modal targets, read out of the fixtures file rather than listed twice.
 *
 * A second copy of this list would go stale the first time somebody added a
 * modal and did not know there were two places to add it.
 */
const MODAL_TARGETS = (() => {
  try {
    const src = readFileSync(new URL('./smokeModals.tsx', import.meta.url), 'utf8');
    return [...src.matchAll(/'(modal:[a-z0-9-]+)':/g)].map((m) => m[1]);
  } catch {
    return [];
  }
})();
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { identityTag, serverVerdict } from './smokeServerIdentity.mjs';
import { anonKeyFrom, authLine, checkAuth, projectRefFrom } from './platformHealth.mjs';

/**
 * Both ports are overridable, because this harness is a SHARED resource.
 *
 * Eric runs several Claude sessions against this repository at once, and they
 * all run `npm run smoke` before committing. Two runs cannot both hold 9911, so
 * the second dies with `EADDRINUSE` and that session cannot verify its work —
 * which has happened repeatedly, six times in one afternoon, each time leaving
 * a change typechecked but never mounted. Killing the other session's process
 * is not an option: it may be mid-run on somebody else's commit.
 *
 * So:  SMOKE_PORT=5178 SMOKE_REPORT_PORT=9912 npm run smoke
 *
 * Defaults are unchanged, so nothing that already works changes behaviour.
 */
const PORT = Number(process.env.SMOKE_PORT) || 5177;
const REPORT_PORT = Number(process.env.SMOKE_REPORT_PORT) || 9911;

// One page at a time on a targeted run.
//
// A batch mounts its pages into a single browser, and the heavy ones - the
// design centre and the deck designer carry WebGL viewers - starve each other
// under software rendering. Six together timed out at ninety seconds; the
// design centre alone renders in seven. A targeted run has few pages, so it can
// afford one browser each and get an honest answer. The full sweep still
// batches, because three hundred and thirty browsers is not a trade worth
// making.
/**
 * ONE PAGE PER DOCUMENT IN MOBILE MODE, whatever `--batch` says.
 *
 * Eric, 2026-11-29, after the crowding check landed: "so whats the plan to fix
 * this". This is the first part of it, because every number the mobile sweep
 * produced was suspect until it was true.
 *
 * Stacking fifteen pages into one document breaks the measurement these
 * checks depend on. A page laid out with `h-full` or `h-screen` has nothing
 * to be full OF when it is the fourth of fifteen in a tall scroll container,
 * so its rows collapse onto each other — which is how `master-schedule` came
 * to report a button 1px from a search field that its own markup puts two
 * `p-4` blocks and a border apart. It also reported 29 crowded pairs stacked
 * and zero on its own, and a measurement that disagrees with itself is not
 * evidence of anything.
 *
 * The existing `covered` check already says fixed-position overlap "needs one
 * page per document, which is what the browser sweep is for". It needed it
 * here too, for the same reason and one layer down.
 *
 * It costs time — 372 documents instead of 25 — so it applies only to
 * `--mobile`, which is an audit somebody asks for, not the check that runs
 * before every commit.
 */
const BATCH = process.argv.includes('--mobile')
  ? 1
  : Number(argFor('--batch') || (process.argv.includes('--all') ? 15 : 1));
// A targeted run has only a handful of batches, so it can afford to wait.
// Sixty seconds because the design centre and the deck designer now carry
// WebGL viewers, and software-rendered 3D in a headless browser is slow —
// properly rather than call a heavy page a failure. A full sweep has
// twenty-two, where the same generosity costs minutes.
const TARGETED = !process.argv.includes('--all');
/**
 * `--mobile` — audit every page at 390x844 instead of only asking whether it
 * rendered. See `measure()` in smoke-entry.tsx for what is and is not checked.
 */
const MOBILE = process.argv.includes('--mobile');
const WAIT_S = Number(argFor('--wait') || (TARGETED ? 60 : 20));

const EDGE = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].find(existsSync);

function argFor(flag) {
  const i = process.argv.indexOf(flag);
  return i > -1 ? process.argv[i + 1] : null;
}

if (!EDGE) {
  console.error('Could not find Edge.');
  process.exit(2);
}

const tmp = join(process.cwd(), 'node_modules', '.smoke');
mkdirSync(tmp, { recursive: true });

/**
 * The per-run profiles from every PREVIOUS run, which nothing ever deleted.
 *
 * `profile-<pid>` below is created per run and was never removed, so a
 * checkout accumulated one Edge profile per smoke run for ever. The acceptjob
 * worktree held 28 of them — 5.98 GB, in `node_modules`, inside OneDrive, so
 * it was being synced to the cloud as well. It read as 6 GB of dependencies
 * and was not: that tree had no `.bin` and no `.pnpm` at all.
 *
 * Age-gated at two hours and never our own directory, because runs from other
 * worktrees share nothing but this path shape and a live one must survive.
 * Windows refuses to delete a directory whose files are open anyway, which is
 * the backstop — hence best-effort per entry rather than one try round the lot.
 */
for (const name of (() => { try { return readdirSync(tmp); } catch { return []; } })()) {
  if (!name.startsWith('profile-')) continue;
  const dir = join(tmp, name);
  try {
    if (Date.now() - statSync(dir).mtimeMs < 2 * 60 * 60 * 1000) continue;
    rmSync(dir, { recursive: true, force: true });
  } catch {}
}

/**
 * The browser profile has to be per-run too, and this was the other half of
 * the ports bug above.
 *
 * Moving the ports let two runs start. They then both spawned Edge with
 * `--user-data-dir=<tmp>/profile`, and **Edge cannot open one profile twice**:
 * the second instance exits immediately, posts nothing, and the run reports
 * "Nothing reported at all. The route map may have failed to load."
 *
 * That message sends you a long way in the wrong direction. The route map was
 * fine — every module transformed with a 200, and the harness page worked
 * perfectly when opened by hand against a different profile. Three commits went
 * in with smoke unrun before the cause was found, each saying so in its message
 * rather than claiming a pass, which is the only reason it was not worse.
 *
 * Keyed on the PROCESS ID. It used to key on the report port, which stopped
 * distinguishing runs the moment a busy port started being stepped over
 * automatically: two runs can now both be asked for 9911 and end up on 9911
 * and 9912, but the profile directory is chosen before either binds, so both
 * would have taken profile-9911 and fought over it. A pid is unique per run
 * and known immediately.
 */
const profileDir = join(tmp, `profile-${process.pid}`);

/**
 * A token unique to this run, stamped into the page and checked on arrival.
 *
 * Stepping over a busy port fixes the collision in front of us. It does not
 * fix the CLASS: any stray dev server that outlives its session, on whatever
 * port we end up choosing, still answers /smoke.html with a 200 - because it
 * is serving ITS worktree copy of this same file. Every individual step
 * behaves correctly and the run is still measuring the wrong tree.
 *
 * So the question waitForServer asks is no longer "did something answer" but
 * "did the server I started answer". Those two differ exactly when it
 * matters.
 */
const runToken = `run-${process.pid}-${Date.now().toString(36)}`;

const htmlPath = join(process.cwd(), 'smoke.html');
writeFileSync(htmlPath, `<!doctype html>
<html><head><meta charset="utf-8"><title>smoke</title>${identityTag(runToken)}</head>
<body><div id="root"></div><script type="module" src="/scripts/smoke-entry.tsx"></script></body></html>
`);

/* ── the listener the page reports to ─────────────────────────────────── */

let latest = null;
/** The page count, from whichever batch reported one. See `runBatch`. */
let learnedTotal = 0;
const listener = createServer((req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Allow-Origin': '*' }).end();
    return;
  }
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    try { latest = JSON.parse(body); } catch { /* a partial post; the next one repeats it */ }
    res.writeHead(204, { 'Access-Control-Allow-Origin': '*' }).end();
  });
});
/**
 * A busy report port is a message, not a stack trace.
 *
 * `listen` emits `error` asynchronously, and with nothing listening for it Node
 * rethrows as an unhandled event — so a second concurrent run died with
 * fourteen lines of `events.js` internals and the word EADDRINUSE buried in
 * them. Correct, and useless: the person reading it has to work out that
 * another run owns the port and that `SMOKE_REPORT_PORT` exists.
 */
/*
 * A BUSY PORT IS NOW STEPPED OVER, NOT REPORTED.
 *
 * It used to print the message below and exit 3, which was a big improvement
 * on fourteen lines of events.js internals — but it still made a correct run
 * fail for a reason that has nothing to do with the code under test. It cost
 * three failed `precommit` runs on 2026-11-14 alone: once because a sweep was
 * running alongside it, once because a killed sweep left the port held by an
 * orphan, and once before that, unexplained for hours because precommit's own
 * filter was swallowing this very message.
 *
 * Nothing about the default 9911 is meaningful. It only has to be a port
 * nobody else holds, so if it is taken, take the next one. Ten tries is far
 * more than the number of sweeps anybody runs at once, and past that the
 * original message still stands — at that point something really is wrong.
 *
 * The VITE port is stepped too, as of 2026-11-16, and a busy one turned out
 * to be far worse than a crash. `--strictPort` makes our vite exit — but
 * `waitForServer` then fetches http://localhost:5177/smoke.html and gets a
 * 200, because ANOTHER session's vite is answering on it. The run proceeds
 * against a different worktree's dev server, loads a harness that is not the
 * one under test, and nothing reports. That is the exact shape of "Nothing
 * reported at all from the first batch", and it is silent: no error, no
 * EADDRINUSE, just an empty result blamed on the route map.
 *
 * CLAUDE.md now asks every session to work in its own worktree, so two vites
 * at once is the normal case rather than the rare one.
 *
 * An explicitly set SMOKE_PORT is never moved — that one is a person watching
 * a run by hand, and moving it would defeat the point. Vite's port is handed
 * to the browser in a URL built later, so every use reads `vitePort`.
 */
let reportPort = REPORT_PORT;
let portTries = 0;
listener.on('error', (err) => {
  if (err?.code === 'EADDRINUSE' && portTries < 10) {
    portTries++;
    reportPort = REPORT_PORT + portTries;
    listener.listen(reportPort);
    return;
  }
  if (err?.code === 'EADDRINUSE') {
    console.error(`\nThe report port ${REPORT_PORT} and the ten after it are all in use.`);
    console.error('That is more concurrent runs than anybody means to have — check for');
    console.error('orphaned node processes from a sweep that was killed mid-run:');
    console.error('  Get-NetTCPConnection -LocalPort 9911 -State Listen\n');
    process.exit(3);
  }
  console.error(`The report listener failed: ${err?.message || err}`);
  process.exit(3);
});
listener.listen(REPORT_PORT);

/**
 * Is anything already answering there?
 *
 * A refused connection is the answer we want. A timeout means something IS
 * listening and merely slow, which still counts as taken — that is the case
 * that used to hand the run somebody else's dev server.
 */
async function portAnswers(port) {
  try {
    await fetch(`http://localhost:${port}/`, { signal: AbortSignal.timeout(700) });
    return true;
  } catch (err) {
    return err?.name === 'TimeoutError';
  }
}

let vitePort = PORT;
if (!process.env.SMOKE_PORT) {
  for (let tries = 0; tries < 10 && (await portAnswers(vitePort)); tries++) {
    vitePort = PORT + tries + 1;
  }
  if (vitePort !== PORT) {
    console.log(`port ${PORT} is already answering — using ${vitePort} instead.`);
  }
}

const server = spawn('npx', ['vite', '--port', String(vitePort), '--strictPort'], {
  stdio: 'ignore', shell: true,
});

/**
 * Notice when vite dies instead of waiting out the clock for it.
 *
 * `--strictPort` makes vite exit rather than quietly move to another port, which
 * is right — but nothing watched for that exit, so `waitForServer` spent its
 * full sixty seconds polling a port that would never answer, and then reported
 * "the dev server did not come up" without saying why.
 *
 * This is the failure that cost the most. A vite process orphaned on 2 October
 * held 5177, and every smoke run in this checkout appeared to HANG for eleven
 * days — including runs from sessions that had nothing to do with it. A hang
 * reads as "this is slow, wait longer"; an error reads as "fix this". The whole
 * eleven days is the difference between those two.
 */
let serverDied = null;
server.on('exit', (code) => {
  if (code === 0) return;
  serverDied = `vite exited with code ${code} — port ${vitePort} is most likely already in use.`;
});

let foreignServer = false;
let ownedServer = false;
let browser = null;
function stop() {
  for (const p of [browser, server]) {
    if (!p) continue;
    try { p.kill(); } catch {}
    try { spawnSync('taskkill', ['/F', '/T', '/PID', String(p.pid)], { stdio: 'ignore' }); } catch {}
  }
  /**
   * The browsers `taskkill /T` did not reach either, and these cost more.
   *
   * Edge fans out into a renderer, a GPU process, a network service and more,
   * and re-parents them away from the launcher exactly as npx does to vite. Ten
   * headless Edges from this session's runs were still resident holding 517 MB
   * between them — enough that the machine ran out of memory and killed a
   * verification run mid-sweep, which is how they were noticed at all.
   *
   * Matched on OUR OWN profile directory, which carries this process's pid, so
   * it cannot touch a browser somebody is actually using — or another run's.
   * That precision is the whole reason this is safe to do by name rather than
   * by tree.
   */
  try {
    /*
     * Through PowerShell rather than `wmic`, which is not on this machine —
     * Windows has been removing it since 2024, so a script that needs a
     * process command line has to ask CIM for it.
     */
    spawnSync('powershell', [
      '-NoProfile', '-NonInteractive', '-Command',
      "Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\""
        + ` | Where-Object { $_.CommandLine -like '*${profileDir.replace(/'/g, "''")}*' }`
        + ' | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }',
    ], { stdio: 'ignore' });
  } catch {}
  /**
   * The vite that `taskkill /T` did not reach.
   *
   * `server.pid` is cmd.exe, because of `shell: true`. npx exits as soon as it
   * has handed off, vite is re-parented out from under the tree kill, and the
   * dev server outlives the run that started it. Three from this session alone
   * were still listening afterwards — and one from two days earlier, which is
   * what every smoke run since has quietly been measuring.
   *
   * Kills by PORT rather than by process tree, because the port is the thing
   * we actually care about being free and the only handle still reliable by
   * the time the tree has been rearranged.
   *
   * Guarded on `ownedServer`: only runs when the token check confirmed the
   * server there was OURS. On the foreign-server path the holder belongs to
   * somebody else, and killing it would be worse than the bug.
   */
  if (ownedServer) {
    try {
      const out = spawnSync('netstat', ['-ano'], { encoding: 'utf8' }).stdout || '';
      const here = new RegExp('[:.]' + vitePort + '\\s');
      for (const line of out.split(/\r?\n/)) {
        if (!/LISTENING/.test(line) || !here.test(line)) continue;
        const pid = line.trim().split(/\s+/).pop();
        if (pid && pid !== '0' && Number(pid) !== process.pid) {
          spawnSync('taskkill', ['/F', '/PID', pid], { stdio: 'ignore' });
        }
      }
    } catch {}
  }
  try { listener.close(); } catch {}
  try { unlinkSync(htmlPath); } catch {}
  /**
   * And this run's own profile, now that the browser holding it is dead.
   *
   * It has to come after the kills above: Windows will not remove a directory
   * whose files are still open, and Edge's handles outlive `taskkill` by a
   * moment. Three attempts with a synchronous wait between them — `stop` runs
   * from `process.on('exit')`, where nothing asynchronous will ever resume.
   *
   * If all three lose the race the directory simply stays, and the age-gated
   * prune at startup collects it on the next run. That is why both halves of
   * this exist: this one keeps a checkout clean, that one repairs the ones
   * already 6 GB deep.
   */
  for (let i = 0; i < 3; i++) {
    try {
      rmSync(profileDir, { recursive: true, force: true });
      break;
    } catch {
      try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150); } catch {}
    }
  }
}
process.on('exit', stop);
process.on('SIGINT', () => { stop(); process.exit(130); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    // Stop the moment vite is known dead. Polling on for another fifty seconds
    // cannot change the answer, and the wait is what made this look like a hang.
    if (serverDied) return false;
    try {
      const res = await fetch(`http://localhost:${vitePort}/smoke.html`);
      const verdict = serverVerdict({
        ok: res.ok,
        body: res.ok ? await res.text() : '',
        token: runToken,
      });
      if (verdict === 'ours') { ownedServer = true; return true; }
      /**
       * A 200 from a server this run did not start.
       *
       * Refused at once rather than polled at for another minute: it will
       * keep answering, and it will keep being the wrong tree.
       */
      if (verdict === 'foreign') { foreignServer = true; return false; }
    } catch {}
    await sleep(1000);
  }
  return false;
}

/**
 * Run one batch.
 *
 * Ends as soon as every page has a verdict, rather than always waiting out the
 * deadline — most batches finish in a few seconds and only the ones containing
 * something slow use their full time.
 */
async function runBatch(from, to, only, waitS = WAIT_S) {
  latest = null;
  const range = only
    ? `only=${encodeURIComponent(only.join(','))}`
    : `from=${from}&to=${to}`;
  const url = `http://localhost:${vitePort}/smoke.html?${range}`
    // reportPort, not REPORT_PORT: the listener may have stepped past a busy
    // one, and the browser has to post back to where it actually bound.
    + `&report=${encodeURIComponent(`http://localhost:${reportPort}/report`)}`
    + (MOBILE ? '&mobile=1' : '');

  browser = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--no-sandbox',
    '--use-gl=swiftshader', '--enable-unsafe-swiftshader',
    /*
     * 390x844 is an iPhone 14/15/16. The window, not a device-emulation flag:
     * headless Edge honours --window-size directly, and the thing that matters
     * for a layout audit is the CSS viewport width that media queries see.
     * Width is what every `sm:` breakpoint and every max-width:640px rule in
     * globals.css keys off, so this is the measurement that counts.
     */
    ...(MOBILE ? ['--window-size=390,844'] : []),
    `--user-data-dir=${profileDir}`,
    url,
  ], { stdio: 'ignore' });

  const deadline = Date.now() + waitS * 1000;
  while (Date.now() < deadline) {
    await sleep(400);
    /*
     * A verdict is not the whole report when --mobile is on.
     *
     * The page publishes its verdict on mount and its phone measurements two
     * animation frames later, after layout. Breaking on the verdict alone
     * kills the browser in between, and the run then prints "no control has
     * anything painted on top of it" — which reads as a pass and means
     * nothing was measured at all.
     *
     * Found at --batch 1, where one fast page reports and the loop exits
     * before the frames run. Larger batches hid it: fifteen pages keep the
     * browser busy long enough for the first one's measurement to land. An
     * absence that looks like a pass is the failure this whole sweep exists
     * to stop, so it must not be in the sweep itself.
     */
    const done = latest && latest.results.every(
      (r) => r.status !== 'hung' && (!MOBILE || r.status !== 'ok' || r.mobile),
    );
    if (done) break;
  }

  try { browser.kill(); } catch {}
  try { spawnSync('taskkill', ['/F', '/T', '/PID', String(browser.pid)], { stdio: 'ignore' }); } catch {}
  browser = null;

  /*
   * How many pages there are, remembered from whichever batch says so first.
   *
   * The count only exists in the browser's route map, so Node learns it from a
   * batch report. It used to be read off the FIRST batch alone, which is why a
   * starved first batch ended the whole sweep: no count, nothing to iterate.
   * Any reporting batch carries the same number, so keeping it here lets the
   * first range be split like every other one.
   */
  if (latest?.total) learnedTotal = latest.total;

  return latest;
}

/* ── the run ──────────────────────────────────────────────────────────── */

if (!(await waitForServer())) {
  if (serverDied) {
    console.error(`\n${serverDied}`);
    console.error('Another smoke run, or a vite left behind by an earlier one, is holding it.');
    console.error('Run yours on different ports:');
    console.error(`  SMOKE_PORT=${PORT + 1} SMOKE_REPORT_PORT=${REPORT_PORT + 1} npm run smoke\n`);
  } else if (foreignServer) {
    console.error(`\nPort ${vitePort} is served by a dev server this run did not start.`);
    console.error('It answered /smoke.html without this run token, so it is serving another');
    console.error('worktree - every verdict would have been about the wrong tree.');
    console.error(`Find it with:  netstat -ano | findstr LISTENING | findstr ${vitePort}`);
    console.error('or pick another port:  SMOKE_PORT=5200 npm run smoke\n');
  } else {
    console.error(`The dev server did not come up on ${vitePort} within 60s, and vite did not exit either.`);
  }
  process.exit(2);
}

const wantAll = process.argv.includes('--all');
let targets = null;

/*
 * --only a,b,c — run exactly these, and nothing else.
 *
 * For checking one finding rather than re-sweeping 382 pages to see it again.
 * Pair it with --batch 1 when the finding is about overlap: a batch stacks
 * pages into one document, and the first version of the covered-control check
 * reported eleven collisions between pages that never share a screen. One
 * page per document is what makes a positional finding mean anything.
 */
const onlyArg = argFor('--only');
if (onlyArg) {
  targets = onlyArg.split(',').map((s) => s.trim()).filter(Boolean);
  console.log(`Running ${targets.length} named target(s).`);
  console.log('');
}

// By default only the pages a change could have reached. The full sweep takes
// six minutes, which is too slow to run before every commit — and a check that
// gets skipped is worse than none, because it gives false comfort.
if (!wantAll && !targets) {
  const changed = changedFiles();
  const routes = affectedRoutes(changed);
  if (routes === null) {
    console.log('A shared entry point changed - running every page.');
  } else if (routes.length === 0) {
    /**
     * No page was affected, but the modals still are.
     *
     * A change to a modal, or to this harness, reaches no page by the import
     * walker’s reckoning — pages import modals, not the other way round. Exiting
     * here would mean the one kind of target that cannot be reached by the
     * walker is also the one never checked, which is how the gap this whole
     * change closes came to exist.
     */
    if (MODAL_TARGETS.length > 0) {
      targets = MODAL_TARGETS;
      console.log(`No page is affected. Running ${MODAL_TARGETS.length} modals.`);
      console.log('');
    } else {
      console.log('No source changes reach any page. Nothing to smoke.');
      stop();
      process.exit(0);
    }
  } else {
    /**
     * The modal targets always run alongside whatever pages were affected.
     *
     * The import walker answers "which PAGES could this change have reached",
     * and a modal is not a page — so a change to one selected its host page and
     * then never opened the thing that changed. There are only a handful of
     * them and they mount in milliseconds, so running them every time is
     * cheaper than teaching the walker a second kind of target and being wrong
     * about it quietly.
     */
    targets = [...routes, ...MODAL_TARGETS];
    console.log(`${changed.length} changed file(s) reach ${routes.length} page(s):`);
    console.log('  ' + routes.join(', '));
    console.log(`  plus ${MODAL_TARGETS.length} modals, which always run`);
    console.log('');
  }
}

const all = [];

/**
 * Run a batch, and give a silent one a second chance before condemning it.
 *
 * WHY THE RETRY IS NOT LAZINESS
 *
 * A page that renders on the second attempt was never broken — it lost a race.
 * Browser start-up, software-rendered WebGL and a page that polls on a timer
 * all land differently run to run, and a single missed deadline is not evidence
 * of a defect.
 *
 * This has now produced two false alarms in one sitting. The clearest was
 * `admin-dashboard` reported as hung while `owners-dashboard` passed in the
 * same run — they are the same component behind two route names, so the page
 * plainly rendered. A check that cries wolf gets ignored, and an ignored check
 * is worse than no check, because it still costs the time to run.
 *
 * A genuinely broken page fails twice and is still reported.
 */
async function runBatchWithRetry(from, to, only, waitS = WAIT_S) {
  const first = await runBatch(from, to, only, waitS);
  if (first) return first;
  process.stdout.write(' (retrying)');
  return runBatch(from, to, only, waitS);
}

/**
 * A page tried on its own gets the generous deadline, whatever the mode.
 *
 * There was one global `WAIT_S` — sixty seconds for a targeted run, twenty for
 * a full sweep — and `runBatch` used it for everything, including the retries
 * that exist precisely to give a starved page a fair hearing. So in a full
 * sweep a heavy page was retried alone and still allowed only twenty seconds,
 * and was then recorded as "never reported, EVEN ALONE" — a verdict that reads
 * as "this page is broken" and was nothing of the kind.
 *
 * Twenty-one pages were labelled that way in one run on 2026-10-13, minutes
 * after the identical code reported all three hundred and sixty-five fine. The
 * difference was machine load, and the label did not survive it.
 *
 * Sixty is the figure the harness already argues for a lone page: the design
 * centre renders in seven on its own and starved at ninety in a batch of six.
 * By the time this pass runs there are only a handful of pages left, so the
 * generosity costs seconds and buys a verdict worth printing.
 */
const LONE_WAIT_S = Math.max(WAIT_S, 60);

/**
 * A batch that never reports is split in half, not written off.
 *
 * WHAT WAS WRONG
 *
 * A silent batch became a single row — `pages 60-75, hung` — and the
 * single-page retry pass below skips those rows on purpose (`!/^pages /`). So
 * fifteen pages went unexamined and unmentioned: a sweep would say "270
 * rendered, 13 did not report" when the app has 362 pages, and the missing
 * ninety were simply absent from the arithmetic. Nobody could tell whether
 * those pages were broken or never tried.
 *
 * It mattered because the batch deadline for a full sweep is twenty seconds for
 * fifteen pages, and the heavy ones — the design centre and the deck designer
 * carry WebGL viewers that render in software here — starve each other. So a
 * batch containing two of them times out through no fault of any page in it,
 * and on 2026-10-13 that produced three separate red sweeps that each had to be
 * disproved by hand before anything could be committed. A check that cries wolf
 * trains you to commit through red, which is worse than having no check.
 *
 * WHY BY INDEX AND NOT BY NAME
 *
 * The route map lives in the browser; the Node side only learns a page's name
 * when a batch reports one. A batch that said nothing has no names to retry, so
 * the only handle left is the index range — which is enough. Halving reaches a
 * single page in four steps for a batch of fifteen, and a single page gets the
 * whole browser, which is exactly the condition under which the starved ones
 * render.
 *
 * The extra browser launches are paid only on failure. A clean sweep does
 * exactly what it did before.
 */
async function runRangeSplitting(from, to, depth = 0) {
  // A single page gets the generous deadline — see LONE_WAIT_S. Splitting down
  // to one page and then still allowing it only twenty seconds would reproduce
  // the starvation this function exists to rule out.
  const r = await runBatchWithRetry(from, to, undefined, to - from <= 1 ? LONE_WAIT_S : WAIT_S);
  if (r) return r.results;

  // One page, and still silent after two attempts with a browser to itself.
  // That is a real finding rather than starvation, and it is reported as one.
  if (to - from <= 1) {
    return [{
      name: `page ${from}`,
      status: 'hung',
      error: 'never reported, even alone (identified by index — it never named itself)',
    }];
  }

  const mid = from + Math.floor((to - from) / 2);
  process.stdout.write(` (splitting ${from}-${to})`);
  return [
    ...await runRangeSplitting(from, mid, depth + 1),
    ...await runRangeSplitting(mid, to, depth + 1),
  ];
}

if (targets) {
  for (let i = 0; i < targets.length; i += BATCH) {
    const chunk = targets.slice(i, i + BATCH);
    const r = await runBatchWithRetry(0, 0, chunk);
    if (r) all.push(...r.results);
    else all.push(...chunk.map((name) => ({ name, status: 'hung', error: 'never reported, twice' })));
  }
} else {
  /**
   * THE FIRST BATCH GETS WHAT EVERY OTHER BATCH GETS.
   *
   * It did not. Every later range goes through `runRangeSplitting` — two
   * attempts, then halved, then a lone page with the generous deadline — and
   * the first was a bare `runBatch`: one attempt, fifteen pages, twenty
   * seconds. Silent meant `exit 2` and no sweep at all, with a message telling
   * the reader to run the whole thing again by hand with `--batch 5 --wait 45`.
   *
   * That is the same starvation every comment in this file is about, and it
   * was the one place the harness had no answer for it. It failed `npm run
   * precommit` on 2026-11-21 with 4,298 tests green: the suggested command is
   * a workaround for a recovery the script can perform itself.
   *
   * The reason given for not splitting was real but not binding — the page
   * count comes from a batch report, and there is nothing to iterate without
   * it. Any batch that reports carries it, so halving 0..BATCH finds it as
   * soon as one half speaks, which is exactly the condition that was being
   * given up on. `learnedTotal` holds it.
   */
  const firstResults = await runRangeSplitting(0, BATCH);
  const total = learnedTotal;
  if (!total) {
    /*
     * Nothing at all, even one page with a browser to itself. That is no
     * longer "probably starved" — it is the route map or the server, and the
     * message names both causes rather than asserting the likelier one:
     * "the route map failed" sent somebody a long way in the wrong direction
     * when the real cause was a shared browser profile.
     */
    console.error('Nothing reported from any page, including pages tried one at a time.');
    console.error('This is not starvation — the harness has already split and retried.');
    console.error('Either the route map failed to load, or the dev server is serving');
    console.error('something other than this worktree. Check the browser console with:');
    console.error(`  npm run smoke -- --only unified-dashboard`);
    process.exit(2);
  }
  all.push(...firstResults);
  console.log(`${total} pages, ${BATCH} at a time`);
  process.stdout.write(`  1..${Math.min(BATCH, total)}`);
  for (let from = BATCH; from < total; from += BATCH) {
    const to = Math.min(from + BATCH, total);
    all.push(...await runRangeSplitting(from, to));
    process.stdout.write(`  ${from + 1}..${to}`);
  }
  console.log('');
}

/**
 * Retry the pages that went quiet, one browser each.
 *
 * A batch can come back having heard from most of its pages and not from one or
 * two. Those are usually the heavy ones — WebGL under software rendering — or
 * ones that poll on a timer, and they were starved by whatever else was
 * mounted alongside them rather than being broken.
 *
 * Alone, with the whole browser to themselves, they render. `admin-dashboard`
 * was reported hung in the same run that `owners-dashboard` passed, and those
 * are the same component behind two route names — so the page plainly worked
 * and the harness was the thing at fault.
 *
 * Anything still silent after a run of its own is reported, and is worth
 * looking at.
 */
const quiet = all.filter((r) => r.status === 'hung' && !/^pages /.test(r.name));
if (quiet.length) {
  console.log(`\nRetrying ${quiet.length} quiet page(s), one at a time…`);
  for (const row of quiet) {
    const r = await runBatch(0, 0, [row.name], LONE_WAIT_S);
    const fresh = r?.results?.find((x) => x.name === row.name);
    if (fresh && fresh.status !== 'hung') {
      row.status = fresh.status;
      row.error = fresh.error;
      console.log(`  ${row.name} → ${fresh.status} on its own`);
    } else {
      row.error = 'never reported, even alone';
      console.log(`  ${row.name} → still silent`);
    }
  }
}

const threw = all.filter((r) => r.status === 'threw');
const hung = all.filter((r) => r.status === 'hung');
const ok = all.filter((r) => r.status === 'ok');

if (threw.length) {
  console.log(`THREW (${threw.length})\n`);
  for (const r of threw) console.log(`  ${r.name}\n      ${r.error}`);
  console.log('');
}

if (hung.length) {
  console.log(`DID NOT REPORT IN ${WAIT_S}s (${hung.length})`);
  console.log('  Slow rather than broken, usually — a page that fetches a lot,');
  console.log('  or one that polls. Re-run with --wait 40 before worrying.\n');
  for (const r of hung) console.log(`  ${r.name}`);
  console.log('');
}

console.log(`${ok.length} rendered, ${hung.length} did not report, ${threw.length} threw`);

/*
 * And whether the platform the app signs in against is up.
 *
 * Printed AFTER the result line, which `precommit.mjs` parses, and never
 * allowed to change the exit code — see scripts/platformHealth.mjs for why
 * an outage must not block a commit. The point is only that a day when
 * nobody can sign in says so here instead of looking like a regression.
 */
try {
  const info = readFileSync(join(process.cwd(), 'src/app/utils/supabase/info.tsx'), 'utf8');
  const health = await checkAuth({ ref: projectRefFrom(info), key: anonKeyFrom(info) });
  console.log(authLine(health.verdict, health));
} catch {
  /* A missing info file is not worth a word; the sweep is the subject here. */
}

/*
 * The phone-width report.
 *
 * Printed as a ranked worklist rather than a dump: 376 pages each with four
 * numbers is not something anybody reads, and a report nobody reads is the
 * same failure as a check nobody runs.
 *
 * The result line above is deliberately unchanged, and this is additive, so
 * `precommit.mjs` still parses the same sentence whether or not --mobile ran.
 */
if (MOBILE) {
  const seen = all.filter((r) => r.mobile);
  const bleeding = seen.filter((r) => r.mobile.bleed > 0)
    .sort((a, b) => b.mobile.widest - a.mobile.widest);
  const zooming = seen.filter((r) => r.mobile.tinyFields > 0)
    .sort((a, b) => b.mobile.tinyFields - a.mobile.tinyFields);

  console.log(`\n── phone width (390px), ${seen.length} page(s) measured ──\n`);

  if (!bleeding.length) {
    console.log('  nothing bleeds past the right edge.');
  } else {
    console.log(`  ${bleeding.length} page(s) reach past 390px — these are what scroll sideways:`);
    for (const r of bleeding.slice(0, 30)) {
      console.log(`    ${r.name.padEnd(34)} ${String(r.mobile.widest).padStart(5)}px  ${r.mobile.bleedWorst || ''}`);
    }
    if (bleeding.length > 30) console.log(`    …and ${bleeding.length - 30} more, all in last-run.json`);
  }

  /*
   * COVERED CONTROLS — the finding the other three could not make.
   *
   * `bleed`, `tinyFields` and `smallTargets` all describe a control in
   * isolation. The chat-bubble defect was a perfectly good 20x20 button at
   * a perfectly good font size, inside the viewport, that happened to be
   * underneath a floating widget. Three clean checks and a page that could
   * not be used.
   */
  const buried = seen.filter((r) => r.mobile.covered > 0)
    .sort((a, b) => b.mobile.covered - a.mobile.covered);

  console.log('');
  if (!buried.length) {
    console.log('  no control has anything painted on top of it.');
  } else {
    console.log(`  ${buried.length} page(s) hide a control under something else — these cannot be tapped:`);
    for (const r of buried.slice(0, 30)) {
      console.log(`    ${r.name.padEnd(34)} ${String(r.mobile.covered).padStart(3)}  ${r.mobile.coveredWorst || ''}`);
    }
    if (buried.length > 30) console.log(`    …and ${buried.length - 30} more, all in last-run.json`);
  }

  console.log('');
  if (!zooming.length) {
    console.log('  no form field under 16px — nothing zooms iOS on focus.');
  } else {
    console.log(`  ${zooming.length} page(s) carry a field under 16px, which zooms iOS Safari and never zooms back:`);
    for (const r of zooming.slice(0, 20)) {
      console.log(`    ${r.name.padEnd(34)} ${String(r.mobile.tinyFields).padStart(3)}  ${r.mobile.tinyFieldWorst || ''}`);
    }
  }

  /*
   * Tap targets are COUNTED AND NOT RANKED, because this cannot be trusted
   * here. The 44px floor in globals.css is behind `@media (pointer: coarse)`,
   * which does not match in a headless desktop browser — so every count below
   * is the unstyled size, not what a phone gets. Reported so the number is not
   * mistaken for zero, and flagged so it is not mistaken for a defect.
   */
  const targets = seen.reduce((n, r) => n + r.mobile.smallTargets, 0);
  console.log(`\n  ${targets} control(s) under 40px — NOT a finding: the 44px floor is`);
  console.log('  behind @media (pointer: coarse), which a desktop browser never matches.');
  console.log('  Confirming that rule needs a real device.');

  /*
   * CROWDING, which is a finding — unlike the count above it.
   *
   * Eric, 2026-11-29: "the buttoms in the pipeline are not easy to use ...
   * make sure everything in the mobile version are not crowded and or to
   * close together." The sweep had called those pages clean, because every
   * check it had asked about one control at a time. Two well-sized buttons
   * two pixels apart are a pair problem and passed all of them.
   *
   * This one IS trustworthy in a desktop browser: it measures the distance
   * between two boxes, and that distance does not depend on `pointer:
   * coarse` the way the 44px floor does.
   */
  /*
   * PAGES THE HARNESS NEVER REALLY SAW, named before anything else is
   * believed about them.
   *
   * Every count above is a count of defects, so zero reads as a pass — and a
   * page that rendered no controls scores zero on all of them. That is how
   * `unified-project-pipeline` came back clean while being the page Eric was
   * complaining about: its toolbar appears when there are items, and the
   * harness has none.
   *
   * Four is the line because a real screen has more than that and a shell has
   * fewer; it is a smell test, not a measurement, and it is reported as one.
   */
  console.log('');
  const empty = seen.filter((r) => (r.mobile?.controls ?? 0) < 4);
  if (empty.length) {
    console.log(`  ${empty.length} page(s) rendered almost no controls — a clean score here means`);
    console.log('  the harness never saw the screen, not that the screen is fine:');
    for (const r of empty.slice(0, 15)) {
      console.log(`    ${r.name.padEnd(34)} ${String(r.mobile?.controls ?? 0).padStart(3)} control(s)`);
    }
    if (empty.length > 15) console.log(`    …and ${empty.length - 15} more, all in last-run.json`);
  } else {
    console.log('  every page rendered controls — nothing scored clean by being empty.');
  }

  console.log('');
  const tight = seen.filter((r) => r.mobile?.crowdedAcross > 0)
    .sort((a, b) => b.mobile.crowdedAcross - a.mobile.crowdedAcross);
  if (!tight.length) {
    console.log('  no two controls sit closer than 8px side by side — nothing crowded.');
  } else {
    const pairs = tight.reduce((n, r) => n + r.mobile.crowdedAcross, 0);
    console.log(`  ${pairs} pair(s) of controls under 8px apart, on ${tight.length} page(s) —`);
    console.log('  a thumb lands on about 45px and the gap decides which one it hits:');
    for (const r of tight.slice(0, 20)) {
      console.log(`    ${r.name.padEnd(34)} ${String(r.mobile.crowdedAcross).padStart(3)}  ${r.mobile.crowdedWorst || ''}`);
    }
    if (tight.length > 20) console.log(`    …and ${tight.length - 20} more, all in last-run.json`);
  }
  /*
   * Stacked pairs, counted and held back.
   *
   * The harness gives a page a scroll container rather than a viewport, so
   * every `h-full` or `h-screen` layout collapses and its rows land on top of
   * each other. `master-schedule` draws a button its own `py-3` makes about
   * 44px tall as 26px, with the next row flush beneath it — that is the 1px
   * pair reported on six pages, and it is the harness rather than the page.
   *
   * Width does not have this problem: the column really is 390px. So the
   * side-by-side list above is a worklist and this is a list for a device.
   */
  const down = seen.reduce((n, r) => n + (r.mobile?.crowdedDown || 0), 0);
  if (down) {
    console.log(`\n  ${down} more pair(s) are stacked under 8px apart — NOT a finding here:`);
    console.log('  page height collapses in this harness, so a vertical gap is a candidate');
    console.log('  for a real device rather than a measurement.');
  }

  const flush = seen.reduce((n, r) => n + (r.mobile?.flush || 0), 0);
  if (flush) {
    console.log(`\n  ${flush} pair(s) share an edge exactly — usually deliberate (a segmented`);
    console.log('  control, a stepper, table cells), so counted and not ranked.');
  }
}

writeFileSync(join(tmp, 'last-run.json'), JSON.stringify(all, null, 2));
console.log('\nFull result: node_modules/.smoke/last-run.json');

stop();
process.exit(threw.length ? 1 : 0);
