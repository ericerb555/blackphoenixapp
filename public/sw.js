/*
 * BLACK PHOENIX SERVICE WORKER — web push, and the build's own assets.
 *
 * For most of this app's life the worker was registered and then thrown away:
 * `index.html` force-unregistered every service worker and deleted every cache
 * on each page load, under the comment "Causes caching issues". It did stop
 * stale builds. It also meant web push could never hold a subscription, because
 * `pushNotifications.ts` registers this file and the next load discarded it.
 * Production settled the argument: zero `push_subscription:` rows, ever.
 *
 * So the worker stays, and the stale-build problem is solved HERE instead, by
 * caching almost nothing:
 *
 *   the document        NEVER cached. Every navigation goes to the network, so
 *                       a deploy is picked up the moment it lands. This is the
 *                       whole reason the sledgehammer in index.html can go.
 *   /assets/*           cached, because Vite stamps every build with a fresh
 *                       `[name]-[hash]-<epoch>` filename, so a cached asset can
 *                       never be the wrong version of anything — a new build
 *                       asks for new names.
 *   everything else     untouched. Supabase, Stripe, tiles and every POST go
 *                       straight to the network and are never stored.
 *
 * A consequence worth saying out loud: THE APP DOES NOT OPEN OFFLINE. Serving a
 * cached document would buy that, and would reintroduce exactly the failure this
 * app has been bitten by — a phone pinned to an old build with nothing in the
 * console. Installability and push, which is what was actually asked for, do not
 * need it. Offline capture — queue the photos, upload when there is signal — is
 * a real feature and belongs in the app, not in a cache fallback.
 *
 * Worth knowing: `vercel.json` sends `no-cache, no-store, must-revalidate` on
 * everything but /work and /blog, so until now /assets/ was re-fetched on every
 * single load. The Cache Storage API ignores those headers, so this is the only
 * caching the app has, and all of it is decided in this file.
 */

/* Bump to evict everything this worker has stored. */
const CACHE = 'bp-assets-v1';

self.addEventListener('install', e => { self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    /* Anything from an older CACHE name goes, so a bump is a real eviction
       rather than a second copy sitting beside the first. */
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
    await clients.claim();
  })());
});

self.addEventListener('push', e => {
  if (!e.data) return;
  let data = {};
  try { data = e.data.json(); } catch { data = { title: 'Black Phoenix', body: e.data.text() }; }
  const title = data.title || 'Black Phoenix Company';
  const options = {
    body: data.body || 'You have a new notification',
    // `/BPB_phoenix_full_color_logo.png` has never existed. The SPA catch-all
    // answered it with index.html — 200 OK, text/html — so the notification
    // simply showed no logo and nothing reported an error. Confirmed against
    // production 2026-11-16. These two are real files.
    icon: '/pwa-icon-192.png',
    badge: '/favicon-32.png',
    tag: data.tag || 'bp-notification',
    data: { url: data.url || '/' },
    requireInteraction: data.requireInteraction || false,
    vibrate: [200, 100, 200],
    actions: data.actions || [],
  };
  e.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = e.notification.data?.url || '/';
  e.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      for (const client of list) {
        if (client.url.includes(self.location.origin) && 'focus' in client) {
          client.navigate(url);
          return client.focus();
        }
      }
      if (clients.openWindow) return clients.openWindow(url);
    })
  );
});

/*
 * THE ONLY THING THIS CACHES IS THE BUILD'S OWN ASSETS.
 *
 * Every guard below is a refusal, and returning without calling respondWith
 * leaves the request to the browser exactly as if no worker existed — which is
 * the safe default and the one this file takes for everything it is not sure
 * about.
 */
self.addEventListener('fetch', e => {
  const req = e.request;

  if (req.method !== 'GET') return;                 // never stand in front of a write
  if (req.mode === 'navigate') return;              // THE DOCUMENT IS NEVER CACHED
  if (new URL(req.url).origin !== self.location.origin) return;  // Supabase, Stripe, tiles
  if (!new URL(req.url).pathname.startsWith('/assets/')) return; // only the build output

  e.respondWith((async () => {
    const hit = await caches.match(req);
    if (hit) return hit;

    const res = await fetch(req);
    /* Only a clean same-origin 200 is worth keeping: storing an error or a
       redirect would serve it back for the life of the cache. */
    if (res && res.ok && res.type === 'basic') {
      const cache = await caches.open(CACHE);
      cache.put(req, res.clone()).catch(() => {});   // a full disk must not fail the request
    }
    return res;
  })());
});
