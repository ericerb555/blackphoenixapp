/**
 * Which commit this server was built from. GENERATED — do not edit.
 *
 * Rewritten by `scripts/build-server.mjs` on every build. Exposed on
 * `/health` so that "what is production actually running" is a question
 * with an answer, rather than one inferred from whether a route replies.
 */
export const BUILD_INFO = {
  "commit": "5297e1f03",
  "branch": "session/agent-registry",
  "committedAt": "2026-12-15T18:44:37-05:00",
  "dirty": false,
  "builtAt": "2026-12-15T23:44:58.323Z"
} as const;
