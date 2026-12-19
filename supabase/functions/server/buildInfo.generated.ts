/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "bdf335cec",
  "branch": "session/last-two-lists",
  "committedAt": "2026-12-19T11:32:58-05:00",
  "dirty": false,
  "builtAt": "2026-12-19T16:33:19.419Z"
} as const;
