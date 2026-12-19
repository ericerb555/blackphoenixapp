/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "e9c4eb3f4",
  "branch": "session/email-delivery",
  "committedAt": "2026-12-19T11:54:43-05:00",
  "dirty": false,
  "builtAt": "2026-12-19T16:55:09.816Z"
} as const;
