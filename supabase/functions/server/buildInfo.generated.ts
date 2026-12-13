/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "697a5cb89",
  "branch": "session/scanner-model",
  "committedAt": "2026-12-12T21:11:30-05:00",
  "dirty": false,
  "builtAt": "2026-12-13T02:11:54.933Z"
} as const;
