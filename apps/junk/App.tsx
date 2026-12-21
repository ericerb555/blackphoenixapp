/**
 * BLACK PHOENIX JUNK — photographs in, the server's estimate out.
 *
 * Eric, 2026-12-20: *"i want to get the junk app built for the app store"*.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT THIS APP IS, AND WHAT IT IS NOT
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * It takes photographs, converts them on the device, sends them to
 * `POST /trash-estimator/read`, and renders what comes back. It is not a
 * pricer. Not one figure on this screen is worked out here — the model
 * observes, the server's code computes, and the rate card never leaves the
 * server. A phone with its own copy of the rates would be a second answer to
 * "what does this cost".
 *
 * It is also not a WebView around the website. Apple rejects those, and more to
 * the point the reason to build it natively is the camera: a real capture
 * flow, a real permission prompt with a reason a person can read, and HEIC
 * converted before it leaves the phone.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE EVIDENCE IS NOT OPTIONAL
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Every line the server returns carries `from` — the observation that produced
 * it — and `assumed`, which says a figure was guessed rather than read. The
 * estimate also carries what could not be seen, what we refuse to take, what
 * the customer asked us to leave, and whether it needs a visit before the
 * number can be called firm. All of it is shown. A range with no reasoning
 * behind it is a guess with a price on it, and this business does not sell
 * those.
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator, Image, Pressable, ScrollView, StyleSheet,
  Switch, Text, TextInput, View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { readEstimate, JunkPricerError, MAX_IMAGES } from '@blackphoenix/junk-api';
import type { JunkEstimate } from '@blackphoenix/junk-api';
import type { Session } from '@supabase/supabase-js';
import { apiConfig, isConfigured, CONFIG_KEYS } from './src/config';
import { takePhoto, pickPhotos, roomLeft, PermissionRefused, type Shot } from './src/photos';
import {
  currentSession, onSessionChange, followAppState, signIn, signUp, signOut,
  deletionPreview, deleteAccount, type DeletionPreview,
} from './src/session';
import { reportFailure, installAppReporting } from './src/report';
import { theme, dollars, amount } from './src/theme';

/*
 * Installed at module load, before anything renders, so a crash during the
 * first render is reported too. That is the one most worth having.
 */
installAppReporting();

export default function App() {
  /*
   * `undefined` means "not looked yet" and null means "nobody is signed in".
   * Collapsing the two would flash the signed-out state for a frame on every
   * cold start, which reads as having been logged out.
   */
  const [session, setSession] = useState<Session | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    currentSession().then((found) => { if (alive) setSession(found); });
    const stopWatching = onSessionChange(setSession);
    const stopRefreshing = followAppState();
    return () => { alive = false; stopWatching(); stopRefreshing(); };
  }, []);

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <SafeAreaView style={s.screen} edges={['top', 'bottom']}>
        {!isConfigured() ? <NotConfigured />
          : session === undefined ? <Waiting />
          : <Pricer session={session} />}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

function Waiting() {
  return (
    <View style={[s.body, { justifyContent: 'center', alignItems: 'center' }]}>
      <ActivityIndicator color={theme.orange} />
    </View>
  );
}

/**
 * An unconfigured app says so instead of failing every estimate.
 *
 * The website spent three months calling a function that did not exist because
 * every caller caught the failure and logged a warning while the screen
 * rendered perfectly. This is the opposite of that.
 */
function NotConfigured() {
  return (
    <View style={[s.body, { justifyContent: 'center' }]}>
      <Text style={s.h1}>Not configured</Text>
      <Text style={s.p}>
        This build has no server to talk to. Copy <Text style={s.code}>.env.example</Text> to{' '}
        <Text style={s.code}>.env.local</Text> and set:
      </Text>
      {CONFIG_KEYS.map((k) => (
        <Text key={k} style={s.code}>{k}</Text>
      ))}
    </View>
  );
}

