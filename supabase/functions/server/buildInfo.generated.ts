/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "8ac5c93bc",
  "branch": "session/spend-cap",
  "committedAt": "2026-12-20T15:49:06-05:00",
  "dirty": false,
  "builtAt": "2026-12-20T20:49:26.329Z"
} as const;
