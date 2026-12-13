/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "7875187ed",
  "branch": "session/reader-detail",
  "committedAt": "2026-12-12T20:37:16-05:00",
  "dirty": false,
  "builtAt": "2026-12-13T01:37:46.250Z"
} as const;