function Pricer({ session }: { session: Session | null }) {
  const [shots, setShots] = useState<Shot[]>([]);
  const [notes, setNotes] = useState('');
  const [scope, setScope] = useState('');
  const [zip, setZip] = useState('');
  const [signingIn, setSigningIn] = useState(false);
  const [deleting, setDeleting] = useState(false);
  /* Their name is already known once they have signed in; typing it again is
     a question we have the answer to. They can still change it. */
  const [signedName, setSignedName] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [estimate, setEstimate] = useState<JunkEstimate | null>(null);

  const room = roomLeft(shots.length);
  const ready = shots.length > 0 && agreed && signedName.trim().length > 0 && !busy;

  const addShots = async (get: (have: number) => Promise<Shot[]>) => {
    setProblem(null);
    try {
      const added = await get(shots.length);
      if (added.length) setShots((prev) => [...prev, ...added]);
    } catch (err: any) {
      /* A refused permission is not a crash and is not our fault — say what to
         do about it in the words iOS uses for the setting. */
      const refused = err instanceof PermissionRefused;
      setProblem(refused ? err.message
        : err?.message || 'That photograph could not be read on this phone.');

      /* A refused permission is the user's choice and not worth a row. A photo
         that would not convert is a defect and is. */
      if (!refused) {
        reportFailure({
          kind: 'unhandled',
          feature: 'junk-app camera',
          message: String(err?.message || err),
          detail: err?.stack ? String(err.stack) : null,
        });
      }
    }
  };

  const removeShot = (uri: string) =>
    setShots((prev) => prev.filter((shot) => shot.uri !== uri));

  const price = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const result = await readEstimate(
        {
          images: shots.map((shot) => shot.dataUri),
          notes: notes.trim() || undefined,
          scope: scope.trim() || undefined,
          zip: zip.trim() || undefined,
          signedName,
        },
        /*
         * THE ONE PLACE SIGNING IN CHANGES ANYTHING.
         *
         * Null when nobody has signed in, and that is a supported case rather
         * than a failure: anybody may price a job, the server falls back to the
         * anon key and meters the attempt per address per day. Signing in
         * attaches the estimate to their account and earns the signup discount,
         * both worked out by the server.
         */
        apiConfig(session?.access_token ?? null),
      );
      setEstimate(result);
    } catch (err: any) {
      /* The server's refusals are written for a customer to read. Show them. */
      const refusal = err instanceof JunkPricerError;
      setProblem(refusal ? err.message
        : 'Could not reach us just now. Check your signal and try again.');

      /*
       * AND TELL US. This is the failure that matters most and the one that
       * was invisible: until now a customer could press Price it, be refused,
       * and nothing anywhere recorded that it had happened. The message is
       * the server's own words where there are any, and the raw error where
       * the request never arrived — which is the case worth knowing about.
       */
      reportFailure({
        kind: refusal ? 'fetch' : 'unhandled',
        feature: 'junk-app price',
        message: refusal ? err.message : String(err?.message || err),
        status: refusal ? err.status : undefined,
        /* How many photographs, not the photographs. */
        detail: `${shots.length} photo(s), signedIn=${Boolean(session)}`,
      });
    } finally {
      setBusy(false);
    }
  };

  const startOver = () => {
    setEstimate(null);
    setShots([]);
    setNotes('');
    setScope('');
    setProblem(null);
    setAgreed(false);
  };

  if (estimate) return <Estimate estimate={estimate} onStartOver={startOver} />;

  if (signingIn) {
    return <SignInScreen onDone={() => setSigningIn(false)} />;
  }

  if (deleting) {
    return <DeleteAccountScreen onDone={() => setDeleting(false)} />;
  }

  return (
    <ScrollView style={s.body} contentContainerStyle={s.bodyContent} keyboardShouldPersistTaps="handled">
      <AccountBar
        session={session}
        onSignIn={() => setSigningIn(true)}
        onDelete={() => setDeleting(true)}
      />
      <Brand />
      <Text style={s.h1}>What needs taking away?</Text>
      <Text style={s.p}>
        Photograph the pile from a few angles. More angles means a tighter price —
        anything we cannot see has to be assumed, and an assumption only ever
        widens the top of the range.
      </Text>

      <View style={s.row}>
        <Button label="Take a photograph" onPress={() => addShots(takePhoto)} disabled={room === 0 || busy} primary />
        <Button label="Choose photographs" onPress={() => addShots(pickPhotos)} disabled={room === 0 || busy} />
      </View>

      <Text style={s.hint}>
        {shots.length === 0
          ? `Up to ${MAX_IMAGES} photographs.`
          : `${shots.length} of ${MAX_IMAGES}${room === 0 ? ' — that is the most we can read' : ''}.`}
      </Text>

      {shots.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.strip}>
          {shots.map((shot) => (
            <Pressable key={shot.uri} onPress={() => removeShot(shot.uri)} style={s.thumbWrap}>
              <Image source={{ uri: shot.uri }} style={s.thumb} />
              <View style={s.thumbX}><Text style={s.thumbXText}>×</Text></View>
            </Pressable>
          ))}
        </ScrollView>
      )}

      <Field
        label="Anything we should know?"
        placeholder="Second floor, no lift. The shed is round the back."
        value={notes}
        onChangeText={setNotes}
        multiline
      />
      <Field
        label="Anything to leave?"
        placeholder="Everything but the bed."
        value={scope}
        onChangeText={setScope}
      />
      <Field
        label="ZIP code"
        placeholder="03054"
        value={zip}
        onChangeText={setZip}
        keyboardType="number-pad"
        maxLength={5}
      />

      <View style={s.attest}>
        <Text style={s.attestText}>
          I confirm these photographs show what needs taking away, and that
          nothing hazardous is hidden in it. The price is an estimate from what
          can be seen.
        </Text>
        <View style={s.attestRow}>
          <Switch
            value={agreed}
            onValueChange={setAgreed}
            trackColor={{ false: theme.line, true: theme.orangeDim }}
            thumbColor={agreed ? theme.orange : '#666'}
          />
          <Text style={s.attestAgree}>I agree</Text>
        </View>
        <Field label="Sign your name" placeholder="Eric Erb" value={signedName} onChangeText={setSignedName} />
      </View>

      {problem && <Text style={s.problem}>{problem}</Text>}

      <Button
        label={busy ? 'Reading your photographs…' : 'Price it'}
        onPress={price}
        disabled={!ready}
        primary
        big
      />
      {busy && <ActivityIndicator color={theme.orange} style={{ marginTop: 12 }} />}
      <Text style={s.hint}>
        {shots.length === 0 ? 'Add at least one photograph.'
          : !signedName.trim() || !agreed ? 'Agree and sign before pricing.'
          : 'This takes a few seconds — the pictures are read twice and checked.'}
      </Text>
    </ScrollView>
  );
}

