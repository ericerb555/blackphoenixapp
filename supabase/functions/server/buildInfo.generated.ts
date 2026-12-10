/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "56fca3f40",
  "branch": "main",
  "committedAt": "2026-12-09T19:57:45-05:00",
  "dirty": false,
  "builtAt": "2026-12-10T00:57:58.052Z"
} as const;
