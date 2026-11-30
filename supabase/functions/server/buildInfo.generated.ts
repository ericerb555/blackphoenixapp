/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "48ac47b1e",
  "branch": "session/junkaudit",
  "committedAt": "2026-11-30T16:45:37-05:00",
  "dirty": false,
  "builtAt": "2026-11-30T21:46:30.758Z"
} as const;
