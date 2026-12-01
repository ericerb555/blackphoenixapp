/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "2e138061c",
  "branch": "session/junkaudit",
  "committedAt": "2026-12-01T16:00:05-05:00",
  "dirty": false,
  "builtAt": "2026-12-01T21:00:12.353Z"
} as const;
