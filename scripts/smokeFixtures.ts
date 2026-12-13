/**
 * Enough data for a screen to draw its real controls.
 *
 * WHY THE SWEEP NEEDED THIS
 *
 * Eric, 2026-11-29: the pipeline's buttons are hard to tap on a phone. The
 * mobile sweep called that page clean — and it was, of every question it
 * asked, because it rendered ZERO controls. The toolbar it was being asked
 * about appears when there are pipeline items, and the harness signs in as
 * nobody and fetches from nothing.
 *
 * The first full audit in one-page-per-document mode put a number on it:
 * **119 of 383 pages rendered fewer than four controls.** Close to a third of
 * the application was being measured as an empty shell and scored as a pass,
 * which is worse than not measuring it — a zero in a column of defect counts
 * reads as good news.
 *
 * WHAT THIS IS AND IS NOT
 *
 * It is NOT a mock of the API. Nothing here asserts behaviour, nothing is
 * shared with the tests, and no page is checked against these values. It is
 * scaffolding whose only job is to get a list screen past its empty state so
 * its toolbar exists to be measured.
 *
 * So it answers every GET with the SAME envelope, carrying every collection
 * key the app reads under a handful of plausible rows. A page that looks for
 * `items` finds items; one that looks for `quotes` finds quotes; one that
 * checks `success` finds true. Guessing per-endpoint would be a second API to
 * maintain and would rot the first time a route was renamed — this cannot
 * rot, because it is not pretending to be right.
 *
 * WRITES ARE REFUSED, LOUDLY RATHER THAN QUIETLY. A POST or a DELETE gets a
 * 405 and a body saying where it came from. The harness mounts every screen
 * in the app including ones that save on mount, and a fixture layer that
 * cheerfully answered 200 to a delete would teach a page that destruction
 * succeeded. The real server is not reachable from the harness anyway; this
 * makes that explicit instead of leaving it to a connection error.
 */

const ROW_COUNT = 3;

/** One row, wearing every name the app's list screens read it by. */
function row(i: number) {
  const n = i + 1;
  const iso = new Date(Date.UTC(2026, 10, 1 + i, 9, 0, 0)).toISOString();
  return {
    id: `fx-${n}`,
    _id: `fx-${n}`,
    key: `fx-${n}`,
    number: `FX-000${n}`,
    quoteNumber: `FX-000${n}`,
    invoiceNumber: `FX-000${n}`,
    itemNumber: `FX-000${n}`,
    name: `Sample record ${n}`,
    title: `Sample record ${n}`,
    label: `Sample record ${n}`,
    customerName: `Sample Customer ${n}`,
    clientName: `Sample Customer ${n}`,
    customerEmail: `sample${n}@example.test`,
    clientEmail: `sample${n}@example.test`,
    email: `sample${n}@example.test`,
    customerPhone: '555-0100',
    description: 'A fixture row, so this screen draws the controls it has.',
    status: ['active', 'pending', 'draft'][i % 3],
    stage: 'quote-draft',
    priority: 'medium',
    serviceType: 'General Service',
    location: 'Salem, NH',
    address: 'Salem, NH',
    amount: 1200 + i * 350,
    total: 1200 + i * 350,
    totalCost: 1200 + i * 350,
    estimatedValue: 1200 + i * 350,
    price: 1200 + i * 350,
    quantity: 1,
    hours: 4,
    createdAt: iso,
    createdDate: iso,
    updatedAt: iso,
    date: iso.slice(0, 10),
    dueDate: iso.slice(0, 10),
  };
}

const ROWS = Array.from({ length: ROW_COUNT }, (_, i) => row(i));

/**
 * Every collection name the app reads, all carrying the same rows.
 *
 * Deliberately generous. A key nothing reads costs a few bytes in a harness
 * that never ships; a key something reads and does not find costs a screen.
 */
const COLLECTIONS = [
  'items', 'data', 'results', 'rows', 'records', 'list',
  'quotes', 'invoices', 'estimates', 'contracts', 'proposals',
  'jobs', 'projects', 'workRequests', 'work_requests', 'requests', 'pipeline',
  'appointments', 'schedule', 'shifts', 'events',
  'employees', 'staff', 'crew', 'subcontractors', 'vendors', 'suppliers',
  'customers', 'clients', 'leads', 'contacts', 'companies',
  'products', 'orders', 'payments', 'transactions', 'expenses',
  'campaigns', 'creatives', 'posts', 'articles', 'templates', 'messages',
  'notifications', 'alerts', 'tasks', 'documents', 'files', 'photos',
  'plans', 'subscriptions', 'grants', 'portals', 'listings', 'properties',
];

