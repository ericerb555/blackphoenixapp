/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "3f8078da6",
  "branch": "session/pricerpage",
  "committedAt": "2026-12-02T18:02:48-05:00",
  "dirty": false,
  "builtAt": "2026-12-02T23:03:06.406Z"
} as const;
