/**
 * Where the server is, and which publishable key identifies the project.
 *
 * Both come from `EXPO_PUBLIC_*` environment variables, which Expo inlines into
 * the bundle at build time. That means ONLY publishable values may live here —
 * the same two the website already ships in its own bundle. A service-role key
 * in an `EXPO_PUBLIC_` variable would be handed to every phone that installs
 * the app, so it is never read here and must never be added to `.env.local`.
 *
 * MISSING CONFIGURATION FAILS LOUDLY, ON PURPOSE. An unconfigured app that
 * starts and then refuses every estimate with a network error is the worst of
 * both: it looks built and behaves broken, and the fault is invisible. This
 * app's own history is the argument — the website called a function that did
 * not exist for nearly three months, because every caller caught the failure
 * and logged a warning while the screen rendered perfectly.
 */
import type { JunkApiConfig } from '@blackphoenix/junk-api';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

export class ConfigMissing extends Error {}

/**
 * The functions root — and nothing more.
 *
 * Every caller appends the function slug itself, so anything extra on the end
 * here is inserted between the root and the slug, where it becomes a function
 * name that does not exist. See `src/app/lib/apiConfig.ts` on the website for
 * what that cost the last time.
 */
export function functionsUrl(): string {
  if (!url) {
    throw new ConfigMissing(
      'EXPO_PUBLIC_SUPABASE_URL is not set. Copy .env.example to .env.local and fill it in.',
    );
  }
  return `${url.replace(/\/+$/, '')}/functions/v1`;
}

export function apiConfig(accessToken?: string | null): JunkApiConfig {
  if (!anonKey) {
    throw new ConfigMissing(
      'EXPO_PUBLIC_SUPABASE_ANON_KEY is not set. Copy .env.example to .env.local and fill it in.',
    );
  }
  return { functionsUrl: functionsUrl(), anonKey, accessToken };
}

/** True when the app can actually reach the server. Checked before the form. */
export function isConfigured(): boolean {
  return Boolean(url && anonKey);
}

export const CONFIG_KEYS = ['EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_ANON_KEY'] as const;
