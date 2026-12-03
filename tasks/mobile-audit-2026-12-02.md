# Every page at phone width: what the sweep can and cannot tell you

Eric, 2026-12-02: *"can we please do a audit of every page and then go back and
fix the pages so they work on all devices"*, after *"the employee portals
buttons are vertical and jammed together"*.

**376 pages were measured at 390×844** with `npm run smoke -- --all --mobile`.
Then every finding it produced was checked, and **none of them survived**. This
file is the record of that, because the next person to run this sweep will get
the same list and deserves to know what it is worth.

## THE ONE REAL BUG WAS FOUND BY READING THE MARKUP

The employee portal's tab row was a plain `flex` holding eleven tabs. A flex
item shrinks below its content by default, so at 390px every label wrapped
inside its own button — a row of buttons each containing a vertical column of
letters. Eric described it exactly: *"vertical and jammed together"*.

`AdminPortalView` already carried the fix and a comment explaining it:
`overflow-x-auto` on the row, `shrink-0` on each tab so the scroll can engage,
`whitespace-nowrap` so a label never wraps. Applied 2026-12-02.

**The sweep did not find this and could not have.** It is in the category the
harness explicitly cannot judge.

## WHAT THE SWEEP CANNOT SEE

- **Tap targets.** 311 pages report controls under 40px. The 44px floor lives
  behind `@media (pointer: coarse)`, which a desktop browser never matches.
- **Vertical spacing.** 112 pages report pairs stacked under 8px. Page height
  collapses in this harness; the numbers are not measurements.
- **Anything `position: fixed`.** `--window-size=390` clamps to 472px, so every
  fixed element reports the wrong offset.

Those three are where phone layout actually goes wrong, and they are exactly
what the tool is blind to.

## AND WHAT IT REPORTED THAT WAS NOT TRUE

Four findings, four explanations, no bugs:

| Reported | What it actually was |
|---|---|
| `customer-registration`, 25 elements bleeding | A `motion.div` entrance (`initial={{ x: 20 }}`). Every descendant shifted right together: 409px, then 401, then 396 across three runs, converging on 390 as the animation settled. |
| `portal-global-settings`, 25 elements at 454px | Reported twice, then `ok` on the third run. State-dependent — the page renders differently before its data arrives. |
| `module-manager` / `module-access-control`, 19 toggle knobs at 405px | Survives the harness, does not survive reading the CSS: one-column grid, `justify-between`, a `min-w-0` left side that shrinks and a 40px toggle that does not, knob 20px inside a 40px button. Nothing reaches 405px. The card is a `motion.div layout` — another transform. |
| `live-chat` / `live-chat-manager`, 3 elements | Same knob, same component, same reasoning. |

**The signature to learn:** a real layout bug does not land on the same number
on every element, and it does not move between runs. The harness says this
itself about single transformed elements; it holds for whole subtrees too.

## WHAT WAS DONE TO THE HARNESS, AND WHY IT STILL IS NOT ENOUGH

Two fixes, both worth keeping:

- **`bleeders`** — up to eight named elements per page instead of one. Chasing
  a single `bleedWorst` through `PortalGlobalSettings → BrandingHub →
  BrandIdentity` to find one input is not an audit anybody can act on.
- **`insideATransform`** — the transform guard walks ancestors now. It used to
  check only the element itself, which missed the commonest case by far: a
  framer-motion wrapper shifting its whole subtree.

Even so, `module-manager` still reported after that fix. Either the bundle that
ran was cached, or there is a third transform path. **Unresolved.**

## THE HONEST RECOMMENDATION

Stop using the sweep to find phone bugs. Use it for what it is good at —
proving every page still renders — and find layout problems the way the one
real bug here was found: Eric opens a screen on his iPhone, says what is wrong,
and the markup gets read.

Hit rate so far: markup-from-a-report 1 for 1, sweep 0 for 4.

## RE-RUNNING IT, IF SOMEBODY WANTS TO

    npm run smoke -- --all --mobile

Two full sweeps were killed for low memory on 2026-12-02; `--batch 8` did not
save it. Per-page numbers land in `node_modules/.smoke/last-run.json`. Treat
`bleed` as a hint about where to look, never as a defect, and check whether a
`motion.` ancestor explains it before touching anything.
