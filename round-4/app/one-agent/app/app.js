/* Forno Marejá — app do cliente (PWA, sem build). */

const STORAGE = {
  products: 'fm.produtos.v1',
  cart: 'fm.carrinho.v1',
  session: 'fm.sessao.v1',
  outbox: 'fm.saida.v1',
  orders: 'fm.pedidos.v1',
}

const STATUS_LABEL = {
  recebido: 'Recebido',
  preparando: 'Preparando',
  pronto: 'Pronto',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
}

/* ---------- small utilities ---------- */

function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    if (raw === null) return fallback
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

function hasStorage(key) {
  try {
    return localStorage.getItem(key) !== null
  } catch {
    return false
  }
}

function writeJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

function removeStorage(key) {
  try {
    localStorage.removeItem(key)
  } catch {
    /* ignore */
  }
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;'
      case '<':
        return '&lt;'
      case '>':
        return '&gt;'
      case '"':
        return '&quot;'
      default:
        return '&#39;'
    }
  })
}

function money(centavos) {
  const value = Number.isFinite(Number(centavos)) ? Math.max(0, Math.round(Number(centavos))) : 0
  const reais = Math.floor(value / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  const cents = String(value % 100).padStart(2, '0')
  return `R$ ${reais},${cents}`
}

function uid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const random = (Math.random() * 16) | 0
    const value = char === 'x' ? random : (random & 0x3) | 0x8
    return value.toString(16)
  })
}

function isPositiveInt(value) {
  return Number.isSafeInteger(value) && value > 0
}

/* ---------- data normalization ---------- */

function normalizeProducts(raw) {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((p) => p && Number.isSafeInteger(p.id) && typeof p.nome === 'string')
    .map((p) => ({
      id: p.id,
      nome: p.nome,
      categoria: typeof p.categoria === 'string' && p.categoria.trim() ? p.categoria : 'Outros',
      precoCentavos: Number.isFinite(Number(p.precoCentavos))
        ? Math.max(0, Math.round(Number(p.precoCentavos)))
        : 0,
      estoque: Number.isFinite(Number(p.estoque)) ? Math.max(0, Math.trunc(Number(p.estoque))) : 0,
    }))
}

function normalizeCart(raw) {
  const cart = { itens: [], observacao: '' }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.itens)) return cart
  const byId = new Map()
  for (const item of raw.itens) {
    if (!item || !Number.isSafeInteger(item.produtoId) || !isPositiveInt(item.quantidade)) continue
    const existing = byId.get(item.produtoId)
    if (existing) {
      existing.quantidade += item.quantidade
    } else {
      byId.set(item.produtoId, {
        produtoId: item.produtoId,
        nome: typeof item.nome === 'string' && item.nome ? item.nome : `Produto ${item.produtoId}`,
        precoCentavos: Number.isFinite(Number(item.precoCentavos))
          ? Math.max(0, Math.round(Number(item.precoCentavos)))
          : 0,
        quantidade: item.quantidade,
      })
    }
  }
  cart.itens = [...byId.values()]
  cart.observacao = typeof raw.observacao === 'string' ? raw.observacao.slice(0, 300) : ''
  return cart
}

function normalizeSession(raw) {
  if (
    !raw ||
    typeof raw !== 'object' ||
    typeof raw.token !== 'string' ||
    !raw.token ||
    !raw.usuario ||
    typeof raw.usuario !== 'object' ||
    !Number.isSafeInteger(raw.usuario.id) ||
    typeof raw.usuario.nome !== 'string'
  ) {
    return null
  }
  return {
    token: raw.token,
    usuario: {
      id: raw.usuario.id,
      nome: raw.usuario.nome,
      email: typeof raw.usuario.email === 'string' ? raw.usuario.email : '',
      papel: typeof raw.usuario.papel === 'string' ? raw.usuario.papel : 'cliente',
    },
  }
}

function normalizeOutbox(raw) {
  if (!Array.isArray(raw)) return []
  return raw
    .filter(
      (p) =>
        p &&
        typeof p === 'object' &&
        typeof p.id === 'string' &&
        typeof p.chave === 'string' &&
        Number.isSafeInteger(p.usuarioId) &&
        Array.isArray(p.itens) &&
        p.itens.length > 0,
    )
    .map((p) => ({
      id: p.id,
      chave: p.chave,
      usuarioId: p.usuarioId,
      usuarioNome: typeof p.usuarioNome === 'string' ? p.usuarioNome : '',
      itens: p.itens
        .filter((i) => i && Number.isSafeInteger(i.produtoId) && isPositiveInt(i.quantidade))
        .map((i) => ({
          produtoId: i.produtoId,
          quantidade: i.quantidade,
          nome: typeof i.nome === 'string' && i.nome ? i.nome : `Produto ${i.produtoId}`,
          precoCentavos: Number.isFinite(Number(i.precoCentavos))
            ? Math.max(0, Math.round(Number(i.precoCentavos)))
            : 0,
        })),
      observacao: typeof p.observacao === 'string' ? p.observacao : '',
      totalCentavos: Number.isFinite(Number(p.totalCentavos))
        ? Math.max(0, Math.round(Number(p.totalCentavos)))
        : 0,
      criadoEm: typeof p.criadoEm === 'string' ? p.criadoEm : new Date().toISOString(),
      erro: typeof p.erro === 'string' ? p.erro : null,
      permanente: Boolean(p.permanente),
      auth: Boolean(p.auth),
    }))
    .filter((p) => p.itens.length > 0)
}

