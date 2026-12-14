/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "1dc7f6c68",
  "branch": "session/biweekly-approvals",
  "committedAt": "2026-12-14T18:08:26-05:00",
  "dirty": false,
  "builtAt": "2026-12-14T23:13:59.782Z"
} as const;