function Estimate({ estimate, onStartOver }: { estimate: JunkEstimate; onStartOver: () => void }) {
  const lines = estimate.lines ?? [];
  const assumedCount = useMemo(() => lines.filter((l) => l.assumed).length, [lines]);

  /*
   * A PRICE OF NOTHING IS NOT A PRICE, AND MUST NOT BE SHOWN AS ONE.
   *
   * Eric, 2026-12-20, on the first real run: *"its saying the price is no
   * good. it didnt give me a price"*. He was right, and the server was not
   * wrong — the reader found nothing it could identify in the photograph, so
   * it priced nothing and marked the job as needing a visit. The ledger row
   * says it plainly: "0 items over 1 images, two passes".
   *
   * The fault was this screen rendering that as `$0 – $0`, which reads as a
   * broken app rather than as "we could not see enough". A zero band is the
   * one case where showing the number is worse than explaining it.
   */
  const priced = Number(estimate.cost?.high) > 0;

  return (
    <ScrollView style={s.body} contentContainerStyle={s.bodyContent}>
      <Text style={s.kicker}>YOUR ESTIMATE</Text>

      {priced ? (
        <>
          <Text style={s.price}>
            {dollars(estimate.cost.low)} – {dollars(estimate.cost.high)}
          </Text>
          <Text style={s.priceLikely}>Most likely {dollars(estimate.cost.likely)}</Text>
        </>
      ) : (
        <>
          <Text style={s.priceNone}>We could not price this one</Text>
          <Text style={s.p}>
            {lines.length === 0
              ? 'Nothing in the photographs could be made out well enough to put a figure on. More pictures, further back and better lit, usually fixes it — or we can come and look.'
              : 'There was not enough in the photographs to put a firm figure on this.'}
          </Text>
        </>
      )}

      {estimate.needsSiteVisit && (
        <View style={[s.note, { borderColor: theme.warn }]}>
          <Text style={[s.noteHead, { color: theme.warn }]}>We should look at this first</Text>
          {(estimate.siteVisitReasons ?? []).map((why, i) => (
            <Text key={i} style={s.noteLine}>• {why}</Text>
          ))}
          <Text style={s.noteLine}>
            The range above is honest, but it is not a firm price until somebody has seen it.
          </Text>
        </View>
      )}

      <View style={s.statRow}>
        <Stat label="Volume" value={`${amount(estimate.volumeCuYd.likely)} cu yd`} />
        <Stat label="Loads" value={String(estimate.loads)} />
        <Stat label="Labour" value={`${amount(estimate.labourHours)} h`} />
      </View>

      {lines.length > 0 && <Text style={s.h2}>How that is made up</Text>}
      {lines.map((line, i) => (
        <View key={i} style={s.line}>
          <View style={s.lineTop}>
            <Text style={s.lineLabel}>{line.label}</Text>
            <Text style={s.lineCost}>{dollars(line.cost)}</Text>
          </View>
          <Text style={s.lineFrom}>
            {amount(line.quantity)} {line.unit} · {line.from}
            {line.assumed ? ' · assumed' : ''}
          </Text>
        </View>
      ))}
      {assumedCount > 0 && (
        <Text style={s.hint}>
          {assumedCount === 1 ? 'One figure was' : `${assumedCount} figures were`} assumed rather
          than read. More photographs would replace {assumedCount === 1 ? 'it' : 'them'}.
        </Text>
      )}

      {(estimate.excluded?.length ?? 0) > 0 && (
        <>
          <Text style={s.h2}>Left out, as you asked</Text>
          {estimate.excluded!.map((item, i) => (
            <Text key={i} style={s.noteLine}>
              • {item.name}{item.count > 1 ? ` ×${item.count}` : ''} — {item.reason}
            </Text>
          ))}
        </>
      )}

      {(estimate.refused?.length ?? 0) > 0 && (
        <View style={[s.note, { borderColor: theme.bad }]}>
          <Text style={[s.noteHead, { color: theme.bad }]}>We cannot take these</Text>
          {estimate.refused!.map((item) => (
            <Text key={item.id} style={s.noteLine}>• {item.named || item.label} — {item.why}</Text>
          ))}
        </View>
      )}

      {(estimate.basis?.length ?? 0) > 0 && (
        <>
          <Text style={s.h2}>What this is based on</Text>
          {estimate.basis!.map((item, i) => (
            <Text key={i} style={s.noteLine}>• {item}</Text>
          ))}
        </>
      )}

      {estimate.validUntil && (
        <Text style={s.hint}>Good until {new Date(estimate.validUntil).toLocaleDateString()}.</Text>
      )}
      <Text style={s.hint}>Reference {estimate.id}</Text>

      <Button label="Price something else" onPress={onStartOver} primary big />
    </ScrollView>
  );
}

