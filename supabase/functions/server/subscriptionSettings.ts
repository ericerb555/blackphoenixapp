/**
 * Subscription policy, on the server, with an honest account of what it governs.
 *
 * D7 of `tasks/subscriptions-audit-2026-11-30.md`: `SubscriptionHubSettings` is
 * a ~970-line settings screen whose save did
 * `localStorage.setItem('subscription_hub_settings', …)` and then said
 * **"Settings saved successfully!"**. Nothing on the server read that key. So
 * every toggle on it — dunning, proration, trial length, grace periods, the
 * cancellation policy ones — was saved to the browser of whoever pressed the
 * button, invisible to the server, gone on another device, and reported as a
 * success. An administrator setting billing policy was being told the work had
 * been done.
 *
 * THE HONEST SHAPE
 *
 * There are two separate problems in that screen and they need separating
 * before either can be fixed:
 *
 *   1. the settings were not stored anywhere the platform could read
 *   2. most of them have no code behind them at all
 *
 * This module fixes (1) and makes (2) VISIBLE rather than pretending. Every
 * field is stored, and every field carries a status: `in-force` means
 * something reads it and behaves differently, `recorded-only` means it is kept
 * and nothing acts on it yet. The screen shows that per section, so nobody
 * sets a dunning schedule believing emails will now go out.
 *
 * Recording the ones nothing honours — rather than deleting them — is
 * deliberate. They are the specification Eric has already expressed, and when
 * the code behind one lands it should find the intended value waiting rather
 * than a default somebody guessed. What they must not do is claim to be live.
 *
 * NO INVENTED COMPANY DETAILS. The old defaults carried `company_name: 'My
 * Company'` and `support_email: 'support@company.com'`. A support address that
 * goes nowhere is worse than an empty field, in the same way this repository's
 * seed employees and seed payroll runs were worse than empty lists.
 */

/* ── the shape ───────────────────────────────────────────────────────────── */

export interface SubscriptionSettings {
  general: {
    company_name: string;
    support_email: string;
    default_currency: string;
    default_billing_cycle: 'monthly' | 'quarterly' | 'annual';
    enable_trials: boolean;
    default_trial_days: number;
  };
  billing: {
    grace_period_days: number;
    auto_cancel_after_days: number;
    prorate_upgrades: boolean;
    prorate_downgrades: boolean;
    allow_plan_changes: boolean;
    require_payment_method: boolean;
  };
  notifications: {
    send_welcome_email: boolean;
    send_trial_ending_email: boolean;
    trial_ending_days_before: number;
    send_renewal_reminders: boolean;
    renewal_reminder_days_before: number;
    send_payment_failed_email: boolean;
    send_cancellation_email: boolean;
    send_upgrade_email: boolean;
  };
  tax: {
    enable_tax: boolean;
    default_tax_rate: number;
    tax_label: string;
    include_tax_in_price: boolean;
  };
  advanced: {
    enable_coupons: boolean;
    enable_referrals: boolean;
    enable_analytics: boolean;
    enable_webhooks: boolean;
    webhook_url: string;
    allow_cancellations: boolean;
    require_cancellation_reason: boolean;
  };
}

export const SUBSCRIPTION_SETTINGS_KEY = 'subscription_settings';

/**
 * The defaults, which are the behaviour already in the code.
 *
 * `grace_period_days: 15` because that is what `accountStanding.ts` enforces
 * and its comment calls "Eric's number, not a default". The old screen offered
 * 3, which was a different policy from the one running — so an administrator
 * who opened that screen and pressed save with the box untouched would have
 * been shortening the freeze window from fifteen days to three without ever
 * intending to. Defaults here MUST mirror the code, or the first save becomes
 * a silent policy change.
 */
