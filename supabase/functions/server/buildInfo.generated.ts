/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "10328ca9e",
  "branch": "main",
  "committedAt": "2026-12-03T17:45:12-05:00",
  "dirty": false,
  "builtAt": "2026-12-03T22:56:44.338Z"
} as const;