function isOrder(value) {
  return Boolean(
    value &&
      typeof value === 'object' &&
      Number.isSafeInteger(value.id) &&
      typeof value.situacao === 'string' &&
      Number.isFinite(Number(value.totalCentavos)),
  )
}

function readOrdersMap() {
  const raw = readJSON(STORAGE.orders, {})
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const map = {}
  for (const [key, list] of Object.entries(raw)) {
    if (Array.isArray(list)) map[key] = list.filter(isOrder)
  }
  return map
}

function getCachedOrders(userId) {
  const map = readOrdersMap()
  return map[String(userId)] || []
}

function hasOrdersCache(userId) {
  return Object.prototype.hasOwnProperty.call(readOrdersMap(), String(userId))
}

function setCachedOrders(userId, orders) {
  const map = readOrdersMap()
  map[String(userId)] = orders.filter(isOrder)
  writeJSON(STORAGE.orders, map)
}

function cacheUpsertOrder(userId, order) {
  if (!isOrder(order)) return
  const map = readOrdersMap()
  const key = String(userId)
  const list = map[key] || []
  map[key] = [order, ...list.filter((item) => item.id !== order.id)]
  writeJSON(STORAGE.orders, map)
}

/* ---------- app state ---------- */

const cachedProductsRaw = (() => {
  const raw = readJSON(STORAGE.products, null)
  return Array.isArray(raw) ? raw : null
})()

const state = {
  view: 'menu',
  online: true,
  products: normalizeProducts(cachedProductsRaw),
  productsLoaded: cachedProductsRaw !== null,
  productsFetching: false,
  productsError: null,
  lastProductsFetch: 0,
  cart: normalizeCart(readJSON(STORAGE.cart, null)),
  session: normalizeSession(readJSON(STORAGE.session, null)),
  outbox: normalizeOutbox(readJSON(STORAGE.outbox, [])),
  ordersFetching: false,
  ordersError: null,
  modal: null,
  cartError: null,
  placing: false,
}

const appEl = document.getElementById('app')
const modalRoot = document.getElementById('modal-root')
const toastRoot = document.getElementById('toast-root')
const offlineBanner = document.getElementById('offline-banner')
const bottomNav = document.getElementById('bottom-nav')
const cartBadge = document.getElementById('cart-badge')

let flushPromise = null
let retryTimer = null
const inFlight = new Set()

/* ---------- persistence helpers ---------- */

function saveCart(cart) {
  state.cart = normalizeCart(cart)
  writeJSON(STORAGE.cart, state.cart)
  updateBadge()
}

function saveSession(session) {
  const normalized = normalizeSession(session)
  state.session = normalized
  if (normalized) writeJSON(STORAGE.session, normalized)
  else removeStorage(STORAGE.session)
}

function saveOutbox(list) {
  state.outbox = normalizeOutbox(list)
  writeJSON(STORAGE.outbox, state.outbox)
}

function updatePending(id, patch) {
  saveOutbox(state.outbox.map((p) => (p.id === id ? { ...p, ...patch } : p)))
}

function removePending(id) {
  saveOutbox(state.outbox.filter((p) => p.id !== id))
}

function cartTotal(itens) {
  return itens.reduce((sum, item) => sum + item.precoCentavos * item.quantidade, 0)
}

function cartCount() {
  return state.cart.itens.reduce((sum, item) => sum + item.quantidade, 0)
}

/* ---------- API + connectivity ---------- */

async function api(path, { method = 'GET', body, token, timeout = 20000 } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  const headers = { Accept: 'application/json' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (token) headers.Authorization = `Bearer ${token}`

  let response
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    })
  } catch {
    clearTimeout(timer)
    setOnline(false)
    const error = new Error('Sem conexão.')
    error.network = true
    throw error
  }
  clearTimeout(timer)

  let data = null
  try {
    data = await response.json()
  } catch {
    data = null
  }

  if (!state.online) setOnline(true)

  if (!response.ok) {
    const error = new Error(
      data && typeof data.erro === 'string' ? data.erro : 'Algo deu errado. Tente de novo.',
    )
    error.status = response.status
    error.body = data
    throw error
  }

  return { status: response.status, data }
}

function renderOnline() {
  if (offlineBanner) offlineBanner.hidden = state.online
  document.documentElement.classList.toggle('is-offline', !state.online)
}

function setOnline(value) {
  const next = Boolean(value)
  if (state.online === next) {
    renderOnline()
    return
  }
  state.online = next
  renderOnline()
  if (next) onReconnect()
}

function onReconnect() {
  void refreshProducts()
  if (state.session) {
    void flushOutbox().then(() => {
      if (state.view === 'orders' && state.online) void refreshOrders()
    })
  }
}

async function attemptReconnect() {
  const wasOffline = !state.online
  await refreshProducts({ force: true })
  if (state.online) {
    if (state.session) {
      await flushOutbox()
      if (state.view === 'orders') await refreshOrders()
    }
    if (wasOffline) showToast('Conectado de novo!', 'ok')
  }
}

/* ---------- products ---------- */

