// Self-destructing service worker. The previous app-shell SW pinned stale bundles
// in the Telegram Mini App after redeploys. This version caches nothing, deletes all
// caches, and unregisters itself so stuck clients recover automatically.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
      await self.registration.unregister();
      const clients = await self.clients.matchAll();
      clients.forEach((c) => c.navigate(c.url));
    })(),
  );
});
