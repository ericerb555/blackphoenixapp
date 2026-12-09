/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "29ffe71d9",
  "branch": "session/junk-buttons",
  "committedAt": "2026-12-08T19:52:59-05:00",
  "dirty": false,
  "builtAt": "2026-12-09T00:53:37.360Z"
} as const;
