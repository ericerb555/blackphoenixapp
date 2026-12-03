/**
 * Is the address we send from actually allowed to send?
 *
 * Eric, 2026-11-29: "yes add the check".
 *
 * WHY THIS EXISTS. Email from this platform stopped working on 25 November
 * and nobody found out until 29 November, from a log:
 *
 *   21 Nov 14:22  Your estimate QT-20261110-7345        sent
 *   25 Nov 18:08  Your estimate QT-20261121-8218 …      failed  ×5
 *   "Resend responded 403: The send.theblackphoenixcompany.com domain is
 *    not verified."
 *
 * Eric pressed send five times in four minutes and Michael Saverse received
 * nothing. Every DNS record Resend asks for was already live and correct; the
 * domain was simply no longer marked verified at the provider, and there was
 * nowhere in this application that would have said so. Quote links, invoices,
 * portal invites and the company's own staff alerts all share one from-address
 * (`FROM_EMAIL` and `NOTIFICATION_FROM_EMAIL` hold the same value), so one
 * unverified domain silently took out all of it.
 *
 * WHAT IT WILL NOT DO IS GUESS. A failure to reach Resend is reported as
 * `unknown`, never as `verified` and never as `broken`. "We could not check"
 * and "it is broken" lead to different actions, and a check that cries wolf on
 * a network blip is a check people learn to ignore — which is how the outage
 * above would have lasted four days anyway.
 *
 * NO CREDENTIAL CROSSES THIS BOUNDARY. The caller does the HTTP and hands the
 * parsed body in; this file is pure, so it is testable without a network and
 * cannot leak a key by accident. The verdict it returns names the domain and
 * its state and nothing else.
 */

export type DomainState = 'verified' | 'pending' | 'failed' | 'missing' | 'unknown';

export interface DomainVerdict {
  /** The domain we send from, read off the from-address. */
  domain: string;
  state: DomainState;
  /** True only for `verified`. Anything else means mail may not leave. */
  canSend: boolean;
  /** One sentence for a human, already written for the screen. */
  summary: string;
  /** What to do about it, when there is something to do. */
  action?: string;
  /** Per-record detail when the provider gives it, for the ones not yet valid. */
  pendingRecords?: string[];
}

/** The domain part of an address, with any display name stripped. */
export function sendingDomain(fromAddress: unknown): string {
  const raw = String(fromAddress ?? '').trim();
  /* `Black Phoenix Builds <hello@send.example.com>` as well as the bare
     address — both spellings are in use across the call sites. */
  const inAngles = raw.match(/<([^>]+)>/);
  const addr = (inAngles ? inAngles[1] : raw).trim();
  const at = addr.lastIndexOf('@');
  if (at < 0) return '';
  return addr.slice(at + 1).trim().toLowerCase().replace(/\.$/, '');
}

/**
 * Read a verdict out of Resend's `GET /domains` body.
 *
 * `domains` is whatever came back — this copes with the list being under
 * `data`, being the body itself, or being absent, because a provider changing
 * the envelope must not read as "your domain is broken".
 */
export function readDomainStatus(
  body: unknown,
  fromAddress: unknown,
  fetchError?: string | null,
): DomainVerdict {
  const domain = sendingDomain(fromAddress);

  if (!domain) {
    return {
      domain: '',
      state: 'unknown',
      canSend: false,
      summary: 'No sending address is configured, so no email can be sent.',
      action: 'Set FROM_EMAIL on the server.',
    };
  }

  if (fetchError) {
    return {
      domain,
      state: 'unknown',
      canSend: true,
      summary: `Could not check ${domain} with the mail provider.`,
      action: fetchError.slice(0, 200),
    };
  }

  const list: any[] = Array.isArray(body) ? body
    : Array.isArray((body as any)?.data) ? (body as any).data
    : Array.isArray((body as any)?.domains) ? (body as any).domains
    : [];

  /* Exact match first. Resend holds `send.example.com` as its own domain, and
     a parent entry for `example.com` does not authorise a subdomain — that
     distinction is the whole bug, so it is not papered over with a suffix
     match. */
  const found = list.find((d: any) => String(d?.name || '').toLowerCase() === domain);

  if (!found) {
    /* Named explicitly, because the near-miss is the likely case: the records
       live under the parent and the app sends from the subdomain. */
    const parent = list.find((d: any) => domain.endsWith(`.${String(d?.name || '').toLowerCase()}`));
    return {
      domain,
      state: 'missing',
      canSend: false,
      summary: `${domain} is not set up with the mail provider, so every email will be refused.`,
      action: parent
        ? `Add ${domain} at resend.com/domains. ${String(parent.name)} is set up, but a parent domain does not authorise a subdomain.`
        : `Add ${domain} at resend.com/domains and publish the DNS records it gives you.`,
    };
  }

  const status = String(found.status || '').toLowerCase();
  const pendingRecords: string[] = Array.isArray(found.records)
    ? found.records
        .filter((r: any) => String(r?.status || '').toLowerCase() !== 'verified')
        .map((r: any) => `${String(r?.type || '?')} ${String(r?.name || '?')}`)
        .slice(0, 8)
    : [];

  if (status === 'verified') {
    return {
      domain,
      state: 'verified',
      canSend: true,
      summary: `${domain} is verified and can send.`,
    };
  }

  if (status === 'failed' || status === 'temporary_failure') {
    return {
      domain, state: 'failed', canSend: false,
      summary: `${domain} failed verification at the mail provider, so email is being refused.`,
      action: `Open ${domain} at resend.com/domains and re-run the check. If the DNS it lists is already live, delete the domain and add it again.`,
      ...(pendingRecords.length ? { pendingRecords } : {}),
    };
  }

  /* `pending`, `not_started`, or anything this provider adds later. Treated as
     cannot-send, because that is what the 403 above proved: an unverified
     domain is refused outright rather than throttled. */
  return {
    domain,
    state: 'pending',
    canSend: false,
    summary: `${domain} is not verified yet (${status || 'no status'}), so email will be refused.`,
    action: `Open ${domain} at resend.com/domains and hit Verify.`,
    ...(pendingRecords.length ? { pendingRecords } : {}),
  };
}
