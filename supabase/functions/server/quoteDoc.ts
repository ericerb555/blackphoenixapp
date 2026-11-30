/**
 * The stored shape of a quote — and the whitelist that decides what survives.
 *
 * WHY IT IS A WHITELIST, AND WHY THAT KEEPS COSTING
 *
 * This rebuilds the record field by field, so anything not named here is
 * dropped on the way in, silently. That is a deliberate and good property —
 * a field added to a record later is absent by default rather than stored by
 * default — and it has now cost this project seven separate times. Read the
 * comments below: `workRequestId`, `jobId`, `status`, `signature`,
 * `pricingBasis` and the estimator’s own narrative each went missing the
 * same way, each discovered after a customer or Eric noticed something gone.
 *
 * THE SEVENTH WAS THE MONEY.
 *
 * MEASURED 2026-11-11: not one quote in production carried `overheadAmount`,
 * `profitAmount`, `contingencyAmount` or `preTaxTotal`, although the saved
 * company rates are 15/20/10/20 and `quote-generator.tsx` has stamped all of
 * them through `applyMargins` since 9 October. They were not missing because
 * nothing computed them. They were computed, sent, and dropped here — on the
 * POST that CREATES the quote, which is the only save a generated quote gets
 * before anybody opens it.
 *
 * So every quote this company has sent was priced at cost: no overhead, no
 * profit, no contingency. The line items came back afterwards because the
 * editor saves through index.tsx’s merging PUT handler, which is why the
 * loss was invisible — a quote with lines and subtotals and no margin looks
 * like a quote somebody chose not to mark up.
 *
 * It also explains `total` drifting from `totalCost`: `total` was on this
 * list and `totalCost` was not, so creation kept one and discarded the
 * other, and every later edit wrote the one this file had thrown away.
 *
 * WHY IT LIVES HERE NOW
 *
 * `quotes.tsx` imports `npm:hono@4.13.19 so nothing in it can be loaded by the
 * test runner — the function deciding which parts of a quote are allowed to
 * exist could not be asserted at all. Same move as `quoteMargins`,
 * `invoiceDraft`, `quoteCustomerPrice` and `quoteTotal` before it: pure,
 * dependency-free, and pinned by `tests/quoteDoc.test.ts`.
 *
 * ADDING A FIELD TO A QUOTE? ADD IT HERE TOO, or it will not be there
 * tomorrow.
 */
import { syncQuotePhases } from "./quotePhaseSync.ts";

