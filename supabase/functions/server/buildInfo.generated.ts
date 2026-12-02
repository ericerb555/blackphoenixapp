/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "13cb83fb1",
  "branch": "session/junkaudit",
  "committedAt": "2026-12-01T16:15:02-05:00",
  "dirty": false,
  "builtAt": "2026-12-01T21:15:07.275Z"
} as const;
