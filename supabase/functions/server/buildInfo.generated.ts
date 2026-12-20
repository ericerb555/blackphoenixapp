/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "999ffa944",
  "branch": "session/spend-cap",
  "committedAt": "2026-12-20T12:13:17-05:00",
  "dirty": false,
  "builtAt": "2026-12-20T17:13:41.634Z"
} as const;
