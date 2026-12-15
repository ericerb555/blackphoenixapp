/**
 * Every AI agent this platform has, declared rather than observed.
 *
 * WHY A DECLARATION AND NOT A QUERY
 *
 * The Systems tab answers "which agents ran in the last 24 hours", which is a
 * different question and a worse one: an agent that never runs does not appear,
 * and never running is exactly the condition worth knowing about. On
 * 2026-11-11 twelve of the seventeen below had no ledger rows at all. Two were
 * broken — `marketing-assets` asked for a model OpenAI had retired and got a
 * 404, `vision-read` used JSON mode without the word "json" and got a 400 —
 * and both had been failing silently for as long as anyone had been calling
 * them. The other ten worked fine and simply had not been used. Nothing in the
 * application could tell those two groups apart, which is the hole this file
 * exists to close.
 *
 * So: this list is the truth about what SHOULD exist, `ai_call_log` is the
 * truth about what DID run, and `reconcile()` puts them side by side. An entry
 * here with no calls is a question. A ledger label with no entry here is drift
 * — somebody added an agent and told nobody, and it will be invisible to this
 * file the same way those twelve were invisible to the Systems tab.
 *
 * WHAT `delegable` MEANS, AND WHY MOST THINGS ARE NOT
 *
 * Phoenix can call a delegable agent on the owner's behalf. The line is drawn
 * at side effects, not at risk: a delegable route GENERATES or ANALYSES and
 * commits nothing. Drafting ad copy is delegable; capturing a lead, raising a
 * quote and sending anything are not, and they stay behind the approval queue
 * where a person taps approve.
 *
 * Every `example` below was sent to production on 2026-11-11 and came back
 * `200`. They are recorded because three of this file's routes rejected a
 * plausible-looking payload first time — an agent that gets a 400 for the
 * wrong reason looks identical to one that is broken, and that confusion is
 * what cost a day here already.
 */

export type AgentDomain =
  | 'assistant' | 'marketing' | 'store' | 'exchange' | 'quoting'
  | 'intake' | 'blueprints' | 'permits' | 'plans' | 'content'
  | 'sales' | 'bids'
  /*
   * Added 2026-12-07 with the three agents that had been running undeclared.
   *
   * `money` rather than folding receipt-reader into `quoting`: a quote is what
   * we charge and a receipt is what we paid, and this list is read back to
   * Eric when he asks what the agents do. `design` rather than `blueprints`
   * for the same reason — blueprints are read, a design is built.
   *
   * A domain that nearly fits is worse than a new one here, because the
   * grouping IS the answer Phoenix gives.
   */
  | 'money' | 'design'
  /*
   * Added 2026-12-15 with `property-inspections`, which belongs to none of the
   * others: an inspection is not a permit, not a plan and not a quote. The
   * grouping IS the answer Phoenix gives when Eric asks what the agents do, so
   * a domain that nearly fits is worse than a new one.
   */
  | 'property';

export interface Delegation {
  /** Path under the edge function. Resolved from here, NEVER from the model. */
  route: string;
  /** What the body must carry, in words the model can act on. */
  input: string;
  /** A body known to return 200, so a failure is about the agent and not the call. */
  example: Record<string, unknown>;
}

export interface DeclaredAgent {
  /** The ledger label. This is the join key against `ai_call_log.agent`. */
  agent: string;
  domain: AgentDomain;
  /** One line: what it is for. */
  does: string;
  /** Where it lives. `null` when nothing reaches it. */
  route: string | null;
  /** Front-end components that call it, for tracing a dead agent back to a screen. */
  ui: string[];
  /**
   * `live` — reachable and proven to answer.
   * `unwired` — built on the server, nothing in the application calls it.
   */
  state: 'live' | 'unwired';
  /** Present only when Phoenix may invoke it himself. See the header. */
  delegable?: Delegation;
  note?: string;
}

