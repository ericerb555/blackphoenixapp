/**
 * Screenshot a URL at a REAL phone viewport, via CDP device emulation.
 *
 * `--window-size=390` does not work: Edge clamps its window to about 492px, so
 * the picture is a 390-wide crop of a 492-wide render and every "it is clipped
 * on a phone" conclusion drawn from it is wrong. Device metrics are set on the
 * page instead, which is what a phone actually reports — and `mobile: true`
 * also flips `pointer: coarse` and `hover: none`, so rules keyed to those
 * apply the way they do on the device rather than being silently skipped.
 *
 *   node scripts/phone-shot.mjs <url> <out.png> [width] [height]
 *
 * WHY THIS EXISTS, WRITTEN THE DAY IT WAS NEEDED
 *
 * On 2026-12-07 the live landing page was reported as clipped on every iPhone
 * width, from screenshots taken with `--window-size=390,844`. It was not. Edge
 * clamps its window to about 492px, so those pictures were 390-wide crops of a
 * 492-wide render: the content was never laid out at phone width at all, and
 * every conclusion drawn from looking at them was wrong.
 *
 * The giveaway was that the 390 and 500 shots had the title at identical size
 * and position. A page that reflows looks different at a different width; one
 * that is merely cropped does not.
 *
 * So this prints NUMBERS beside the picture — `innerWidth`, `scrollWidth`, and
 * the first few elements whose right edge is past the viewport. A picture can
 * be misread; `scrollWidth === innerWidth` and an empty overflow list cannot.
 * Read those first and the screenshot second.
 *
 * KNOWN LIMIT: `mobile: true` does not flip `(pointer: coarse)` here — the
 * probe reports `coarse` so you can see that for yourself. Tap-target rules
 * behind that query still need a real device, same caveat the smoke sweep
 * gives for its 44px floor.
 */
import { spawn } from 'node:child_process';
import { existsSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [, , url, out, wArg, hArg] = process.argv;
const width = Number(wArg || 390);
const height = Number(hArg || 844);

const EDGE = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].find(existsSync);
if (!EDGE) { console.error('no edge'); process.exit(1); }

const port = 9222 + Math.floor(Math.random() * 500);
const profile = mkdtempSync(join(tmpdir(), 'shot-'));
const browser = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function target() {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page');
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch { /* not up yet */ }
    await sleep(250);
  }
  throw new Error('devtools never answered');
}

const ws = new WebSocket(await target());
await new Promise((r) => { ws.onopen = r; });

let id = 0;
const pending = new Map();
ws.onmessage = (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
};
const send = (method, params = {}) => new Promise((resolve) => {
  const n = ++id;
  pending.set(n, resolve);
  ws.send(JSON.stringify({ id: n, method, params }));
});

await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', {
  width, height, deviceScaleFactor: 3, mobile: true,
});
await send('Emulation.setUserAgentOverride', {
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
});
await send('Page.navigate', { url });
await sleep(7000);

/* What the page itself says it is, so the picture cannot be misread again. */
const probe = await send('Runtime.evaluate', {
  expression: `JSON.stringify({
    /* Where we ACTUALLY ended up. A route behind auth bounces to the login
       page, and measuring that instead of the page asked for is how a clean
       result gets reported for a screen nobody looked at. */
    at: location.pathname,
    title: document.title.slice(0, 40),
    looksLikeLogin: !!document.querySelector('input[type=password]'),
    innerWidth: innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    coarse: matchMedia('(pointer: coarse)').matches,
    overflowingRight: [...document.querySelectorAll('*')]
      .filter(el => el.getBoundingClientRect().right > innerWidth + 1)
      .slice(0, 6)
      .map(el => (el.tagName.toLowerCase() + '.' + String(el.className || '').split(' ').filter(Boolean).slice(0,3).join('.')).slice(0, 70)
                 + ' -> ' + Math.round(el.getBoundingClientRect().right) + 'px'),
  })`,
  returnByValue: true,
});
console.log(probe.result?.result?.value || '(no probe)');

const shot = await send('Page.captureScreenshot', { format: 'png' });
writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
console.log('wrote', out);

ws.close();
browser.kill();
