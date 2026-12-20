/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "f0f1146d7",
  "branch": "session/spend-cap",
  "committedAt": "2026-12-20T15:20:19-05:00",
  "dirty": false,
  "builtAt": "2026-12-20T20:20:43.750Z"
} as const;
