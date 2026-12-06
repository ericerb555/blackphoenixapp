# Another builder's budget sheet, against what we would quote

Eric handed over `7 Fernwood Ave Budget 12 5 2026.xlsx` on 2026-12-05 —
**somebody else's** budget, not ours — and asked to see the difference, then:
*"when we get bigger job when need to have a better system like this — any
suggestions?"*

## Their sheet

7 Fernwood Ave, Haverhill MA. Renovation, house/addition, 424 sqft.

```
52 priced lines, 54 blank template rows
cost            $236,600
profit 15%      $ 35,500
TOTAL           $272,100     (reconciles to the penny; profit is 15.00% of cost)
```

No overhead line. No contingency. No tax. Their cost splits:

| | |
|---|---|
| labour lines | $70,800 |
| material lines | $25,000 |
| soft costs, permits, fees | $19,500 |
| supply-and-install / subcontract | $121,300 |

## What we would quote for the same costs

Live config (`pricing_config:global`): `materialMarkup 100`, `laborMarkup 15`,
`burden 30`, `overheadPercentage 15`, `profitMargin 20`,
`contingencyPercentage 10`, `taxRate 0`.

`quoteMargins.ts:118` applies the last three **additively on direct cost**, not
compounded — `directCost × (1 + 0.15 + 0.20 + 0.10)` = **×1.45**.

| Supply-and-install treated as | Direct cost | Total | vs theirs |
|---|---|---|---|
| material (doubles) | $417,946 | **$606,022** | 2.23× — $333,932 higher |
| additional cost (no markup) | $296,646 | **$430,137** | 1.58× — $158,047 higher |

**Where that $176,000 swing comes from is the single most important open
question on this page**, and today nothing decides it.

### The three drivers

1. **`materialMarkup: 100` doubles every material.** The largest single cause.
2. **We add three margins where they add one** — 15 + 20 + 10 = 45%, against
   their flat 15%.
3. **Their 15% is profit on cost**, which is ~13% of revenue. Our 20% sits on
   top of already-doubled materials, so the realised margin is far above 20%.

### The comparison is sell-price against cost, and that matters

**Added 2026-12-05, after checking what the config actually resolves to.**

Two corrections to the figures above, both of which make the gap smaller than
it reads.

**The 100% material markup is Eric's own decision, not a misconfiguration.**
`pricingDefaults.ts` records it in his words — *Eric said "materials is 100%
mark up"* — and explains that the twelve category rates had to be restated by
hand to make it true. It was flagged here as a driver of the gap, which it is,
but it is a deliberate one.

**Their sheet is a BUDGET at cost plus 15%. Ours is a SELL price.** So this
compares what we would charge a customer against what another builder expects
the job to cost him. Those are not the same quantity. If their customer quote
also marks materials up — and most builders' do — the real gap between the two
*quotes* is materially smaller than the 1.58×–2.23× shown above. Nothing in the
sheet says whether $380 a square for vinyl is their cost or their sell, and
without that the comparison cannot be closed.

**What survives both corrections** is the labour check, because that one is
like for like: their drywall labour of $3.20/sqft against our 0.05 hr/sqft put
us 14% UNDER a local builder's own cost. That was a real finding and it is what
the rate change on 2026-12-05 fixed — we now price that work at $3.58/sqft,
12% over their cost, which is the market-plus-ten rule behaving.

### Caveat, stated plainly

The split into labour / material / soft / supply-and-install is **mine**, read
off how their sheet names its rows. The system has no rule that decides where a
line like *"Fireplace $30,000"* belongs. Both totals above are therefore
indicative, and the classification question has to be answered before either is
trusted.

*An earlier pass of this put the gap at 2.33× by compounding the three
percentages. That was wrong — they are additive. Corrected above.*

## What their sheet is actually good at

Worth naming, because it is the part worth copying and it is not the pricing:

- **106 rows, 54 of them blank.** The blanks are the asset. It is a checklist of
  everything a whole-house job can contain, so the drywell, the lally columns
  and the stump grinding cannot be forgotten by being absent from somebody's
  memory.
- **Build order.** It reads permits → excavation → foundation → framing →
  windows → siding → roofing → electrical → plumbing → heat → insulation →
  drywall → kitchen → trim → flooring → painting → landscaping.
- **Material and labour on separate lines per trade**, which is what lets a
  trade's number be checked against a subcontractor's bid.
- **Quantities carried in the label** — "60' LNFT", "15 Yards", "5 Fixtures",
  "1,000 sqft", "420 Sqft", "Sq @ 380", "200amp", "18".
- **Named allowances** — "Lighting Allowance $500", "Fixture Allowance $800".

## Suggestions — and most of this is already built

`scopeModel.ts` is a better model than the spreadsheet. A `ScopeLine` already
carries `phase`, `trade`, `description`, `qty`, `unit`, `confidence`, `origin`,
`basis`, `note`, a `sku` for material lookup, and — importantly —
**`bidOut` and `bidAmount`** for a line going to a subcontractor rather than
self-performed. `PHASES` already lists about twenty phases in build order that
map almost row-for-row onto their sheet.