function reconcileCart(products) {
  let changed = false
  for (const item of state.cart.itens) {
    const product = products.find((p) => p.id === item.produtoId)
    if (product && (item.nome !== product.nome || item.precoCentavos !== product.precoCentavos)) {
      item.nome = product.nome
      item.precoCentavos = product.precoCentavos
      changed = true
    }
  }
  if (changed) saveCart(state.cart)
}

async function refreshProducts({ force = false } = {}) {
  if (state.productsFetching) return
  if (!state.online && !force) return
  state.productsFetching = true
  if (state.view === 'menu') renderMain()
  try {
    const { data } = await api('/api/produtos')
    if (!Array.isArray(data)) throw new Error('O cardápio veio em formato inesperado.')
    const products = normalizeProducts(data)
    state.products = products
    state.productsLoaded = true
    state.productsError = null
    state.lastProductsFetch = Date.now()
    writeJSON(STORAGE.products, products)
    reconcileCart(products)
  } catch (error) {
    if (!error.network) state.productsError = error.message || 'Não foi possível carregar o cardápio.'
  } finally {
    state.productsFetching = false
    updateBadge()
    if (state.view === 'menu' || state.view === 'cart') renderMain()
  }
}

/* ---------- cart actions ---------- */

function addToCart(produtoId) {
  const product = state.products.find((p) => p.id === produtoId)
  if (!product || product.estoque <= 0) return
  let item = state.cart.itens.find((i) => i.produtoId === produtoId)
  if (item) {
    if (item.quantidade >= product.estoque) {
      showToast(`Temos só ${product.estoque} de ${product.nome}.`)
      return
    }
    item.quantidade += 1
    item.nome = product.nome
    item.precoCentavos = product.precoCentavos
  } else {
    state.cart.itens.push({
      produtoId: product.id,
      nome: product.nome,
      precoCentavos: product.precoCentavos,
      quantidade: 1,
    })
  }
  state.cartError = null
  saveCart(state.cart)
  renderAll()
}

function changeQty(produtoId, delta) {
  const item = state.cart.itens.find((i) => i.produtoId === produtoId)
  if (!item) return
  if (delta > 0) {
    const product = state.products.find((p) => p.id === produtoId)
    if (product && item.quantidade >= product.estoque) {
      showToast(`Temos só ${product.estoque} de ${product.nome}.`)
      return
    }
    item.quantidade += 1
  } else {
    item.quantidade -= 1
    if (item.quantidade <= 0) {
      state.cart.itens = state.cart.itens.filter((i) => i.produtoId !== produtoId)
    }
  }
  state.cartError = null
  saveCart(state.cart)
  renderAll()
}

function restorePendingToCart(pending) {
  for (const source of pending.itens) {
    const existing = state.cart.itens.find((i) => i.produtoId === source.produtoId)
    if (existing) existing.quantidade += source.quantidade
    else
      state.cart.itens.push({
        produtoId: source.produtoId,
        nome: source.nome,
        precoCentavos: source.precoCentavos,
        quantidade: source.quantidade,
      })
  }
  if (!state.cart.observacao.trim() && pending.observacao) state.cart.observacao = pending.observacao
  saveCart(state.cart)
}

/* ---------- orders / outbox ---------- */

function scheduleRetry() {
  if (retryTimer) clearTimeout(retryTimer)
  retryTimer = setTimeout(() => {
    retryTimer = null
    if (state.online && state.session) void flushOutbox()
  }, 6000)
}

function hasSendablePending() {
  return Boolean(
    state.session &&
      state.online &&
      state.outbox.some((p) => p.usuarioId === state.session.usuario.id && !p.permanente),
  )
}

function flushOutbox() {
  if (flushPromise) return flushPromise
  flushPromise = (async () => {
    let changed = false
    try {
      while (state.online && state.session) {
        const session = state.session
        const pending = state.outbox.find(
          (p) => p.usuarioId === session.usuario.id && !p.permanente && !inFlight.has(p.id),
        )
        if (!pending) break
        inFlight.add(pending.id)

        try {
          const { data } = await api('/api/pedidos', {
            method: 'POST',
            token: session.token,
            body: {
              itens: pending.itens.map((i) => ({ produtoId: i.produtoId, quantidade: i.quantidade })),
              observacao: pending.observacao || undefined,
              chave: pending.chave,
            },
          })
          if (!data || !Number.isSafeInteger(data.id)) {
            const error = new Error('Resposta inesperada da API.')
            error.status = 502
            throw error
          }
          removePending(pending.id)
          cacheUpsertOrder(session.usuario.id, data)
          changed = true
          showToast(`Pedido ${data.id} enviado!`, 'ok')
          void refreshProducts({ force: true })
        } catch (error) {
          if (error.network) {
            updatePending(pending.id, {
              erro: 'Sem conexão. Vamos tentar de novo quando a internet voltar.',
              permanente: false,
              auth: false,
            })
            changed = true
            break
          } else if (error.status === 401) {
            updatePending(pending.id, {
              erro: 'Entre novamente na sua conta para enviar este pedido.',
              permanente: false,
              auth: true,
            })
            changed = true
            saveSession(null)
            showToast('Sua sessão expirou. Entre de novo.')
            break
          } else if (error.status >= 500 || error.status === 429) {
            updatePending(pending.id, {
              erro: 'Não deu pra enviar agora. Vamos tentar de novo.',
              permanente: false,
              auth: false,
            })
            changed = true
            break
          } else {
            updatePending(pending.id, {
              erro: error.message || 'Não foi possível fazer este pedido.',
              permanente: true,
              auth: false,
            })
            changed = true
            continue
          }
        } finally {
          inFlight.delete(pending.id)
        }
      }
    } finally {
      flushPromise = null
      if (changed) renderAll()
      if (hasSendablePending()) scheduleRetry()
    }
  })()
  return flushPromise
}

