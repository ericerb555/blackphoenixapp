-- Let the SERVER ask Overpass through Postgres, because nothing else can.
--
-- ─────────────────────────────────────────────────────────────────────────────
-- WHY THIS EXISTS, MEASURED RATHER THAN ASSUMED
-- ─────────────────────────────────────────────────────────────────────────────
--
-- The Exchange has not compiled a town since October. Established over
-- 2026-12-07 and 08, each by request:
--
--   Overpass answers these queries in 34-70s when it answers at all
--   it is NOT behind Cloudflare (Server: nginx, no cf-ray)
--   so the 521/522 every tick records are Cloudflare's, for OUR hostname,
--     when the Worker does not finish inside its limit
--   a QUARTER-SIZE query still took 52.5s — the latency is Overpass's queue
--     wait, not query cost, so tiling the area smaller buys nothing
--   the edge runtime cannot send a User-Agent: asked directly it earns
--     406 Not Acceptable, which is the whole reason the Worker hop exists
--
-- So the synchronous path cannot work: the request takes longer than the hop
-- can hold, and the hop cannot be removed because the runtime cannot identify
-- itself.
--
-- pg_net can. A `net.http_get` carrying the agent came back 502 "at capacity"
-- — refused for LOAD, not for being unidentified — and it is asynchronous, so
-- there is no connection for Cloudflare to drop and no 39-second ceiling.
--
-- ─────────────────────────────────────────────────────────────────────────────
-- WHY A WRAPPER AND NOT net.http_get DIRECTLY
-- ─────────────────────────────────────────────────────────────────────────────
--
-- The server reaches Postgres through PostgREST, which exposes `public` only.
-- `net` is not an exposed schema, so the edge function cannot call
-- `net.http_get` at all. It needs something in `public`.
--
-- AND THE OBVIOUS SHAPE OF THAT IS A SERVER-SIDE REQUEST FORGERY HOLE. A
-- `SECURITY DEFINER` function taking a URL would let its caller make this
-- database fetch anything reachable from inside Supabase's network, including
-- link-local metadata endpoints. So no URL travels: the endpoint is a constant
-- here, and the only argument is the Overpass query itself.
--
-- Reading the answer is fenced the same way. `net._http_response` holds the
-- replies to EVERY pg_net request this project makes — the payment reconcile
-- tick, the storage backup, anything added later. A function that returned any
-- row by id would hand the caller those too, so `overpass_request` records the
-- ids this function issued and the reader returns nothing else.

-- ── what we asked, so the reader cannot stray ────────────────────────────────

create table if not exists public.overpass_request (
  request_id bigint primary key,
  asked_at   timestamptz not null default now(),
  -- The class and town, for reading the log back. Never used to build the URL.
  label      text
);

alter table public.overpass_request enable row level security;

create index if not exists overpass_request_asked_idx
  on public.overpass_request (asked_at desc);

comment on table public.overpass_request is
  'Ids of pg_net requests made by overpass_fetch. Exists so overpass_response '
  'can refuse to return any other request''s reply. RLS on, no policies.';

-- ── asking ───────────────────────────────────────────────────────────────────

create or replace function public.overpass_fetch(p_query text, p_label text default null)
returns bigint
language plpgsql
security definer
set search_path = public, net, pg_temp
as $$
declare
  rid bigint;
begin
  if p_query is null or btrim(p_query) = '' then
    raise exception 'overpass_fetch: no query';
  end if;
  /* A ceiling rather than a validator. Overpass itself rejects nonsense, and a
     parser here would be a second opinion that drifts from its. */
  if length(p_query) > 8000 then
    raise exception 'overpass_fetch: query too long (% chars)', length(p_query);
  end if;

  select net.http_get(
    /* CONSTANT. The caller never supplies a URL — see the header. */
    url := 'https://overpass-api.de/api/interpreter',
    params := jsonb_build_object('data', p_query),
    headers := jsonb_build_object(
      /*
       * The one header this whole arrangement is for. Byte-identical to the
       * Worker's, because Overpass rates and blocks by client and two agents
       * from one project is two things to be blocked for.
       */
      'User-Agent', 'PhoenixExchange/1.0 (local business directory; contact blackphoenixbuilds@proton.me)'
    ),
    /*
     * Three minutes. Overpass answers in 34-70 seconds when it answers, and
     * nothing is waiting on this — the tick that fires it returns immediately
     * and a later one reads the reply.
     */
    timeout_milliseconds := 180000
  ) into rid;

  insert into public.overpass_request (request_id, label) values (rid, left(p_label, 200));
  return rid;
end;
$$;

comment on function public.overpass_fetch(text, text) is
  'Ask Overpass asynchronously through pg_net. The endpoint is a constant: '
  'only the query travels, so this cannot be used to fetch anything else.';

-- ── reading the answer ───────────────────────────────────────────────────────

create or replace function public.overpass_response(p_id bigint)
returns table (status_code integer, content text, error_msg text, answered boolean)
language plpgsql
security definer
set search_path = public, net, pg_temp
as $$
begin
  /* Ours or nothing. Without this the caller could read the reply to any
     pg_net request this project has ever made. */
  if not exists (select 1 from public.overpass_request r where r.request_id = p_id) then
    raise exception 'overpass_response: % was not asked by overpass_fetch', p_id;
  end if;

  return query
  select r.status_code, r.content, r.error_msg, true
    from net._http_response r
   where r.id = p_id;

  /* Still in flight is a normal answer, not an error: pg_net writes the row
     when the request completes, so an absent row means "not yet". The caller
     needs to tell that apart from a failure, or it would refire every tick and
     hammer a busy endpoint. */
  if not found then
    return query select null::integer, null::text, null::text, false;
  end if;
end;
$$;

comment on function public.overpass_response(bigint) is
  'The reply to one overpass_fetch, or answered=false while it is in flight. '
  'Refuses any request id it did not issue.';

-- ── nobody but the server ────────────────────────────────────────────────────
--
-- These are SECURITY DEFINER and reach the network. `service_role` is the
-- edge function; everything else is refused. Mirrors the posture the prune
-- functions use, and the hole found on 2026-12-07 when one of those was left
-- executable by `anon`.

revoke all on function public.overpass_fetch(text, text) from public, anon, authenticated;
revoke all on function public.overpass_response(bigint) from public, anon, authenticated;
grant execute on function public.overpass_fetch(text, text) to service_role;
grant execute on function public.overpass_response(bigint) to service_role;

revoke all on table public.overpass_request from anon, authenticated;
