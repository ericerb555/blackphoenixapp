/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "283beae67",
  "branch": "session/pricerpage",
  "committedAt": "2026-12-01T22:18:55-05:00",
  "dirty": false,
  "builtAt": "2026-12-02T03:20:36.336Z"
} as const;
