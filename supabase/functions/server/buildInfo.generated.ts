/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "e292aa028",
  "branch": "session/admindash",
  "committedAt": "2026-12-07T15:28:15-05:00",
  "dirty": false,
  "builtAt": "2026-12-07T20:43:32.592Z"
} as const;