/* ── signing in, which is never a gate ───────────────────────────────────── */

/**
 * Who is signed in, or an invitation that can be ignored.
 *
 * Deliberately a line at the top rather than a wall in front of the pricer:
 * *"anyone can try the pricer"*. The discount is the reason to sign in, so it
 * is the thing the line says.
 */
function AccountBar({ session, onSignIn, onDelete }: {
  session: Session | null; onSignIn: () => void; onDelete: () => void;
}) {
  if (session) {
    return (
      <View>
        <View style={s.account}>
          <Text style={s.accountText} numberOfLines={1}>
            Signed in as {session.user.email}
          </Text>
          <Pressable onPress={signOut} hitSlop={8}>
            <Text style={s.accountAction}>Sign out</Text>
          </Pressable>
        </View>
        {/*
          Apple 5.1.1(v): an account made in the app has to be deletable in the
          app. Plainly reachable rather than buried — but quiet, and never
          next to Sign out where a thumb would find it by accident.
        */}
        <Pressable onPress={onDelete} hitSlop={8} style={s.deleteRow}>
          <Text style={s.deleteLink}>Delete my account</Text>
        </Pressable>
      </View>
    );
  }
  return (
    <View style={s.account}>
      <Text style={s.accountText}>Sign in and save 5%</Text>
      <Pressable onPress={onSignIn} hitSlop={8}>
        <Text style={s.accountAction}>Sign in</Text>
      </Pressable>
    </View>
  );
}

