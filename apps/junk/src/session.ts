/**
 * SIGNING IN IS OPTIONAL, AND THAT IS THE DESIGN.
 *
 * Eric: *"Some Should not have to login to use the junk remaval picer until
 * they decied to create an account and get 5 percent off.. anyone can try the
 * pricer"*.
 *
 * So the whole of this file is an enhancement to a flow that already works
 * without it. Nothing here may ever become a gate: `readEstimate` is called
 * with `apiConfig(token)` where `token` is simply null when nobody has signed
 * in, the server falls back to the anon key, and an anonymous attempt is
 * metered per address per day. A sign-in failure must leave somebody able to
 * price a job, which is why every function below returns a problem rather than
 * throwing into the screen.
 *
 * WHAT SIGNING IN BUYS
 *
 * The estimate is attached to their account instead of to an address and a
 * day, so it is still there tomorrow, and the signup discount applies. The
 * server works both out — this app only decides which token to send.
 *
 * WHY THE STORAGE KEY MATCHES THE WEBSITE'S
 *
 * `sb-plzsvzwwcdopnawtiwzm-auth-token`, the same string `src/app/lib/supabase.ts`
 * sets. The two stores are on different devices and never meet, but a person
 * reading one and then the other should not have to wonder whether they are
 * looking at the same thing.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { functionsUrl, isConfigured } from './config';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

/**
 * Null when the app has no configuration, rather than a client that throws on
 * every call. `isConfigured()` already puts a readable screen in front of that.
 */
export const supabase: SupabaseClient | null = isConfigured()
  ? createClient(url!, anonKey!, {
      auth: {
        storage: AsyncStorage,
        autoRefreshToken: true,
        persistSession: true,
        /*
         * No URL to read a session out of on a phone, and leaving it on makes
         * supabase-js reach for browser globals that do not exist here.
         */
        detectSessionInUrl: false,
        storageKey: 'sb-plzsvzwwcdopnawtiwzm-auth-token',
      },
    })
  : null;

/**
 * Refresh tokens only while the app is in front.
 *
 * React Native has no page lifecycle, so without this supabase-js keeps a timer
 * running while the app is backgrounded — which iOS suspends anyway, leaving a
 * stale token and a refresh that fires at an unpredictable moment on resume.
 * This is the pattern Supabase documents for Expo.
 */
export function followAppState(): () => void {
  if (!supabase) return () => {};
  const subscription = AppState.addEventListener('change', (state) => {
    if (state === 'active') supabase.auth.startAutoRefresh();
    else supabase.auth.stopAutoRefresh();
  });
  if (AppState.currentState === 'active') supabase.auth.startAutoRefresh();
  return () => subscription.remove();
}

export interface Attempt {
  ok: boolean;
  /** Written for the person who just pressed the button, never a stack trace. */
  problem?: string;
  /** True where they must confirm an email before anything will work. */
  checkYourEmail?: boolean;
}

const unavailable: Attempt = {
  ok: false,
  problem: 'This build has no server to sign in to.',
};

export async function signIn(email: string, password: string): Promise<Attempt> {
  if (!supabase) return unavailable;
  const { error } = await supabase.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (!error) return { ok: true };

  /*
   * Supabase answers a wrong password and an unknown address with the same
   * message, deliberately — saying which would tell a stranger whether an
   * address has an account here. Keep that, and do not "improve" it.
   */
  return { ok: false, problem: friendly(error.message) };
}

export async function signUp(email: string, password: string): Promise<Attempt> {
  if (!supabase) return unavailable;
  const { data, error } = await supabase.auth.signUp({
    email: email.trim(),
    password,
  });
  if (error) return { ok: false, problem: friendly(error.message) };

  /*
   * With email confirmation on, `signUp` succeeds with no session and nothing
   * happens on screen unless this is said out loud. `identities: []` is how
   * supabase-js reports an address that already has an account, and it is NOT
   * an error — it is the same answer a genuine new signup gets, again so that
   * nobody can enumerate addresses.
   */
  if (!data.session) return { ok: true, checkYourEmail: true };
  return { ok: true };
}

export async function signOut(): Promise<void> {
  await supabase?.auth.signOut();
}

/** The current session, or null. The only thing the pricer actually needs. */
export async function currentSession(): Promise<Session | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session ?? null;
}

export function onSessionChange(handler: (session: Session | null) => void): () => void {
  if (!supabase) return () => {};
  const { data } = supabase.auth.onAuthStateChange((_event, session) => handler(session));
  return () => data.subscription.unsubscribe();
}

/** Where the server is, re-exported so the screen imports one module. */
export { functionsUrl };

/* ── deleting the account, which Apple requires to be possible here ──────── */

const SLUG = 'make-server-3eae23a6';

export interface DeletionPreview {
  email?: string;
  willDelete: number;
  willKeep: number;
  /** Already written for a person to read. Show them as they come. */
  lines: string[];
  confirmationWord: string;
}

async function authed(path: string, init: RequestInit = {}): Promise<any> {
  const session = await currentSession();
  if (!session) throw new Error('Sign in first.');
  const res = await fetch(`${functionsUrl()}/${SLUG}${path}`, {
    ...init,
    headers: {
      ...(init.headers || {}),
      'Content-Type': 'application/json',
      apikey: anonKey!,
      Authorization: `Bearer ${session.access_token}`,
    },
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || `That did not go through (${res.status}).`);
  }
  return data;
}

/**
 * What would go, and what would stay — BEFORE anything happens.
 *
 * Nobody should press a button marked "delete everything" without being shown
 * what everything is. The server works it out; this app does not guess, and
 * must not summarise it into something shorter.
 */
export async function deletionPreview(): Promise<DeletionPreview> {
  const data = await authed('/account/deletion-preview');
  return {
    email: data.email,
    willDelete: Number(data.willDelete) || 0,
    willKeep: Number(data.willKeep) || 0,
    lines: Array.isArray(data.lines) ? data.lines : [],
    confirmationWord: String(data.confirmationWord || 'DELETE'),
  };
}

/** Irreversible. The confirmation word has to be typed, not a checkbox. */
export async function deleteAccount(confirm: string): Promise<void> {
  await authed('/account/delete', {
    method: 'POST',
    body: JSON.stringify({ confirm }),
  });
  /* The sign-in no longer exists; clear the stored session so the app does not
     keep trying to refresh a token for an account that is gone. */
  await supabase?.auth.signOut().catch(() => {});
}

function friendly(message: string): string {
  const text = message.toLowerCase();
  if (text.includes('invalid login credentials')) {
    return 'That email and password do not match an account.';
  }
  if (text.includes('email not confirmed')) {
    return 'Confirm your email first — the link is in your inbox.';
  }
  if (text.includes('password should be')) {
    return 'That password is too short. Six characters or more.';
  }
  if (text.includes('rate limit') || text.includes('too many')) {
    return 'Too many tries just now. Wait a minute and try again.';
  }
  /* Anything unrecognised is shown as it came, rather than hidden behind a
     generic line that tells nobody anything. */
  return message;
}
