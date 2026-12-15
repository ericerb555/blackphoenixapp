/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "200010626",
  "branch": "session/biweekly-approvals",
  "committedAt": "2026-12-15T16:48:42-05:00",
  "dirty": false,
  "builtAt": "2026-12-15T21:48:51.817Z"
} as const;