export const DEFAULT_SUBSCRIPTION_SETTINGS: SubscriptionSettings = {
  general: {
    company_name: '',
    support_email: '',
    default_currency: 'USD',
    default_billing_cycle: 'monthly',
    enable_trials: true,
    default_trial_days: 14,
  },
  billing: {
    grace_period_days: 15,
    auto_cancel_after_days: 30,
    prorate_upgrades: true,
    prorate_downgrades: false,
    allow_plan_changes: true,
    require_payment_method: true,
  },
  notifications: {
    send_welcome_email: true,
    send_trial_ending_email: true,
    trial_ending_days_before: 3,
    send_renewal_reminders: true,
    renewal_reminder_days_before: 7,
    send_payment_failed_email: true,
    send_cancellation_email: true,
    send_upgrade_email: true,
  },
  tax: {
    enable_tax: false,
    default_tax_rate: 0,
    tax_label: 'Sales tax',
    include_tax_in_price: false,
  },
  advanced: {
    enable_coupons: true,
    enable_referrals: true,
    enable_analytics: true,
    enable_webhooks: false,
    webhook_url: '',
    allow_cancellations: true,
    require_cancellation_reason: true,
  },
};

/* ── what is actually wired ──────────────────────────────────────────────── */

/**
 * Which settings something reads, and what reads them.
 *
 * This is the part that has to stay true. A field moves out of this list the
 * moment code honours it, and the test suite reads this map rather than a
 * second copy of the list, so the screen cannot drift from reality.
 */
export const IN_FORCE: Record<string, string> = {
  'billing.grace_period_days':
    'The portal freeze. An account past due keeps working for this many days before it is held — accountStanding.ts.',
};

/**
 * Settings that are recorded and deliberately NOT wired, with the reason.
 *
 * Only the ones where "not built yet" is the wrong explanation. Everything
 * else is simply waiting for the feature behind it.
 */
export const DELIBERATELY_NOT_WIRED: Record<string, string> = {
  'advanced.allow_cancellations':
    'Never governs whether a subscriber can stop paying. A customer who cannot cancel raises a chargeback instead, which is what D3 was fixed to avoid. If it ever governs anything it will be whether the office is asked for a reason.',
  'general.default_trial_days':
    'The catalogue tier carries its own trial length, and the tier is the truth. This is a fallback for a tier that names none.',
};

/** Is this field live, and what reads it? */
export function settingStatus(path: string): { inForce: boolean; note: string } {
  if (IN_FORCE[path]) return { inForce: true, note: IN_FORCE[path] };
  if (DELIBERATELY_NOT_WIRED[path]) return { inForce: false, note: DELIBERATELY_NOT_WIRED[path] };
  return { inForce: false, note: 'Recorded. Nothing reads it yet.' };
}

/** Every field path in the shape, so the screen can label without a second list. */
export function settingPaths(): string[] {
  const out: string[] = [];
  for (const [section, fields] of Object.entries(DEFAULT_SUBSCRIPTION_SETTINGS as any)) {
    for (const field of Object.keys(fields as any)) out.push(`${section}.${field}`);
  }
  return out;
}

/* ── validation ──────────────────────────────────────────────────────────── */

const clampInt = (value: any, low: number, high: number, fallback: number): number => {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(high, Math.max(low, n));
};
const bool = (value: any, fallback: boolean): boolean =>
  typeof value === 'boolean' ? value : fallback;
const text = (value: any, max: number, fallback = ''): string => {
  const s = String(value ?? '').trim();
  return s ? s.slice(0, max) : fallback;
};

/**
 * Take what the browser sent and return something the platform can act on.
 *
 * Every number is clamped and every unknown key is dropped, because one of
 * these numbers now decides when a paying customer loses their portal.
 * `grace_period_days` has a floor of 1: zero would freeze an account the
 * instant a card bounced, which is the behaviour this codebase argues against
 * everywhere it comes up.
 */