export function fixtureBody(): Record<string, unknown> {
  const body: Record<string, unknown> = {
    success: true,
    ok: true,
    count: ROWS.length,
    total: ROWS.length,
    /* Singular shapes, for the screens that read one record rather than a list. */
    item: ROWS[0],
    record: ROWS[0],
    quote: ROWS[0],
    invoice: ROWS[0],
    user: { id: 'fx-user', email: 'sample@example.test', name: 'Sample User', role: 'admin' },
    /*
     * AN ADMINISTRATOR, so that admin-only branches are rendered at all.
     *
     * `AuthContext.askServerForAuthority` asks `/me/permissions` and returns
     * at `if (!json?.signedIn) return` before granting anything. Without
     * these three keys the whole sweep ran as a signed-in NOBODY: `isAdmin`
     * false, `isOwner` false, and every control behind either one never
     * rendered.
     *
     * Found on 2026-12-12 when `HREmployeeHub` gained a client-side admin
     * gate and all four of its route names — `payroll`, `hr-employee-hub`,
     * `time-tracking`, `enterprise-hr` — started rendering the refusal panel
     * instead of the page. The run still said `ok`, which is the part worth
     * noticing: a gate the harness cannot pass turns a page's verdict into a
     * statement about the gate.
     *
     * `isPlatformOwner` stays off. Owner is an allowlist of real addresses,
     * not a role, and a fixture should not claim to be Eric.
     */
    signedIn: true,
    isAdmin: true,
    isPlatformOwner: false,
    role: 'admin',
    settings: {},
    stats: { total: ROWS.length, open: 2, closed: 1, revenue: 4250 },
    summary: { total: ROWS.length, revenue: 4250 },
  };
  for (const key of COLLECTIONS) body[key] = ROWS;
  return body;
}

/**
 * Stand in for the network for the length of a sweep.
 *
 * Returns the original `fetch`, so a caller can put it back — the harness
 * posts its own verdicts over HTTP and must not be answered with fixtures.
 */
/**
 * A SESSION, because without one most screens never reach the network at all.
 *
 * The fixture fetch alone moved `master-schedule` off zero and left
 * `unified-project-pipeline` exactly where it was. The reason is three lines
 * into every loader in the app:
 *
 *     const { data: { session } } = await supabase.auth.getSession();
 *     if (!session?.access_token) return;
 *
 * Correct code — a screen with no session should not call a staff route — and
 * it means the harness, which signs in as nobody, returns before it can be
 * handed anything. So the mock has to sit one level earlier, on the client
 * every page imports.
 *
 * Patched on the module singleton rather than passed in, because that
 * singleton IS what the pages hold: `src/app/lib/supabase` is imported once
 * and shared, so replacing two methods on it reaches every caller without
 * touching a line of application code.
 *
 * The token is the word "fixture". It is never sent anywhere — the fetch
 * above answers every call locally — so it needs to be present, not valid.
 */
export function installFixtureSession(client: any): void {
  const user = {
    id: 'fx-user',
    email: 'sample@example.test',
    user_metadata: { name: 'Sample User', role: 'admin' },
    app_metadata: { role: 'admin' },
  };
  const session = {
    access_token: 'fixture',
    refresh_token: 'fixture',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user,
  };
  try {
    client.auth.getSession = async () => ({ data: { session }, error: null });
    client.auth.getUser = async () => ({ data: { user }, error: null });
    /* Some screens subscribe instead of asking. Hand them the session once and
       give back an unsubscribe that does nothing, which is what they expect. */
    client.auth.onAuthStateChange = (cb: any) => {
      try { cb('SIGNED_IN', session); } catch { /* a page that throws here is the finding */ }
      return { data: { subscription: { unsubscribe() { /* nothing to undo */ } } } };
    };
  } catch {
    /* A client shaped differently is not worth failing the sweep over. */
  }
}

export function installFixtureFetch(reportTo: string): () => void {
  const real = window.fetch.bind(window);

  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = String(init?.method || (typeof input === 'object' && 'method' in input ? (input as Request).method : 'GET')).toUpperCase();

    /* The runner's own channel. Answering this with fixtures would lose every
       verdict the sweep exists to collect. */
    if (reportTo && url.startsWith(reportTo)) return real(input as any, init);
    /* Anything the dev server is actually serving — modules, styles, assets. */
    if (url.startsWith('/') && !url.includes('/functions/v1/')) return real(input as any, init);

    if (method !== 'GET' && method !== 'HEAD') {
      return new Response(
        JSON.stringify({ success: false, error: `The smoke harness does not write. ${method} ${url}` }),
        { status: 405, headers: { 'Content-Type': 'application/json' } },
      );
    }

    return new Response(JSON.stringify(fixtureBody()), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof window.fetch;

  return () => { window.fetch = real; };
}
