/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "8be3b1492",
  "branch": "session/pdftotal",
  "committedAt": "2026-11-29T09:54:33-05:00",
  "dirty": false,
  "builtAt": "2026-11-29T14:59:57.149Z"
} as const;
