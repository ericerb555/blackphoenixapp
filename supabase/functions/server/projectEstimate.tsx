/**
 * The pricer, for work that is not junk.
 *
 * Eric, 2026-12-08: *"lets upgrade the junk pricer to also to all construction
 * projects"*, with *"account for the construction. give a price but suggest a
 * visit for a propper estimate, 3 a day, 30 day expire but estimates will need
 * approval by us"*.
 *
 * WHAT IS NEW HERE IS THE DOOR, NOT THE ESTIMATOR
 *
 * `runEstimator` has priced construction since it was written, and it is the
 * estimator the office already uses: a work request auto-drafts through it and
 * the design centre's takeoff panels price against the same saved figures. It
 * was reachable from staff screens and from nowhere a customer could stand.
 *
 * So this route is: who is asking, how often they may ask, what they are told
 * about the number, and the record. The prompt, the takeoff and the margins are
 * all somebody else's job — `quote-generator.tsx`, `repriceEstimate.ts` and
 * `quotePricingContext.ts` respectively.
 *
 * AND IT IS PRICED WITH ERIC'S FIGURES, which is the whole reason the five-arg
 * call is used. `loadQuotePricingContext` gathers the company's labour rates,
 * the saved margins and the productivity measured from finished jobs; the
 * repricer replaces the model's invented unit costs with the catalogue's, and
 * `ctx.settings` is what `marginRatesFor` reads so the company's overhead and
 * profit win over anything the model volunteered. `quotePricingContext.ts`
 * exists because one of the two existing callers forgot half of that and
 * quoted at the model's guesses for weeks.
 *
 * AN ACCOUNT IS REQUIRED, and that is Eric's answer to the cost of this. The
 * junk read stays open to anybody — *"anyone can try the pricer"* — because a
 * sofa is cheap to price and a loop is bounded by the hashed-IP day counters in
 * `anonPricer.ts`. A full construction estimate is a far larger call and a far
 * more attractive thing to run in a loop, so it sits behind a name and a
 * three-a-day ceiling.
 */
import { Hono } from "npm:hono@4.13.19";
import * as kv from "./kv_store.tsx";
import { verifiedActor } from "./requireStaff.ts";
import { runEstimator } from "./quote-generator.tsx";
import { repriceEstimate } from "./repriceEstimate.ts";
import { loadQuotePricingContext, repricerDeps } from "./quotePricingContext.ts";
import { dayStamp } from "./anonPricer.ts";
import {
  constructionEstimateFrom, constructionDayKey, officeApproved,
  CONSTRUCTION_DAILY_LIMIT, ESTIMATE_VALID_DAYS, SITE_VISIT_TERMS,
} from "./constructionEstimate.ts";

export const projectEstimateRouter = new Hono();

const str = (v: unknown) => String(v ?? "").trim();

/** The record the office reads, minus the working the customer must not see. */
function withoutInternal(estimate: any) {
  const { internal: _internal, ...rest } = estimate || {};
  return rest;
}

/**
 * GET /project-estimate/terms — the words, before the number.
 *
 * Fetched rather than written into the page so there is ONE copy of the
 * promise. A tick box asking somebody to accept terms the screen is reciting
 * from memory is how the screen and the record end up saying different things.
 *
 * Behind the account wall like everything else here, which costs nothing: a
 * construction estimate needs an account anyway, so by the time this is read
 * the visitor has one.
 */
projectEstimateRouter.get("/terms", async (c: any) => {
  const who = await verifiedActor(c);
  if (!who?.email) return c.json({ success: false, error: "Sign in to price a project." }, 401);
  return c.json({
    success: true,
    terms: SITE_VISIT_TERMS,
    dailyLimit: CONSTRUCTION_DAILY_LIMIT,
    validDays: ESTIMATE_VALID_DAYS,
  });
});

/**
 * POST /project-estimate/price — a price, and the sentence that goes with it.
 *
 * THE ACKNOWLEDGEMENT IS REQUIRED AND IT IS RECORDED. Eric's instruction was
 * that the estimate must STATE that we will visit and approve the scope.
 * Showing that on a screen is not evidence a year later in an argument about
 * what somebody was told, so the tick is a precondition here and its timestamp
 * goes on the record.
 *
 * THE COUNTER IS WRITTEN BEFORE THE MODEL IS CALLED, deliberately. The
 * expensive thing is the call, so a crash between the two must cost the visitor
 * an attempt rather than cost us an uncounted estimate — the same way round
 * `anonPricer.ts` reasons about its own ceilings.
 */
