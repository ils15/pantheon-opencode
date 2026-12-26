/* App do cliente da Forno Marejá: vanilla JS, funciona offline e guarda pedidos. */
'use strict'

const STORAGE = {
  products: 'fornoMareja.menu.v1',
  cart: 'fornoMareja.cart.v1',
  auth: 'fornoMareja.auth.v1',
  orders: 'fornoMareja.orders.v1',
  outbox: 'fornoMareja.outbox.v1',
}

const STATUS_LABEL = {
  recebido: 'Recebido',
  preparando: 'Preparando',
  pronto: 'Pronto',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
}

const $ = (selector) => document.querySelector(selector)
const $$ = (selector) => Array.from(document.querySelectorAll(selector))

const els = {
  offlineBanner: $('#offline-banner'),
  brandLink: $('#brand-link'),
  authChip: $('#auth-chip'),
  views: {
    menu: $('#view-menu'),
    cart: $('#view-cart'),
    account: $('#view-account'),
    orders: $('#view-orders'),
  },
  menuList: $('#menu-list'),
  menuStatus: $('#menu-status'),
  cartList: $('#cart-list'),
  cartSummary: $('#cart-summary'),
  cartTotal: $('#cart-total'),
  cartError: $('#cart-error'),
  cartOfflineNote: $('#cart-offline-note'),
  btnCheckout: $('#btn-checkout'),
  observacao: $('#observacao'),
  cartCount: $('#cart-count'),
  accountContext: $('#account-context'),
  accountGuest: $('#account-guest'),
  accountUser: $('#account-user'),
  accountForm: $('#account-form'),
  accountName: $('#account-name'),
  accountEmail: $('#account-email'),
  accountError: $('#account-error'),
  contaNome: $('#conta-nome'),
  contaEmail: $('#conta-email'),
  contaSenha: $('#conta-senha'),
  ordersList: $('#orders-list'),
  ordersGuest: $('#orders-guest'),
  ordersError: $('#orders-error'),
  btnRefreshOrders: $('#btn-refresh-orders'),
  toast: $('#toast'),
}

function load(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    const value = JSON.parse(raw)
    return value ?? fallback
  } catch {
    return fallback
  }
}

function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* armazenamento cheio ou indisponível: o app continua com o estado em memória */
  }
}

function loadAuth() {
  const raw = load(STORAGE.auth, null)
  if (!raw || typeof raw !== 'object' || !raw.token || !raw.usuario) return null
  const id = Number(raw.usuario.id)
  if (!Number.isInteger(id)) return null
  return {
    token: String(raw.token),
    usuario: {
      id,
      nome: String(raw.usuario.nome ?? ''),
      email: String(raw.usuario.email ?? ''),
      papel: String(raw.usuario.papel ?? 'cliente'),
    },
  }
}

function normalizeProduct(product) {
  const id = Number(product?.id)
  const precoCentavos = Number(product?.precoCentavos)
  const estoque = Number(product?.estoque)
  if (!Number.isInteger(id) || !Number.isFinite(precoCentavos) || !Number.isFinite(estoque)) return null
  return {
    id,
    nome: String(product?.nome ?? ''),
    categoria: String(product?.categoria ?? 'Outros'),
    precoCentavos: Math.max(0, Math.round(precoCentavos)),
    estoque: Math.max(0, Math.floor(estoque)),
  }
}

function normalizeCart(raw) {
  if (!Array.isArray(raw)) return []
  const map = new Map()
  for (const item of raw) {
    const produtoId = Number(item?.produtoId)
    const quantidade = Number(item?.quantidade)
    if (!Number.isInteger(produtoId) || !Number.isInteger(quantidade) || quantidade < 1) continue
    map.set(produtoId, (map.get(produtoId) ?? 0) + quantidade)
  }
  return Array.from(map, ([produtoId, quantidade]) => ({ produtoId, quantidade }))
}