export const AGENTS: readonly DeclaredAgent[] = [
  /* ── Phoenix himself. Not delegable: he would be calling himself. ──────── */
  {
    agent: 'phoenix-chat', domain: 'assistant',
    does: 'The owner-facing assistant: reads the business and proposes actions.',
    route: '/phoenix/chat', ui: ['PhoenixConsole', 'PhoenixAssistant'], state: 'live',
  },
  {
    agent: 'phoenix-ears', domain: 'assistant',
    does: 'Transcribes what the owner says into the console.',
    route: '/phoenix/transcribe', ui: ['PhoenixConsole'], state: 'live',
  },
  {
    agent: 'phoenix-voice', domain: 'assistant',
    does: 'Speaks his replies aloud.',
    route: '/phoenix/speak', ui: ['PhoenixConsole'], state: 'live',
  },

  /* ── Commit something, so they stay behind the approval queue. ─────────── */
  {
    agent: 'leads', domain: 'sales',
    does: 'Reads an inbound enquiry and files it as a lead.',
    route: '/leads/capture', ui: ['LeadsHub'], state: 'live',
    note: 'Writes a lead record. Propose, do not call.',
  },
  {
    agent: 'quote-generator', domain: 'quoting',
    does: 'Drafts a quote from a description of the work.',
    route: '/auto-generate-quote', ui: ['QuoteBuilder'], state: 'live',
    note: 'A quote becomes a contract and then an invoice. Staff act, never an agent acting alone.',
  },
  {
    agent: 'trash-estimator', domain: 'quoting',
    does: 'Reads photographs and video frames of a load and reports what is there, twice — once to read it and once to verify the count.',
    route: '/trash-estimator/read', ui: ['CustomerPortalView'], state: 'live',
    note:
      'Two passes over the same images; the second one de-duplicates and drops what it cannot see. ' +
      'Never asked for a price — trashTakeoff.ts does the money. Not delegable: it writes a ' +
      'customer-facing estimate record, so Phoenix must not be able to call it.',
  },
  {
    agent: 'deck-surveyor', domain: 'quoting',
    does: 'Reads frames of an EXISTING deck and reports what is physically there — joists, boards, risers, footings, posts — twice, once to read and once to verify the count.',
    route: '/deck-survey/read', ui: ['QuoteToContractEditor'], state: 'live',
    note:
      'Asked only for COUNTS, never a dimension: deckFromObservation derives height from the '
      + 'riser count against the code band, width from joist spacing and depth from board count, '
      + 'because lumber is standard. A dimension it invented would become framing, a permit packet '
      + 'and a price. Not delegable: it writes a survey a quote is built from, so Phoenix must not '
      + 'be able to call it.',
  },
  {
    agent: 'ai-guide', domain: 'intake',
    does: 'Interviews a customer until their work request is quotable.',
    route: '/ai-guide-chat', ui: ['ClientWorkRequestForm', 'IntakeGuide'], state: 'live',
    note: 'Signed-in only, by Eric\'s decision on 2026-11-10. Conversational and tied to one '
      + 'in-flight form, so there is nothing for Phoenix to usefully call.',
  },

  /* ── Generate or analyse, commit nothing. Phoenix may call these. ──────── */
  {
    agent: 'marketing-assets', domain: 'marketing',
    does: 'Writes ad copy, product descriptions and SEO text.',
    route: '/marketing-assets/generate-description', ui: ['AdStudio'], state: 'live',
    delegable: {
      route: '/marketing-assets/generate-description',
      input: 'productName, productDescription, tone, context',
      example: {
        productName: 'Composite Deck Build',
        productDescription: 'Pressure-treated 12x16 deck',
        tone: 'persuasive', context: 'service_promo',
      },
    },
    note: 'Asked for the retired model `gpt-4` until 2026-11-11 and 404ed on every call.',
  },
  {
    agent: 'social-media', domain: 'marketing',
    does: 'Rewrites a post for a different platform.',
    route: '/social/ai-repurpose', ui: ['SocialMediaHub'], state: 'live',
    delegable: {
      route: '/social/ai-repurpose',
      input: 'originalContent, sourcePlatform, targetPlatform',
      example: {
        originalContent: 'We just finished a kitchen remodel in Salem NH.',
        sourcePlatform: 'instagram', targetPlatform: 'linkedin',
      },
    },
    note: 'Returns a caption. Publishing it is a separate, approved act.',
  },
  {
    agent: 'dropshipper', domain: 'store',
    does: 'Suggests retail prices for stock against a target margin.',
    route: '/dropshipper/inventory/suggest-pricing', ui: ['MultiDropshipperManager'], state: 'live',
    delegable: {
      route: '/dropshipper/inventory/suggest-pricing',
      input: 'items (each needs sku and cost > 0), minMarginPct',
      example: { items: [{ sku: 'TEST-1', name: 'Widget', cost: 10 }], minMarginPct: 20 },
    },
    note: 'Suggests only. Applying a price is a separate act. An item without a sku is refused.',
  },
  {
    agent: 'exchangeAssistantRoutes', domain: 'exchange',
    does: 'Answers questions about Exchange listings and territories.',
    route: '/exchange/assistant', ui: ['ExchangePlaces'], state: 'live',
    delegable: {
      route: '/exchange/assistant',
      input: 'ask (2-500 chars), optional territory',
      example: { ask: 'Which towns are covered?' },
    },
    note: 'Drops any listing id the model did not retrieve — the output allowlist the rest should copy.',
  },
  {
    agent: 'permit-ai', domain: 'permits',
    does: 'Answers New Hampshire permitting and code questions.',
    route: '/permit-ai/chat', ui: ['PermitAI', 'MaterialsCenter'], state: 'live',
    delegable: {
      route: '/permit-ai/chat',
      input: 'message, optional workType, address, history',
      example: { message: 'Do I need a permit for a deck in Salem NH?' },
    },
  },
  {
    agent: 'plan-builder', domain: 'plans',
    does: 'Assembles a maintenance plan from the service catalogue.',
    route: '/plan-builder/generate', ui: ['PlanBuilderTab'], state: 'live',
    delegable: {
      route: '/plan-builder/generate',
      input: 'needs, catalog (non-empty), frequencies, skillLevels',
      example: {
        needs: 'quarterly gutter and roof upkeep',
        catalog: [{ id: 's1', name: 'Gutter cleaning', price: 150 }],
        frequencies: ['quarterly'], skillLevels: ['standard'],
      },
    },
    note: 'An empty catalog is refused with "No services are available" — that is the payload, not a fault.',
  },
  {
    agent: 'video-studio', domain: 'content',
    does: 'Suggests trims and an aspect ratio for a clip.',
    route: '/video/ai-edit', ui: ['EnterpriseContentCenter'], state: 'live',
    delegable: { route: '/video/ai-edit', input: 'duration in seconds', example: { duration: 60 } },
  },
  {
    agent: 'blueprint-analysis', domain: 'blueprints',
    does: 'Reads blueprints for rooms, square footage and linear footage.',
    route: '/ai/analyze-blueprints', ui: ['BlueprintImport', 'ClientWorkRequestForm'], state: 'live',
    delegable: {
      route: '/ai/analyze-blueprints',
      input: 'blueprints: [{ filename, base64 }] — the key is base64 or url, NOT data',
      example: { blueprints: [{ filename: 'plan.png', base64: '<base64>' }], analysisType: 'comprehensive' },
    },
  },
  {
    agent: 'ai-floorplan', domain: 'blueprints',
    does: 'Reads a floor plan image or video into rooms and dimensions.',
    route: '/ai-floorplan/analyze-image', ui: ['AIVideoUpload'], state: 'live',
    delegable: {
      route: '/ai-floorplan/analyze-image',
      input: 'imageBase64 or imageUrl, analysisType',
      example: { imageBase64: '<base64>', analysisType: 'full-analysis' },
    },
    note: 'Returns 500 "Failed to parse AI analysis" when the model declines an unreadable image.',
  },
  {
    agent: 'vision-read', domain: 'blueprints',
    does: 'Reads any supplied image and answers a question about it.',
    route: '/ai/vision', ui: ['AIBlueprintAnalyzer'], state: 'live',
    delegable: {
      route: '/ai/vision',
      input: 'messages: [{ content: [{type:text,...},{type:image,source:{media_type,data}}] }]',
      example: {
        messages: [{
          content: [
            { type: 'text', text: 'What is in this image?' },
            { type: 'image', source: { media_type: 'image/png', data: '<base64>' } },
          ],
        }],
      },
    },
    note: 'CONFABULATES on an unreadable image rather than refusing — a 1x1 blank PNG came back '
      + 'described in confident detail as a snack packet. Treat a reading of a poor scan as a '
      + 'claim to check, never as a measurement.',
  },

  /* ── Running in production, and this file did not know about them. ─────── */
  /*
   * DECLARED 2026-12-07, after reconciling the ledger against this list.
   *
   * All three had been writing to `ai_call_log` while absent from here —
   * `design-assistant` as recently as 5 December and `receipt-reader` on the
   * 4th. The header above calls that drift and says why it matters, and the
   * cost was concrete: asked "what agents do we have", Phoenix answered from
   * this list and omitted three that exist and run. An agent nobody declared
   * is one nobody can delegate to and nobody counts.
   */
  {
    agent: 'receipt-reader', domain: 'money',
    does: 'Reads a photographed receipt into a cost line on a job.',
    route: '/job-financials/read-receipt', ui: ['JobDetail'], state: 'live',
    note: 'NOT delegable: it writes a cost onto a job, and a model deciding what a receipt '
      + 'says is a number that lands in a budget. A person presses the button.',
  },
  {
    agent: 'vendor-quote-reader', domain: 'money',
    does: "Reads a supplier's quote — PDF or a photograph of one — into proposed "
      + "material costs on ours, matched line by line.",
    route: '/quotes/:quoteId/attachments/:id/read-vendor-quote',
    ui: ['QuoteAttachmentsPanel'], state: 'live',
    note: 'Declared with the route rather than after it. NOT delegable, for a stronger '
      + 'reason than receipt-reader: it reads what WE PAY and sits beside what the CUSTOMER '
      + 'is charged, and those are separate fields on one material. It can only ever propose '
      + 'a unitCost — see vendorQuoteLines.ts, where a test holds the file to that — and a '
      + 'person ticks each row. A model allowed to run this unattended could re-price a '
      + 'signed quote off cost instead of off the market.',
  },
  {
    agent: 'design-assistant', domain: 'design',
    does: 'Answers questions inside the design centre about the model being built.',
    route: '/design-assistant/ask', ui: ['DesignAssistant', 'AIDiagnosticsCenter'], state: 'live',
    note: 'Takes its model from DESIGN_ASSISTANT_MODEL, defaulting to claude-opus-5. '
      + 'Not delegable yet: it answers about the CAD model the caller has open, so it needs '
      + 'that context and Phoenix has no way to supply it.',
  },
  {
    agent: 'phoenix-web', domain: 'assistant',
    does: 'Reads the open web for Phoenix, through a cheaper model that holds no tools.',
    /*
     * No route of its own on purpose. It is Phoenix's `web_answer` tool, run
     * inside `/phoenix/chat` by `webAnswer.ts` — the isolation is the point,
     * so the pages never enter Phoenix's transcript. Declared with a null
     * route because "reachable by itself" would be false.
     */
    route: null, ui: ['PhoenixConsole', 'PhoenixAssistant'], state: 'live',
    note: 'Not separately delegable: Phoenix already reaches it as a tool, and exposing it '
      + 'again would let him delegate to himself by another name.',
  },

  /* ── The rental portal's three, brought under the kill switch 2026-12-07. ─ */
  /*
   * These were calling OpenAI with a bare `fetch`: no kill switch, and no
   * ledger row. Eric could neither stop them nor see that they had run, and
   * what they send is not trivial — property photographs, a full lease, the
   * names and rent and deposit on it. They now go through
   * `recordedOpenAIFetch` like everything else, which asserts the switch
   * before the call and records what was sent.
   *
   * Declared here in the same change, because adding a new agent name to the
   * ledger without declaring it is how the drift fixed earlier today began.
   */
  {
    agent: 'rental-condition-reader', domain: 'design',
    does: 'Assesses a rental property’s condition from its photographs.',
    route: '/landlord/properties/:id/analyze', ui: ['LandlordPortalView'], state: 'live',
    note: 'Sends the property photographs themselves. Not delegable: it reads somebody’s '
      + 'home and returns a judgement about its condition.',
  },
  {
    agent: 'lease-drafter', domain: 'money',
    does: 'Drafts a residential lease, and revises one section of an existing one.',
    /* Two routes, one agent: `/draft` writes a lease and
       `/leases/regenerate-section` rewrites one section of it. */
    route: '/landlord/leases/draft', ui: ['LandlordLeaseManager'], state: 'live',
    note: 'SENDS THE WHOLE LEASE, including the parties, the rent and the deposit. Not '
      + 'delegable: a lease is an agreement between two people and a model must not be '
      + 'asked to alter one on anybody’s behalf without them reading it.',
  },
  {
    agent: 'rent-analyst', domain: 'money',
    does: 'Reports current market rental rates for an area.',
    route: '/landlord/market-rent', ui: ['MarketRentWidget'], state: 'live',
    note: 'Sends an address and nothing about a tenant. The figures are a model’s '
      + 'recollection, not a market feed — treat them as a starting point to check.',
  },

  /* ── Built, and nothing calls it. ──────────────────────────────────────── */
  {
    agent: 'bid-router', domain: 'bids',
    does: 'Analyses an incoming bid request and routes it.',
    route: '/bid-router/ai-analyze', ui: [], state: 'unwired',
    note: 'Three routes exist and BidRoom.tsx reaches none of them. Unfinished, not abandoned — '
      + 'see tasks/bid-room-marketplace-plan.md.',
  },

  /* ── The twelve that were running undeclared, declared 2026-12-15. ─────── */
  /*
   * `tasks/found-not-fixed.md`, 2026-12-07: each of these goes through
   * `recordedAnthropic` or `recordedOpenAIFetch`, so the GLOBAL kill switch has
   * always halted them — the protection was never the problem. What they were
   * not is VISIBLE: they wrote `ai_call_log` rows under names this file did not
   * declare, so `agent_registry` under-reported, asking Phoenix what agents
   * exist missed them, and none could be stopped by name.
   *
   * EVERY ROUTE BELOW WAS READ OFF ITS ROUTER MOUNT, not guessed. A wrong route
   * is worse than a missing one: `delegable` resolves the route from this file
   * and never from the model, so a wrong entry sends Phoenix into a 404 and the
   * failure reads as the agent being broken. Where a file holds several AI
   * routes, the one named here is the one that call site sits in; the rest
   * share the name and therefore the switch.
   *
   * NONE IS DELEGABLE. Being visible and being Phoenix's to call are different
   * decisions and this change is only the first. Every one of them either
   * spends money on an image, writes something that goes out under the company
   * name, or prices something.
   *
   * ALL TWELVE ARE SILENT. Checked against `ai_call_log` on 2026-12-15: not one
   * has ever written a row. They are `live` rather than `unwired` because a
   * screen does call each of them, and `reconcile()` reports a live agent with
   * no calls as silent — which is the question worth asking. `unwired` would
   * answer it wrongly, by claiming nothing reaches them.
   */
  {
    agent: 'advertising', domain: 'marketing',
    does: "Generates the artwork for an advertiser's placement.",
    route: '/advertising/images/generate', ui: ['AdvertiserTabs'], state: 'live',
    note: 'Spends on image generation per call. Never run in production.',
  },
  {
    agent: 'bid-intake', domain: 'bids',
    does: 'Reads an incoming subcontractor bid and lines it up against our scope.',
    route: '/bid-intake/read', ui: ['BidIntakePanel'], state: 'live',
    note: "Fences the bidder's own text as untrusted content before the model sees it — "
      + 'their quote is a document a stranger wrote. Never run in production.',
  },
  {
    agent: 'content-studio', domain: 'content',
    does: 'Writes and illustrates a content package — script, images, voice-over.',
    route: '/content-studio/package',
    ui: ['ContentPackageGenerator', 'BeforeAfterCreator', 'EnterpriseContentCenter'],
    state: 'live',
    note: 'The broadest of the twelve: the same agent name also covers '
      + '/content-studio/ad-direction and /content-studio/pick-before-after, so stopping it '
      + 'by name stops all three. Never run in production.',
  },
  {
    agent: 'creative-studio', domain: 'content',
    does: 'Generates a creative image from a brief, with a fallback model behind it.',
    route: '/creative-studio/generate', ui: ['CreativeStudio'], state: 'live',
    note: 'Two model attempts per call when the first refuses. Never run in production.',
  },
  {
    agent: 'house-capture', domain: 'design',
    does: 'Reads photographs of a real house into the measurements the design centre builds from.',
    route: '/house-capture/analyze', ui: ['HouseCapture', 'RoomCapture', 'SidingTakeoff'],
    state: 'live',
    note: 'The same name also covers the image edits behind /render and /photoreal. A render '
      + 'is produced from measured geometry, and this is what measures it. '
      + 'Never run in production.',
  },
  {
    agent: 'marketplace', domain: 'store',
    does: 'Generates product imagery for a marketplace listing.',
    route: '/marketplace/generate-image', ui: ['MarketplaceAdmin'], state: 'live',
    note: 'Never run in production.',
  },
  {
    agent: 'page-pilot', domain: 'marketing',
    does: 'Drafts a campaign landing page around chosen products.',
    route: '/page-pilot/generate', ui: ['CampaignPage', 'ProductPagePilot'], state: 'live',
    note: 'Writes copy that goes on a public page under the company name, which is why it is '
      + 'not delegable. Never run in production.',
  },
  {
    agent: 'plan-catalog', domain: 'plans',
    does: 'Drafts a subscription plan tier for the catalogue.',
    route: '/plan-draft', ui: ['PlanTierAdmin'], state: 'live',
    note: 'A draft only: plans are the money spine and a tier reaches cohorts, so a person '
      + 'approves it. Never run in production.',
  },
  {
    agent: 'project-vision', domain: 'quoting',
    does: 'Reads site notes and photographs into a change order.',
    route: '/project-vision/analyze', ui: ['ChangeOrderCameraApp'], state: 'live',
    note: 'A change order is money on a signed job, so it proposes and a person signs. '
      + 'Never run in production.',
  },
  {
    agent: 'property-inspections', domain: 'property',
    does: 'Drafts an inspection plan for a rental property from its media and history.',
    route: '/inspection-plan/:id', ui: ['PropertyInspections'], state: 'live',
    note: "Reads property photographs, which carry a tenant's home. Never run in production.",
  },
  {
    agent: 'seo-engine', domain: 'marketing',
    does: 'Discovers keywords, writes articles against them and checks AI visibility.',
    route: '/seo-engine/articles/generate', ui: ['AiSeoEngine'], state: 'live',
    note: 'One name across three routes — keywords/discover, articles/generate and '
      + 'visibility/check. This whole engine was built and had zero rows in production on '
      + '2026-12-02, which is why a second one was nearly written beside it. Declared, it is '
      + 'at least visibly silent rather than apparently absent.',
  },
  {
    agent: 'store-ai-pricing', domain: 'store',
    does: 'Suggests a price for a store product.',
    route: '/store-ai-pricing/suggest', ui: ['ProductCatalogAdmin'], state: 'live',
    note: 'A SUGGESTION on something we sell. A price here is the market average plus ten '
      + "percent, which is a rule rather than a model's opinion, so a person decides. "
      + 'Never run in production.',
  },
] as const;

