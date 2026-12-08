/**
 * Where a sticky bar has to sit so the app's fixed header does not eat it.
 *
 * THE BUG THIS IS, AND IT HAS BEEN REPORTED FROM AN IPHONE TWICE
 *
 * The app's own header is FIXED at the top of the viewport and sits above
 * everything at `z-50`. A bar below it that is `sticky` needs to stop short of
 * the header's seat, or scrolling slides the whole row underneath it and out
 * of sight.
 *
 * `OwnersDashboard` already learned this and says so beside its own fix:
 * "`top: var(--app-header-h)`, not `top-0` … That is the overlap reported from
 * an iPhone." Nine other bars were still pinned with a hardcoded Tailwind
 * `top-16`.
 *
 * WHY 64px IS THE WRONG NUMBER EVEN THOUGH IT LOOKS RIGHT
 *
 * `top-16` is exactly 4rem, and the header is
 * `calc(4rem + env(safe-area-inset-top))` — see `--app-header-h` in
 * globals.css. The two agree on a laptop and on an older phone, where the
 * inset is zero. On a notched iPhone the inset is around 47px, so the header
 * grows and a bar pinned at 4rem stays put: it ends up roughly fifty pixels
 * too high, which is underneath.
 *
 * That is the same mismatch App.tsx records against the spacer that reserves
 * the header's room — "the header grew and this did not, and the first 40-odd
 * pixels of every page sat underneath it. The two expressions have to stay in
 * step." This is the third expression that has to stay in step with them, so
 * it reads the same variable rather than restating the number.
 *
 * WHY A SHARED CONSTANT RATHER THAN THE CLASS AT EACH SITE
 *
 * Nine copies of a magic offset is how they drift apart. The fallback is
 * `4rem` so a context without the variable behaves exactly as the old
 * `top-16` did, which makes this safe where it is wrong rather than broken.
 */
export const UNDER_APP_HEADER = { top: 'var(--app-header-h, 4rem)' } as const;
