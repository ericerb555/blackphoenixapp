/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "3d787882f",
  "branch": "session/scoped-settings",
  "committedAt": "2026-12-20T11:33:50-05:00",
  "dirty": false,
  "builtAt": "2026-12-20T16:34:14.588Z"
} as const;