function SignInScreen({ onDone }: { onDone: () => void }) {
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [sentEmail, setSentEmail] = useState(false);

  const go = async () => {
    setBusy(true);
    setProblem(null);
    const attempt = mode === 'in'
      ? await signIn(email, password)
      : await signUp(email, password);
    setBusy(false);

    if (!attempt.ok) { setProblem(attempt.problem ?? 'That did not work.'); return; }
    /* A confirmation email means there is no session yet, so staying here with
       an explanation is the only honest thing to show. */
    if (attempt.checkYourEmail) { setSentEmail(true); return; }
    onDone();
  };

  if (sentEmail) {
    return (
      <ScrollView style={s.body} contentContainerStyle={s.bodyContent}>
        <Text style={s.h1}>Check your email</Text>
        <Text style={s.p}>
          We have sent a link to {email.trim()}. Open it on this phone and you
          will be signed in. You can price a job in the meantime without it.
        </Text>
        <Button label="Back to pricing" onPress={onDone} primary big />
      </ScrollView>
    );
  }

  return (
    <ScrollView style={s.body} contentContainerStyle={s.bodyContent} keyboardShouldPersistTaps="handled">
      <Text style={s.kicker}>BLACK PHOENIX</Text>
      <Text style={s.h1}>{mode === 'in' ? 'Sign in' : 'Make an account'}</Text>
      <Text style={s.p}>
        An account keeps your estimates and takes 5% off. You do not need one to
        get a price.
      </Text>

      <Field
        label="Email"
        placeholder="you@example.com"
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        textContentType="emailAddress"
      />
      <Field
        label="Password"
        placeholder={mode === 'up' ? 'Six characters or more' : ''}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        /* Lets the password manager offer to save or fill it. */
        textContentType={mode === 'up' ? 'newPassword' : 'password'}
      />

      {problem && <Text style={s.problem}>{problem}</Text>}

      <Button
        label={busy ? 'One moment…' : mode === 'in' ? 'Sign in' : 'Make the account'}
        onPress={go}
        disabled={busy || !email.trim() || !password}
        primary
        big
      />
      {busy && <ActivityIndicator color={theme.orange} style={{ marginTop: 12 }} />}

      <Pressable onPress={() => { setMode(mode === 'in' ? 'up' : 'in'); setProblem(null); }} hitSlop={8}>
        <Text style={s.link}>
          {mode === 'in' ? 'I do not have an account' : 'I already have an account'}
        </Text>
      </Pressable>

      <Button label="Carry on without an account" onPress={onDone} />
    </ScrollView>
  );
}

/**
 * DELETING THE ACCOUNT — shown in full before it is possible to agree to.
 *
 * The server works out what would go and what would stay and says it in
 * sentences; this screen shows them as they came. Summarising them here would
 * be this app deciding what a person needs to know about their own data, and
 * it would drift from what the server actually does the first time either
 * changed.
 *
 * The confirmation is a typed word rather than a second button, because a
 * second button is one more thing a thumb does without reading.
 */