export function sanitiseSubscriptionSettings(input: any): SubscriptionSettings {
  const d = DEFAULT_SUBSCRIPTION_SETTINGS;
  const g = input?.general || {};
  const b = input?.billing || {};
  const n = input?.notifications || {};
  const t = input?.tax || {};
  const a = input?.advanced || {};

  const cycle = String(g.default_billing_cycle || '');
  const url = text(a.webhook_url, 500);

  return {
    general: {
      company_name: text(g.company_name, 120),
      support_email: text(g.support_email, 200).toLowerCase(),
      default_currency: (text(g.default_currency, 3, d.general.default_currency) || 'USD').toUpperCase(),
      default_billing_cycle: cycle === 'quarterly' || cycle === 'annual' ? cycle : 'monthly',
      enable_trials: bool(g.enable_trials, d.general.enable_trials),
      default_trial_days: clampInt(g.default_trial_days, 0, 365, d.general.default_trial_days),
    },
    billing: {
      grace_period_days: clampInt(b.grace_period_days, 1, 120, d.billing.grace_period_days),
      auto_cancel_after_days: clampInt(b.auto_cancel_after_days, 1, 365, d.billing.auto_cancel_after_days),
      prorate_upgrades: bool(b.prorate_upgrades, d.billing.prorate_upgrades),
      prorate_downgrades: bool(b.prorate_downgrades, d.billing.prorate_downgrades),
      allow_plan_changes: bool(b.allow_plan_changes, d.billing.allow_plan_changes),
      require_payment_method: bool(b.require_payment_method, d.billing.require_payment_method),
    },
    notifications: {
      send_welcome_email: bool(n.send_welcome_email, d.notifications.send_welcome_email),
      send_trial_ending_email: bool(n.send_trial_ending_email, d.notifications.send_trial_ending_email),
      trial_ending_days_before: clampInt(n.trial_ending_days_before, 0, 60, d.notifications.trial_ending_days_before),
      send_renewal_reminders: bool(n.send_renewal_reminders, d.notifications.send_renewal_reminders),
      renewal_reminder_days_before: clampInt(n.renewal_reminder_days_before, 0, 60, d.notifications.renewal_reminder_days_before),
      send_payment_failed_email: bool(n.send_payment_failed_email, d.notifications.send_payment_failed_email),
      send_cancellation_email: bool(n.send_cancellation_email, d.notifications.send_cancellation_email),
      send_upgrade_email: bool(n.send_upgrade_email, d.notifications.send_upgrade_email),
    },
    tax: {
      enable_tax: bool(t.enable_tax, d.tax.enable_tax),
      default_tax_rate: Math.min(100, Math.max(0, Math.round((Number(t.default_tax_rate) || 0) * 1000) / 1000)),
      tax_label: text(t.tax_label, 40, d.tax.tax_label),
      include_tax_in_price: bool(t.include_tax_in_price, d.tax.include_tax_in_price),
    },
    advanced: {
      enable_coupons: bool(a.enable_coupons, d.advanced.enable_coupons),
      enable_referrals: bool(a.enable_referrals, d.advanced.enable_referrals),
      enable_analytics: bool(a.enable_analytics, d.advanced.enable_analytics),
      enable_webhooks: bool(a.enable_webhooks, d.advanced.enable_webhooks),
      /* Only https, and never an internal address: this is a URL the server
         would be asked to call. Anything else is dropped rather than refused,
         so a typo does not block the rest of a save. */
      webhook_url: /^https:\/\/[^\s/]+\.[^\s/]+/.test(url) && !/^https:\/\/(localhost|127\.|10\.|192\.168\.|169\.254\.)/.test(url)
        ? url
        : '',
      allow_cancellations: bool(a.allow_cancellations, d.advanced.allow_cancellations),
      require_cancellation_reason: bool(a.require_cancellation_reason, d.advanced.require_cancellation_reason),
    },
  };
}

/* ── reading it on the hot path ──────────────────────────────────────────── */

let cached: { at: number; settings: SubscriptionSettings } | null = null;
const CACHE_MS = 60_000;

/**
 * The settings, cached for a minute.
 *
 * `standingFor` runs on every authenticated request. A third KV read there to
 * learn a number that changes about once a year would be a poor trade, and a
 * minute is short enough that an administrator who changes the grace period
 * sees it take effect while they are still looking at the screen.
 *
 * An unreadable record returns the defaults, which are the behaviour already in
 * the code — so a KV failure cannot change anybody's policy.
 */
export async function readSubscriptionSettings(
  get: (key: string) => Promise<any>,
  now: number = Date.now(),
): Promise<SubscriptionSettings> {
  if (cached && now - cached.at < CACHE_MS) return cached.settings;
  try {
    const stored = await get(SUBSCRIPTION_SETTINGS_KEY);
    const settings = stored ? sanitiseSubscriptionSettings(stored) : DEFAULT_SUBSCRIPTION_SETTINGS;
    cached = { at: now, settings };
    return settings;
  } catch {
    return DEFAULT_SUBSCRIPTION_SETTINGS;
  }
}

/** Called after a write, so the saver sees their own change immediately. */
export function forgetCachedSubscriptionSettings(): void {
  cached = null;
}
