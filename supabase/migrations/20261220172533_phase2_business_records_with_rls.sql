-- ─────────────────────────────────────────────────────────────────────────────
-- PHASE 2 — the business records as tables, with row-level security
--
-- Eric's brief: "One login and customer profile for everything. Tables: leads,
-- quotes, jobs, orders, products, deck_plans."
--
-- The login half is already true: one Supabase Auth project, with authority
-- read from `app_metadata` and nowhere else (`trustedRole.ts`). Nothing to do.
--
-- The tables are the real gap. These records live in `kv_store_57095a78` today
-- — 11 estimates, 4 work requests, 8 pipeline items, 4 quotes, 5 payments, 123
-- products — which works and is audited, but a key-value row has no owner, so
-- nothing can be secured PER CUSTOMER. A phone signing in needs rows it can
-- read because they are its own, not because it knows the key.
--
-- ─────────────────────────────────────────────────────────────────────────────
-- WHY THE DOCUMENT STAYS A DOCUMENT
-- ─────────────────────────────────────────────────────────────────────────────
--
-- A live junk estimate carries the two model passes, every priced line with the
-- observation it came from, what could not be seen, what was refused and why,
-- the rate card in force at the time, and the customer's signed attestation.
-- Flattening that into columns would either lose the evidence trail the pricing
-- depends on or invent forty columns nobody queries.
--
-- So: IDENTITY, OWNERSHIP, STATUS AND THE FEW FIGURES ANYONE FILTERS ON BECOME
-- COLUMNS. The record itself stays in `doc jsonb`. That buys row-level security
-- — the thing that is actually missing — without pretending an estimate is
-- relational.
--
-- ADDITIVE, AND NOTHING READS THEM YET. The kv store is untouched and remains
-- the source of truth until readers are moved deliberately, one at a time. Two
-- live answers to "what did this job cost" is the failure mode this repository
-- has paid for before; a table nobody reads cannot disagree with anything.
--
-- IDS ARE THE EXISTING ONES. `est_…`, `wr_…`, `qt-…` are text, not uuids, and
-- they are already printed on documents customers hold. A new uuid would make
-- every existing record unmatchable to its own history.
-- ─────────────────────────────────────────────────────────────────────────────

