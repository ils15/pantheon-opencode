const CACHE = 'forno-mareja-v1'
const INDEX = new URL('./index.html', self.location).href
const ASSETS = [
  new URL('./', self.location).href,
  INDEX,
  new URL('./styles.css', self.location).href,
  new URL('./app.js', self.location).href,
  new URL('./manifest.webmanifest', self.location).href,
  new URL('../marca/logo.svg', self.location).href,
  new URL('../marca/icone.svg', self.location).href,
  new URL('../marca/icone-192.png', self.location).href,
  new URL('../marca/icone-512.png', self.location).href,
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(ASSETS))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  // The API is always live: the app keeps its own offline copy of menu and orders.
  if (url.pathname.startsWith('/api/')) return

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone()
            caches.open(CACHE).then((cache) => cache.put(INDEX, copy))
          }
          return response
        })
        .catch(() =>
          caches
            .match(INDEX)
            .then((cached) => cached || caches.match(new URL('./', self.location).href)),
        ),
    )
    return
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached
      return fetch(request)
        .then((response) => {
          if (response.ok && url.pathname.startsWith('/app/')) {
            const copy = response.clone()
            caches.open(CACHE).then((cache) => cache.put(request, copy))
          }
          return response
        })
        .catch(() => cached || Response.error())
    }),
  )
})
