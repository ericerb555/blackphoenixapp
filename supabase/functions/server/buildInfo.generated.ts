/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "a8fe910f5",
  "branch": "session/admindash",
  "committedAt": "2026-12-06T09:34:04-05:00",
  "dirty": false,
  "builtAt": "2026-12-06T14:34:48.405Z"
} as const;