/** The subset Phoenix may invoke, by name. */
export function delegableAgents(): DeclaredAgent[] {
  return AGENTS.filter((a) => !!a.delegable);
}

/** One declared agent by its ledger label, or null. Never trust a model for the route. */
export function findAgent(name: unknown): DeclaredAgent | null {
  const key = String(name ?? '').trim();
  return AGENTS.find((a) => a.agent === key) ?? null;
}

export interface LedgerFact { agent: string; outcome?: string | null; started_at?: string | null }

export interface AgentStatus extends DeclaredAgent {
  calls: number;
  failures: number;
  lastUsed: string | null;
}

export interface Reconciliation {
  windowHours: number;
  agents: AgentStatus[];
  /** Declared, reachable, and silent for the whole window. The question worth asking. */
  silent: string[];
  /** On the ledger and not declared here. Somebody shipped an agent and told nobody. */
  undeclared: string[];
  /** Declared with nothing calling them. Unfinished work, not failure. */
  unwired: string[];
}

/**
 * The declaration against the ledger.
 *
 * Pure, so the interesting part is testable without a database. Counting
 * failures separately from calls matters: an agent with calls and no failures
 * is healthy, one with failures and no successes is the `marketing-assets`
 * case, and those must not average into the same number.
 */
export function reconcile(
  rows: readonly LedgerFact[],
  windowHours: number,
  declared: readonly DeclaredAgent[] = AGENTS,
): Reconciliation {
  const seen = new Map<string, { calls: number; failures: number; last: string | null }>();
  for (const row of rows) {
    const key = String(row?.agent ?? '').trim();
    if (!key) continue;
    const at = row?.started_at ?? null;
    const cur = seen.get(key) ?? { calls: 0, failures: 0, last: null };
    cur.calls += 1;
    if (row?.outcome && row.outcome !== 'ok') cur.failures += 1;
    if (at && (!cur.last || at > cur.last)) cur.last = at;
    seen.set(key, cur);
  }

  const agents: AgentStatus[] = declared.map((a) => {
    const hit = seen.get(a.agent);
    return { ...a, calls: hit?.calls ?? 0, failures: hit?.failures ?? 0, lastUsed: hit?.last ?? null };
  });

  const declaredNames = new Set(declared.map((a) => a.agent));
  return {
    windowHours,
    agents,
    silent: agents.filter((a) => a.state === 'live' && a.calls === 0).map((a) => a.agent),
    undeclared: [...seen.keys()].filter((k) => !declaredNames.has(k)).sort(),
    unwired: declared.filter((a) => a.state === 'unwired').map((a) => a.agent),
  };
}
