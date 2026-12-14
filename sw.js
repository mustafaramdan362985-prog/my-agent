/* Service worker قديم — بيمسح نفسه ويحوّل الصفحة على Pharos الجديد */
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (event) {
  event.waitUntil((async function () {
    try {
      var keys = await caches.keys();
      await Promise.all(keys.map(function (k) { return caches.delete(k); }));
      await self.registration.unregister();
      var cs = await self.clients.matchAll({ type: 'window' });
      cs.forEach(function (c) { c.navigate('https://mustafaramdan362985-prog.github.io/pharos/').catch(function () {}); });
    } catch (e) {}
  })());
});