So this is not "build a budget system". In priority order:

### 1. Settle the margin policy — no code, biggest number

Three different answers are live at once: their 15% on cost, our 45% stacked,
and Eric's own standing rule of *market average for New Hampshire plus ten
percent* ([[price-at-market-average-plus-ten-percent]]). As configured we would
price **1.58× to 2.23× a builder quoting the same job**. Decide which is the
policy, then set `pricing_config:global` to it.

### 2. Make supply-and-install its own thing — the $176,000 question

`bidOut` and `bidAmount` already exist for exactly this. A fireplace, a mini
split or a cabinet package bought installed is neither our material nor our
labour, and must not collect a 100% material markup. Route those lines through
`bidOut` with their own markup, and the swing disappears.

### 3. Grow the task library — the real gap

**There are six `TaskTemplate` entries, covering five trades** (carpentry ×2,
tile, laboring, flooring, drywall), against twenty phases. That is why the
system cannot produce a whole-house budget today: the structure is right and the
library behind it is nearly empty. Their 106-row sheet is the specification for
what is missing — excavation, foundation, roofing, windows, siding, electrical,
plumbing, HVAC, insulation, cabinets, worktops, stairs, painting, site work.

Do this one phase at a time, priced from real jobs, not invented.

### 4. Add allowances as a line type

Not modelled anywhere. An allowance is a promise with a different contractual
meaning from a priced line — it says "this much is carried, you choose the
fitting, the difference is yours". Quoting one as a fixed price is how an
argument starts at selection time.

### 5. Then the checklist behaviour

Once the library is populated, the equivalent of their 54 blank rows is a job
type that proposes every line it could contain and lets lines be struck out —
so an omission is a decision somebody made, rather than something nobody
thought of.

**Eric confirmed this on 2026-12-05**, and it is the design rather than an
inference: *"i know it[']s for deals and projects you would only use what
applies"*. So the library is deliberately larger than any one job. One standing
list of everything a job can contain; each deal draws the lines that apply and
leaves the rest. A line that does not apply is absent from the quote, not
priced at zero — a zero reads as "free" to a customer and as "done" to a crew.

That also sets the bar for item 3: the library is not finished when it covers a
typical job, it is finished when it covers the ones that are not typical, which
is where the forgotten drywell lives.

## The pricing model this settles on — decided 2026-12-05

Eric: *"i want to be 10 percent over average"*, and when asked whether siding is
subbed or self-performed: *"sub it out, we do some ourselves"*.

Those two answers together resolve a tension that was about to be built in
wrong, so the reasoning is written out rather than just the rule.

### Price comes from the market. Cost depends on who does the work.

```
LINE PRICE  = market unit price x 1.10        <- the same either way
OUR COST    = the sub's bid            (subbed out)
            = hours x wage + burden    (self-performed)
MARGIN      = price - cost
```

The customer is charged the same for siding whether a sub hangs it or our own
crew does. What changes is what it costs us, and therefore what we make. That
is the right way round: doing the work ourselves earns more, rather than
quoting the customer less.

### Why hours must NOT be used to hit the price

`hoursPer` is productivity. It also drives scheduling, crew capacity and job
costing, and [[examine-every-finished-job-to-correct-hours]] says finished jobs
correct it. So if hours were back-solved to land on a price, the next finished
job would "correct" them and move the customer's price as a side effect. Hours
stay honest; the market price carries the ten percent.

It also avoids counting the uplift twice. Labour rates were set on 2026-12-05
to market + 10%; if a unit price derived from those rates were then marked up
10% again, every self-performed line would quietly be 21% over market.

### What that needs that does not exist yet

- **A market unit-price book.** `deck_price_book:global` is the right shape — a
  `prices` map, written by an existing admin route — but it is deck-specific
  and, checked 2026-12-05, **has never been written: zero entries**. This needs
  to be general, one entry per task, holding the MARKET unit price. Siding's
  first entry is $4.50/sqft, read off the Haverhill sheet.
- **`bidOut` driving cost, not price.** `ScopeLine` already carries `bidOut`
  and `bidAmount`. They should decide what the line COSTS us, and never what it
  is sold for.
- **Hours, separately, for the trades we self-perform.** Still needed — just
  not for pricing.

### The open number

Siding market labour is $4.50/sqft, so the price is $4.95. How long a square
actually takes our crew is still unanswered, and it decides the margin rather
than the price — at 0.05 hr/sqft the effective recovery is about $99/hr against
a $65 rate, which is the gap worth knowing.

## What this does not address

The uploaded plan and photo path — see
[[addition-quote-from-the-design-centre]]. Pricing accuracy and getting the
drawing into the quote are separate problems, and this one is the cheaper of
the two to be wrong about.
