/**
 * WHEN THE APP FAILS, SAY SO SOMEWHERE A PERSON CAN READ IT LATER.
 *
 * Eric, 2026-12-20, through an hour of this: *"why isnt it working"*. The
 * honest answer was that I could not tell. The website reports its failures to
 * `app_error_log` and the phone app reported nothing at all, so every failed
 * "Price it" existed only as words on a screen in another room — and the
 * production tables showed, truthfully and uselessly, that nothing had
 * happened.
 *
 * That is the same blindness the website had before `errorReport.ts`, and the
 * fix is the same: post to the ingest route the server already has. Nothing
 * new on the server side.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE RULES THIS FILE OBEYS, WHICH ARE THE WEBSITE'S RULES
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *   1. NEVER THROW. A reporter that fails must not become the failure. Every
 *      path here swallows.
 *   2. NEVER REPORT A FAILURE TO REPORT. No recursion, no loops.
 *   3. CAPPED. A screen that fails on every render must not post forever —
 *      twenty per launch, and the same message no more than once a minute.
 *
 * It carries NO photograph and no customer text. A failure report is a
 * sentence about the app, not a copy of what somebody was doing.
 */
import { Platform } from 'react-native';
import { functionsUrl } from './config';

const SLUG = 'make-server-3eae23a6';

/** The kinds the table's CHECK constraint allows from a client. */
export type ReportKind = 'fetch' | 'unhandled' | 'rejection';

const MAX_PER_LAUNCH = 20;
const SAME_AGAIN_MS = 60_000;

let sent = 0;
const lastSeen = new Map<string, number>();

/** So a report says which build it came from, the way the website's does. */
const appVersion = `junk-app ${Platform.OS} ${String(Platform.Version)}`;

export interface AppFailure {
  kind: ReportKind;
  /** What went wrong, in the words the user would have seen. */
  message: string;
  /** Which part of the app. `price`, `camera`, `sign-in`. */
  feature?: string;
  /**
   * Stack or extra context. Never a photograph, never customer text.
   *
   * `null` is allowed as well as absent because callers reach for
   * `err?.stack ? String(err.stack) : null` without thinking about it, and a
   * type that refuses that is a type people work around.
   */
  detail?: string | null;
  status?: number;
}

export function reportFailure(failure: AppFailure): void {
  try {
    if (sent >= MAX_PER_LAUNCH) return;

    const message = String(failure.message || '').trim();
    if (!message) return;

    /* Digits stripped so "took 4201ms" and "took 5133ms" are one problem. */
    const key = `${failure.kind}|${failure.feature || ''}|${message.replace(/\d+/g, '#').slice(0, 120)}`;
    const now = Date.now();
    const when = lastSeen.get(key);
    if (when && now - when < SAME_AGAIN_MS) return;
    lastSeen.set(key, now);
    sent += 1;

    let url: string;
    try {
      url = `${functionsUrl()}/${SLUG}/app-errors`;
    } catch {
      /* Unconfigured build: there is nowhere to report to, and the screen
         already says so in words. */
      return;
    }

    void fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: failure.kind,
        message: message.slice(0, 500),
        feature: failure.feature || 'junk-app',
        detail: failure.detail ? String(failure.detail).slice(0, 500) : null,
        status: typeof failure.status === 'number' ? failure.status : null,
        appVersion,
      }),
    }).catch(() => { /* rule 2 */ });
  } catch {
    /* rule 1 */
  }
}

/**
 * Catch what React never hands to a component: a promise nobody awaited.
 *
 * React Native has no `window.onerror`, and its global handler is
 * `ErrorUtils`. Both are installed here so a crash outside a try/catch still
 * reaches the ledger instead of only the red box, which nobody but a developer
 * with the phone in their hand will ever see.
 */
export function installAppReporting(): void {
  try {
    const utils = (global as any).ErrorUtils;
    if (utils?.getGlobalHandler && utils?.setGlobalHandler) {
      const previous = utils.getGlobalHandler();
      utils.setGlobalHandler((error: any, isFatal?: boolean) => {
        reportFailure({
          kind: 'unhandled',
          feature: `junk-app ${isFatal ? 'fatal' : 'error'}`,
          message: String(error?.message || error),
          detail: error?.stack ? String(error.stack) : null,
        });
        /* Hand it on, so the red box still appears in development. */
        previous?.(error, isFatal);
      });
    }
  } catch {
    /* An environment without ErrorUtils is not one to fail over. */
  }
}