async function refreshOrders({ showLoading = false } = {}) {
  if (!state.session || !state.online || state.ordersFetching) return
  const userId = state.session.usuario.id
  state.ordersFetching = true
  state.ordersError = null
  if (showLoading && state.view === 'orders' && !hasOrdersCache(userId)) renderMain()
  try {
    const { data } = await api('/api/pedidos', { token: state.session.token })
    if (Array.isArray(data)) {
      setCachedOrders(userId, data)
    }
  } catch (error) {
    if (error.status === 401) {
      saveSession(null)
      showToast('Sua sessão expirou. Entre de novo.')
      renderAll()
    } else if (!error.network) {
      state.ordersError = error.message || 'Não foi possível atualizar seus pedidos.'
    }
  } finally {
    state.ordersFetching = false
    if (state.view === 'orders') renderMain()
  }
}

async function placeOrder() {
  if (state.placing) return
  if (!state.cart.itens.length) {
    showToast('Seu carrinho está vazio.')
    return
  }
  if (!state.session) {
    openAccountModal({ reason: 'order' })
    return
  }

  state.placing = true
  const session = state.session
  const pending = {
    id: uid(),
    chave: uid(),
    usuarioId: session.usuario.id,
    usuarioNome: session.usuario.nome,
    itens: state.cart.itens.map((item) => ({
      produtoId: item.produtoId,
      quantidade: item.quantidade,
      nome: item.nome,
      precoCentavos: item.precoCentavos,
    })),
    observacao: (state.cart.observacao || '').trim(),
    totalCentavos: cartTotal(state.cart.itens),
    criadoEm: new Date().toISOString(),
    erro: null,
    permanente: false,
    auth: false,
  }

  // Persist the order before clearing the cart so it can never disappear.
  saveOutbox([...state.outbox, pending])
  state.cartError = null
  saveCart({ itens: [], observacao: '' })

  state.view = 'orders'
  renderAll()
  window.scrollTo(0, 0)

  await flushOutbox()

  const still = state.outbox.find((p) => p.id === pending.id)
  if (still && (still.permanente || still.auth)) {
    removePending(still.id)
    restorePendingToCart(still)
    state.cartError = still.auth
      ? 'Sua sessão expirou. Entre de novo para fazer o pedido.'
      : still.erro || 'Não foi possível fazer o pedido.'
    if (still.auth) saveSession(null)
    state.placing = false
    setView('cart')
    renderAll()
    return
  }

  if (still) {
    showToast(
      state.online
        ? 'Não deu pra enviar agora. O pedido ficou guardado e vamos tentar de novo.'
        : 'Pedido guardado! Vai ser enviado quando a internet voltar.',
    )
  }

  state.placing = false
  if (state.view === 'orders') {
    if (state.online && state.session) void refreshOrders()
    else renderAll()
  } else {
    renderAll()
  }
}

/* ---------- rendering ---------- */

function productCardHtml(product) {
  const esgotado = product.estoque <= 0
  const inCart = state.cart.itens.find((i) => i.produtoId === product.id)?.quantidade || 0
  return `<article class="product-card${esgotado ? ' is-out' : ''}">
    <div class="product-main">
      <h3 class="product-name">${esc(product.nome)}</h3>
      ${inCart ? `<p class="in-cart">${inCart} no carrinho</p>` : ''}
    </div>
    <div class="product-side">
      <p class="price">${money(product.precoCentavos)}</p>
      ${
        esgotado
          ? '<button type="button" class="btn btn-add btn-esgotado" disabled>Esgotado</button>'
          : `<button type="button" class="btn btn-add" data-add="${product.id}">Adicionar</button>`
      }
    </div>
  </article>`
}