function DeleteAccountScreen({ onDone }: { onDone: () => void }) {
  const [preview, setPreview] = useState<DeletionPreview | null>(null);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    let alive = true;
    deletionPreview()
      .then((found) => { if (alive) setPreview(found); })
      .catch((err: any) => { if (alive) setProblem(err?.message || 'Could not check your account.'); });
    return () => { alive = false; };
  }, []);

  const go = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await deleteAccount(typed);
      setDone(true);
    } catch (err: any) {
      setProblem(err?.message || 'That did not go through.');
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <ScrollView style={s.body} contentContainerStyle={s.bodyContent}>
        <Text style={s.h1}>Your account is gone</Text>
        <Text style={s.p}>
          Your sign-in, your contact details and the estimates attached to them
          have been removed. You can still use the pricer without an account.
        </Text>
        <Button label="Back to pricing" onPress={onDone} primary big />
      </ScrollView>
    );
  }

  const word = preview?.confirmationWord ?? 'DELETE';
  const ready = !busy && typed.trim().toUpperCase() === word;

  return (
    <ScrollView style={s.body} contentContainerStyle={s.bodyContent} keyboardShouldPersistTaps="handled">
      <Text style={s.h1}>Delete your account</Text>

      {!preview && !problem && <ActivityIndicator color={theme.orange} />}

      {preview && (
        <View style={[s.note, { borderColor: theme.bad }]}>
          {preview.lines.map((line, i) => (
            <Text key={i} style={[s.noteLine, { marginBottom: 6 }]}>{line}</Text>
          ))}
        </View>
      )}

      {preview && (
        <Field
          label={`Type ${word} to confirm`}
          placeholder={word}
          value={typed}
          onChangeText={setTyped}
          autoCapitalize="characters"
          autoCorrect={false}
        />
      )}

      {problem && <Text style={s.problem}>{problem}</Text>}

      {preview && (
        <Button
          label={busy ? 'Deleting…' : 'Delete my account'}
          onPress={go}
          disabled={!ready}
          primary
          big
        />
      )}
      {busy && <ActivityIndicator color={theme.orange} style={{ marginTop: 12 }} />}

      <Button label="Keep my account" onPress={onDone} />
    </ScrollView>
  );
}

/**
 * The mark, the company, and what this app is.
 *
 * The phoenix is the same `adaptive-icon.png` the launcher uses — generated
 * from the real logo by `scripts/make-icons.mjs`, orange on transparency, so
 * it sits on the black ground without a plate behind it. Bundled rather than
 * fetched: a header that waits on the network is a header that is empty for
 * the first second of every launch, and this one is also the splash.
 */
function Brand() {
  return (
    <View style={s.brand}>
      <Image
        source={require('./assets/adaptive-icon.png')}
        style={s.brandMark}
        resizeMode="contain"
        accessibilityIgnoresInvertColors
      />
      <View style={s.brandWords}>
        <Text style={s.brandName}>BLACK PHOENIX BUILDS</Text>
        <Text style={s.brandWhat}>Junk Estimator</Text>
      </View>
    </View>
  );
}

/* ── small pieces ─────────────────────────────────────────────────────────── */

function Button({ label, onPress, disabled, primary, big }: {
  label: string; onPress: () => void; disabled?: boolean; primary?: boolean; big?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        s.btn,
        primary ? s.btnPrimary : s.btnPlain,
        big && s.btnBig,
        disabled && s.btnOff,
        pressed && !disabled && { opacity: 0.8 },
      ]}
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled) }}
    >
      <Text style={[s.btnText, primary && s.btnTextPrimary, disabled && s.btnTextOff]}>{label}</Text>
    </Pressable>
  );
}

