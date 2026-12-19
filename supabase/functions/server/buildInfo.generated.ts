/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "6e55ab1e3",
  "branch": "session/signup-owner",
  "committedAt": "2026-12-19T11:13:19-05:00",
  "dirty": false,
  "builtAt": "2026-12-19T16:13:38.168Z"
} as const;
