/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "3e5fc3f8e",
  "branch": "main",
  "committedAt": "2026-12-09T16:35:23-05:00",
  "dirty": false,
  "builtAt": "2026-12-09T21:35:54.015Z"
} as const;
