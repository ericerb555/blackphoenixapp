# App Privacy — the answers, and why each one is that answer

For App Store Connect → your app → App Privacy. Every answer below was read off
the code rather than guessed, and the file it came from is named so it can be
checked again when the app changes.

**Apple's definition of "collect" is the one that matters:** transmitting data
off the device in a way that lets you or a partner access it for longer than it
takes to service the request in real time. Sending something and keeping it is
collecting. Sending something, acting on it and never storing it is not.

---

## Tracking: **No**

Nothing in this app tracks. There is no advertising SDK, no analytics SDK, no
attribution kit, no IDFA access, and no data is shared with a data broker. The
dependency list is the whole argument: `expo`, `expo-image-picker`,
`expo-image-manipulator`, `expo-status-bar`, `expo-constants`,
`react-native-safe-area-context`, `@supabase/supabase-js`,
`@react-native-async-storage/async-storage`.

So **no App Tracking Transparency prompt**, and every data type below is
answered "Not used for tracking".

---

## The data types to declare

| Apple category | Type | Collected | Linked to identity | Tracking | Purpose |
|---|---|---|---|---|---|
| Contact Info | Email Address | **Yes** | Yes | No | App Functionality |
| Contact Info | Name | **Yes** | Yes | No | App Functionality |
| Location | Coarse Location | **Yes** | Yes | No | App Functionality |
| User Content | Photos or Videos | **Yes** | Yes | No | App Functionality |
| User Content | Other User Content | **Yes** | Yes | No | App Functionality |
| Identifiers | User ID | **Yes** | Yes | No | App Functionality |

Everything Apple lists and this app does **not** collect: Phone Number,
Physical Address, Other Contact Info, Health, Fitness, Payment Info, Credit
Info, Other Financial Info, Precise Location, Sensitive Info, Contacts, Emails
or Text Messages, Gameplay Content, Customer Support, Browsing History, Search
History, Device ID, Purchase History, Product Interaction, Advertising Data,
Other Usage Data, Crash Data, Performance Data, Other Diagnostic Data.

### Why each one

**Email Address** — only if somebody signs in or makes an account, which is
optional; the pricer works without it. Held by Supabase Auth as the account
identifier. `src/session.ts`.

**Name** — the attestation on the estimate: a person types their name to
confirm the photographs show what needs taking away. It is stored on the
estimate record whether or not they have an account, which is why it is
declared Linked rather than Not Linked. `App.tsx`, `signedName`.

**Coarse Location** — a ZIP code, typed by the person, never read from the
device. There is no location permission in this app and no location API is
called. It is declared anyway because Apple's category is about the data and
not about how it was obtained: the server turns it into a distance from the
yard to price the travel. `supabase/functions/server/junkTravel.ts`.

**Photos or Videos** — the whole point of the app. Photographs of what needs
taking away, which can include the inside of a home. They are sent to our
server, read by the model that identifies and measures the contents, and
**kept** in a private storage bucket as the evidence behind the price
(`keepFramesServerSide` in `trash-estimator.tsx`, bucket `project-photos`,
private — see migration `20261002120000_private_job_media.sql`).

**Other User Content** — the two free-text boxes: anything we should know
("second floor, no lift") and anything to leave ("everything but the bed").
Stored on the estimate.

**User ID** — the Supabase account id recorded as the owner of an estimate, so
it is still there tomorrow. Only exists when signed in.

### Two things that are deliberately *not* collected

**No photo metadata.** Both pickers are called with `exif: false`, and the
photographs are re-encoded to JPEG on the device before they are sent
(`src/photos.ts`). Any GPS coordinates, camera serial or timestamp the original
file carried is gone before it leaves the phone. That is why Precise Location
is answered No even though people photograph their own homes.

**No IP address is stored.** The server limits anonymous pricing per address
per day, but it does not keep the address: `ipDayKey` in `anonPricer.ts` runs it
through a one-way hash and stores only a counter under that key, which expires
with the day. Under Apple's definition this is not collection.

---

## Who else sees it

Name them in the privacy policy, not in the questionnaire, which does not ask:

- **Supabase** — hosting, authentication, database and the private storage
  bucket. Processor acting on our instructions.
- **Anthropic** — the model that reads the photographs and reports what it can
  see. It receives the photographs and the free text, and returns observations.
  It does not receive the email address or the account id.

No data broker. No advertiser. Nobody else.

---

## The privacy policy — what it has to say

App Store Connect needs a **public URL** before the app can be submitted. The
policy must cover, in plain words:

1. **What is collected** — the six types above, in the same words a customer
   would use: photographs, name, email, ZIP, what you typed, and which account
   it belongs to.
2. **Why** — to price the work, to put the estimate on your account, and for no
   other purpose.
3. **That photographs are read by an automated system** and kept as the record
   of how the price was reached.
4. **How long** it is kept, and how to have it deleted — including a contact
   address that a person actually reads.
5. **Who it is shared with** — Supabase and Anthropic, as processors, and the
   fact that it is sold to nobody.
6. **Children** — the app is not directed at children and the age rating should
   say so.

---

## Account deletion — Apple 5.1.1(v), and it is built

**An app that lets somebody create an account must let them delete it from
inside the app.** Not an email request — a control in the app. It is there:
*Delete my account*, under the account line, once signed in.

What happens, and what to say if review asks:

- The person is shown **exactly what will go and what will stay before they can
  agree to it** — the server works it out and says it in sentences, and the app
  shows them unedited.
- Confirmation is the word **DELETE**, typed. Not a second button.
- **Deleted:** the sign-in, the contact details, every estimate that was only
  ever a price, and the photographs in the private bucket.
- **Kept, with the person taken out of it:** anything money moved against, was
  invoiced, was scheduled as work, or was signed. Apple accepts a deletion that
  preserves records it would be unlawful or commercially necessary to destroy,
  as long as the account goes and the person is told what is kept and why —
  which is what the preview says, in those words.
- **Staff accounts are refused** and have to be removed by a person: an owner
  deleting themselves from a phone would lock the business out of its own
  platform.

`supabase/functions/server/accountDeletion.ts` holds the rules,
`tests/accountDeletion.test.ts` holds them to it, and §5a of the published
policy says the same thing to customers.
