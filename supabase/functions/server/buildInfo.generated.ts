/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "87002992b",
  "branch": "session/biweekly-approvals",
  "committedAt": "2026-12-13T19:46:47-05:00",
  "dirty": false,
  "builtAt": "2026-12-14T00:47:03.109Z"
} as const;
