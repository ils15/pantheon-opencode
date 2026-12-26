/* Service worker do app do cliente: deixa o app abrir e funcionar sem internet. */
const VERSAO = 'v1'
const PREFIXO = 'forno-mareja-'
const CACHE = `${PREFIXO}${VERSAO}`
const RAIZ = new URL('./', self.location.href).href

const SHELL = [
  RAIZ,
  `${RAIZ}index.html`,
  `${RAIZ}styles.css`,
  `${RAIZ}app.js`,
  `${RAIZ}manifest.webmanifest`,
  '/marca/logo.svg',
  '/marca/icone.svg',
  '/marca/icone-192.png',
  '/marca/icone-512.png',
]

self.addEventListener('install', (evento) => {
  evento.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (evento) => {
  evento.waitUntil(
    caches
      .keys()
      .then((chaves) =>
        Promise.all(
          chaves
            .filter((chave) => chave.startsWith(PREFIXO) && chave !== CACHE)
            .map((chave) => caches.delete(chave)),
        ),
      )
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (evento) => {
  const requisicao = evento.request
  if (requisicao.method !== 'GET') return

  const url = new URL(requisicao.url)
  if (url.origin !== self.location.origin) return
  // A API sempre vai direto para a rede; o app guarda o que precisa no aparelho.
  if (url.pathname.startsWith('/api/')) return

  // Navegação: tenta a rede e, se não houver internet, abre o app guardado.
  if (requisicao.mode === 'navigate') {
    evento.respondWith(
      fetch(requisicao)
        .then((resposta) => {
          if (!resposta || !resposta.ok) throw new Error('rede indisponível')
          const copia = resposta.clone()
          caches.open(CACHE).then((cache) => cache.put(`${RAIZ}index.html`, copia))
          return resposta
        })
        .catch(async () => {
          const cache = await caches.open(CACHE)
          const guardado =
            (await cache.match(`${RAIZ}index.html`)) ||
            (await cache.match(RAIZ)) ||
            (await cache.match(`${RAIZ}index.html`, { ignoreSearch: true }))
          return guardado || Response.error()
        }),
    )
    return
  }

  // Arquivos do app, marca e manifesto: cache primeiro, rede como atualização.
  evento.respondWith(
    caches.match(requisicao, { ignoreSearch: true }).then((guardado) => {
      const daRede = fetch(requisicao)
        .then((resposta) => {
          if (resposta && resposta.ok) {
            const copia = resposta.clone()
            caches.open(CACHE).then((cache) => cache.put(requisicao, copia))
          }
          return resposta
        })
        .catch(() => guardado)
      return guardado || daRede
    }),
  )
})