function normalizeOutbox(raw) {
  if (!Array.isArray(raw)) return []
  const seen = new Set()
  const list = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const chave = typeof entry.chave === 'string' ? entry.chave.trim() : ''
    const usuarioId = Number(entry.usuarioId)
    const itens = Array.isArray(entry.itens)
      ? entry.itens
          .map((item) => ({
            produtoId: Number(item?.produtoId),
            quantidade: Number(item?.quantidade),
          }))
          .filter((item) => Number.isInteger(item.produtoId) && Number.isInteger(item.quantidade) && item.quantidade > 0)
      : []
    if (!chave || seen.has(chave) || !Number.isInteger(usuarioId) || !itens.length) continue
    seen.add(chave)
    const detalhes = Array.isArray(entry.detalhes)
      ? entry.detalhes
          .map((item) => ({
            produtoId: Number(item?.produtoId),
            quantidade: Number(item?.quantidade),
            nome: String(item?.nome ?? 'Produto'),
            precoCentavos: Math.max(0, Math.round(Number(item?.precoCentavos) || 0)),
          }))
          .filter((item) => Number.isInteger(item.produtoId) && Number.isInteger(item.quantidade) && item.quantidade > 0)
      : []
    list.push({
      chave,
      usuarioId,
      usuarioEmail: String(entry.usuarioEmail ?? ''),
      itens,
      detalhes,
      observacao: typeof entry.observacao === 'string' ? entry.observacao : '',
      criadoEm: typeof entry.criadoEm === 'string' ? entry.criadoEm : new Date().toISOString(),
      totalCentavos: Math.max(0, Math.round(Number(entry.totalCentavos) || 0)),
    })
  }
  return list
}

let products = (Array.isArray(load(STORAGE.products, [])) ? load(STORAGE.products, []) : [])
  .map(normalizeProduct)
  .filter(Boolean)
let cart = normalizeCart(load(STORAGE.cart, []))
let auth = loadAuth()
let ordersByUser = load(STORAGE.orders, {})
if (!ordersByUser || typeof ordersByUser !== 'object' || Array.isArray(ordersByUser)) ordersByUser = {}
let outbox = normalizeOutbox(load(STORAGE.outbox, []))

let currentView = 'menu'
let pendingCheckout = false
let afterAuthView = null
let syncingPromise = null
let ordersRefreshPromise = null
let checkoutBusy = false
let authBusy = false
let menuLoadFailed = false
let serverReachable = true
let toastTimer = null

function isOffline() {
  return !navigator.onLine || !serverReachable
}

function saveCart() {
  save(STORAGE.cart, cart)
}

function saveOutbox() {
  save(STORAGE.outbox, outbox)
}

function saveOrders() {
  save(STORAGE.orders, ordersByUser)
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

function money(cents) {
  const value = Math.max(0, Math.round(Number(cents) || 0))
  const reais = Math.floor(value / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  const centavos = String(value % 100).padStart(2, '0')
  return `R$ ${reais},${centavos}`
}

function formatDate(iso) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date)
  } catch {
    return ''
  }
}