function Field({ label, ...rest }: { label: string } & React.ComponentProps<typeof TextInput>) {
  return (
    <View style={s.field}>
      <Text style={s.fieldLabel}>{label}</Text>
      <TextInput
        {...rest}
        style={[s.input, rest.multiline && s.inputTall]}
        placeholderTextColor="#6b6b6b"
        /* 16px minimum, or iOS zooms the whole page when the field is focused. */
      />
    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={s.stat}>
      <Text style={s.statValue}>{value}</Text>
      <Text style={s.statLabel}>{label}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.bg },
  body: { flex: 1, backgroundColor: theme.bg },
  bodyContent: { padding: 20, paddingBottom: 48, gap: 12 },

  kicker: { color: theme.orange, fontSize: 12, fontWeight: '800', letterSpacing: 2 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 4 },
  brandMark: { width: 52, height: 52 },
  brandWords: { flexShrink: 1 },
  brandName: { color: theme.orange, fontSize: 13, fontWeight: '800', letterSpacing: 1.5 },
  brandWhat: { color: theme.text, fontSize: 20, fontWeight: '700', marginTop: 2 },
  h1: { color: theme.text, fontSize: 28, fontWeight: '800', marginBottom: 4 },
  h2: { color: theme.text, fontSize: 18, fontWeight: '700', marginTop: 16 },
  p: { color: theme.dim, fontSize: 15, lineHeight: 22 },
  hint: { color: theme.dim, fontSize: 13, lineHeight: 19 },
  code: { color: theme.orange, fontFamily: 'Courier', fontSize: 13 },
  problem: {
    color: theme.bad, fontSize: 15, lineHeight: 21, borderLeftWidth: 3,
    borderLeftColor: theme.bad, paddingLeft: 10, marginVertical: 4,
  },

  account: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    gap: 12, paddingBottom: 12, marginBottom: 4,
    borderBottomWidth: 1, borderBottomColor: theme.line,
  },
  accountText: { color: theme.dim, fontSize: 13, flexShrink: 1 },
  accountAction: { color: theme.orange, fontSize: 14, fontWeight: '700' },
  link: { color: theme.orange, fontSize: 15, fontWeight: '600', marginTop: 16, textAlign: 'center' },
  deleteRow: { alignSelf: 'flex-start', paddingBottom: 10 },
  deleteLink: { color: theme.dim, fontSize: 12, textDecorationLine: 'underline' },

  row: { flexDirection: 'row', gap: 10, marginTop: 8 },
  btn: { borderRadius: 10, paddingVertical: 14, paddingHorizontal: 16, flexGrow: 1, alignItems: 'center' },
  btnBig: { paddingVertical: 18, marginTop: 8 },
  btnPrimary: { backgroundColor: theme.orange },
  btnPlain: { backgroundColor: theme.card, borderWidth: 1, borderColor: theme.line },
  btnOff: { backgroundColor: theme.card, borderWidth: 1, borderColor: theme.line },
  btnText: { color: theme.text, fontSize: 16, fontWeight: '700' },
  btnTextPrimary: { color: '#0a0a0a' },
  btnTextOff: { color: '#5a5a5a' },

  strip: { marginVertical: 4 },
  thumbWrap: { marginRight: 8 },
  thumb: { width: 92, height: 92, borderRadius: 8, backgroundColor: theme.card },
  thumbX: {
    position: 'absolute', top: -6, right: -6, width: 24, height: 24, borderRadius: 12,
    backgroundColor: theme.bg, borderWidth: 1, borderColor: theme.line,
    alignItems: 'center', justifyContent: 'center',
  },
  thumbXText: { color: theme.text, fontSize: 16, lineHeight: 18, fontWeight: '700' },

  field: { marginTop: 10 },
  fieldLabel: { color: theme.dim, fontSize: 13, marginBottom: 6 },
  input: {
    backgroundColor: theme.card, borderWidth: 1, borderColor: theme.line, borderRadius: 10,
    color: theme.text, fontSize: 16, paddingHorizontal: 14, paddingVertical: 12,
  },
  inputTall: { minHeight: 88, textAlignVertical: 'top' },

  attest: {
    marginTop: 18, padding: 14, borderRadius: 10,
    backgroundColor: theme.card, borderWidth: 1, borderColor: theme.line,
  },
  attestText: { color: theme.dim, fontSize: 14, lineHeight: 20 },
  attestRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10 },
  attestAgree: { color: theme.text, fontSize: 16, fontWeight: '600' },

  price: { color: theme.text, fontSize: 40, fontWeight: '800' },
  priceLikely: { color: theme.orange, fontSize: 16, fontWeight: '600' },
  /* Smaller than a real figure on purpose — it is a sentence, not a number. */
  priceNone: { color: theme.warn, fontSize: 24, fontWeight: '800', marginBottom: 4 },

  note: { borderLeftWidth: 3, paddingLeft: 12, paddingVertical: 8, marginTop: 14 },
  noteHead: { fontSize: 15, fontWeight: '700', marginBottom: 4 },
  noteLine: { color: theme.dim, fontSize: 14, lineHeight: 21 },

  statRow: { flexDirection: 'row', gap: 10, marginTop: 16 },
  stat: {
    flex: 1, padding: 12, borderRadius: 10, backgroundColor: theme.card,
    borderWidth: 1, borderColor: theme.line,
  },
  statValue: { color: theme.text, fontSize: 18, fontWeight: '700' },
  statLabel: { color: theme.dim, fontSize: 12, marginTop: 2 },

  line: { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: theme.line },
  lineTop: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  lineLabel: { color: theme.text, fontSize: 15, fontWeight: '600', flexShrink: 1 },
  lineCost: { color: theme.text, fontSize: 15, fontWeight: '700' },
  lineFrom: { color: theme.dim, fontSize: 13, lineHeight: 19, marginTop: 3 },
});
