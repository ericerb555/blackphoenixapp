/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "c7b50b8d5",
  "branch": "session/admindash",
  "committedAt": "2026-12-06T10:14:14-05:00",
  "dirty": false,
  "builtAt": "2026-12-06T15:15:08.747Z"
} as const;
