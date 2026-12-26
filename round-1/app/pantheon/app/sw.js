/* Service worker do app do cliente: guarda só o app (shell e marca), nunca /api/. */
const VERSAO = 'forno-mareja-app-v1'
const CASCA = [
  '/app/',
  '/app/index.html',
  '/app/styles.css',
  '/app/app.js',
  '/app/manifest.webmanifest',
  '/app/logo.svg',
  '/app/icons/icone.svg',
  '/app/icons/icone-192.png',
  '/app/icons/icone-512.png',
]

self.addEventListener('install', (evento) => {
  evento.waitUntil(
    caches
      .open(VERSAO)
      .then((cache) => cache.addAll(CASCA))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (evento) => {
  evento.waitUntil(
    caches
      .keys()
      .then((chaves) =>
        Promise.all(chaves.filter((chave) => chave !== VERSAO).map((chave) => caches.delete(chave))),
      )
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (evento) => {
  const req = evento.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/api/')) return

  if (req.mode === 'navigate') {
    evento.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copia = res.clone()
            caches.open(VERSAO).then((cache) => cache.put('/app/index.html', copia))
          }
          return res
        })
        .catch(() =>
          caches.match('/app/index.html').then((guardada) => guardada || caches.match('/app/')),
        ),
    )
    return
  }

  evento.respondWith(
    caches.match(req).then(
      (guardada) =>
        guardada ||
        fetch(req)
          .then((res) => {
            if (res && res.ok) {
              const copia = res.clone()
              caches.open(VERSAO).then((cache) => cache.put(req, copia))
            }
            return res
          })
          .catch(() => caches.match('/app/index.html')),
    ),
  )
})
