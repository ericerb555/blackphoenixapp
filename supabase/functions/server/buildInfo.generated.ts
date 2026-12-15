/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "fbf212cf8",
  "branch": "session/sms-log",
  "committedAt": "2026-12-15T18:12:07-05:00",
  "dirty": false,
  "builtAt": "2026-12-15T23:12:22.609Z"
} as const;