-- ─────────────────────────────────────────────────────────────────────────────
-- APPLIED TO PRODUCTION on 2026-12-20, recorded as version 20261220172533 —
-- which is why this file carries that stamp rather than the one it was written
-- under. Eric approved the apply directly; the tested-off-production path was
-- a Supabase branch, and he ruled that out on cost ("we have to have limits
-- cost can not keep acumulationg"). The copy in Supabase's own migration
-- history carries a condensed version of these comments; the schema is
-- identical, and this file is the fuller record of why.
--
-- Verified by request, not by reading the catalogue: with the publishable key,
-- `GET /rest/v1/{leads,quotes,jobs,orders}` returns 401/42501 and a `POST` to
-- leads is refused, while products and deck_plans return 200 with [].
-- ─────────────────────────────────────────────────────────────────────────────

-- ── the common spine ─────────────────────────────────────────────────────────
--
-- `owner_id` is the account this belongs to, and it is NULLABLE on purpose: the
-- junk pricer is public, so an estimate can exist before anybody has signed up
-- — `anonymous: true` with the contact details typed into the form. `owner_email`
-- is what links one to an account when they do sign up, which is the same
-- matching `estimateToRequest` already does by email.
--
-- `company_id` is whose business the row belongs to: the house, or a territory
-- licensee. It matches the scope added on 2026-12-20 (`serviceAreaScope.ts`) so
-- that one licensee's jobs are not another's, and defaults to the house so
-- nothing existing has to be told which company it is.

create table if not exists public.leads (
  id            text primary key,
  owner_id      uuid references auth.users (id) on delete set null,
  owner_email   text,
  company_id    text        not null default 'house',
  source        text        not null default 'junk-pricer',
  status        text        not null default 'new',
  zip           text,
  /* The range as quoted, so a list can be sorted and summed without opening
     the document. Cents, because money in a float is a rounding bug waiting. */
  price_low_cents     integer,
  price_likely_cents  integer,
  price_high_cents    integer,
  work_request_id     text,
  doc           jsonb       not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table if not exists public.quotes (
  id              text primary key,
  owner_id        uuid references auth.users (id) on delete set null,
  owner_email     text,
  company_id      text        not null default 'house',
  work_request_id text,
  status          text        not null default 'draft',
  /* Both figures, because they are different questions: what the document
     totals, and what the customer actually agreed to. The acceptance stamp is
     the second one and it is the one a signed job is billed against. */
  total_cents     integer,
  agreed_cents    integer,
  doc             jsonb       not null default '{}'::jsonb,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create table if not exists public.jobs (
  id              text primary key,
  owner_id        uuid references auth.users (id) on delete set null,
  owner_email     text,
  company_id      text        not null default 'house',
  lead_id         text references public.leads (id) on delete set null,
  quote_id        text references public.quotes (id) on delete set null,
  work_request_id text,
  status          text        not null default 'scheduled',
  scheduled_for   timestamptz,
  doc             jsonb       not null default '{}'::jsonb,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create table if not exists public.orders (
  id                 text primary key,
  owner_id           uuid references auth.users (id) on delete set null,
  owner_email        text,
  company_id         text        not null default 'house',
  /* Stripe's own ids, so a payment can be reconciled against the provider
     rather than against our own belief about it. */
  stripe_session_id  text unique,
  stripe_payment_intent text,
  status             text        not null default 'pending',
  amount_cents       integer,
  currency           text        not null default 'usd',
  doc                jsonb       not null default '{}'::jsonb,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

-- Products and deck plans are CATALOGUE, not customer records: a stranger has
-- to be able to read them to see the shop at all. They are owned by the
-- company, not by a customer, so they carry no `owner_id`.
create table if not exists public.products (
  id           text primary key,
  company_id   text        not null default 'house',
  slug         text,
  name         text        not null,
  kind         text        not null default 'physical',
  price_cents  integer     not null default 0,
  currency     text        not null default 'usd',
  visible      boolean     not null default false,
  doc          jsonb       not null default '{}'::jsonb,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (company_id, slug)
);

create table if not exists public.deck_plans (
  id            text primary key,
  company_id    text        not null default 'house',
  slug          text,
  name          text        not null,
  price_cents   integer     not null default 0,
  currency      text        not null default 'usd',
  visible       boolean     not null default false,
  /*
   * THE FLAG THAT MUST NOT BE LOST IN A JSON BLOB.
   *
   * A plan over 30 inches, attached to a house, or in a town whose ground snow
   * load is over 50 psf is not buildable from prescriptive tables — Merrimack
   * NH is 60. `deckStructural.ts` already refuses to size those and says an
   * engineer must sign them. It is a column because the storefront has to be
   * able to refuse to sell one as construction-ready without unpacking a
   * document, and because "not for construction" is the single most
   * consequential fact about a plan we might sell.
   */
  requires_engineer_review boolean not null default false,
  ground_snow_psf integer,
  doc           jsonb       not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (company_id, slug)
);

-- ── indexes: the three questions anything asks ───────────────────────────────
create index if not exists leads_owner_idx   on public.leads (owner_id, created_at desc);
create index if not exists leads_email_idx   on public.leads (lower(owner_email));
create index if not exists leads_company_idx on public.leads (company_id, created_at desc);
create index if not exists quotes_owner_idx  on public.quotes (owner_id, created_at desc);
create index if not exists quotes_wr_idx     on public.quotes (work_request_id);
create index if not exists jobs_owner_idx    on public.jobs (owner_id, created_at desc);
create index if not exists jobs_company_idx  on public.jobs (company_id, scheduled_for);
create index if not exists orders_owner_idx  on public.orders (owner_id, created_at desc);
create index if not exists products_visible_idx   on public.products (company_id, visible);
create index if not exists deck_plans_visible_idx on public.deck_plans (company_id, visible);

-- ── updated_at, kept honest by the database ──────────────────────────────────
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

comment on function public.touch_updated_at() is
  'Sets updated_at on write. Pinned search_path, like every other function here.';

do $$
declare t text;
begin
  foreach t in array array['leads','quotes','jobs','orders','products','deck_plans'] loop
    execute format(
      'drop trigger if exists %I on public.%I', t || '_touch_updated_at', t);
    execute format(
      'create trigger %I before update on public.%I
         for each row execute function public.touch_updated_at()',
      t || '_touch_updated_at', t);
  end loop;
end $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- ROW-LEVEL SECURITY
--
-- Enabled on all six, and the posture is deliberate:
--
--   a customer      reads and writes only rows whose `owner_id` is their own
--   a stranger      reads visible catalogue rows and nothing else
--   the server      (`service_role`) does everything, and applies the staff and
--                   admin checks it already has — `trustedRole.ts` is the one
--                   authority, and a second one written in SQL would be a
--                   second answer to who is an administrator
--
-- Staff do NOT get a blanket table-level grant. Eric's rule of 2026-11-29 is
-- that customer data is owners and admins only; those reads go through the edge
-- function, which knows the difference between the staff set and the narrower
-- admin set. A `authenticated` policy that let any signed-in company-side
-- account read every customer row would quietly undo that.
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.leads      enable row level security;
alter table public.quotes     enable row level security;
alter table public.jobs       enable row level security;
alter table public.orders     enable row level security;
alter table public.products   enable row level security;
alter table public.deck_plans enable row level security;

alter table public.leads      force row level security;
alter table public.quotes     force row level security;
alter table public.jobs       force row level security;
alter table public.orders     force row level security;

-- Customer-owned records: their own, by id. `owner_id is not null` matters —
-- without it an anonymous row (owner_id null) would be readable by anybody once
-- `auth.uid()` was also null, which is every unauthenticated request.
do $$
declare t text;
begin
  foreach t in array array['leads','quotes','jobs','orders'] loop
    execute format('drop policy if exists %I on public.%I', t || '_owner_select', t);
    execute format($p$
      create policy %I on public.%I
        for select to authenticated
        using (owner_id is not null and owner_id = (select auth.uid()))
    $p$, t || '_owner_select', t);

    execute format('drop policy if exists %I on public.%I', t || '_owner_update', t);
    execute format($p$
      create policy %I on public.%I
        for update to authenticated
        using (owner_id is not null and owner_id = (select auth.uid()))
        with check (owner_id is not null and owner_id = (select auth.uid()))
    $p$, t || '_owner_update', t);
  end loop;
end $$;

/*
 * A customer may create their own lead and nothing else.
 *
 * No insert policy on `quotes`, `jobs` or `orders`: a quote is what we charge,
 * a job is work we have committed to, and an order is money. Those are written
 * by the server after something has happened — a deposit, an approval, a Stripe
 * session — and a customer who could insert one could book work nobody priced.
 */
drop policy if exists leads_owner_insert on public.leads;
create policy leads_owner_insert on public.leads
  for insert to authenticated
  with check (owner_id = (select auth.uid()));

-- The catalogue: a stranger sees what is published, and only that.
drop policy if exists products_public_read on public.products;
create policy products_public_read on public.products
  for select to anon, authenticated
  using (visible = true);

drop policy if exists deck_plans_public_read on public.deck_plans;
create policy deck_plans_public_read on public.deck_plans
  for select to anon, authenticated
  using (visible = true);

-- Nothing else for anon. Writes to the catalogue are the server's.
revoke all on table public.leads, public.quotes, public.jobs, public.orders from anon;
revoke insert, update, delete on table public.products, public.deck_plans from anon, authenticated;

grant select, insert, update on table public.leads to authenticated;
grant select, update on table public.quotes, public.jobs, public.orders to authenticated;
grant select on table public.products, public.deck_plans to anon, authenticated;

grant all on table
  public.leads, public.quotes, public.jobs, public.orders,
  public.products, public.deck_plans
  to service_role;

comment on table public.leads is
  'Enquiries, including junk-pricer estimates made before anybody signed up. '
  'owner_id is null until the account exists; owner_email is what links them.';
comment on table public.quotes is
  'What we offered. total_cents is what the document totals; agreed_cents is '
  'what the customer accepted, which is the figure a signed job bills against.';
comment on table public.jobs is 'Work committed to, and when it is scheduled.';
comment on table public.orders is 'Store purchases, reconcilable against Stripe by session id.';
comment on table public.products is 'Catalogue. Visible rows are readable by anybody; writes are the server''s.';
comment on table public.deck_plans is
  'Deck plans sold as downloads. requires_engineer_review is a column, not a '
  'json field: over 30in, attached, or ground snow over 50 psf is not '
  'buildable from prescriptive tables and must not be sold as if it were.';
