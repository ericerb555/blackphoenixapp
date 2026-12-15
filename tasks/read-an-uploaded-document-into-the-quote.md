# BUILT AND PROVEN IN PRODUCTION — 2026-12-15

> **This shipped, and it has now put real lines on a real quote.** Left in
> place rather than deleted because the reasoning is the record of why it is
> shaped the way it is — but nothing below should be read as outstanding work.
>
> **What happened on the Robyn Lessard gate job, 2026-12-15:** a photograph of
> a Pelham Building Supply quote was attached, read (`vendor-quote-reader`,
> claude-opus-5, two reads at 22:10 and 22:13 — the first photo was deleted and
> re-taken, which is the honest failure mode of a phone photograph), and five
> of its lines were ticked onto the quote at cost with the supplier stamped on
> each and the phase set. Saved 22:25. Materials $825.91 at cost; no `unitPrice`
> was written on any line.
>
> **The one decision this file asked Eric for never needed asking.** The markup
> in `quoteCustomerPrice.ts` is a flat fraction of direct cost, so a line added
> at cost is priced by the quote's own overhead, profit and contingency. There
> was no price to invent and no rate to expose.
>
> **Three things had to be true before it worked, and each was found the hard
> way — all three are pinned by tests now:**
>
> 1. the reader could only REPRICE materials already on the quote; a line of
>    theirs that matched nothing was a read-only list saying "add them by hand"
> 2. the Read control was hidden unless the quote already had materials, which
>    is the opposite of when it is wanted
> 3. one mixed `accept` on the file input hid a PDF behind iOS's photo sheet,
>    so two attempts never reached the server at all
>
> See `tests/vendorQuoteAddsLines`, `tests/vendorQuoteReadIsGuarded` and
> `tests/quoteTakesPlans`.

## The plan as it was written, 2026-12-08

Eric, 2026-12-08: *"now in the quote editor when i add a photo or document can
it add it into the quote in the correct spot like i just uploaded the materials
quote in a photo it should go into my materials section of the quote"*

**Today it cannot, and the upload is not even looked at.** But the parts are
all here: three working vision reads, and a material line shape that already
holds exactly what a supplier quote tells you.

## What happens now, checked 2026-12-08

`QuoteToContractEditor.tsx:6115` mounts `QuoteAttachmentsPanel` against
`workRequest.id`. The panel's own note says it is deliberately not gated on
edit mode, because *"the pictures are what the price gets argued over"*.

Then it stops:

- `quoteAttachments.ts` stores `kind: "image" | "video"` and **nothing else** —
  there is no `application/pdf` anywhere in it, so a PDF supplier quote cannot
  be attached at all. "Photo or document" is today only a photo.
- Nothing reads an attachment. There is no classifier, no section guess, no
  line extraction. It is filed as evidence a human looks at.
- **CORRECTED 2026-12-08.** This file first said receipts were the near miss
  because the person types the amount. That was true of the tree this plan was
  written against and is no longer true: another session shipped
  `POST /job-financials/read-receipt` on 2026-12-02, which reads a photograph
  of a receipt with a vision model and fills the form in — vendor, store, date,
  total, payment type. It *suggests and never saves*, every field is nullable,
  its prompt says to leave a field out rather than infer it, and it goes through
  `recordedOpenAIFetch` so the kill switch and the spend ledger both apply.

  **So the reader exists, and this job is mostly aiming it at a different
  question.** `read-receipt` answers *what did we pay* — a job COST
  (`PurchaseEntry`). The quote editor needs *what will we charge* — a priced
  line in a named section. Same read, different destination, one extra field.
  **So the existing route gains a mode; it does not get a sibling.** Build a
  second reader and we own two prompts that disagree about what a vendor is.

## What already exists to build on

| piece | where | why it matters |
|---|---|---|
| vision read with cost metering | `/trash-estimator/read`, `/ai/analyze-blueprints`, `/house-capture/analyze` | three precedents for sending images to the model, reserving spend and logging to `ai_call_log` |
| the target shape | `MaterialItem`, `QuoteToContractEditor.tsx:117` | `name, description, quantity, unit, unitCost, totalCost, supplier, manufacturer, category, phase` — a supplier quote gives all of it |
| the arithmetic | the editor's own subtotals and markup | lines go in at cost and the existing markup applies once |
| the upload | `QuoteAttachmentsPanel` | the button is already in the right place |

## The shape

1. **Accept documents, not just photos.** PDF alongside image in
   `quoteAttachments.ts`, type decided from the bytes (`sniffImage`'s rule), and
   HEIC converted on the device as it already is elsewhere.
2. **`POST /quote/read-document`** — takes an attachment id, reads it, returns
   structure, never a written-through change:
   `{ vendor, documentDate, documentTotal, section: 'materials' | 'labour' | 'other', lines: [{ description, quantity, unit, unitCost, confidence }], unreadable: [...] }`
   Metered like the other three reads, and **a figure it cannot see comes back
   flagged, not guessed** — `aiVideoAnalysisService.tsx` is the standing warning
   about what invented data costs when it reaches a customer-facing number.
3. **A review step, never a silent insert.** "14 material lines from Hammond
   Lumber, $2,318.44 — the document says $2,318.44" with per-line tick boxes.
   This is money going onto a document somebody signs.
4. **Reconcile, and say so when it does not.** If the lines do not sum to the
   document's own total, that is shown rather than inserted over.
5. **Insert at cost**, with `supplier` set and the attachment id kept on each
   line, so the original is one click away and the markup is applied once —
   the double-margin trap `draftFromEstimate` already calls out.

## The one decision I need from Eric

A supplier quote usually carries **our** negotiated price. The standing rule is
that a customer may see the vendor's own pricing and never our discounted rate.
So when the document shows our trade price, what should the customer's quote
show:

- **cost + the usual markup** (so our rate is never visible, and the markup does
  the work), or
- **the vendor's list price** where the document shows both, with the difference
  staying margin?

Everything else above follows the existing rules. This one is a pricing choice
and it belongs to him.

## Out of scope deliberately

Reading a document into **labour** or **subcontractor** lines works the same way
and the route is written to carry the section, but the review screen starts with
materials, because that is the case he has in his hand.

~~**Nothing in this file is approved and no code has been changed.**~~ — it was
approved and built; see the note at the top. Reading into **labour** or
subcontractor lines is still untouched, and the route already carries the
section, so that remains the one genuinely open piece.
