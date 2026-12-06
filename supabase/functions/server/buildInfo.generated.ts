/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "eb8e76f58",
  "branch": "main",
  "committedAt": "2026-12-06T17:12:28-05:00",
  "dirty": false,
  "builtAt": "2026-12-06T23:15:42.504Z"
} as const;
