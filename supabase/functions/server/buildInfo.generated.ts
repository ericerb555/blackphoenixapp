/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "a8fe64c6d",
  "branch": "session/biweekly-approvals",
  "committedAt": "2026-12-13T20:19:04-05:00",
  "dirty": false,
  "builtAt": "2026-12-14T01:20:33.450Z"
} as const;
