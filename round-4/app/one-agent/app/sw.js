/* Forno Marejá — service worker for the customer app. */
const VERSION = 'forno-mareja-v1'
const PRECACHE = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.webmanifest',
  './assets/logo.svg',
  './icons/icone.svg',
  './icons/icone-192.png',
  './icons/icone-512.png',
]

const scopeUrl = (path) => new URL(path, self.registration.scope).href

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(PRECACHE.map(scopeUrl)))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  // API responses are handled by the app (localStorage + outbox); never cache accounts/orders.
  if (url.pathname.startsWith('/api/')) return

  if (request.mode === 'navigate') {
    const indexUrl = scopeUrl('./index.html')
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone()
            caches.open(VERSION).then((cache) => cache.put(indexUrl, copy)).catch(() => {})
          }
          return response
        })
        .catch(() =>
          caches
            .match(indexUrl)
            .then((cached) => cached || caches.match(scopeUrl('./')))
            .then((cached) => cached || Response.error()),
        ),
    )
    return
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached
      return fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const copy = response.clone()
            caches.open(VERSION).then((cache) => cache.put(request, copy)).catch(() => {})
          }
          return response
        })
        .catch(() => cached || Response.error())
    }),
  )
})
