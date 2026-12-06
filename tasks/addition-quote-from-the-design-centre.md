# PLAN — an addition, from an uploaded floor plan to a quote

Eric, 2026-12-05: *"i want to make sure if i want to upload floor plans of
before and new we can recreate it as well as built out the out side rendering
from the back picture i took of the house"*, then *"i want to build out a quote
for this addition so when i add it to the quote editor can we send this project
to build this out?"*, and *"out side and inside"*.

**The answer is yes, and nothing needs building.** Every panel this requires is
already written and already wired into the Design Centre. What has never
happened is anybody running it.

## The chain, as it already exists

All of it is in `DeckDesigner.tsx`, which is the `design-center` and
`deck-designer` route.

| Line | Panel | What it does here |
|---|---|---|
| 1583 | `BlueprintImport` | upload the drawing — it **becomes the plan** (the *before*) |
| 1571 | `FloorPlanEditor` | trace what is there, draw what is not (*before* and *new*, one sheet) |
| 1594 | `SurfaceTakeoffPanel` | surfaces off the plan |
| 1620 | `SystemsLayer` | electrical and plumbing placements — the **inside** |
| 1754 | `HouseCapture` | the back photo → reads the house → renders onto it — the **outside** |
| 1772 | `AlignAndRender` | the photoreal pass |
| 1834 | `ScopeQuotePanel` | *"the whole job, priced — and sent into the pipeline"* → the quote editor |

Server side, all of it is mounted and live: `/ai/analyze-blueprints`
(`ai-blueprint-analysis.tsx`), `/house-capture/*` (`index.tsx:2295`),
`/ai-floorplan/*` (`index.tsx:2289`), `/quote/price-lines`
(`index.tsx:6798`).

### Why this answers "outside and inside" specifically

`ScopeQuotePanel`'s own header makes the case better than a summary could: each
trade panel prices its own takeoff, which is right when a job is one trade, and
a kitchen is not — *"it has demolition, electrical, tile, cabinets and paint in
it, and five separate totals is not an answer to 'what does the job cost'"*. An
addition is the same shape. The scope is the one thing that knows the whole
job, so the whole job is priced there, in one number, and sent once.

It also refuses to send a quote that is short: a line out to a subcontractor
with no number back is not a zero, and the button says which lines are the
problem rather than quietly totalling without them.

### Why before-and-new is one drawing, not two

`FloorPlanEditor` is *"trace what is there, draw what is not"*, and keeping both
on one drawing is the point — an addition is new footprint attached to an old
building, so the room that exists and the room that does not have to sit beside
each other at the same scale or nobody can see whether the new one lines up.
Each room and wall carries an `Existence`, and a wall marked to come out has to
say whether it is holding anything up, with *"we do not know yet"* a legitimate
answer the price then lives with.

So **do not** plan for an "upload before plan, upload new plan" pair. Upload the
existing drawing; draw the new work against it.

## What is NOT wired, so nobody re-finds it

Three components are complete and imported by nothing:

- `AIVideoUpload` — has `onFloorPlanGenerated(...)` and calls
  `/ai-floorplan/analyze-image`. **Superseded by `BlueprintImport`**, which is
  wired and does the job properly by folding the drawing into the plan.
- `FloorPlan3DViewer` — 0 importers.
- `RenderEngine` — 0 importers.

*I claimed on 2026-12-05 that the floor-plan upload path was orphaned. That was
wrong: I found `AIVideoUpload` and stopped looking. `BlueprintImport` is the
wired path. Recorded because the mistake is the kind that gets a second copy
built.*

## What has actually run: nothing

Production, read 2026-12-05:

```
floorplan / house / capture / render / blueprint record prefixes :  0
design_project rows                                              :  5
  ...with a house, a floor plan, a photo or a render on them     :  0
```

All five design projects are deck work from August 2026. So every panel above
is in the §13 category of *built, reachable, and never used* — which from the
outside is indistinguishable from absent, and is why this was asked for as if
it did not exist.

## The actual next step

Run it once, on a real job, and see what breaks. Specifically:

1. Upload the existing floor plan through `BlueprintImport` and confirm the
   rooms and walls land in the plan with their `Existence` set to existing.
2. Draw the addition in `FloorPlanEditor` beside them.
3. Put the back photo through `HouseCapture`, and check the read is labelled
   advisory — it must not silently apply dimensions.
4. Place systems for the interior work.
5. Price the whole thing in `ScopeQuotePanel` and send it, then confirm it
   arrives on `pipeline_<wr>.quote` — which is what the quote editor and the
   PDF actually read, see [[quote-editor-reads-the-pipeline-record]].

**Open question for Eric before step 5:** the quote has to attach to a job.
`DeckDesigner` carries a `DesignLink` and a `quoteNumber` field, and the code
notes that `ownsQuote` matches a quote to a customer *on the email* — so a
quote sent without the customer's email sits in the pipeline looking fine and
never reaches their portal. Which customer and which work request this addition
belongs to has to be settled before the send, not after.

## What would count as done

A real addition with: the existing plan read from a drawing, the new work drawn
against it, an exterior render made from the actual back photo, interior
systems placed, and one priced quote on the pipeline record that the quote
editor opens and the PDF prices from. Then the panels stop being theoretical.