function menuHtml() {
  const groups = new Map()
  for (const product of state.products) {
    const category = product.categoria || 'Outros'
    if (!groups.has(category)) groups.set(category, [])
    groups.get(category).push(product)
  }

  let content = ''
  if (!state.products.length) {
    if (!state.online) {
      content = `<div class="state-card">
        <div class="empty-icon" aria-hidden="true">🥖</div>
        <h2>Cardápio indisponível</h2>
        <p>Conecte-se à internet para carregar o cardápio. Depois ele fica guardado neste aparelho.</p>
        <button type="button" class="btn btn-secondary" data-action="retry-connection">Tentar carregar</button>
      </div>`
    } else if (!state.productsLoaded) {
      if (state.productsError) {
        content = `<div class="state-card">
          <h2>Não deu pra abrir o cardápio</h2>
          <p>${esc(state.productsError)}</p>
          <button type="button" class="btn btn-primary" data-action="retry-connection">Tentar de novo</button>
        </div>`
      } else {
        content = `<div class="state-card"><div class="spinner" aria-hidden="true"></div><p>Carregando cardápio…</p></div>`
      }
    } else {
      content = `<div class="state-card">
        <h2>Cardápio vazio</h2>
        <p>Não há produtos disponíveis agora. Volte daqui a pouco.</p>
      </div>`
    }
  } else {
    const sections = [...groups.entries()]
      .map(
        ([category, list]) => `<section class="category">
          <div class="category-head">
            <h2>${esc(category)}</h2>
            <span class="category-count">${list.length} ${list.length === 1 ? 'item' : 'itens'}</span>
          </div>
          <div class="product-list">${list.map(productCardHtml).join('')}</div>
        </section>`,
      )
      .join('')
    content = `${!state.online ? '<p class="offline-note">Mostrando o cardápio guardado neste aparelho.</p>' : ''}${sections}`
  }

  return `<div class="view view-menu">
    <header class="view-head">
      <p class="eyebrow">Feito hoje</p>
      <h1>Cardápio</h1>
      <p class="lede">Pão quentinho e doces da casa para a sua encomenda.</p>
    </header>
    ${content}
  </div>`
}

function cartItemHtml(item) {
  const product = state.products.find((p) => p.id === item.produtoId)
  const atMax = product ? item.quantidade >= product.estoque : false
  return `<li class="cart-item">
    <div class="cart-item-info">
      <h3>${esc(item.nome)}</h3>
      <p class="unit">${money(item.precoCentavos)} cada</p>
    </div>
    <p class="line-total">${money(item.precoCentavos * item.quantidade)}</p>
    <div class="qty-control" role="group" aria-label="Quantidade de ${esc(item.nome)}">
      <button type="button" class="qty-btn" data-dec="${item.produtoId}" title="Diminuir quantidade de ${esc(item.nome)}"${item.quantidade <= 0 ? ' disabled' : ''}>−</button>
      <span class="qty-num">${item.quantidade}</span>
      <button type="button" class="qty-btn" data-inc="${item.produtoId}" title="Aumentar quantidade de ${esc(item.nome)}"${atMax ? ' disabled' : ''}>+</button>
    </div>
  </li>`
}

function cartHtml() {
  const itens = state.cart.itens
  const total = cartTotal(itens)
  const error = state.cartError
    ? `<div class="alert" role="alert">${esc(state.cartError)}</div>`
    : ''

  let content = ''
  if (!itens.length) {
    content = `<div class="state-card">
      <div class="empty-icon" aria-hidden="true">🛍️</div>
      <h2>Seu carrinho está vazio</h2>
      <p>Escolha seus pães e doces favoritos no cardápio.</p>
      <button type="button" class="btn btn-primary" data-view="menu">Ver cardápio</button>
    </div>`
  } else {
    content = `<ul class="cart-list">${itens.map(cartItemHtml).join('')}</ul>
      <div class="cart-note card">
        <label for="cart-obs">Observação (opcional)</label>
        <textarea id="cart-obs" maxlength="300" rows="2" placeholder="Ex.: sem cortar, embalagem para presente">${esc(state.cart.observacao)}</textarea>
      </div>
      <div class="cart-summary card">
        <div class="total-row"><span>Total</span><strong>${money(total)}</strong></div>
        ${
          state.session
            ? `<p class="muted small">Pedindo como <strong>${esc(state.session.usuario.nome)}</strong></p>`
            : '<p class="muted small">Você entra ou cria sua conta na hora de fazer o pedido.</p>'
        }
        ${!state.online ? '<p class="offline-note">Sem conexão: seu pedido fica guardado e é enviado quando a internet voltar.</p>' : ''}
        <button type="button" class="btn btn-primary btn-block" id="place-order"${state.placing ? ' disabled' : ''}>Fazer pedido</button>
      </div>`
  }

  return `<div class="view view-cart">
    <header class="view-head">
      <p class="eyebrow">Seu pedido</p>
      <h1>Carrinho</h1>
    </header>
    ${error}
    ${content}
  </div>`
}

function pendingCardHtml(pending) {
  const falhou = pending.permanente
  const statusLabel = falhou ? 'Não enviado' : 'Aguardando envio'
  const items = pending.itens
    .map((item) => `${item.quantidade}× ${esc(item.nome)}`)
    .join(' · ')
  const actions = []
  if (falhou) {
    actions.push(
      `<button type="button" class="btn btn-ghost btn-sm" data-restore-pending="${esc(pending.id)}">Voltar ao carrinho</button>`,
    )
  } else if (pending.erro && state.online) {
    actions.push(
      `<button type="button" class="btn btn-ghost btn-sm" data-retry-pending="${esc(pending.id)}">Tentar de novo</button>`,
    )
  }
  if (falhou || (pending.erro && !pending.auth)) {
    actions.push(
      `<button type="button" class="btn btn-ghost btn-sm btn-danger-text" data-remove-pending="${esc(pending.id)}">Remover</button>`,
    )
  }

  return `<article class="order-card order-pending">
    <header class="order-head">
      <h3>Pedido em espera</h3>
      <span class="status ${falhou ? 'status-falha' : 'status-pending'}">${statusLabel}</span>
    </header>
    <p class="order-items">${items}</p>
    ${pending.observacao ? `<p class="order-obs">Obs.: ${esc(pending.observacao)}</p>` : ''}
    ${pending.erro ? `<p class="order-error" role="status">${esc(pending.erro)}</p>` : ''}
    <footer class="order-foot">
      <span class="order-date">Guardado neste aparelho</span>
      <span class="order-total"><span>Total</span> <strong>${money(pending.totalCentavos)}</strong></span>
    </footer>
    ${actions.length ? `<div class="order-actions">${actions.join('')}</div>` : ''}
  </article>`
}