projectEstimateRouter.post("/price", async (c: any) => {
  const who = await verifiedActor(c);
  if (!who?.email) {
    return c.json({
      success: false,
      error: "Create an account or sign in to price a construction project. "
        + "The junk and demolition pricer needs no account.",
      needsAccount: true,
    }, 401);
  }

  const body = await c.req.json().catch(() => ({}));

  const description = str((body as any)?.description).slice(0, 4000);
  if (description.length < 20) {
    return c.json({
      success: false,
      error: "Tell us what the job is — what you want done, roughly how big, and "
        + "anything already there that has to come out. A sentence is not enough to price.",
    }, 400);
  }

  if ((body as any)?.acknowledged !== true) {
    return c.json({ success: false, error: "The estimate terms have to be accepted first.", terms: SITE_VISIT_TERMS }, 400);
  }

  /* Three a day, per account, with the date in the key — nothing to reset. */
  const key = constructionDayKey(who.email, dayStamp(new Date().toISOString()));
  const used = Number(await kv.get(key).catch(() => 0)) || 0;
  if (used >= CONSTRUCTION_DAILY_LIMIT) {
    return c.json({
      success: false,
      error: `That is ${CONSTRUCTION_DAILY_LIMIT} project estimates today, which is the daily limit. `
        + "Ask us for a site visit and we will price the next one properly.",
      limitReached: true,
    }, 429);
  }
  await kv.set(key, used + 1);

  const now = new Date().toISOString();
  const id = `est_${Date.now()}_${crypto.randomUUID().slice(0, 6)}`;

  try {
    /*
     * The company's own prices, gathered once. See the note at the top: all
     * five arguments, because the fourth and fifth are the difference between
     * Eric's margins and a model's habit.
     */
    const ctx = await loadQuotePricingContext();

    const location = [str((body as any)?.address), str((body as any)?.zip)]
      .filter(Boolean).join(", ");

    const { estimate: priced, usedAI } = await runEstimator(
      {
        title: str((body as any)?.title) || str((body as any)?.serviceType) || "Project",
        serviceType: str((body as any)?.serviceType) || "General construction",
        description,
        location,
        /*
         * No `estimatedValue`. The prompt uses it to infer dimensions when
         * none are given, and a figure the customer typed as a budget would
         * then shape the takeoff — which is how an estimate comes back at
         * whatever somebody said they wanted to spend.
         */
        extra: [
          str((body as any)?.extra),
          Array.isArray((body as any)?.media) && (body as any).media.length
            ? `The customer attached ${(body as any).media.length} photograph(s) of the site.`
            : "",
        ].filter(Boolean).join("\n"),
      },
      (raw: any) => repriceEstimate(raw, repricerDeps(ctx)),
      ctx.factors,
      {},
      ctx.settings,
    );

    const record = constructionEstimateFrom(priced, {
      id,
      now,
      customerEmail: who.email,
      description,
      serviceType: str((body as any)?.serviceType) || "General construction",
      title: str((body as any)?.title),
      address: str((body as any)?.address),
      zip: str((body as any)?.zip),
      /* Refs only. A data URI on a record is destroyed by `stripBase64` on the
         way past, so an inline photograph would silently vanish. */
      media: (Array.isArray((body as any)?.media) ? (body as any).media : [])
        .map(str).filter((m: string) => m.startsWith("storage://")),
      acknowledgedAt: now,
      usedAI: Boolean(usedAI),
    });

    await kv.set(`estimate:${id}`, record);
    console.log(
      `[project-estimate] ${who.email} priced ${record.serviceType} at ${record.cost.likely}`
      + ` (${used + 1}/${CONSTRUCTION_DAILY_LIMIT} today, usedAI ${record.usedAI})`,
    );

    return c.json({ success: true, estimate: withoutInternal(record), terms: SITE_VISIT_TERMS });
  } catch (err: any) {
    console.log(`[project-estimate] could not price for ${who.email}:`, err?.message || err);
    return c.json({
      success: false,
      error: "That could not be priced automatically. Ask us for a site visit and we will do it by hand.",
    }, 500);
  }
});

/**
 * POST /project-estimate/:id/approve — somebody here agrees the figure.
 *
 * Eric, 2026-12-08: *"estimates will need approval by us"*. Until this runs,
 * `officeApproval` is pending and the estimate says on every screen that it is
 * not firm.
 *
 * IT DOES NOT CHANGE THE PRICE. Approving means "we have looked at this and it
 * covers the job". Changing what it says is a different act and it belongs in
 * the quote editor, where the figures are editable and the change is recorded —
 * which the Open-in-quote-editor button on the estimate queue reaches.
 *
 * ADMINISTRATORS ONLY, from `app_metadata`: approving a price is the company
 * committing to it.
 */
projectEstimateRouter.post("/:id/approve", async (c: any) => {
  const who = await verifiedActor(c);
  if (!who?.email) return c.json({ success: false, error: "Sign in required." }, 401);

  const id = str(c.req.param("id"));
  const record = (await kv.get(`estimate:${id}`).catch(() => null)) as any;
  if (!record) return c.json({ success: false, error: "No such estimate." }, 404);

  /*
   * `verifiedActor` already resolved the role through `trustedRole` on the
   * stored user — the same list `isTrustedAdmin` reads, and never the token's
   * own metadata copy, which the browser can write.
   */
  if (!who.admin) {
    return c.json({ success: false, error: "Administrator access is required to approve an estimate." }, 403);
  }

  if (officeApproved(record)) {
    return c.json({ success: true, already: true, estimate: withoutInternal(record) });
  }

  const now = new Date().toISOString();
  const next = {
    ...record,
    officeApproval: {
      status: "approved",
      at: now,
      by: who.email,
      ...(str((c.req.query("note"))) ? { note: str(c.req.query("note")).slice(0, 500) } : {}),
    },
    /*
     * The flag and the reasons STAY. A site visit having been agreed is not the
     * same as it having happened, and the customer's page should keep saying
     * what it says until somebody has actually been. What changes here is that
     * the office has signed off the figure.
     */
    status: "confirmed",
    updatedAt: now,
  };
  await kv.set(`estimate:${id}`, next);
  console.log(`[project-estimate] ${who.email} approved ${id} at ${record?.cost?.likely}`);

  return c.json({ success: true, estimate: withoutInternal(next) });
});

export default projectEstimateRouter;
