// A killswitch, not a service worker.
//
// This app is built with `--pwa-strategy=none`, so Flutter generates no worker.
// But a *previous* build did register one at this exact URL, and a registered
// worker serves its own cached `index.html` - including to visitors who reload.
// That makes the unregister snippet in `index.html` unreachable: the snippet
// only runs if the browser fetches the new index, and the stale worker is what
// stops it from doing so. A returning phone is then pinned to an old build
// forever, which is precisely what the client reported seeing.
//
// Leaving this URL to 404 does not reliably break the loop either - a failed
// update check leaves the existing registration in place in WebKit. So serve a
// real script here that installs, takes over, deletes every cache, unregisters
// itself, and reloads the open pages once. After that reload there is no worker
// left and every visit goes to the network.

self.addEventListener('install', (event) => {
  // Replace the old worker immediately rather than waiting for every tab to close.
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      await self.clients.claim();

      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));

      await self.registration.unregister();

      // One reload per open page, now that nothing is intercepting fetches.
      const clients = await self.clients.matchAll({ type: 'window' });
      for (const client of clients) {
        client.navigate(client.url);
      }
    })(),
  );
});

// Never answer from a cache while this worker is still alive.
self.addEventListener('fetch', () => {});