function orderCardHtml(order) {
  const label = STATUS_LABEL[order.situacao] || order.situacao
  const items = Array.isArray(order.itens)
    ? order.itens.map((item) => `${item.quantidade}× ${esc(item.nome)}`).join(' · ')
    : ''
  const date = order.criadoEm ? new Date(order.criadoEm) : null
  const when =
    date && !Number.isNaN(date.getTime())
      ? date.toLocaleString('pt-BR', {
          day: '2-digit',
          month: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        })
      : ''
  return `<article class="order-card" data-order-id="${order.id}">
    <header class="order-head">
      <h3>Pedido ${order.id}</h3>
      <span class="status status-${esc(order.situacao)}">${esc(label)}</span>
    </header>
    ${items ? `<p class="order-items">${items}</p>` : ''}
    ${order.observacao ? `<p class="order-obs">Obs.: ${esc(order.observacao)}</p>` : ''}
    <footer class="order-foot">
      <span class="order-date">${esc(when)}</span>
      <span class="order-total"><span>Total</span> <strong>${money(order.totalCentavos)}</strong></span>
    </footer>
  </article>`
}

function ordersHtml() {
  if (!state.session) {
    return `<div class="view view-orders">
      <header class="view-head">
        <p class="eyebrow">Acompanhe</p>
        <h1>Meus pedidos</h1>
      </header>
      <div class="state-card">
        <div class="empty-icon" aria-hidden="true">🧾</div>
        <h2>Entre na sua conta</h2>
        <p>Entre ou crie sua conta para ver seus pedidos e acompanhar o preparo.</p>
        <div class="btn-row">
          <button type="button" class="btn btn-secondary" data-open-account="entrar">Entrar</button>
          <button type="button" class="btn btn-primary" data-open-account="criar">Criar conta</button>
        </div>
      </div>
    </div>`
  }

  const userId = state.session.usuario.id
  const pending = state.outbox
    .filter((p) => p.usuarioId === userId)
    .slice()
    .sort((a, b) => String(b.criadoEm).localeCompare(String(a.criadoEm)))
  const orders = getCachedOrders(userId)
  const hasCache = hasOrdersCache(userId)
  const showingList = pending.length > 0 || orders.length > 0
  const loading = state.ordersFetching && !hasCache && !showingList
  const cards = [
    ...pending.map(pendingCardHtml),
    ...orders.map(orderCardHtml),
  ].join('')

  return `<div class="view view-orders">
    <header class="view-head">
      <p class="eyebrow">Sua conta</p>
      <h1>Meus pedidos</h1>
    </header>
    <div class="account-bar card">
      <div>
        <span class="muted small">Conectado como</span>
        <strong class="account-name">${esc(state.session.usuario.nome)}</strong>
      </div>
      <div class="account-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-action="refresh-orders">Atualizar</button>
        <button type="button" class="btn btn-ghost btn-sm" data-action="logout">Sair</button>
      </div>
    </div>
    ${!state.online ? '<p class="offline-note">Sem conexão: mostrando os pedidos guardados neste aparelho.</p>' : ''}
    ${state.ordersError ? `<div class="alert" role="alert">${esc(state.ordersError)}</div>` : ''}
    ${
      showingList
        ? `<div class="orders-list">${cards}</div>`
        : loading
          ? '<div class="state-card"><div class="spinner" aria-hidden="true"></div><p>Carregando pedidos…</p></div>'
          : `<div class="state-card">
              <div class="empty-icon" aria-hidden="true">🥐</div>
              <h2>Nenhum pedido ainda</h2>
              <p>Quando você fizer um pedido, ele aparece aqui com a situação atualizada.</p>
              <button type="button" class="btn btn-primary" data-view="menu">Ver cardápio</button>
            </div>`
    }
  </div>`
}

function renderMain() {
  const active = document.activeElement
  const restoreId = active && active.id && appEl.contains(active) ? active.id : null
  const selStart = restoreId && 'selectionStart' in active ? active.selectionStart : null
  const selEnd = restoreId && 'selectionEnd' in active ? active.selectionEnd : null

  let html = ''
  if (state.view === 'menu') html = menuHtml()
  else if (state.view === 'cart') html = cartHtml()
  else html = ordersHtml()
  appEl.innerHTML = html

  if (restoreId) {
    const node = document.getElementById(restoreId)
    if (node) {
      node.focus({ preventScroll: true })
      if (selStart !== null && typeof node.setSelectionRange === 'function') {
        try {
          node.setSelectionRange(selStart, selEnd)
        } catch {
          /* ignore */
        }
      }
    }
  }
}

function updateBadge() {
  if (!cartBadge) return
  const count = cartCount()
  cartBadge.textContent = count > 99 ? '99+' : String(count)
  cartBadge.hidden = count === 0
}

