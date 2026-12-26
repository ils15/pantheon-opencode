/* Service worker do app da Forno Marejá.
 * Guarda o app na memória para abrir sem internet. As chamadas /api/ vão direto
 * para a rede: o app guarda o cardápio e os pedidos por conta própria. */
const VERSAO = 'mareja-app-v1'
const SHELL = [
  '/app/',
  '/app/index.html',
  '/app/estilos.css',
  '/app/app.js',
  '/app/manifest.webmanifest',
  '/app/logo.svg',
  '/app/icone.svg',
  '/app/icone-192.png',
  '/app/icone-512.png',
]

self.addEventListener('install', (evento) => {
  evento.waitUntil(
    caches
      .open(VERSAO)
      .then((cache) => cache.addAll(SHELL))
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
  const requisicao = evento.request
  if (requisicao.method !== 'GET') return
  const url = new URL(requisicao.url)
  if (url.origin !== self.location.origin) return
  // Dados da API nunca ficam no cache do service worker (podem ser de uma conta).
  if (url.pathname.startsWith('/api/')) return

  if (requisicao.mode === 'navigate') {
    evento.respondWith(
      fetch(requisicao)
        .then((resposta) => {
          if (resposta && resposta.ok) {
            const copia = resposta.clone()
            caches.open(VERSAO).then((cache) => cache.put(requisicao, copia))
          }
          return resposta
        })
        .catch(async () => {
          const cache = await caches.open(VERSAO)
          return (
            (await cache.match(requisicao)) ||
            (await cache.match('/app/index.html')) ||
            (await cache.match('/app/')) ||
            new Response('Sem internet', {
              status: 503,
              headers: { 'content-type': 'text/plain; charset=utf-8' },
            })
          )
        }),
    )
    return
  }

  if (!url.pathname.startsWith('/app/')) return

  evento.respondWith(
    caches.match(requisicao).then((guardada) => {
      if (guardada) return guardada
      return fetch(requisicao).then((resposta) => {
        if (resposta && resposta.ok) {
          const copia = resposta.clone()
          caches.open(VERSAO).then((cache) => cache.put(requisicao, copia))
        }
        return resposta
      })
    }),
  )
})
