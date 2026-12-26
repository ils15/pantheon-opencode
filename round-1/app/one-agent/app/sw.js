/* Service worker do app da Forno Marejá: guarda a casca para abrir offline. */
const VERSAO = 'forno-mareja-app-v1'
const ESCOPO = self.registration.scope

const ARQUIVOS = [
  './',
  './index.html',
  './app.js',
  './styles.css',
  './manifest.webmanifest',
  './marca/logo.svg',
  './marca/icone.svg',
  './marca/icone-192.png',
  './marca/icone-512.png',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(VERSAO)
      .then((cache) => cache.addAll(ARQUIVOS.map((arquivo) => new URL(arquivo, ESCOPO).href)))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((chaves) =>
        Promise.all(chaves.filter((chave) => chave !== VERSAO).map((chave) => caches.delete(chave))),
      )
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  // A API nunca é respondida pelo cache: quem cuida de offline e reenvio é o app.
  if (url.pathname.startsWith('/api/')) return
  if (!url.pathname.startsWith(new URL(ESCOPO).pathname)) return

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copia = response.clone()
            caches.open(VERSAO).then((cache) => cache.put(new URL('./index.html', ESCOPO).href, copia))
          }
          return response
        })
        .catch(async () => {
          const cache = await caches.open(VERSAO)
          return (
            (await cache.match(new URL('./index.html', ESCOPO).href)) ||
            (await cache.match(new URL('./', ESCOPO).href)) ||
            new Response('<!doctype html><meta charset="utf-8"><title>Forno Marejá</title><p>Sem internet</p>', {
              status: 200,
              headers: { 'content-type': 'text/html; charset=utf-8' },
            })
          )
        }),
    )
    return
  }

  event.respondWith(
    caches.match(request).then((guardada) => {
      if (guardada) return guardada
      return fetch(request).then((response) => {
        if (response && response.ok) {
          const copia = response.clone()
          caches.open(VERSAO).then((cache) => cache.put(request, copia))
        }
        return response
      })
    }),
  )
})