function updateChrome() {
  bottomNav.querySelectorAll('.nav-btn').forEach((button) => {
    const active = button.dataset.view === state.view
    button.classList.toggle('is-active', active)
    if (active) button.setAttribute('aria-current', 'page')
    else button.removeAttribute('aria-current')
  })
  updateBadge()
  renderOnline()
}

function renderAll() {
  renderMain()
  updateChrome()
}

function setView(view) {
  if (!['menu', 'cart', 'orders'].includes(view)) return
  state.view = view
  renderAll()
  window.scrollTo(0, 0)
  if (view === 'menu') {
    if (state.online && Date.now() - state.lastProductsFetch > 15000) void refreshProducts()
  }
  if (view === 'orders' && state.session) {
    if (state.online) void refreshOrders({ showLoading: true })
    else renderMain()
  }
}

/* ---------- account modal ---------- */

function accountModalHtml(modal) {
  const reasonText =
    modal.reason === 'order'
      ? 'Entre ou crie sua conta para fazer o pedido.'
      : 'Entre ou crie sua conta para ver seus pedidos.'
  return `<div class="modal-backdrop" data-modal-backdrop>
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="account-title">
      <button type="button" class="modal-close" data-action="close-account" aria-label="Fechar">×</button>
      <p class="eyebrow">Forno Marejá</p>
      <h2 id="account-title">Sua conta</h2>
      <p class="modal-sub">${reasonText}</p>
      <form id="account-form" novalidate>
        <div class="field">
          <label for="acc-nome">Nome</label>
          <input id="acc-nome" name="nome" type="text" autocomplete="name" placeholder="Seu nome" />
        </div>
        <div class="field">
          <label for="acc-email">E-mail</label>
          <input id="acc-email" name="email" type="email" autocomplete="email" inputmode="email" placeholder="voce@exemplo.com" />
        </div>
        <div class="field">
          <label for="acc-senha">Senha</label>
          <input id="acc-senha" name="senha" type="password" autocomplete="current-password" placeholder="Pelo menos 8 letras ou números" />
        </div>
        <p class="field-hint">Para entrar, use e-mail e senha. Para criar sua conta, preencha também o nome.</p>
        <p class="form-error" id="account-error" role="alert" hidden></p>
        <div class="account-buttons">
          <button type="submit" class="btn btn-secondary" name="acao" value="entrar">Entrar</button>
          <button type="submit" class="btn btn-primary" name="acao" value="criar">Criar conta</button>
        </div>
      </form>
    </div>
  </div>`
}

function setBackgroundInert(inert) {
  for (const element of [appEl, bottomNav, offlineBanner]) {
    if (element) element.inert = inert
  }
}

function openAccountModal({ reason = 'order' } = {}) {
  state.modal = { reason, busy: false }
  modalRoot.innerHTML = accountModalHtml(state.modal)
  document.body.classList.add('modal-open')
  setBackgroundInert(true)
  const nomeInput = document.getElementById('acc-nome')
  if (nomeInput) nomeInput.focus({ preventScroll: true })
}

function closeAccountModal() {
  if (!state.modal) return
  if (state.modal.busy) return
  state.modal = null
  modalRoot.innerHTML = ''
  document.body.classList.remove('modal-open')
  setBackgroundInert(false)
}

function showAccountError(message) {
  const errorEl = document.getElementById('account-error')
  if (!errorEl) return
  if (!message) {
    errorEl.hidden = true
    errorEl.textContent = ''
    return
  }
  errorEl.textContent = message
  errorEl.hidden = false
}

function setAccountBusy(busy) {
  const form = document.getElementById('account-form')
  if (!form) return
  form.setAttribute('aria-busy', busy ? 'true' : 'false')
  form.querySelectorAll('button').forEach((button) => {
    button.disabled = busy
  })
}

/* ---------- toasts ---------- */

function showToast(message, tone = 'info') {
  if (!toastRoot) return
  const toast = document.createElement('div')
  toast.className = `toast${tone === 'error' ? ' toast-error' : tone === 'ok' ? ' toast-ok' : ''}`
  toast.textContent = message
  toastRoot.appendChild(toast)
  while (toastRoot.children.length > 3) toastRoot.firstElementChild.remove()
  setTimeout(() => {
    toast.classList.add('toast-out')
    setTimeout(() => toast.remove(), 250)
  }, 3600)
}

/* ---------- event wiring ---------- */

