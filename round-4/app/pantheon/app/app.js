;(() => {
  'use strict'

  const K = {
    menu: 'forno.menu.v1',
    cart: 'forno.cart.v1',
    auth: 'forno.auth.v1',
    pending: 'forno.pending.v1',
    orders: 'forno.orders.v1',
  }

  const SITUACOES = {
    recebido: 'Recebido',
    preparando: 'Preparando',
    pronto: 'Pronto',
    entregue: 'Entregue',
    cancelado: 'Cancelado',
  }

  function load(key, fallback) {
    try {
      const raw = localStorage.getItem(key)
      if (raw == null) return fallback
      const value = JSON.parse(raw)
      return value == null ? fallback : value
    } catch {
      return fallback
    }
  }

  function save(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value))
      return true
    } catch {
      // Storage may be unavailable (private mode / full). The app still works online.
      return false
    }
  }

  const savedMenu = load(K.menu, null)
  let menu = Array.isArray(savedMenu) ? savedMenu : []
  let cart = load(K.cart, {})
  if (!cart || typeof cart !== 'object' || Array.isArray(cart)) cart = {}
  let auth = load(K.auth, null)
  if (!auth || !auth.token || !auth.usuario) auth = null
  let pending = load(K.pending, [])
  if (!Array.isArray(pending)) pending = []
  let ordersCache = load(K.orders, {})
  if (!ordersCache || typeof ordersCache !== 'object' || Array.isArray(ordersCache)) ordersCache = {}

  // Anything left as "enviando" from an interrupted request goes back to the queue.
  // The API key makes the retry safe: the same key never creates a second order.
  let normalizedPending = false
  for (const p of pending) {
    if (p && p.estado === 'enviando') {
      p.estado = 'aguardando'
      normalizedPending = true
    }
  }
  if (normalizedPending) save(K.pending, pending)

  let view = 'cardapio'
  let offline = !navigator.onLine
  let menuTried = menu.length > 0
  let menuLoading = false
  let menuError = ''
  let ordersError = ''
  let ordersFetching = false
  let ordersLoaded = Boolean(auth && ordersCache[auth.usuario?.id])
  let lastOrderSuccessAt = 0
  let authMode = null
  let authIntent = null
  let authError = ''
  let authSubmitting = false
  let authDraft = { nome: '', email: '', senha: '' }
  let observacao = ''
  let flushing = false
  let flushAgain = false
  let avisoTimer = null
  let focusAfterRender = null

  const conteudo = document.getElementById('conteudo')
  const bannerOffline = document.getElementById('sem-internet')
  const avisoEl = document.getElementById('aviso')
  const btnPedidos = document.getElementById('btn-pedidos')
  const btnCarrinho = document.getElementById('btn-carrinho')
  const contadorCarrinho = document.getElementById('contador-carrinho')
  const linkMarca = document.getElementById('link-marca')

  function dinheiro(centavos) {
    const n = Math.round(Number(centavos) || 0)
    const abs = Math.abs(n)
    const reais = Math.floor(abs / 100)
    const cents = String(abs % 100).padStart(2, '0')
    return `${n < 0 ? '-' : ''}R$ ${reais},${cents}`
  }

  function el(tag, props, ...children) {
    const node = document.createElement(tag)
    if (props) {
      for (const [key, value] of Object.entries(props)) {
        if (value == null || value === false) continue
        if (key === 'class') node.className = value
        else if (key === 'text') node.textContent = value
        else if (key === 'dataset') Object.assign(node.dataset, value)
        else if (key.startsWith('on') && typeof value === 'function')
          node.addEventListener(key.slice(2).toLowerCase(), value)
        else if (key === 'disabled' || key === 'hidden' || key === 'required')
          node[key] = Boolean(value)
        else if (key === 'novalidate') node.noValidate = Boolean(value)
        else if (key === 'value') node.value = value
        else node.setAttribute(key, value)
      }
    }
    for (const child of children.flat()) {
      if (child == null || child === false) continue
      node.append(child instanceof Node ? child : document.createTextNode(String(child)))
    }
    return node
  }

  function totalCarrinho() {
    return Object.values(cart).reduce(
      (sum, line) => sum + (Number(line.precoCentavos) || 0) * (Number(line.quantidade) || 0),
      0,
    )
  }

  function quantidadeCarrinho() {
    return Object.values(cart).reduce((sum, line) => sum + (Number(line.quantidade) || 0), 0)
  }

  function saveCart() {
    save(K.cart, cart)
    updateHeader()
  }

  function savePending() {
    return save(K.pending, pending)
  }

  function saveAuth() {
    if (auth) save(K.auth, auth)
    else {
      try {
        localStorage.removeItem(K.auth)
      } catch {
        // ignore
      }
    }
  }

  function updateHeader() {
    const qtd = quantidadeCarrinho()
    contadorCarrinho.textContent = String(qtd)
    contadorCarrinho.hidden = qtd <= 0
  }

  function updateOfflineUi() {
    bannerOffline.hidden = !offline
    document.body.classList.toggle('offline', offline)
  }

  function setOffline(value) {
    const next = Boolean(value)
    if (offline === next) return
    offline = next
    updateOfflineUi()
  }

  function showAviso(message) {
    avisoEl.textContent = message
    if (avisoTimer) clearTimeout(avisoTimer)
    if (message) {
      avisoTimer = setTimeout(() => {
        avisoEl.textContent = ''
        avisoTimer = null
      }, 3000)
    }
  }

  function keyOf(value) {
    return String(value)
  }

  function cachedOrders(userId) {
    const list = ordersCache[keyOf(userId)]
    return Array.isArray(list) ? list : []
  }

  function saveOrders(userId, list) {
    ordersCache = { ...ordersCache, [keyOf(userId)]: list }
    save(K.orders, ordersCache)
  }

  function upsertOrder(userId, order) {
    if (!order || order.id == null) return
    const list = cachedOrders(userId)
    const next = [order, ...list.filter((o) => o.id !== order.id)].sort((a, b) => b.id - a.id)
    saveOrders(userId, next)
    ordersLoaded = true
  }

  function gerarChave() {
    try {
      if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
        return crypto.randomUUID()
    } catch {
      // fall through
    }
    return `ped-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
  }

  function nomeProduto(produtoId, fallback) {
    if (fallback) return fallback
    const p = menu.find((item) => item.id === produtoId)
    return p ? p.nome : `Produto ${produtoId}`
  }

  function render() {
    updateHeader()
    updateOfflineUi()
    conteudo.replaceChildren()
    if (view === 'cardapio') renderCardapio()
    else if (view === 'carrinho') renderCarrinho()
    else if (view === 'conta') renderConta()
    else renderPedidos()
    if (focusAfterRender) {
      const selector = focusAfterRender
      focusAfterRender = null
      const target = conteudo.querySelector(selector)
      if (target && typeof target.focus === 'function') target.focus()
    }
  }

  function irPara(next) {
    view = next
    render()
    window.scrollTo({ top: 0, behavior: 'auto' })
  }

  /* ---------- Cardápio ---------- */

  function renderCardapio() {
    const cabecalho = el(
      'div',
      { class: 'cabecalho-secao' },
      el('h1', { text: 'Cardápio' }),
      el('button', {
        type: 'button',
        class: 'btn-link',
        text: 'Atualizar',
        onClick: () => loadMenu(true),
      }),
    )
    conteudo.append(cabecalho)

    if (menu.length === 0) {
      if (offline) {
        conteudo.append(
          el(
            'div',
            { class: 'vazio' },
            el('p', { text: 'Sem internet. O cardápio ainda não foi carregado neste aparelho.' }),
            el('button', {
              type: 'button',
              class: 'btn btn-primario',
              text: 'Tentar de novo',
              onClick: () => loadMenu(true),
            }),
          ),
        )
      } else if (!menuTried) {
        conteudo.append(el('p', { class: 'ajuda', text: 'Carregando cardápio…' }))
      } else {
        conteudo.append(
          el(
            'div',
            { class: 'vazio' },
            el('p', {
              role: menuError ? 'alert' : null,
              text: menuError || 'Nenhum produto disponível no momento.',
            }),
            el('button', {
              type: 'button',
              class: 'btn btn-primario',
              text: 'Tentar de novo',
              onClick: () => loadMenu(true),
            }),
          ),
        )
      }
      return
    }

    if (menuError) {
      conteudo.append(el('p', { class: 'erro', role: 'alert', text: menuError }))
    }

    const grupos = new Map()
    for (const produto of menu) {
      const categoria = produto.categoria || 'Outros'
      if (!grupos.has(categoria)) grupos.set(categoria, [])
      grupos.get(categoria).push(produto)
    }

    for (const [categoria, produtos] of grupos) {
      const secao = el('section', { class: 'categoria', 'aria-label': categoria })
      secao.append(el('h2', { text: categoria }))
      const lista = el('ul', { class: 'lista-produtos' })
      for (const produto of produtos) {
        const semEstoque = !(Number(produto.estoque) > 0)
        const nomeId = `produto-nome-${produto.id}`
        const item = el('li', { class: 'produto' })
        item.append(
          el('h3', { id: nomeId, text: produto.nome }),
          el('p', { class: 'preco', text: dinheiro(produto.precoCentavos) }),
        )
        if (semEstoque) {
          item.append(
            el('button', {
              type: 'button',
              class: 'btn',
              text: 'Esgotado',
              disabled: true,
              'aria-describedby': nomeId,
            }),
          )
        } else {
          item.append(
            el('button', {
              type: 'button',
              class: 'btn',
              text: 'Adicionar',
              'aria-describedby': nomeId,
              onClick: () => adicionarAoCarrinho(produto.id),
            }),
          )
        }
        lista.append(item)
      }
      secao.append(lista)
      conteudo.append(secao)
    }
  }

  function adicionarAoCarrinho(produtoId) {
    const produto = menu.find((item) => item.id === produtoId)
    if (!produto || !(Number(produto.estoque) > 0)) return
    const chave = keyOf(produtoId)
    const atual = cart[chave]
    if (atual) atual.quantidade = (Number(atual.quantidade) || 0) + 1
    else
      cart[chave] = {
        produtoId: produto.id,
        nome: produto.nome,
        precoCentavos: produto.precoCentavos,
        quantidade: 1,
      }
    saveCart()
    showAviso(`${produto.nome} adicionado ao carrinho.`)
  }

  /* ---------- Carrinho ---------- */

  function renderCarrinho() {
    conteudo.append(el('h1', { text: 'Carrinho' }))
    const linhas = Object.values(cart)
      .filter((line) => line && Number(line.quantidade) > 0)
      .sort((a, b) => a.produtoId - b.produtoId)

    if (linhas.length === 0) {
      conteudo.append(
        el(
          'div',
          { class: 'vazio' },
          el('p', { text: 'Seu carrinho está vazio.' }),
          el('button', {
            type: 'button',
            class: 'btn btn-primario',
            text: 'Ver cardápio',
            onClick: () => irPara('cardapio'),
          }),
        ),
      )
      return
    }

    const lista = el('ul', { class: 'carrinho-itens' })
    for (const line of linhas) {
      const nome = line.nome || nomeProduto(line.produtoId)
      const idKey = keyOf(line.produtoId)
      const nomeId = `carrinho-nome-${idKey}`
      const linha = el(
        'li',
        { class: 'item-carrinho' },
        el(
          'div',
          null,
          el('div', { class: 'nome-item', id: nomeId, text: nome }),
          el('div', {
            class: 'detalhe-item',
            text: `${dinheiro(line.precoCentavos)} cada · ${dinheiro(line.precoCentavos * line.quantidade)}`,
          }),
        ),
        el(
          'div',
          { class: 'controles-qtd' },
          el('button', {
            type: 'button',
            class: 'btn-qtd',
            text: '−',
            'aria-label': '−',
            'aria-describedby': nomeId,
            dataset: { produto: idKey, acao: 'menos' },
            onClick: () => alterarQuantidade(line.produtoId, -1),
          }),
          el('span', {
            class: 'qtd-valor',
            text: String(line.quantidade),
            'aria-label': `Quantidade de ${nome}: ${line.quantidade}`,
          }),
          el('button', {
            type: 'button',
            class: 'btn-qtd',
            text: '+',
            'aria-label': '+',
            'aria-describedby': nomeId,
            dataset: { produto: idKey, acao: 'mais' },
            onClick: () => alterarQuantidade(line.produtoId, 1),
          }),
        ),
      )
      lista.append(linha)
    }
    conteudo.append(lista)

    const campoObs = el(
      'div',
      { class: 'campo' },
      el('label', { for: 'observacao', text: 'Observação (opcional)' }),
      el('textarea', {
        id: 'observacao',
        name: 'observacao',
        maxlength: '300',
        placeholder: 'Ex.: sem cortar, embalagem para presente',
        value: observacao,
        onInput: (event) => {
          observacao = event.target.value
        },
      }),
    )
    conteudo.append(campoObs)

    const resumo = el(
      'div',
      { class: 'resumo' },
      el('p', { class: 'total', text: `Total: ${dinheiro(totalCarrinho())}` }),
      el('button', {
        type: 'button',
        class: 'btn btn-primario',
        text: 'Fazer pedido',
        onClick: iniciarPedido,
      }),
    )
    conteudo.append(resumo)
  }

  function alterarQuantidade(produtoId, delta) {
    const chave = keyOf(produtoId)
    const line = cart[chave]
    if (!line) return
    const nova = (Number(line.quantidade) || 0) + delta
    if (nova <= 0) delete cart[chave]
    else line.quantidade = nova
    saveCart()
    focusAfterRender = `[data-produto="${CSS.escape(chave)}"][data-acao="${delta > 0 ? 'mais' : 'menos'}"]`
    render()
  }

  function iniciarPedido() {
    if (totalCarrinho() <= 0 && Object.keys(cart).length === 0) return
    if (!auth) {
      authIntent = 'checkout'
      authMode = null
      authError = ''
      view = 'conta'
      render()
      return
    }
    criarPedidoPendente()
  }

  function criarPedidoPendente() {
    const linhas = Object.values(cart).filter((line) => line && Number(line.quantidade) > 0)
    if (linhas.length === 0) return
    const itens = linhas.map((line) => ({
      produtoId: line.produtoId,
      quantidade: Number(line.quantidade),
      nome: line.nome || nomeProduto(line.produtoId),
      precoCentavos: Number(line.precoCentavos) || 0,
    }))
    const pedidoPendente = {
      chave: gerarChave(),
      clienteId: auth.usuario.id,
      itens,
      observacao: observacao.trim() || undefined,
      totalCentavos: totalCarrinho(),
      criadoEm: new Date().toISOString(),
      estado: 'aguardando',
      erro: null,
      precisaLogin: false,
    }
    pending.push(pedidoPendente)
    if (!savePending()) {
      pending = pending.filter((item) => item.chave !== pedidoPendente.chave)
      showAviso('Não foi possível guardar o pedido neste aparelho.')
      return
    }
    cart = {}
    observacao = ''
    saveCart()
    irPara('pedidos')
    flushPending()
  }

  /* ---------- Conta ---------- */

  function abrirConta(mode, intent) {
    authIntent = intent || null
    authMode = mode || null
    authError = ''
    view = 'conta'
    render()
  }

  function renderConta() {
    conteudo.append(el('h1', { text: 'Conta' }))

    if (!authMode) {
      conteudo.append(
        el('p', {
          class: 'subtitulo',
          text: 'Entre ou crie sua conta para fazer o pedido.',
        }),
      )
      if (authError) conteudo.append(el('p', { class: 'erro', role: 'alert', text: authError }))
      const acoes = el('div', { class: 'acoes' })
      acoes.append(
        el('button', {
          type: 'button',
          class: 'btn btn-primario',
          text: 'Entrar',
          onClick: () => {
            authMode = 'login'
            authError = ''
            render()
            focusFirstField()
          },
        }),
        el('button', {
          type: 'button',
          class: 'btn btn-claro',
          text: 'Criar conta',
          onClick: () => {
            authMode = 'cadastro'
            authError = ''
            render()
            focusFirstField()
          },
        }),
        el('button', {
          type: 'button',
          class: 'btn-link',
          text: 'Voltar ao carrinho',
          onClick: () => irPara('carrinho'),
        }),
      )
      conteudo.append(acoes)
      return
    }

    const cadastro = authMode === 'cadastro'
    conteudo.append(
      el('p', {
        class: 'subtitulo',
        text: cadastro
          ? 'Crie sua conta para fazer o pedido.'
          : 'Entre na sua conta para fazer o pedido.',
      }),
    )
    if (authError) conteudo.append(el('p', { class: 'erro', role: 'alert', text: authError }))

    const form = el('form', { class: 'formulario', novalidate: true })
    if (cadastro) {
      const campoNome = el(
        'div',
        { class: 'campo' },
        el('label', { for: 'conta-nome', text: 'Nome' }),
        el('input', {
          id: 'conta-nome',
          name: 'nome',
          type: 'text',
          autocomplete: 'name',
          required: true,
          value: authDraft.nome,
          onInput: (event) => {
            authDraft.nome = event.target.value
          },
        }),
      )
      form.append(campoNome)
    }

    form.append(
      el(
        'div',
        { class: 'campo' },
        el('label', { for: 'conta-email', text: 'E-mail' }),
        el('input', {
          id: 'conta-email',
          name: 'email',
          type: 'email',
          autocomplete: 'email',
          inputmode: 'email',
          required: true,
          value: authDraft.email,
          onInput: (event) => {
            authDraft.email = event.target.value
          },
        }),
      ),
      el(
        'div',
        { class: 'campo' },
        el('label', { for: 'conta-senha', text: 'Senha' }),
        el('input', {
          id: 'conta-senha',
          name: 'senha',
          type: 'password',
          autocomplete: cadastro ? 'new-password' : 'current-password',
          required: true,
          value: authDraft.senha,
          onInput: (event) => {
            authDraft.senha = event.target.value
          },
        }),
      ),
    )

    const submitLabel = cadastro ? 'Criar conta' : 'Entrar'
    form.append(
      el(
        'div',
        { class: 'acoes' },
        el('button', {
          type: 'submit',
          class: 'btn btn-primario',
          text: authSubmitting ? 'Aguarde…' : submitLabel,
          disabled: authSubmitting,
          'aria-label': submitLabel,
        }),
        el('button', {
          type: 'button',
          class: 'btn-link',
          text: cadastro ? 'Já tenho conta: Entrar' : 'Ainda não tenho conta: Criar conta',
          disabled: authSubmitting,
          onClick: () => {
            authMode = cadastro ? 'login' : 'cadastro'
            authError = ''
            render()
            focusFirstField()
          },
        }),
      ),
    )

    form.addEventListener('submit', (event) => {
      event.preventDefault()
      if (authSubmitting) return
      enviarConta(cadastro ? 'cadastro' : 'login')
    })
    conteudo.append(form)

    conteudo.append(
      el('div', { class: 'acoes' }, [
        el('button', {
          type: 'button',
          class: 'btn-link',
          text: authIntent === 'checkout' ? 'Voltar ao carrinho' : 'Voltar ao cardápio',
          onClick: () => {
            if (authIntent === 'checkout') irPara('carrinho')
            else {
              authIntent = null
              irPara('cardapio')
            }
          },
        }),
      ]),
    )
  }

  function focusFirstField() {
    const first = conteudo.querySelector('form input')
    if (first) first.focus()
  }

  async function enviarConta(mode) {
    authSubmitting = true
    authError = ''
    render()
    const cadastro = mode === 'cadastro'
    const payload = cadastro
      ? {
          nome: authDraft.nome.trim(),
          email: authDraft.email.trim(),
          senha: authDraft.senha,
        }
      : {
          email: authDraft.email.trim(),
          senha: authDraft.senha,
        }
    try {
      const response = await fetch(cadastro ? '/api/cadastro' : '/api/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await response.json().catch(() => ({}))
      setOffline(false)
      if (!response.ok) {
        authSubmitting = false
        authError = data.erro || 'Não foi possível continuar. Tente de novo.'
        render()
        return
      }
      auth = { token: data.token, usuario: data.usuario }
      saveAuth()
      authSubmitting = false
      authDraft = { nome: '', email: '', senha: '' }
      authError = ''
      authMode = null
      ordersLoaded = Boolean(ordersCache[auth.usuario.id])
      for (const p of pending) {
        if (p.clienteId === auth.usuario.id && p.precisaLogin) {
          p.estado = 'aguardando'
          p.precisaLogin = false
          p.erro = null
        }
      }
      savePending()
      const intent = authIntent
      authIntent = null
      if (intent === 'checkout' && Object.values(cart).some((line) => Number(line.quantidade) > 0)) {
        criarPedidoPendente()
        return
      }
      view = 'pedidos'
      ordersError = ''
      flushPending()
      refreshOrders()
      render()
    } catch {
      authSubmitting = false
      setOffline(true)
      authError = 'Sem internet. Confira a conexão e tente de novo.'
      render()
    }
  }

  /* ---------- Pedidos ---------- */

  function abrirPedidos() {
    ordersError = ''
    view = 'pedidos'
    if (auth) {
      refreshOrders()
      flushPending()
    }
    render()
  }

  async function refreshOrders(silent = false) {
    if (!auth || ordersFetching) return
    if (!navigator.onLine) {
      setOffline(true)
      return
    }
    const userId = auth.usuario.id
    const token = auth.token
    const startedAt = Date.now()
    ordersFetching = true
    ordersError = ''
    try {
      const response = await fetch('/api/pedidos', {
        headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
      })
      const data = await response.json().catch(() => null)
      if (response.status === 401) {
        ordersFetching = false
        setOffline(false)
        auth = null
        saveAuth()
        authError = (data && data.erro) || 'Sua sessão expirou. Entre de novo.'
        if (view === 'pedidos') render()
        return
      }
      if (!response.ok || !Array.isArray(data)) {
        ordersFetching = false
        setOffline(false)
        ordersError = (data && data.erro) || 'Não foi possível carregar seus pedidos.'
        if (view === 'pedidos') render()
        return
      }
      setOffline(false)
      const current = cachedOrders(userId)
      const previous = JSON.stringify(current)
      let next
      if (lastOrderSuccessAt > startedAt) {
        // A GET started before a just-created order can come back without it;
        // keep that order visible and the next refresh will confirm it.
        const byId = new Map(current.map((order) => [String(order.id), order]))
        for (const order of data) byId.set(String(order.id), order)
        next = [...byId.values()].sort((a, b) => Number(b.id) - Number(a.id))
      } else {
        next = [...data].sort((a, b) => Number(b.id) - Number(a.id))
      }
      saveOrders(userId, next)
      ordersLoaded = true
      ordersFetching = false
      if (view === 'pedidos' && (!silent || previous !== JSON.stringify(next))) render()
    } catch {
      ordersFetching = false
      setOffline(true)
      if (view === 'pedidos' && !silent) render()
    }
  }

  async function flushPending() {
    if (flushing) {
      flushAgain = true
      return
    }
    if (!auth || !navigator.onLine) return
    flushing = true
    flushAgain = false
    const userId = auth.usuario.id
    const token = auth.token
    try {
      while (auth && auth.usuario.id === userId) {
        const p = pending.find((item) => item.clienteId === userId && item.estado === 'aguardando')
        if (!p) break
        p.estado = 'enviando'
        savePending()
        if (view === 'pedidos') render()
        try {
          const response = await fetch('/api/pedidos', {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              authorization: `Bearer ${token}`,
              accept: 'application/json',
            },
            body: JSON.stringify({
              itens: (p.itens || []).map((item) => ({
                produtoId: item.produtoId,
                quantidade: item.quantidade,
              })),
              ...(p.observacao ? { observacao: p.observacao } : {}),
              chave: p.chave,
            }),
          })
          const data = await response.json().catch(() => null)
          if (response.status === 200 || response.status === 201) {
            setOffline(false)
            pending = pending.filter((item) => item.chave !== p.chave)
            savePending()
            lastOrderSuccessAt = Date.now()
            if (data && data.id != null) upsertOrder(userId, data)
            if (view === 'pedidos') render()
          } else if (response.status === 401) {
            setOffline(false)
            p.estado = 'erro'
            p.precisaLogin = true
            p.erro = (data && data.erro) || 'Entre de novo para enviar o pedido.'
            savePending()
            auth = null
            saveAuth()
            authError = (data && data.erro) || 'Sua sessão expirou. Entre de novo.'
            if (view === 'pedidos' || view === 'conta') render()
            break
          } else if (response.status >= 500) {
            setOffline(false)
            p.estado = 'aguardando'
            p.erro = null
            savePending()
            if (view === 'pedidos') render()
            break
          } else {
            setOffline(false)
            p.estado = 'erro'
            p.precisaLogin = false
            p.erro = (data && data.erro) || 'Não foi possível fazer o pedido.'
            savePending()
            if (view === 'pedidos') render()
          }
        } catch {
          p.estado = 'aguardando'
          p.erro = null
          savePending()
          setOffline(true)
          if (view === 'pedidos') render()
          break
        }
      }
    } finally {
      flushing = false
      if (flushAgain && auth && navigator.onLine) {
        flushAgain = false
        setTimeout(flushPending, 100)
      }
    }
  }

  function restaurarPedidoNoCarrinho(pedido) {
    for (const item of pedido.itens || []) {
      const chave = keyOf(item.produtoId)
      const atual = cart[chave]
      if (atual) atual.quantidade += Number(item.quantidade) || 0
      else
        cart[chave] = {
          produtoId: item.produtoId,
          nome: item.nome || nomeProduto(item.produtoId),
          precoCentavos: Number(item.precoCentavos) || 0,
          quantidade: Number(item.quantidade) || 0,
        }
    }
    pending = pending.filter((item) => item.chave !== pedido.chave)
    savePending()
    saveCart()
    irPara('carrinho')
    showAviso('Os itens voltaram para o carrinho.')
  }

  function descartarPedido(pedido) {
    pending = pending.filter((item) => item.chave !== pedido.chave)
    savePending()
    render()
  }

  function renderPedidos() {
    const cabecalho = el('div', { class: 'cabecalho-secao' }, el('h1', { text: 'Meus pedidos' }))
    conteudo.append(cabecalho)

    if (!auth) {
      if (authError) conteudo.append(el('p', { class: 'erro', role: 'alert', text: authError }))
      conteudo.append(
        el('p', {
          class: 'subtitulo',
          text: 'Entre na sua conta para ver seus pedidos.',
        }),
      )
      const acoes = el('div', { class: 'acoes' })
      acoes.append(
        el('button', {
          type: 'button',
          class: 'btn btn-primario',
          text: 'Entrar',
          onClick: () => abrirConta('login', 'orders'),
        }),
        el('button', {
          type: 'button',
          class: 'btn btn-claro',
          text: 'Criar conta',
          onClick: () => abrirConta('cadastro', 'orders'),
        }),
      )
      conteudo.append(acoes)
      return
    }

    const userId = auth.usuario.id
    const topoAcoes = el('div', { class: 'acoes' })
    topoAcoes.append(
      el('button', {
        type: 'button',
        class: 'btn btn-claro',
        text: 'Atualizar',
        disabled: ordersFetching,
        onClick: () => {
          refreshOrders()
          flushPending()
        },
      }),
      el('button', {
        type: 'button',
        class: 'btn-link',
        text: 'Sair',
        onClick: () => {
          auth = null
          authError = ''
          saveAuth()
          render()
        },
      }),
    )
    conteudo.append(
      el('p', { class: 'ajuda', text: `Olá, ${auth.usuario.nome}. Acompanhe seus pedidos aqui.` }),
      topoAcoes,
    )

    if (authError) conteudo.append(el('p', { class: 'erro', role: 'alert', text: authError }))
    if (ordersError) conteudo.append(el('p', { class: 'erro', role: 'alert', text: ordersError }))

    const lista = el('div', { class: 'pedidos-lista' })

    const meusPendentes = pending.filter((item) => item.clienteId === userId)
    for (const p of meusPendentes) {
      const erro = p.estado === 'erro'
      const enviando = p.estado === 'enviando'
      const cartao = el('article', { class: 'pedido pedido-pendente' })
      cartao.append(
        el(
          'div',
          { class: 'pedido-topo' },
          el('h2', {
            text: erro ? 'Pedido não enviado' : 'Pedido aguardando envio',
          }),
          el('span', {
            class: 'situacao situacao-pendente',
            text: enviando ? 'Enviando' : erro ? 'Não enviado' : 'Aguardando',
          }),
        ),
        el('p', { class: 'pedido-total', text: `Total: ${dinheiro(p.totalCentavos)}` }),
      )
      const itensLista = el('ul', { class: 'pedido-itens' })
      for (const item of p.itens || []) {
        itensLista.append(
          el('li', {
            text: `${item.quantidade}x ${item.nome || nomeProduto(item.produtoId)}`,
          }),
        )
      }
      cartao.append(itensLista)
      if (erro && p.erro) cartao.append(el('p', { class: 'erro', role: 'alert', text: p.erro }))
      if (!erro && !enviando) {
        cartao.append(
          el('p', {
            class: 'pedido-meta',
            text: 'Vai ser enviado assim que a internet voltar. Não feche o pedido: ele já está guardado neste aparelho.',
          }),
        )
      }
      if (erro && p.precisaLogin) {
        cartao.append(
          el(
            'div',
            { class: 'acoes' },
            el('button', {
              type: 'button',
              class: 'btn btn-primario',
              text: 'Entrar para enviar',
              onClick: () => abrirConta('login', 'orders'),
            }),
          ),
        )
      } else if (erro) {
        cartao.append(
          el(
            'div',
            { class: 'acoes' },
            el('button', {
              type: 'button',
              class: 'btn btn-claro',
              text: 'Voltar ao carrinho',
              onClick: () => restaurarPedidoNoCarrinho(p),
            }),
            el('button', {
              type: 'button',
              class: 'btn btn-perigo',
              text: 'Descartar',
              onClick: () => descartarPedido(p),
            }),
          ),
        )
      }
      lista.append(cartao)
    }

    const pedidos = cachedOrders(userId)
    for (const pedido of pedidos) {
      const situacao = String(pedido.situacao || 'recebido')
      const cartao = el('article', { class: 'pedido' })
      cartao.append(
        el(
          'div',
          { class: 'pedido-topo' },
          el('h3', { text: `Pedido ${pedido.id}` }),
          el('span', {
            class: `situacao situacao-${situacao}`,
            text: SITUACOES[situacao] || situacao,
          }),
        ),
        el('p', { class: 'pedido-total', text: `Total: ${dinheiro(pedido.totalCentavos)}` }),
      )
      const itensLista = el('ul', { class: 'pedido-itens' })
      for (const item of pedido.itens || []) {
        itensLista.append(
          el('li', {
            text: `${item.quantidade}x ${item.nome} — ${dinheiro(item.precoCentavos)}`,
          }),
        )
      }
      cartao.append(itensLista)
      if (pedido.observacao) {
        cartao.append(el('p', { class: 'pedido-meta', text: `Observação: ${pedido.observacao}` }))
      }
      if (pedido.criadoEm) {
        const data = new Date(pedido.criadoEm)
        if (!Number.isNaN(data.getTime())) {
          cartao.append(
            el('p', {
              class: 'pedido-meta',
              text: data.toLocaleString('pt-BR', {
                day: '2-digit',
                month: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
              }),
            }),
          )
        }
      }
      lista.append(cartao)
    }

    if (meusPendentes.length === 0 && pedidos.length === 0) {
      if (!ordersLoaded && ordersFetching) {
        lista.append(el('p', { class: 'ajuda', text: 'Carregando pedidos…' }))
      } else {
        lista.append(
          el(
            'div',
            { class: 'vazio' },
            el('p', { text: 'Você ainda não fez pedidos.' }),
            el('button', {
              type: 'button',
              class: 'btn btn-primario',
              text: 'Ver cardápio',
              onClick: () => irPara('cardapio'),
            }),
          ),
        )
      }
    }

    conteudo.append(lista)
    // Keep the loading line from disappearing while the first request is in flight.
    if (ordersFetching && pedidos.length === 0 && meusPendentes.length === 0) {
      if (!lista.querySelector('.ajuda')) {
        lista.append(el('p', { class: 'ajuda', text: 'Carregando pedidos…' }))
      }
    }
  }

  /* ---------- Data loading ---------- */

  async function loadMenu(userAction = false) {
    if (menuLoading) return
    menuLoading = true
    if (userAction) menuError = ''
    try {
      const response = await fetch('/api/produtos', { headers: { accept: 'application/json' } })
      const data = await response.json().catch(() => null)
      if (!response.ok || !Array.isArray(data)) {
        setOffline(false)
        menuError = (data && data.erro) || 'Não foi possível carregar o cardápio.'
        menuTried = true
        if (view === 'cardapio') render()
        return
      }
      setOffline(false)
      menuError = ''
      menuTried = true
      menu = data
      save(K.menu, menu)
      let cartChanged = false
      for (const line of Object.values(cart)) {
        const produto = menu.find((item) => item.id === line.produtoId)
        if (
          produto &&
          (produto.nome !== line.nome || produto.precoCentavos !== line.precoCentavos)
        ) {
          line.nome = produto.nome
          line.precoCentavos = produto.precoCentavos
          cartChanged = true
        }
      }
      if (cartChanged) saveCart()
      if (view === 'cardapio' || view === 'carrinho') render()
    } catch {
      menuTried = true
      setOffline(true)
      if (view === 'cardapio' && menu.length === 0) render()
    } finally {
      menuLoading = false
    }
  }

  /* ---------- Events and startup ---------- */

  function init() {
    updateHeader()
    updateOfflineUi()
    render()

    linkMarca.addEventListener('click', (event) => {
      event.preventDefault()
      irPara('cardapio')
    })
    btnCarrinho.addEventListener('click', () => irPara('carrinho'))
    btnPedidos.addEventListener('click', abrirPedidos)

    window.addEventListener('offline', () => {
      setOffline(true)
    })
    window.addEventListener('online', () => {
      setOffline(false)
      loadMenu()
      if (auth) {
        flushPending()
        refreshOrders(true)
      }
    })
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && navigator.onLine) {
        loadMenu()
        if (auth) {
          flushPending()
          if (view === 'pedidos') refreshOrders(true)
        }
      }
    })

    setInterval(() => {
      if (document.hidden || !auth || !navigator.onLine) return
      if (pending.some((p) => p.clienteId === auth.usuario.id && p.estado === 'aguardando'))
        flushPending()
    }, 2000)

    setInterval(() => {
      if (document.hidden || !auth || view !== 'pedidos' || !navigator.onLine) return
      refreshOrders(true)
    }, 3000)

    loadMenu()
    if (auth) flushPending()

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
        // The app still works online without the service worker.
      })
    }
  }

  init()
})()