function makeKey() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID()
  }
  return `pedido-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function showToast(message) {
  if (!message) return
  els.toast.textContent = message
  els.toast.hidden = false
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    els.toast.hidden = true
  }, 4500)
}

function setServerReachable(value) {
  if (serverReachable === value) return
  serverReachable = value
  updateOfflineUI()
}

async function api(path, { method = 'GET', body, useAuth = false } = {}) {
  const headers = { Accept: 'application/json' }
  const init = { method, headers }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  if (useAuth) {
    if (!auth?.token) {
      const error = new Error('Entre na sua conta para continuar.')
      error.status = 401
      throw error
    }
    headers.Authorization = `Bearer ${auth.token}`
  }

  let response
  try {
    response = await fetch(path, init)
  } catch (cause) {
    setServerReachable(false)
    const error = new Error('Sem internet. Tente de novo quando a conexão voltar.')
    error.network = true
    error.cause = cause
    throw error
  }
  setServerReachable(true)

  let data = null
  try {
    data = await response.json()
  } catch {
    data = null
  }
  if (!response.ok) {
    const error = new Error(
      (data && typeof data.erro === 'string' && data.erro) || 'Algo deu errado aqui. Tente de novo.',
    )
    error.status = response.status
    error.data = data
    throw error
  }
  return { status: response.status, data }
}

function updateMenuStatus() {
  if (isOffline() && products.length) {
    els.menuStatus.textContent = 'Mostrando o cardápio salvo.'
  } else if (menuLoadFailed && !products.length) {
    els.menuStatus.textContent = 'Não foi possível carregar o cardápio agora.'
  } else {
    els.menuStatus.textContent = ''
  }
}

function updateOfflineUI() {
  const offline = isOffline()
  els.offlineBanner.hidden = !offline
  els.cartOfflineNote.hidden = !offline
  updateMenuStatus()
}

function updateCartBadge() {
  const count = cart.reduce((sum, item) => sum + item.quantidade, 0)
  els.cartCount.textContent = count > 99 ? '99+' : String(count)
  els.cartCount.hidden = count === 0
}

function findProduct(id) {
  return products.find((product) => product.id === id)
}

function renderMenu() {
  if (!products.length) {
    let message = 'Carregando cardápio...'
    if (isOffline()) message = 'Sem internet e nenhum cardápio salvo ainda.'
    else if (menuLoadFailed) message = 'Não foi possível carregar o cardápio. Tente de novo em instantes.'
    els.menuList.innerHTML = `<div class="empty-state"><p>${esc(message)}</p></div>`
    updateMenuStatus()
    return
  }

  const categories = new Map()
  for (const product of products) {
    if (!categories.has(product.categoria)) categories.set(product.categoria, [])
    categories.get(product.categoria).push(product)
  }

  els.menuList.innerHTML = Array.from(categories, ([categoria, list]) => {
    const cards = list
      .map((product) => {
        const inCart = cart.find((item) => item.produtoId === product.id)?.quantidade ?? 0
        const out = product.estoque <= 0
        const maxed = !out && inCart >= product.estoque
        const disabled = out || maxed
        return `<article class="product-card${out ? ' is-out' : ''}" data-produto-id="${product.id}">
          <div class="product-info">
            <h3 class="product-name">${esc(product.nome)}</h3>
            <p class="product-price">${money(product.precoCentavos)}</p>
            ${inCart > 0 ? `<p class="in-cart">No carrinho: ${inCart}</p>` : ''}
          </div>
          <button type="button" class="btn-add${out ? ' btn-out' : ''}" data-add="${product.id}"${disabled ? ' disabled' : ''}>${out ? 'Esgotado' : 'Adicionar'}</button>
        </article>`
      })
      .join('')
    return `<section class="category" aria-label="${esc(categoria)}">
      <h2 class="category-title">${esc(categoria)}</h2>
      <div class="product-grid">${cards}</div>
    </section>`
  }).join('')
  updateMenuStatus()
}

function cartEntries() {
  return cart
    .map((item) => {
      const produto = findProduct(item.produtoId)
      return produto ? { produto, quantidade: item.quantidade } : null
    })
    .filter(Boolean)
}

function hideCartError() {
  els.cartError.hidden = true
  els.cartError.textContent = ''
}

function showCartError(message) {
  els.cartError.textContent = message
  els.cartError.hidden = false
}

function renderCart() {
  const entries = cartEntries()
  if (!entries.length) {
    els.cartList.innerHTML = `<div class="empty-state">
      <p>Seu carrinho está vazio.</p>
      <button type="button" class="btn-primary" data-action="go-menu">Ver cardápio</button>
    </div>`
    els.cartSummary.hidden = true
  } else {
    const total = entries.reduce(
      (sum, entry) => sum + entry.produto.precoCentavos * entry.quantidade,
      0,
    )
    els.cartList.innerHTML = entries
      .map(
        ({ produto, quantidade }) => `<article class="cart-item" data-cart-id="${produto.id}">
          <div class="cart-item-info">
            <h2 class="cart-item-name">${esc(produto.nome)}</h2>
            <p class="cart-item-price">${money(produto.precoCentavos)} cada</p>
          </div>
          <div class="qty-control">
            <button type="button" class="qty-btn" data-dec="${produto.id}">−</button>
            <span class="qty-value">${quantidade}</span>
            <button type="button" class="qty-btn" data-inc="${produto.id}">+</button>
          </div>
          <p class="cart-item-subtotal">${money(produto.precoCentavos * quantidade)}</p>
        </article>`,
      )
      .join('')
    els.cartTotal.textContent = money(total)
    els.cartSummary.hidden = false
  }
  updateCartBadge()
  els.cartOfflineNote.hidden = !isOffline()
}

function addToCart(produtoId) {
  const produto = findProduct(produtoId)
  if (!produto || produto.estoque <= 0) return
  const entry = cart.find((item) => item.produtoId === produtoId)
  const atual = entry?.quantidade ?? 0
  if (atual >= produto.estoque) return
  if (entry) entry.quantidade += 1
  else cart.push({ produtoId, quantidade: 1 })
  hideCartError()
  saveCart()
  renderMenu()
  renderCart()
}

function changeQuantity(produtoId, delta) {
  const entry = cart.find((item) => item.produtoId === produtoId)
  if (!entry) return
  const produto = findProduct(produtoId)
  let next = entry.quantidade + delta
  if (produto && delta > 0) {
    if (produto.estoque <= 0 || entry.quantidade >= produto.estoque) return
    next = Math.min(next, produto.estoque)
  }
  if (next <= 0) {
    cart = cart.filter((item) => item.produtoId !== produtoId)
  } else {
    entry.quantidade = next
  }
  hideCartError()
  saveCart()
  renderMenu()
  renderCart()
}

function restoreItemsToCart(entry) {
  if (!auth || auth.usuario.id !== entry.usuarioId) return
  for (const item of entry.itens) {
    const existing = cart.find((cartItem) => cartItem.produtoId === item.produtoId)
    if (existing) existing.quantidade += item.quantidade
    else cart.push({ produtoId: item.produtoId, quantidade: item.quantidade })
  }
  saveCart()
  renderMenu()
  renderCart()
}

function updateCheckoutButton() {
  els.btnCheckout.disabled = checkoutBusy
  els.btnCheckout.textContent = checkoutBusy ? 'Enviando...' : 'Fazer pedido'
}

function showAccountError(message) {
  els.accountError.textContent = message
  els.accountError.hidden = false
}

function hideAccountError() {
  els.accountError.hidden = true
  els.accountError.textContent = ''
}

function setAccountContext(message) {
  els.accountContext.textContent = message || ''
  els.accountContext.hidden = !message
}

function renderAuthChip() {
  if (auth?.usuario) {
    els.authChip.textContent = `Olá, ${auth.usuario.nome}`
    els.authChip.hidden = false
  } else {
    els.authChip.hidden = true
    els.authChip.textContent = ''
  }
}

function renderAccount() {
  const logged = Boolean(auth?.usuario)
  els.accountGuest.hidden = logged
  els.accountUser.hidden = !logged
  if (logged) {
    els.accountName.textContent = auth.usuario.nome
    els.accountEmail.textContent = auth.usuario.email
  }
  renderAuthChip()
}

function updateAuthButtons() {
  $$('[data-auth-action]').forEach((button) => {
    button.disabled = authBusy
  })
}

function clearAuth() {
  auth = null
  try {
    localStorage.removeItem(STORAGE.auth)
  } catch {
    /* ignore */
  }
  renderAccount()
  renderOrders()
}

function logout() {
  clearAuth()
  pendingCheckout = false
  afterAuthView = null
  setAccountContext('')
  hideAccountError()
  showToast('Você saiu da conta.')
  showView('account')
}

function showOrdersError(message) {
  els.ordersError.textContent = message || ''
  els.ordersError.hidden = !message
}

function renderOrderCard(order) {
  const items = Array.isArray(order.itens) ? order.itens : []
  const status = String(order.situacao ?? 'recebido')
  const label = STATUS_LABEL[status] ?? status.charAt(0).toUpperCase() + status.slice(1)
  const date = formatDate(order.criadoEm)
  return `<article class="order-card" data-pedido="${esc(order.id)}">
    <div class="order-head">
      <h2 class="order-number">Pedido ${esc(order.id)}</h2>
      <span class="status status-${esc(status)}">${esc(label)}</span>
    </div>
    <ul class="order-items">
      ${items
        .map(
          (item) => `<li>
            <span>${esc(item.quantidade)}× ${esc(item.nome)}</span>
            <span>${money((Number(item.precoCentavos) || 0) * (Number(item.quantidade) || 0))}</span>
          </li>`,
        )
        .join('')}
    </ul>
    ${order.observacao ? `<p class="order-obs">Observação: ${esc(order.observacao)}</p>` : ''}
    <div class="order-foot">
      <span class="order-date">${esc(date)}</span>
      <strong class="order-total">Total: ${money(order.totalCentavos)}</strong>
    </div>
  </article>`
}

function renderPendingCard(entry) {
  const details = entry.detalhes.length
    ? entry.detalhes
    : entry.itens.map((item) => ({
        produtoId: item.produtoId,
        quantidade: item.quantidade,
        nome: findProduct(item.produtoId)?.nome ?? 'Produto',
        precoCentavos: findProduct(item.produtoId)?.precoCentavos ?? 0,
      }))
  const total = details.reduce((sum, item) => sum + item.precoCentavos * item.quantidade, 0)
  const date = formatDate(entry.criadoEm)
  return `<article class="order-card order-pending" data-chave="${esc(entry.chave)}">
    <div class="order-head">
      <h2 class="order-number">Pedido pendente</h2>
      <span class="status status-pendente">Aguardando envio</span>
    </div>
    <p class="hint">Este pedido está guardado neste aparelho e vai ser enviado sozinho quando a internet voltar.</p>
    <ul class="order-items">
      ${details
        .map(
          (item) => `<li>
            <span>${esc(item.quantidade)}× ${esc(item.nome)}</span>
            <span>${money(item.precoCentavos * item.quantidade)}</span>
          </li>`,
        )
        .join('')}
    </ul>
    ${entry.observacao ? `<p class="order-obs">Observação: ${esc(entry.observacao)}</p>` : ''}
    <div class="order-foot">
      <span class="order-date">${esc(date)}</span>
      <strong class="order-total">Total: ${money(total || entry.totalCentavos)}</strong>
    </div>
  </article>`
}

function renderOrders() {
  if (!auth?.usuario) {
    els.ordersList.innerHTML = ''
    els.ordersGuest.hidden = false
    els.btnRefreshOrders.hidden = true
    showOrdersError('')
    return
  }
  els.ordersGuest.hidden = true
  els.btnRefreshOrders.hidden = false
  const uid = auth.usuario.id
  const pending = outbox.filter((entry) => entry.usuarioId === uid)
  const cached = Array.isArray(ordersByUser[uid]) ? [...ordersByUser[uid]] : []
  cached.sort((a, b) => (Number(b.id) || 0) - (Number(a.id) || 0))

  if (!pending.length && !cached.length) {
    els.ordersList.innerHTML = `<div class="empty-state">
      <p>Você ainda não fez nenhum pedido.</p>
      <button type="button" class="btn-primary" data-action="go-menu">Ver cardápio</button>
    </div>`
    return
  }
  els.ordersList.innerHTML =
    pending.map(renderPendingCard).join('') + cached.map(renderOrderCard).join('')
}

function showView(view) {
  if (!els.views[view]) view = 'menu'
  currentView = view
  for (const [name, section] of Object.entries(els.views)) {
    section.hidden = name !== view
  }
  $$('[data-nav]').forEach((button) => {
    const active = button.dataset.nav === view
    button.classList.toggle('is-active', active)
    if (active) button.setAttribute('aria-current', 'page')
    else button.removeAttribute('aria-current')
  })
  if (view === 'menu') renderMenu()
  if (view === 'cart') renderCart()
  if (view === 'account') renderAccount()
  if (view === 'orders') {
    renderOrders()
    if (auth && navigator.onLine && !ordersRefreshPromise) refreshOrders()
  }
  updateOfflineUI()
  try {
    window.scrollTo(0, 0)
  } catch {
    /* ignore */
  }
}

async function loadProducts() {
  if (!navigator.onLine) {
    updateOfflineUI()
    return
  }
  try {
    const { data } = await api('/api/produtos')
    if (!Array.isArray(data)) throw new Error('Resposta inesperada.')
    products = data.map(normalizeProduct).filter(Boolean)
    menuLoadFailed = false
    save(STORAGE.products, products)
    const validIds = new Set(products.map((product) => product.id))
    const filteredCart = cart.filter((item) => validIds.has(item.produtoId))
    if (filteredCart.length !== cart.length) {
      cart = filteredCart
      saveCart()
    }
    renderMenu()
    renderCart()
  } catch (error) {
    if (!error.network) menuLoadFailed = true
    if (!products.length) renderMenu()
  }
  updateOfflineUI()
}

function refreshOrders() {
  if (!auth?.token) {
    renderOrders()
    return Promise.resolve()
  }
  if (ordersRefreshPromise) return ordersRefreshPromise
  const uid = auth.usuario.id
  ordersRefreshPromise = (async () => {
    try {
      const { data } = await api('/api/pedidos', { useAuth: true })
      if (Array.isArray(data) && auth && auth.usuario.id === uid) {
        ordersByUser[uid] = data
        saveOrders()
        showOrdersError('')
        renderOrders()
      }
    } catch (error) {
      if (error.status === 401) {
        clearAuth()
        showToast('Sua sessão expirou. Entre de novo.')
      } else if (!error.network && currentView === 'orders') {
        showOrdersError(error.message)
      }
    } finally {
      ordersRefreshPromise = null
    }
  })()
  return ordersRefreshPromise
}

async function syncOutbox() {
  if (syncingPromise) return syncingPromise
  if (!auth?.token) return []
  syncingPromise = (async () => {
    const results = []
    let changed = false
    while (auth?.token) {
      const entry = outbox.find((item) => item.usuarioId === auth.usuario.id)
      if (!entry) break
      if (!navigator.onLine) break
      let response
      try {
        response = await api('/api/pedidos', {
          method: 'POST',
          useAuth: true,
          body: {
            itens: entry.itens.map((item) => ({
              produtoId: item.produtoId,
              quantidade: item.quantidade,
            })),
            ...(entry.observacao ? { observacao: entry.observacao } : {}),
            chave: entry.chave,
          },
        })
      } catch (error) {
        if (error.network) {
          results.push({ ok: false, network: true, entry, error })
          break
        }
        if (error.status === 401) {
          results.push({ ok: false, status: 401, entry, error })
          clearAuth()
          if (currentView === 'account') {
            setAccountContext('Sua sessão expirou. Entre de novo para enviar os pedidos guardados.')
          }
          break
        }
        if (error.status >= 400 && error.status < 500) {
          outbox = outbox.filter((item) => item.chave !== entry.chave)
          saveOutbox()
          restoreItemsToCart(entry)
          results.push({ ok: false, status: error.status, entry, error })
          if (currentView === 'cart') showCartError(error.message)
          else {
            showOrdersError(error.message)
            showToast(error.message)
          }
          changed = true
          continue
        }
        results.push({ ok: false, status: error.status, entry, error })
        break
      }

      const pedido = response.data
      outbox = outbox.filter((item) => item.chave !== entry.chave)
      saveOutbox()
      changed = true
      if (pedido && Number.isInteger(Number(pedido.id))) {
        const uid = entry.usuarioId
        const list = Array.isArray(ordersByUser[uid]) ? ordersByUser[uid] : []
        const index = list.findIndex((order) => Number(order.id) === Number(pedido.id))
        if (index >= 0) list[index] = pedido
        else list.unshift(pedido)
        ordersByUser[uid] = list
        saveOrders()
      }
      results.push({ ok: true, entry, pedido })
    }

    renderOrders()
    renderCart()
    renderMenu()

    if (changed && navigator.onLine) {
      await Promise.allSettled([loadProducts(), refreshOrders()])
    }
    return results
  })()
  try {
    return await syncingPromise
  } finally {
    syncingPromise = null
  }
}

async function handleCheckout() {
  if (checkoutBusy) return
  if (!auth) {
    pendingCheckout = true
    hideAccountError()
    setAccountContext('Entre ou crie sua conta para concluir o pedido.')
    showView('account')
    return
  }
  const entries = cartEntries().map(({ produto, quantidade }) => ({
    produtoId: produto.id,
    quantidade,
    nome: produto.nome,
    precoCentavos: produto.precoCentavos,
  }))
  if (!entries.length) return

  checkoutBusy = true
  updateCheckoutButton()
  hideCartError()
  const observacao = els.observacao.value.trim()
  const entry = {
    chave: makeKey(),
    usuarioId: auth.usuario.id,
    usuarioEmail: auth.usuario.email,
    itens: entries.map((item) => ({ produtoId: item.produtoId, quantidade: item.quantidade })),
    detalhes: entries,
    observacao,
    criadoEm: new Date().toISOString(),
    totalCentavos: entries.reduce(
      (sum, item) => sum + item.precoCentavos * item.quantidade,
      0,
    ),
  }
  outbox.push(entry)
  saveOutbox()

  cart = []
  els.observacao.value = ''
  saveCart()
  renderMenu()
  renderCart()
  renderOrders()

  try {
    let results = await syncOutbox()
    let result = results.find((item) => item.entry.chave === entry.chave)
    if (
      !result &&
      outbox.some((item) => item.chave === entry.chave) &&
      navigator.onLine &&
      !isOffline()
    ) {
      results = await syncOutbox()
      result = results.find((item) => item.entry.chave === entry.chave)
    }

    if (result?.ok) {
      showView('orders')
      const id = result.pedido?.id
      showToast(id ? `Pedido ${id} feito!` : 'Pedido feito!')
    } else if (result?.status === 401) {
      pendingCheckout = false
      setAccountContext('Entre novamente para enviar seu pedido guardado.')
      hideAccountError()
      showView('account')
      showAccountError('Sua sessão expirou. Entre de novo para enviar o pedido.')
    } else if (result && result.status >= 400 && result.status < 500) {
      showView('cart')
      showCartError(result.error?.message || 'Não foi possível fazer o pedido.')
    } else if (result && result.status >= 500) {
      showView('orders')
      showToast('Não deu para enviar agora. Seu pedido está guardado e vamos tentar de novo.')
    } else if (outbox.some((item) => item.chave === entry.chave)) {
      showView('orders')
      showToast(
        isOffline()
          ? 'Pedido guardado. Vai ser enviado quando a internet voltar.'
          : 'Pedido guardado. Tentando enviar de novo...',
      )
    } else {
      showView('orders')
    }
  } finally {
    checkoutBusy = false
    updateCheckoutButton()
  }
}

async function doAuth(action) {
  if (authBusy) return
  hideAccountError()
  const nome = els.contaNome.value.trim()
  const email = els.contaEmail.value.trim()
  const senha = els.contaSenha.value
  authBusy = true
  updateAuthButtons()
  try {
    const { data } = await api(action === 'cadastro' ? '/api/cadastro' : '/api/login', {
      method: 'POST',
      body: action === 'cadastro' ? { nome, email, senha } : { email, senha },
    })
    if (!data?.token || !data?.usuario) throw new Error('Resposta inesperada do servidor.')
    const id = Number(data.usuario.id)
    if (!Number.isInteger(id)) throw new Error('Resposta inesperada do servidor.')
    auth = {
      token: String(data.token),
      usuario: {
        id,
        nome: String(data.usuario.nome ?? ''),
        email: String(data.usuario.email ?? ''),
        papel: String(data.usuario.papel ?? 'cliente'),
      },
    }
    save(STORAGE.auth, auth)
    els.contaSenha.value = ''
    els.contaEmail.value = ''
    els.contaNome.value = ''
    const wasPendingCheckout = pendingCheckout
    const targetAfterAuth = afterAuthView
    pendingCheckout = false
    afterAuthView = null
    setAccountContext('')
    renderAccount()
    renderOrders()
    showToast(
      action === 'cadastro'
        ? `Conta criada. Bem-vindo(a), ${auth.usuario.nome}!`
        : `Bem-vindo(a) de volta, ${auth.usuario.nome}!`,
    )

    if (wasPendingCheckout && cart.length) {
      showView('cart')
      await handleCheckout()
    } else if (targetAfterAuth) {
      showView(targetAfterAuth)
    } else {
      showView('account')
    }

    if (navigator.onLine) {
      if (outbox.some((item) => item.usuarioId === auth.usuario.id) && !syncingPromise) {
        syncOutbox()
      }
      loadProducts()
      refreshOrders()
    }
  } catch (error) {
    if (error.network) {
      showAccountError('Sem internet. Entre ou crie sua conta quando a conexão voltar.')
    } else {
      showAccountError(error.message || 'Não foi possível continuar.')
    }
  } finally {
    authBusy = false
    updateAuthButtons()
  }
}

function bindEvents() {
  els.brandLink.addEventListener('click', (event) => {
    event.preventDefault()
    pendingCheckout = false
    afterAuthView = null
    setAccountContext('')
    showView('menu')
  })

  $$('[data-nav]').forEach((button) => {
    button.addEventListener('click', () => {
      const view = button.dataset.nav
      pendingCheckout = false
      afterAuthView = null
      setAccountContext('')
      hideAccountError()
      showView(view)
    })
  })

  document.addEventListener('click', (event) => {
    const actionEl = event.target.closest('[data-action]')
    if (actionEl) {
      const action = actionEl.dataset.action
      if (action === 'go-menu') {
        pendingCheckout = false
        setAccountContext('')
        showView('menu')
      } else if (action === 'go-orders') {
        showView('orders')
      } else if (action === 'go-account') {
        afterAuthView = 'orders'
        showView('account')
      } else if (action === 'logout') {
        logout()
      }
    }
  })

  els.menuList.addEventListener('click', (event) => {
    const button = event.target.closest('[data-add]')
    if (!button) return
    addToCart(Number(button.dataset.add))
  })

  els.cartList.addEventListener('click', (event) => {
    const dec = event.target.closest('[data-dec]')
    if (dec) {
      changeQuantity(Number(dec.dataset.dec), -1)
      return
    }
    const inc = event.target.closest('[data-inc]')
    if (inc) changeQuantity(Number(inc.dataset.inc), 1)
  })

  els.btnCheckout.addEventListener('click', () => {
    handleCheckout()
  })

  els.accountForm.addEventListener('submit', (event) => {
    event.preventDefault()
    doAuth('login')
  })

  $$('[data-auth-action]').forEach((button) => {
    button.addEventListener('click', () => {
      doAuth(button.dataset.authAction)
    })
  })

  els.btnRefreshOrders.addEventListener('click', async () => {
    if (!auth) return
    els.btnRefreshOrders.disabled = true
    els.btnRefreshOrders.textContent = 'Atualizando...'
    try {
      await refreshOrders()
    } finally {
      els.btnRefreshOrders.disabled = false
      els.btnRefreshOrders.textContent = 'Atualizar'
    }
  })

  window.addEventListener('offline', () => {
    updateOfflineUI()
    if (currentView === 'cart') renderCart()
  })

  window.addEventListener('online', () => {
    serverReachable = true
    updateOfflineUI()
    if (auth && outbox.some((item) => item.usuarioId === auth.usuario.id)) {
      syncOutbox()
    }
    loadProducts()
    if (currentView === 'orders' && auth) refreshOrders()
  })

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !navigator.onLine) return
    if (auth && outbox.some((item) => item.usuarioId === auth.usuario.id)) syncOutbox()
    if (auth && currentView === 'orders') refreshOrders()
  })

  window.setInterval(() => {
    if (!navigator.onLine) return
    if (auth && outbox.some((item) => item.usuarioId === auth.usuario.id) && !syncingPromise) {
      syncOutbox()
    }
    if (auth && currentView === 'orders' && document.visibilityState === 'visible') {
      refreshOrders()
    }
  }, 7000)
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return
  navigator.serviceWorker.register('sw.js').catch(() => {
    /* sem service worker o app ainda funciona online; offline depende do navegador */
  })
}

function init() {
  bindEvents()
  renderAuthChip()
  renderMenu()
  renderCart()
  renderAccount()
  renderOrders()
  updateOfflineUI()
  showView('menu')
  registerServiceWorker()

  if (navigator.onLine) {
    loadProducts()
    if (auth) {
      refreshOrders()
      if (outbox.some((item) => item.usuarioId === auth.usuario.id)) syncOutbox()
    }
  }
}

init()