appEl.addEventListener('click', (event) => {
  const target = event.target.closest('button, [data-view]')
  if (!target || !appEl.contains(target) || target.disabled) return

  if (target.dataset.view) {
    setView(target.dataset.view)
    return
  }
  if (target.dataset.add) {
    addToCart(Number(target.dataset.add))
    return
  }
  if (target.dataset.inc) {
    changeQty(Number(target.dataset.inc), 1)
    return
  }
  if (target.dataset.dec) {
    changeQty(Number(target.dataset.dec), -1)
    return
  }
  if (target.id === 'place-order') {
    void placeOrder()
    return
  }
  if (target.dataset.openAccount) {
    openAccountModal({ reason: 'orders' })
    return
  }
  if (target.dataset.retryPending) {
    if (!state.online) {
      showToast('Sem conexão. Tente de novo quando a internet voltar.')
      return
    }
    updatePending(target.dataset.retryPending, { erro: null, auth: false, permanente: false })
    renderAll()
    void flushOutbox()
    return
  }
  if (target.dataset.restorePending) {
    const pending = state.outbox.find((p) => p.id === target.dataset.restorePending)
    if (!pending) return
    removePending(pending.id)
    restorePendingToCart(pending)
    state.cartError = pending.erro
      ? `O pedido não foi enviado: ${pending.erro}`
      : 'Volte ao carrinho e confira os itens.'
    setView('cart')
    return
  }
  if (target.dataset.removePending) {
    removePending(target.dataset.removePending)
    showToast('Pedido em espera removido.')
    renderAll()
    return
  }

  const action = target.dataset.action
  if (action === 'refresh-orders') {
    if (!state.online) {
      showToast('Sem conexão. Tente de novo quando a internet voltar.')
      return
    }
    void refreshOrders({ showLoading: true })
    return
  }
  if (action === 'logout') {
    saveSession(null)
    showToast('Você saiu da conta.')
    renderAll()
    return
  }
  if (action === 'retry-connection') {
    void attemptReconnect()
  }
})

appEl.addEventListener('input', (event) => {
  if (event.target && event.target.id === 'cart-obs') {
    state.cart.observacao = event.target.value.slice(0, 300)
    writeJSON(STORAGE.cart, state.cart)
  }
})

bottomNav.addEventListener('click', (event) => {
  const button = event.target.closest('[data-view]')
  if (button) setView(button.dataset.view)
})

offlineBanner.addEventListener('click', (event) => {
  if (event.target.closest('[data-action="retry-connection"]')) void attemptReconnect()
})

modalRoot.addEventListener('click', (event) => {
  if (event.target.closest('[data-action="close-account"]')) {
    closeAccountModal()
    return
  }
  if (event.target.matches('[data-modal-backdrop]')) closeAccountModal()
})

modalRoot.addEventListener('submit', async (event) => {
  if (!event.target.matches('#account-form')) return
  event.preventDefault()
  if (!state.modal || state.modal.busy) return

  const form = event.target
  const action = event.submitter && event.submitter.value === 'criar' ? 'criar' : 'entrar'
  const nome = form.elements.namedItem('nome').value.trim()
  const email = form.elements.namedItem('email').value.trim()
  const senha = form.elements.namedItem('senha').value

  if (action === 'criar' && !nome) {
    showAccountError('Diga seu nome.')
    const nomeInput = document.getElementById('acc-nome')
    if (nomeInput) nomeInput.focus()
    return
  }

  showAccountError('')
  const modal = state.modal
  modal.busy = true
  setAccountBusy(true)

  try {
    const { data } = await api(action === 'criar' ? '/api/cadastro' : '/api/login', {
      method: 'POST',
      body: action === 'criar' ? { nome, email, senha } : { email, senha },
    })
    const session = normalizeSession(data)
    if (!session) throw new Error('Não foi possível entrar. Tente de novo.')
    saveSession(session)
    const reason = modal.reason
    modal.busy = false
    closeAccountModal()
    renderAll()
    showToast(
      action === 'criar'
        ? `Conta criada. Bem-vindo(a), ${session.usuario.nome}!`
        : `Que bom te ver, ${session.usuario.nome}!`,
    )
    if (reason === 'order') {
      await placeOrder()
    } else {
      await flushOutbox()
      if (state.view === 'orders' && state.online) await refreshOrders()
    }
  } catch (error) {
    if (!state.modal) return
    state.modal.busy = false
    setAccountBusy(false)
    const message = error.network
      ? 'Sem conexão. Tente de novo quando a internet voltar.'
      : error.message || 'Não deu certo. Tente de novo.'
    showAccountError(message)
  }
})

document.addEventListener('keydown', (event) => {
  if (!state.modal) return
  if (event.key === 'Escape') {
    event.preventDefault()
    closeAccountModal()
    return
  }
  if (event.key === 'Tab') {
    const modal = modalRoot.querySelector('.modal')
    if (!modal) return
    const focusable = [...modal.querySelectorAll('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href]')].filter(
      (element) => element.getClientRects().length > 0,
    )
    if (!focusable.length) return
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }
})

window.addEventListener('offline', () => setOnline(false))
window.addEventListener('online', () => setOnline(true))

/* ---------- boot ---------- */

renderAll()
void refreshProducts({ force: true })
if (state.session) void flushOutbox()

async function heartbeat() {
  if (document.visibilityState !== 'visible') return
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5000)
  try {
    await fetch('/api/produtos', { cache: 'no-store', signal: controller.signal })
    clearTimeout(timer)
    if (!state.online) setOnline(true)
  } catch {
    clearTimeout(timer)
    if (state.online) setOnline(false)
  }
}

setInterval(() => {
  if (document.visibilityState !== 'visible' || !state.online) return
  if (state.view === 'orders' && state.session && !state.ordersFetching) void refreshOrders()
}, 5000)

setInterval(() => {
  void heartbeat()
}, 2500)

window.addEventListener('focus', () => {
  void heartbeat()
})

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !state.online) return
  if (state.view === 'menu') void refreshProducts()
  if (state.view === 'orders' && state.session) void refreshOrders()
  if (state.session) void flushOutbox()
})
