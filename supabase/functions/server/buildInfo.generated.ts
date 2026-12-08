/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "8752a5ded",
  "branch": "session/junk-buttons",
  "committedAt": "2026-12-08T17:25:06-05:00",
  "dirty": false,
  "builtAt": "2026-12-08T22:33:36.343Z"
} as const;
