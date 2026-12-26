const SHELL = 'forno-1'
self.addEventListener('install', (event) =>
  event.waitUntil(
    caches
      .open(SHELL)
      .then((c) => c.addAll(['./', 'app.js', 'manifest.webmanifest', 'icone.svg']))
      .then(() => self.skipWaiting()),
  ),
)
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET' || new URL(event.request.url).pathname.startsWith('/api/'))
    return
  event.respondWith(
    fetch(event.request)
      .then((answer) => {
        const copy = answer.clone()
        caches.open(SHELL).then((c) => c.put(event.request, copy))
        return answer
      })
      .catch(() => caches.match(event.request, { ignoreSearch: true })),
  )
})
