/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "00e706f68",
  "branch": "main",
  "committedAt": "2026-12-15T22:19:13-05:00",
  "dirty": false,
  "builtAt": "2026-12-16T03:19:32.300Z"
} as const;
