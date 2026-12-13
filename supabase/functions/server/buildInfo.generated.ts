/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "98705e3c0",
  "branch": "session/biweekly-approvals",
  "committedAt": "2026-12-13T18:53:26-05:00",
  "dirty": false,
  "builtAt": "2026-12-13T23:58:16.560Z"
} as const;