export function normalizeQuoteDoc(input: any) {
  return {
    id: String(input.id || `Q-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`),
    type: input.type === "invoice" ? "invoice" : "estimate",
    number: String(input.number || ""),
    // Embedded client fields (may be empty — an unassigned quote).
    /**
     * WHO THE QUOTE IS FOR, under whichever spelling it arrived in.
     *
     * Eric, 2026-11-21: "yes fix the email".
     *
     * Three layers disagree about the name of this field — the pipeline item
     * says `customerEmail`, the quote record says `clientEmail`, and the
     * work request says `client_email` — and this whitelist named only one of
     * them. So a caller sending `customerEmail` had it dropped here, read
     * back as empty, and the quote addressed nobody.
     *
     * Folded into one field rather than stored twice: two spellings of the
     * same fact is how they come to disagree. `client*` wins because it is
     * what this list already kept and what every stored quote carries, and
     * every reader of `customerEmail` already falls back to it.
     */
    clientName: String(input.clientName || input.customerName || input.customer_name || ""),
    clientEmail: String(input.clientEmail || input.customerEmail || input.customer_email || ""),
    clientPhone: String(input.clientPhone || input.customerPhone || input.customer_phone || ""),
    clientAddress: String(input.clientAddress || ""),
    // Real link to a CRM customer, if one has been assigned.
    customerId: input.customerId ? String(input.customerId) : "",
    issueDate: String(input.issueDate || ""),
    dueDate: String(input.dueDate || ""),
    /**
     * When this stops being good for.
     *
     * `quoteToPdfDocument` reads it and the PDF prints "Valid until" from it —
     * and this whitelist did not name it, so every save dropped it and the line
     * never appeared on a document in its life. Found while planning the photo
     * estimator, which needs an expiry for a real reason: disposal rates and
     * fuel move, and a price with no end date is a promise nobody made.
     */
    validUntil: String(input.validUntil || ""),
    items: Array.isArray(input.items) ? input.items : [],
    // Subcontractor quotes folded into this quote — kept on OUR side (internal record).
    subQuotes: Array.isArray(input.subQuotes) ? input.subQuotes : [],
    // Design Studio round-trip: floor plan + design-extracted materials.
    floorPlanData: input.floorPlanData ?? null,
    designMaterials: Array.isArray(input.designMaterials) ? input.designMaterials : [],
    // Buildable plans & renderings (stored in Storage; metadata only here).
    deliverables: Array.isArray(input.deliverables) ? input.deliverables : [],
    notes: String(input.notes || ""),
    taxRate: Number(input.taxRate) || 0,
    /**
     * Where this quote came from.
     *
     * The pipeline has always sent `workRequestId` when it saves a quote, and
     * this function has always dropped it, because it rebuilds the record field
     * by field and that field was never listed. So "this quote came from that
     * request" was recorded nowhere, and every quote in the store has an empty
     * one. Keeping it costs a line.
     */
    workRequestId: input.workRequestId ? String(input.workRequestId) : "",
    /**
     * The job this quote belongs to.
     *
     * Listed here rather than attached afterwards because this function
     * rebuilds the record field by field, so anything not named is dropped on
     * the next save. A `jobId` that survives creation and vanishes on the first
     * edit is worse than never having one — the quote silently detaches from
     * the invoice raised against it.
     */
    jobId: input.jobId ? String(input.jobId) : "",
    /**
     * THE LEGACY TOTAL, WHICH MAY NEVER AGAIN DISAGREE WITH `totalCost`.
     *
     * Also sent by the pipeline and silently discarded until recently. The
     * deeper fault was that it is UNMAINTAINED: nothing recalculates it, so
     * once written it drifts as the lines change while `totalCost` is
     * recomputed on every edit.
     *
     * MEASURED 2026-11-11 on the three live quotes — every `totalCost`
     * reconciled to its own line items and not one `total` did:
     *
     *   Q-2026-0002   totalCost 12,978.98   total 11,193.40
     *   Q-2026-0003   totalCost 18,954.13   total 24,978.17
     *   Q-2026-0004   totalCost 11,508.66   total 11,301.55
     *
     * `handleConvertToContract` read `total || grandTotal || totalCost`, so
     * Q-2026-0003 would have been put on a contract six thousand dollars
     * over its own price. Every reader now prefers `totalCost` — but a
     * reader-side fix leaves the drift in the DATA, where the next caller
     * that reaches for the old spelling finds a wrong number waiting.
     *
     * So the two are pinned together at the point of writing: when there is
     * a maintained total, the legacy field IS it. Only a record with no
     * `totalCost` at all keeps whatever `total` it arrived with, because
     * that is a quote old enough that the legacy field is the only figure
     * it has and dropping it would leave nothing.
     */
    total: Number(input.totalCost) > 0
      ? Math.round(Number(input.totalCost) * 100) / 100
      : Number(input.total) || 0,
    /**
     * `approved` and `rejected` are the customer's decision, written by the
     * public signing route in index.tsx. They were missing from this list, so
     * the first save after an approval — a pipeline update, an edit in the
     * invoice builder — rewrote the quote as a draft and the approval vanished
     * with no error. A customer's signature is not something to lose quietly.
     */
    status: ["draft", "sent", "viewed", "approved", "rejected", "paid"].includes(input.status)
      ? input.status : "draft",
    /** The signature that goes with an approval, preserved for the same reason. */
    signature: input.signature ?? null,

    /**
     * WHAT PRICED THIS QUOTE, AND WHAT THE SERVER SAID ABOUT IT.
     *
     * Listed here for the same reason as `jobId` and `workRequestId` above:
     * this function rebuilds the record field by field, so anything unnamed is
     * dropped on the next save. That matters more than usual for these two,
     * because `send-to-customer` reads `pricingBasis` to decide whether a send
     * needs Eric's explicit acknowledgement. A basis that survived creation
     * and vanished on the first edit would silently switch that gate off, and
     * the quote most likely to be edited before sending is the one somebody is
     * fixing up.
     *
     *   estimator         the model's takeoff, repriced against the catalogue
     *   server-heuristic  the server's deterministic fallback, not repriced
     *   offline-demo      the local demo generator; demo figures
     *   photo-takeoff     read off the customer's own photographs and video by
     *                     `trash-estimator`, priced by `trashTakeoff.ts`
     *
     * `photo-takeoff` is deliberately NOT folded into `estimator`. A takeoff
     * read off photographs carries a different uncertainty from one read off a
     * drawing — nobody was in the room — and six months from now the two must
     * not be indistinguishable in the record.
     *
     * Absent is a real and permitted value: every quote saved before this
     * existed has none, and absence means unknown rather than unpriced.
     */
    pricingBasis: ["estimator", "server-heuristic", "offline-demo", "photo-takeoff"].includes(input.pricingBasis)
      ? input.pricingBasis
      : "",
    priceSummary: input.priceSummary ?? null,

    /**
     * What the estimator SAID, as opposed to what it costed.
     *
     * `normalizeDoc` is a whitelist — anything not named here is dropped on
     * the way in, silently — and none of this was named. So the estimator
     * produced a full account of the job and a phase-by-phase plan on every
     * single generate, the editor was handed them in memory, and the moment
     * the quote was saved and reopened they were gone.
     *
     * That is why "the description is not detailed enough" survived a prompt
     * rewrite: the text being judged was from the one place it still existed
     * — a freshly generated quote — and anything reopened had none at all.
     * Two different bugs wearing the same symptom.
     *
     *   aiSummary        the narrative scope, shown as "Scope of Work"
     *   processSteps     the phases, which the editor has always rendered and
     *                    which therefore vanished between sessions
     *   aiAssumptions    already rendered in "How this quote was built"
     *   intake           what it was priced FROM, so a quote reopened
     *                    tomorrow can still be regenerated rather than
     *                    restarted
     */
    /**
     * Notes for the crew, which the customer must never see.
     *
     * "a spot to add notes for my techs that only viewable from my side and
     * can never been seen buy the customer." The "never" is load-bearing and
     * is NOT enforced here — this field is stored like any other. What makes
     * it safe is `customerQuoteView`, the allowlist the share-link route
     * projects through: this field is not on it, so it cannot travel.
     *
     * Stated plainly because the temptation on reading this line is to assume
     * the secrecy lives with the storage. It does not. If anything ever
     * returns a raw quote record to an unauthenticated caller again, this
     * leaks with everything else, which is exactly what happened to the
     * `visible` flag before the projection existed.
     */
    internalNotes: String(input.internalNotes || ""),
    /**
     * Which sections the customer is shown — materials, labour, and the
     * written account of each phase, each switchable on its own.
     *
     * Enforced in `customerQuoteView`, not here: this only records the
     * choice. Every switch defaults ON so an existing quote shows exactly
     * what it always has, and only an explicit `false` withholds anything —
     * a missing or malformed value must never silently hide a customer's
     * line items from them.
     *
     * `lineDetail` was the two-value version of this and is read as a
     * fallback by the projection for quotes saved under it.
     */
    customerSections: {
      materials: input?.customerSections?.materials !== false,
      labor: input?.customerSections?.labor !== false,
      processDetail: input?.customerSections?.processDetail !== false,
      /*
       * Whether the payment schedule goes on the customer's copy.
       *
       * Absent means shown, like every switch beside it: a schedule exists
       * only because somebody built one, and the point of building it is
       * that the customer reads it. Only an explicit `false` takes it off —
       * which is what the editor writes when the schedule is still being
       * worked out and the quote needs to go out without fixing the draws.
       */
      paymentSchedule: input?.customerSections?.paymentSchedule !== false,
      /*
       * Whether the discount is ITEMISED to the customer. Never whether it
       * is applied — the price is the price, and a quote that charged the
       * discounted total while showing the list one would not add up.
       * This is the same distinction a hidden line item makes: charged,
       * not itemised.
       */
      discount: input?.customerSections?.discount !== false,
    },
    aiSummary: String(input.aiSummary || ""),
    aiAssumptions: Array.isArray(input.aiAssumptions) ? input.aiAssumptions : [],
    aiRegionalNote: String(input.aiRegionalNote || ""),
    aiConfidence: String(input.aiConfidence || ""),
    /**
     * EVERY PHASE A LINE NAMES IS A STAGE OF THE JOB.
     *
     * The estimator writes a `phase` onto a line without always adding it to
     * the steps. Nothing breaks — every consumer copes by appending the
     * unlisted phase after the listed ones — but it lands at the END of the
     * document, past a page break, reading as an appendix to work it is in
     * the middle of. On Q-2026-0002 that put $2,633.19 of real work after the
     * story, and adding up the first page came to $10,032.94 against a total
     * of $12,666.13.
     *
     * Fixing it HERE means every save repairs the record rather than every
     * reader working around it. `syncQuotePhases` adds nothing but the name,
     * removes and reorders nothing that was already there, and moves no money
     * — the draws come from the lines, so a phase that had a draw still has
     * the same one.
     */
    processSteps: syncQuotePhases(input).steps,
    intake: input.intake ?? null,
    /**
     * What the home owner is supplying themselves.
     *
     * THIS WAS BEING THROWN AWAY. The editor had the field, recalculated the
     * total with it, and posted it — and `normalizeDoc` is a whitelist, so
     * the server dropped it on the floor. Reload the quote and the owner's
     * own flooring had vanished and the total had sprung back up by the
     * amount of it. The feature looked finished and persisted nothing.
     *
     * The amount is forced POSITIVE and absolute. Being a credit is the
     * record type, not the sign of a number somebody typed; a negative here
     * would be subtracted twice by anything that already knows these come
     * off the materials figure.
     */
    credits: Array.isArray(input.credits)
      ? input.credits.slice(0, 100).map((credit: any, i: number) => ({
          id: String(credit?.id || `credit-${i + 1}`).slice(0, 120),
          description: String(credit?.description || '').slice(0, 300),
          amount: Math.abs(Number(credit?.amount)) || 0,
          reason: String(credit?.reason || '').slice(0, 500),
          // Absent means included; only an explicit false takes it off.
          ...(credit?.included === false ? { included: false } : {}),
        }))
      : [],
    creditsSubtotal: Math.abs(Number(input.creditsSubtotal)) || 0,
    /**
     * The payment schedule: the deposit and the per-phase draws this job is
     * billed in. Invoices are raised against these, so this is the record of
     * what the customer agreed to pay and when.
     *
     * STORED, NOT RECOMPUTED. The schedule is generated from the quote's
     * phases, but once it has gone to a customer it is a commitment and must
     * not drift because somebody later edited a line item. A regenerate is an
     * explicit action in the editor, not a side effect of saving.
     *
     * Every field is coerced rather than trusted. An administrator may legit-
     * imately set any amount here — it is their contract — but a malformed
     * draw that reaches the invoice builder as a string or a NaN turns into
     * an invoice for "$NaN", and that is a document somebody sends.
     *
     * `status` is clamped to the three it can be, so a client cannot invent
     * a state the schedule panel has no rendering for.
     */
    paymentSchedule: Array.isArray(input.paymentSchedule)
      ? input.paymentSchedule.slice(0, 60).map((draw: any, i: number) => ({
          id: String(draw?.id || `draw-${i + 1}`).slice(0, 120),
          type: ['deposit', 'phase', 'balance'].includes(String(draw?.type))
            ? String(draw.type)
            : 'phase',
          phase: draw?.phase == null ? null : String(draw.phase).slice(0, 200),
          label: String(draw?.label || '').slice(0, 200),
          amount: Number.isFinite(Number(draw?.amount)) ? Number(draw.amount) : 0,
          phaseValue: Number.isFinite(Number(draw?.phaseValue)) ? Number(draw.phaseValue) : undefined,
          depositCredit: Number.isFinite(Number(draw?.depositCredit)) ? Number(draw.depositCredit) : undefined,
          trigger: String(draw?.trigger || '').slice(0, 300),
          status: ['pending', 'invoiced', 'paid'].includes(String(draw?.status))
            ? String(draw.status)
            : 'pending',
          invoiceId: draw?.invoiceId ? String(draw.invoiceId).slice(0, 120) : undefined,
          /**
           * WHEN IT WAS PAID, AND BY WHICH PAYMENT.
           *
           * `withDrawPaid` writes these when a draw is settled from the quote
           * link. This whitelist did not name them, so `status: 'paid'`
           * survived an editor save and the two fields that say WHEN and
           * PROVE IT did not — the thread from the money back to the record,
           * gone the next time anybody touched the quote. That is the eighth
           * field this normaliser has quietly eaten; see the header.
           */
          paidAt: draw?.paidAt ? String(draw.paidAt).slice(0, 40) : undefined,
          paymentId: draw?.paymentId ? String(draw.paymentId).slice(0, 120) : undefined,
        }))
      : [],

    /**
     * That somebody chose to send this knowing it was not priced from real
     * figures.
     *
     * Always null here, and restored from the STORED record by the caller
     * below. `normalizeDoc` is handed `{...existing, ...input}`, so a value
     * read off its argument could have come from the request body — and this
     * field is the record of a decision an administrator made, which a client
     * must never be able to assert for itself. Written only by
     * `send-to-customer`.
     */
    unpricedSendAcknowledged: null as null | { by: string; at: string; basis: string },

    /**
     * THE LINE ITEMS AND WHAT THEY COME TO.
     *
     * None of this was named, so the POST that creates a quote stored it
     * without its materials, its labour, any subtotal, the tax or the total.
     * The editor’s first save put the lines back through a different route,
     * which is the only reason the loss was survivable and the only reason
     * nobody saw it.
     */
    materials: Array.isArray(input.materials) ? input.materials : [],
    labor: Array.isArray(input.labor) ? input.labor : [],
    additionalCosts: Array.isArray(input.additionalCosts) ? input.additionalCosts : [],
    materialsSubtotal: Number(input.materialsSubtotal) || 0,
    laborSubtotal: Number(input.laborSubtotal) || 0,
    additionalCostsSubtotal: Number(input.additionalCostsSubtotal) || 0,
    taxAmount: Number(input.taxAmount) || 0,
    /**
     * `totalCost` is the maintained total — the one the editor recomputes on
     * every edit and the one `quoteTotal` believes first. `total` above is
     * the legacy spelling, and it was the only one of the two this list kept.
     */
    totalCost: Number(input.totalCost) || 0,

    /**
     * THE MARGIN. The reason the company was quoting at cost.
     *
     * Percentages and amounts both, because they answer different questions
     * and the second cannot always be recovered from the first: the PDF’s
     * per-phase markup reads the percents, "How this quote was built" reads
     * the amounts, and `quoteCustomerPrice` spreads the markup into what the
     * customer is shown using the rates. A quote that kept the amounts and
     * lost the rates would show a price nothing on the page could explain.
     *
     * ABSENT STAYS ABSENT — zero, not a default. `applyMargins` defaults a
     * missing rate to 10/10/5 when it PRICES a job, which is a decision made
     * once at pricing time. Reinstating it here would invent margin on a
     * hand-built quote that never had any, every time it was saved.
     */
    directCost: Number(input.directCost) || 0,
    /*
     * HOW MUCH OF `directCost` IS BURDEN.
     *
     * `directCost` is materials + (labour + burden) + soft costs, and
     * `laborSubtotal` deliberately stays the WAGE bill. Without this
     * figure the two cannot be reconciled: the rows are short of
     * `directCost` by an amount the record does not name.
     *
     * That is not theoretical. It printed Q-2026-0006 at $10,827.13 under
     * a total of $13,345.11, because the burden had to be INFERRED and
     * the inference was that the missing money was work removed from the
     * quote. `laborBurdenPercent` below is the override and has to treat
     * absent and zero differently; this is a computed amount, so it reads
     * `|| 0` like every other money field here.
     */
    laborBurdenAmount: Number(input.laborBurdenAmount) || 0,
    overheadPercent: Number(input.overheadPercent) || 0,
    overheadAmount: Number(input.overheadAmount) || 0,
    profitPercent: Number(input.profitPercent) || 0,
    profitAmount: Number(input.profitAmount) || 0,
    contingencyPercent: Number(input.contingencyPercent) || 0,
    contingencyAmount: Number(input.contingencyAmount) || 0,
    preTaxTotal: Number(input.preTaxTotal) || 0,

    /**
     * THE PER-QUOTE LABOUR BURDEN, AND THE ONE FIELD HERE THAT IS NOT `|| 0`.
     *
     * Eric: "i should be able to edit each project and tweek the number
     * within my quote editor."
     *
     * `null` means this quote inherits the company rate and keeps inheriting
     * it when that changes. A NUMBER means this job was decided on its own,
     * and `0` is a real decision — no burden on this one — which must not
     * quietly regain a burden the next time somebody edits the settings.
     *
     * Every other money field on this list reads `Number(x) || 0`, which
     * collapses absent and zero into the same value. Doing that here would
     * stamp an explicit zero override onto every quote ever saved, and the
     * company rate would then reach nothing at all — the failure would look
     * exactly like the burden never having been built.
     *
     * So: absent stays absent. `laborBurden.hasBurdenOverride` is the one
     * place that decides what counts as set, and it tests presence before
     * value for the same reason.
     */
    laborBurdenPercent:
      input.laborBurdenPercent === null || input.laborBurdenPercent === undefined
      || input.laborBurdenPercent === ""
      || !Number.isFinite(Number(input.laborBurdenPercent))
      || Number(input.laborBurdenPercent) < 0
        ? null
        : Number(input.laborBurdenPercent),

    /**
     * What the customer signed for, stamped by the signing route.
     *
     * Named here for the same reason as `signature` above: a save after an
     * approval would otherwise drop the agreed price and the discount that
     * produced it, and every invoice raised afterwards would quietly go back
     * to the list price.
     */
    /**
     * HOURS SPENT FROM A MAINTENANCE PLAN against this quote.
     *
     * Named here or the next save drops it, like the seven before it. It is
     * an INTENTION, not a debit: the plan balance moves when the work is
     * invoiced through /maintenance-plans/:id/log-hours, because a quote the
     * customer never accepts must not spend their hours.
     *
     * Coerced rather than trusted — a NaN here becomes a deduction of  on
     * a document somebody sends.
     */
    planHours: input?.planHours && Number(input.planHours.hours) > 0
      ? {
          planId: String(input.planHours.planId || '').slice(0, 120),
          planName: String(input.planHours.planName || '').slice(0, 200),
          hours: Math.round((Number(input.planHours.hours) || 0) * 100) / 100,
          rate: Math.round((Number(input.planHours.rate) || 0) * 100) / 100,
          amount: Math.round((Number(input.planHours.amount) || 0) * 100) / 100,
          basis: input.planHours.basis === 'plan-overage-rate' ? 'plan-overage-rate' : 'quote-rate',
        }
      : null,
    agreedTotal: Number(input.agreedTotal) || 0,
    agreedAt: String(input.agreedAt || ""),
    agreedDiscount: input.agreedDiscount ?? null,
    createdAt: String(input.createdAt || new Date().toISOString()),
    updatedAt: new Date().toISOString(),
  };
}
