/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "531e95799",
  "branch": "main",
  "committedAt": "2026-12-03T14:57:34-05:00",
  "dirty": false,
  "builtAt": "2026-12-03T20:47:42.766Z"
} as const;
