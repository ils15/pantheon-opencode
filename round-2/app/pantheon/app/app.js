const CHAVES = {
  produtos: 'mareja.produtos.v1',
  carrinho: 'mareja.carrinho.v1',
  sessao: 'mareja.sessao.v1',
  outbox: 'mareja.outbox.v1',
  pedidos: (id) => `mareja.pedidos.v1.${id}`,
}

const ROTULOS = {
  recebido: 'Recebido',
  preparando: 'Preparando',
  pronto: 'Pronto',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
}

const $ = (id) => document.getElementById(id)

const formatadorMoeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })

function dinheiro(centavos) {
  return formatadorMoeda.format(Number(centavos || 0) / 100).replace(/\u00a0/g, ' ')
}

const state = {
  produtos: [],
  carregouProdutos: false,
  carrinho: {},
  observacao: '',
  sessao: null,
  pedidos: [],
  outbox: [],
  offline: false,
  tela: 'cardapio',
  destinoConta: null,
  checkoutPendente: false,
  mensagemConta: '',
  erroConta: '',
  erroCarrinho: null,
}

/* ---------- utilidades de armazenamento ---------- */

function lerJSON(chave, padrao) {
  try {
    const bruto = localStorage.getItem(chave)
    return bruto ? JSON.parse(bruto) : padrao
  } catch {
    return padrao
  }
}

function gravarJSON(chave, valor) {
  try {
    localStorage.setItem(chave, JSON.stringify(valor))
  } catch {
    /* sem armazenamento disponível: segue em memória */
  }
}

function removerChave(chave) {
  try {
    localStorage.removeItem(chave)
  } catch {
    /* ignora */
  }
}

/* ---------- DOM seguro ---------- */

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag)
  for (const [chave, valor] of Object.entries(props)) {
    if (valor == null || valor === false) continue
    if (chave === 'class') node.className = valor
    else if (chave === 'text') node.textContent = valor
    else if (chave === 'disabled') node.disabled = Boolean(valor)
    else if (chave === 'value') node.value = valor
    else if (chave.startsWith('on') && typeof valor === 'function')
      node.addEventListener(chave.slice(2), valor)
    else if (valor === true) node.setAttribute(chave, '')
    else node.setAttribute(chave, String(valor))
  }
  for (const filho of children.flat(Infinity)) {
    if (filho == null || filho === false) continue
    node.append(filho instanceof Node ? filho : document.createTextNode(String(filho)))
  }
  return node
}

let toastTimer = null
function mostrarToast(mensagem) {
  const toast = $('toast')
  toast.textContent = mensagem
  toast.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    toast.hidden = true
    toast.textContent = ''
  }, 4200)
}

/* ---------- persistência dos dados ---------- */

function carregarProdutosCache() {
  const salvo = lerJSON(CHAVES.produtos, [])
  if (!Array.isArray(salvo)) return
  state.produtos = salvo.filter(
    (p) =>
      p &&
      Number.isSafeInteger(p.id) &&
      typeof p.nome === 'string' &&
      Number.isSafeInteger(p.precoCentavos) &&
      Number.isSafeInteger(p.estoque),
  )
  state.carregouProdutos = state.produtos.length > 0
}

function carregarCarrinho() {
  const salvo = lerJSON(CHAVES.carrinho, null)
  const itens = {}
  if (salvo && typeof salvo === 'object') {
    const fonte = salvo.itens && typeof salvo.itens === 'object' ? salvo.itens : {}
    for (const [idTexto, item] of Object.entries(fonte)) {
      const id = Number(idTexto)
      const quantidade = Number(item?.quantidade)
      if (!Number.isSafeInteger(id) || id <= 0) continue
      if (!Number.isSafeInteger(quantidade) || quantidade <= 0) continue
      itens[id] = {
        quantidade,
        nome: typeof item.nome === 'string' ? item.nome : 'Produto',
        precoCentavos: Number.isSafeInteger(item.precoCentavos) ? item.precoCentavos : 0,
      }
    }
    state.observacao = typeof salvo.observacao === 'string' ? salvo.observacao : ''
  }
  state.carrinho = itens
}

function salvarCarrinho() {
  gravarJSON(CHAVES.carrinho, { itens: state.carrinho, observacao: state.observacao })
}

function carregarOutbox() {
  const salvo = lerJSON(CHAVES.outbox, [])
  if (!Array.isArray(salvo)) return []
  const entradas = []
  for (const e of salvo) {
    if (!e || typeof e.chave !== 'string' || !Number.isSafeInteger(e.usuarioId)) continue
    if (!Array.isArray(e.itens) || e.itens.length === 0) continue
    const itens = e.itens
      .filter(
        (i) =>
          i && Number.isSafeInteger(i.produtoId) && Number.isSafeInteger(i.quantidade) && i.quantidade > 0,
      )
      .map((i) => ({ produtoId: i.produtoId, quantidade: i.quantidade }))
    if (itens.length === 0) continue
    const itensComNome = Array.isArray(e.itensComNome)
      ? e.itensComNome
          .filter(
            (i) =>
              i &&
              Number.isSafeInteger(i.produtoId) &&
              typeof i.nome === 'string' &&
              Number.isSafeInteger(i.quantidade) &&
              i.quantidade > 0,
          )
          .map((i) => ({
            produtoId: i.produtoId,
            nome: i.nome,
            precoCentavos: Number.isSafeInteger(i.precoCentavos) ? i.precoCentavos : 0,
            quantidade: i.quantidade,
          }))
      : []
    entradas.push({
      chave: e.chave,
      usuarioId: e.usuarioId,
      criadoEm: typeof e.criadoEm === 'string' ? e.criadoEm : new Date().toISOString(),
      itens,
      itensComNome,
      totalCentavos: Number.isSafeInteger(e.totalCentavos) ? e.totalCentavos : 0,
      observacao: typeof e.observacao === 'string' ? e.observacao : '',
    })
  }
  return entradas
}

function salvarOutbox() {
  gravarJSON(CHAVES.outbox, state.outbox)
}

function carregarSessao() {
  const salvo = lerJSON(CHAVES.sessao, null)
  if (
    salvo &&
    typeof salvo.token === 'string' &&
    salvo.token &&
    salvo.usuario &&
    Number.isSafeInteger(salvo.usuario.id)
  ) {
    state.sessao = { token: salvo.token, usuario: salvo.usuario }
    state.pedidos = carregarCachePedidos(salvo.usuario.id)
  }
}

function carregarCachePedidos(usuarioId) {
  const salvo = lerJSON(CHAVES.pedidos(usuarioId), [])
  return Array.isArray(salvo) ? salvo : []
}

function salvarCachePedidos(usuarioId, lista) {
  gravarJSON(CHAVES.pedidos(usuarioId), lista)
}

/* ---------- carrinho ---------- */

function acharProduto(id) {
  return state.produtos.find((p) => p.id === id)
}

function quantidadeCarrinho() {
  return Object.values(state.carrinho).reduce((soma, item) => soma + (item?.quantidade || 0), 0)
}

function totalCarrinho() {
  let total = 0
  for (const [idTexto, item] of Object.entries(state.carrinho)) {
    const produto = acharProduto(Number(idTexto))
    const preco = produto ? produto.precoCentavos : item.precoCentavos
    total += preco * item.quantidade
  }
  return total
}

function adicionarAoCarrinho(produto) {
  if (produto.estoque <= 0) return
  const atual = state.carrinho[produto.id]
  const quantidade = atual?.quantidade || 0
  if (quantidade >= produto.estoque) {
    mostrarToast(`Só temos ${produto.estoque} de ${produto.nome}.`)
    return
  }
  state.carrinho[produto.id] = {
    quantidade: quantidade + 1,
    nome: produto.nome,
    precoCentavos: produto.precoCentavos,
  }
  state.erroCarrinho = null
  salvarCarrinho()
  atualizarInterface()
  mostrarToast(`${produto.nome} adicionado ao carrinho.`)
}

function mudarQuantidade(id, delta) {
  const item = state.carrinho[id]
  if (!item) return
  const produto = acharProduto(id)
  const nova = item.quantidade + delta
  if (nova <= 0) {
    delete state.carrinho[id]
  } else {
    if (produto && nova > produto.estoque) {
      mostrarToast(`Só temos ${produto.estoque} de ${produto.nome}.`)
      return
    }
    item.quantidade = nova
    if (produto) {
      item.nome = produto.nome
      item.precoCentavos = produto.precoCentavos
    }
  }
  state.erroCarrinho = null
  salvarCarrinho()
  atualizarInterface()
}

/* ---------- telas ---------- */

function renderProdutos() {
  const lista = $('lista-produtos')
  const ativo = document.activeElement
  const focoProduto = ativo?.getAttribute?.('data-produto')
  const focoAcao = ativo?.getAttribute?.('data-acao')
  lista.replaceChildren()

  const aviso = $('aviso-cardapio')
  if (state.produtos.length === 0) {
    if (state.offline) {
      aviso.textContent = 'O cardápio aparece aqui quando você se conectar.'
    } else if (!state.carregouProdutos) {
      aviso.textContent = 'Carregando cardápio…'
    } else {
      aviso.textContent = 'Nenhum produto disponível agora.'
    }
    aviso.hidden = false
    return
  }
  aviso.hidden = true
  aviso.textContent = ''

  const grupos = new Map()
  for (const produto of state.produtos) {
    const categoria = produto.categoria || 'Outros'
    if (!grupos.has(categoria)) grupos.set(categoria, [])
    grupos.get(categoria).push(produto)
  }

  let indice = 0
  for (const [categoria, produtos] of grupos) {
    indice += 1
    const tituloId = `categoria-${indice}`
    const secao = el(
      'section',
      { class: 'categoria', 'aria-labelledby': tituloId },
      el('h2', { id: tituloId, text: categoria }),
    )
    const grade = el('div', { class: 'lista-produtos' })
    for (const produto of produtos) {
      const nomeId = `produto-nome-${produto.id}`
      const esgotado = produto.estoque <= 0
      const botao = esgotado
        ? el('button', { class: 'botao-esgotado', type: 'button', disabled: true, text: 'Esgotado' })
        : el('button', {
            class: 'botao-adicionar',
            type: 'button',
            text: 'Adicionar',
            'data-produto': String(produto.id),
            'data-acao': 'adicionar',
            onclick: () => adicionarAoCarrinho(produto),
          })
      grade.append(
        el(
          'article',
          { class: 'produto', 'aria-labelledby': nomeId },
          el('h3', { id: nomeId, text: produto.nome }),
          el('p', { class: 'preco', text: dinheiro(produto.precoCentavos) }),
          botao,
        ),
      )
    }
    secao.append(grade)
    lista.append(secao)
  }

  if (focoProduto && focoAcao) {
    const alvo = lista.querySelector(
      `[data-produto="${focoProduto}"][data-acao="${focoAcao}"]`,
    )
    if (alvo && !alvo.disabled) alvo.focus()
  }
}

function renderCarrinho() {
  const lista = $('lista-carrinho')
  const ativo = document.activeElement
  const focoProduto = ativo?.getAttribute?.('data-produto')
  const focoAcao = ativo?.getAttribute?.('data-acao')
  lista.replaceChildren()

  const entradas = Object.entries(state.carrinho).filter(([, item]) => item && item.quantidade > 0)
  const vazio = entradas.length === 0

  $('carrinho-vazio').hidden = !vazio
  $('resumo-carrinho').hidden = vazio
  $('btn-fazer-pedido').disabled = vazio
  $('total-carrinho').textContent = dinheiro(totalCarrinho())

  const campoObservacao = $('campo-observacao')
  if (document.activeElement !== campoObservacao) campoObservacao.value = state.observacao

  const erro = $('erro-carrinho')
  if (state.erroCarrinho) {
    erro.textContent = state.erroCarrinho
    erro.hidden = false
  } else {
    erro.textContent = ''
    erro.hidden = true
  }

  for (const [idTexto, item] of entradas) {
    const id = Number(idTexto)
    const produto = acharProduto(id)
    const nome = produto?.nome || item.nome || 'Produto'
    const preco = produto?.precoCentavos ?? item.precoCentavos
    const nomeId = `item-nome-${id}`
    lista.append(
      el(
        'article',
        { class: 'item-carrinho', 'aria-labelledby': nomeId },
        el(
          'div',
          { class: 'dados' },
          el('span', { class: 'nome-item', id: nomeId, text: nome }),
          el('span', { class: 'preco-item', text: `${dinheiro(preco)} cada` }),
        ),
        el(
          'div',
          { class: 'quantidade' },
          el('button', {
            type: 'button',
            text: '−',
            'aria-describedby': nomeId,
            'data-produto': String(id),
            'data-acao': 'menos',
            onclick: () => mudarQuantidade(id, -1),
          }),
          el('span', { class: 'qtd', text: String(item.quantidade), 'aria-live': 'polite' }),
          el('button', {
            type: 'button',
            text: '+',
            'aria-describedby': nomeId,
            'data-produto': String(id),
            'data-acao': 'mais',
            onclick: () => mudarQuantidade(id, 1),
          }),
        ),
      ),
    )
  }

  if (focoProduto && focoAcao) {
    const alvo = lista.querySelector(
      `[data-produto="${focoProduto}"][data-acao="${focoAcao}"]`,
    )
    if (alvo && !alvo.disabled) alvo.focus()
  }
}

function renderConta() {
  $('mensagem-conta').textContent =
    state.mensagemConta || 'Entre ou crie sua conta para fazer o pedido.'
  const erro = $('erro-conta')
  if (state.erroConta) {
    erro.textContent = state.erroConta
    erro.hidden = false
  } else {
    erro.textContent = ''
    erro.hidden = true
  }
}

function cartaoPendente(entrada) {
  const itens = entrada.itensComNome.length
    ? entrada.itensComNome
    : entrada.itens.map((i) => {
        const produto = acharProduto(i.produtoId)
        return {
          nome: produto?.nome || `Produto ${i.produtoId}`,
          precoCentavos: produto?.precoCentavos ?? 0,
          quantidade: i.quantidade,
        }
      })
  const listaItens = el('ul', { class: 'itens-pedido' })
  for (const item of itens) {
    listaItens.append(
      el('li', { text: `${item.quantidade}× ${item.nome} — ${dinheiro(item.precoCentavos * item.quantidade)}` }),
    )
  }
  const situacao = state.offline ? 'Aguardando internet' : 'Enviando…'
  return el(
    'article',
    { class: 'pedido pedido-pendente' },
    el(
      'div',
      { class: 'pedido-topo' },
      el('h2', { text: 'Pedido pendente' }),
      el('span', { class: 'situacao situacao-pendente', text: situacao }),
    ),
    el('p', { class: 'total-pedido', text: `Total: ${dinheiro(entrada.totalCentavos)}` }),
    listaItens,
    entrada.observacao
      ? el('p', { class: 'obs-pedido', text: `Observação: ${entrada.observacao}` })
      : null,
  )
}

function cartaoPedido(pedido) {
  const rotulo = ROTULOS[pedido.situacao] || pedido.situacao
  const listaItens = el('ul', { class: 'itens-pedido' })
  for (const item of pedido.itens || []) {
    listaItens.append(
      el('li', {
        text: `${item.quantidade}× ${item.nome} — ${dinheiro(item.precoCentavos * item.quantidade)}`,
      }),
    )
  }
  return el(
    'article',
    { class: 'pedido' },
    el(
      'div',
      { class: 'pedido-topo' },
      el('h2', { text: `Pedido ${pedido.id}` }),
      el('span', { class: `situacao situacao-${pedido.situacao}`, text: rotulo }),
    ),
    el('p', { class: 'total-pedido', text: `Total: ${dinheiro(pedido.totalCentavos)}` }),
    listaItens,
    pedido.observacao
      ? el('p', { class: 'obs-pedido', text: `Observação: ${pedido.observacao}` })
      : null,
  )
}

function renderPedidos() {
  const lista = $('lista-pedidos')
  lista.replaceChildren()
  const nomeEl = $('usuario-nome')
  const sair = $('btn-sair')
  const aviso = $('aviso-pedidos')

  if (!state.sessao) {
    nomeEl.textContent = ''
    sair.hidden = true
    aviso.textContent = 'Entre para ver seus pedidos.'
    aviso.hidden = false
    return
  }

  nomeEl.textContent = `Olá, ${state.sessao.usuario.nome}`
  sair.hidden = false

  const pendentes = state.outbox.filter((e) => e.usuarioId === state.sessao.usuario.id)
  for (const entrada of pendentes) lista.append(cartaoPendente(entrada))

  const pedidos = [...state.pedidos].sort((a, b) => b.id - a.id)
  for (const pedido of pedidos) lista.append(cartaoPedido(pedido))

  if (pendentes.length === 0 && pedidos.length === 0) {
    aviso.textContent = state.offline
      ? 'Sem internet. Seus pedidos aparecem aqui quando você se conectar.'
      : 'Você ainda não fez pedidos.'
    aviso.hidden = false
  } else if (state.offline && pedidos.length === 0) {
    aviso.textContent = 'Sem internet. Seus pedidos aparecem aqui quando você se conectar.'
    aviso.hidden = false
  } else {
    aviso.textContent = ''
    aviso.hidden = true
  }
}

function atualizarInterface() {
  $('offline-banner').hidden = !state.offline
  const quantidade = quantidadeCarrinho()
  const contagem = $('carrinho-contagem')
  contagem.textContent = String(quantidade)
  contagem.hidden = quantidade === 0

  if (state.tela === 'cardapio') renderProdutos()
  else if (state.tela === 'carrinho') renderCarrinho()
  else if (state.tela === 'conta') renderConta()
  else if (state.tela === 'pedidos') renderPedidos()
}

function navegar(tela) {
  state.tela = tela
  for (const secao of document.querySelectorAll('#conteudo > section')) {
    secao.hidden = secao.id !== `tela-${tela}`
  }
  atualizarInterface()
  window.scrollTo({ top: 0 })
}

function abrirConta({ destino = 'carrinho', checkout = false, mensagem = '' } = {}) {
  state.destinoConta = destino
  state.checkoutPendente = checkout
  state.mensagemConta = mensagem || 'Entre ou crie sua conta para fazer o pedido.'
  state.erroConta = ''
  navegar('conta')
}

/* ---------- rede ---------- */

function marcarOffline(valor) {
  state.offline = Boolean(valor)
  $('offline-banner').hidden = !state.offline
}

async function buscarProdutos() {
  try {
    const resposta = await fetch('/api/produtos', { cache: 'no-store' })
    if (!resposta.ok) throw new Error('falha')
    const lista = await resposta.json()
    if (!Array.isArray(lista)) throw new Error('formato')
    state.produtos = lista.filter(
      (p) =>
        p &&
        Number.isSafeInteger(p.id) &&
        typeof p.nome === 'string' &&
        Number.isSafeInteger(p.precoCentavos) &&
        Number.isSafeInteger(p.estoque),
    )
    state.carregouProdutos = true
    gravarJSON(CHAVES.produtos, state.produtos)
    marcarOffline(false)
  } catch {
    marcarOffline(true)
  }
  atualizarInterface()
}

function aplicarSessao(dados) {
  state.sessao = { token: dados.token, usuario: dados.usuario }
  gravarJSON(CHAVES.sessao, state.sessao)
  state.pedidos = carregarCachePedidos(dados.usuario.id)
}

function encerrarSessaoLocal() {
  state.sessao = null
  state.pedidos = []
  removerChave(CHAVES.sessao)
}

function guardarPedidoLocal(pedido, usuarioId) {
  if (!state.sessao || state.sessao.usuario.id !== usuarioId) {
    const cache = carregarCachePedidos(usuarioId)
    if (!cache.some((p) => p.id === pedido.id)) {
      cache.push(pedido)
      salvarCachePedidos(usuarioId, cache)
    }
    return
  }
  const mapa = new Map(state.pedidos.map((p) => [p.id, p]))
  mapa.set(pedido.id, pedido)
  state.pedidos = [...mapa.values()].sort((a, b) => b.id - a.id)
  salvarCachePedidos(usuarioId, state.pedidos)
}

function removerDaOutbox(chave) {
  state.outbox = state.outbox.filter((e) => e.chave !== chave)
  salvarOutbox()
}

function devolverAoCarrinho(entrada) {
  const itens = entrada.itensComNome.length
    ? entrada.itensComNome
    : entrada.itens.map((i) => {
        const produto = acharProduto(i.produtoId)
        return {
          produtoId: i.produtoId,
          nome: produto?.nome || `Produto ${i.produtoId}`,
          precoCentavos: produto?.precoCentavos ?? 0,
          quantidade: i.quantidade,
        }
      })
  for (const item of itens) {
    const atual = state.carrinho[item.produtoId]
    state.carrinho[item.produtoId] = {
      quantidade: (atual?.quantidade || 0) + item.quantidade,
      nome: item.nome,
      precoCentavos: item.precoCentavos,
    }
  }
  if (!state.observacao && entrada.observacao) state.observacao = entrada.observacao
  salvarCarrinho()
}

function gerarChave() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `ped-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}

let processandoOutbox = false

async function processarOutbox() {
  if (processandoOutbox) return
  if (!state.sessao) return
  const usuarioId = state.sessao.usuario.id
  if (!state.outbox.some((e) => e.usuarioId === usuarioId)) return

  processandoOutbox = true
  try {
    while (state.sessao && state.sessao.usuario.id === usuarioId) {
      const entrada = state.outbox.find((e) => e.usuarioId === usuarioId)
      if (!entrada) break

      let resposta
      try {
        resposta = await fetch('/api/pedidos', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${state.sessao.token}`,
          },
          body: JSON.stringify({
            itens: entrada.itens.map((i) => ({ produtoId: i.produtoId, quantidade: i.quantidade })),
            ...(entrada.observacao ? { observacao: entrada.observacao } : {}),
            chave: entrada.chave,
          }),
        })
      } catch {
        // Sem resposta: o pedido fica na fila e será reenviado com a mesma chave.
        marcarOffline(true)
        break
      }
      marcarOffline(false)

      if (resposta.status === 200 || resposta.status === 201) {
        const pedido = await resposta.json().catch(() => null)
        removerDaOutbox(entrada.chave)
        if (pedido && Number.isSafeInteger(pedido.id)) {
          guardarPedidoLocal(pedido, usuarioId)
          mostrarToast(`Pedido ${pedido.id} feito!`)
        }
        buscarProdutos()
        continue
      }

      if (resposta.status === 401) {
        encerrarSessaoLocal()
        abrirConta({
          destino: 'pedidos',
          mensagem: 'Sua sessão expirou. Entre de novo para enviar seu pedido.',
        })
        break
      }

      const corpo = await resposta.json().catch(() => ({}))
      const mensagem = corpo?.erro || 'Não deu para enviar o pedido. Tente de novo.'

      if (resposta.status >= 500) {
        // Erro temporário do servidor: mantém na fila para tentar de novo.
        mostrarToast(mensagem)
        break
      }

      // 400, 409 e afins: o pedido não foi criado. Devolve os itens ao carrinho.
      removerDaOutbox(entrada.chave)
      devolverAoCarrinho(entrada)
      state.erroCarrinho = mensagem
      mostrarToast(mensagem)
      if (state.tela === 'pedidos' || state.tela === 'carrinho') navegar('carrinho')
      buscarProdutos()
    }
  } finally {
    processandoOutbox = false
    atualizarInterface()
  }
}

let carregandoPedidos = false

async function carregarPedidos() {
  if (!state.sessao || carregandoPedidos) return

  // Mostra primeiro o que já está guardado no aparelho.
  if (state.tela === 'pedidos') renderPedidos()

  const usuarioId = state.sessao.usuario.id
  const token = state.sessao.token
  carregandoPedidos = true
  try {
    const resposta = await fetch('/api/pedidos', {
      headers: { authorization: `Bearer ${token}` },
      cache: 'no-store',
    })
    if (resposta.status === 401) {
      encerrarSessaoLocal()
      abrirConta({ destino: 'pedidos', mensagem: 'Sua sessão expirou. Entre de novo.' })
      return
    }
    if (!resposta.ok) throw new Error('falha')
    const lista = await resposta.json()
    if (!Array.isArray(lista)) throw new Error('formato')
    if (!state.sessao || state.sessao.usuario.id !== usuarioId) return
    state.pedidos = [...lista].sort((a, b) => b.id - a.id)
    salvarCachePedidos(usuarioId, state.pedidos)
    marcarOffline(false)
  } catch {
    marcarOffline(true)
  } finally {
    carregandoPedidos = false
  }
  atualizarInterface()
}

/* ---------- pedido ---------- */

async function enviarPedidoDoCarrinho() {
  if (!state.sessao) {
    abrirConta({ destino: 'carrinho', checkout: true })
    return
  }
  const entradas = Object.entries(state.carrinho).filter(([, item]) => item && item.quantidade > 0)
  if (entradas.length === 0) {
    mostrarToast('Seu carrinho está vazio.')
    return
  }

  const itens = []
  const itensComNome = []
  let totalCentavos = 0
  for (const [idTexto, item] of entradas) {
    const id = Number(idTexto)
    const produto = acharProduto(id)
    const nome = produto?.nome || item.nome || 'Produto'
    const preco = produto ? produto.precoCentavos : item.precoCentavos
    const quantidade = item.quantidade
    itens.push({ produtoId: id, quantidade })
    itensComNome.push({ produtoId: id, nome, precoCentavos: preco, quantidade })
    totalCentavos += preco * quantidade
  }

  const entrada = {
    chave: gerarChave(),
    usuarioId: state.sessao.usuario.id,
    criadoEm: new Date().toISOString(),
    itens,
    itensComNome,
    totalCentavos,
    observacao: state.observacao.trim(),
  }

  // Guarda o pedido e a chave antes de qualquer envio.
  state.outbox.push(entrada)
  salvarOutbox()

  // O pedido agora vive na fila; o carrinho fica livre.
  state.carrinho = {}
  state.observacao = ''
  state.erroCarrinho = null
  salvarCarrinho()

  navegar('pedidos')
  await processarOutbox()
}

/* ---------- conta ---------- */

async function aoEnviarConta(evento) {
  evento.preventDefault()
  const acao = evento.submitter?.dataset?.acao || 'entrar'
  const nome = $('campo-nome-input').value.trim()
  const email = $('campo-email').value.trim()
  const senha = $('campo-senha').value
  state.erroConta = ''

  if (acao === 'cadastro' && !nome) {
    state.erroConta = 'Diga seu nome.'
    renderConta()
    $('campo-nome-input').focus()
    return
  }

  const botoes = [$('btn-entrar'), $('btn-criar-conta')]
  botoes.forEach((botao) => (botao.disabled = true))
  renderConta()

  try {
    const rota = acao === 'cadastro' ? '/api/cadastro' : '/api/login'
    const corpo = acao === 'cadastro' ? { nome, email, senha } : { email, senha }
    let resposta
    try {
      resposta = await fetch(rota, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(corpo),
      })
    } catch {
      marcarOffline(true)
      state.erroConta = 'Sem internet. Tente de novo quando a conexão voltar.'
      return
    }
    marcarOffline(false)
    const dados = await resposta.json().catch(() => ({}))
    if (!resposta.ok) {
      state.erroConta = dados?.erro || 'Não deu para entrar. Tente de novo.'
      return
    }
    if (!dados?.token || !dados?.usuario || !Number.isSafeInteger(dados.usuario.id)) {
      state.erroConta = 'Não deu para entrar. Tente de novo.'
      return
    }

    aplicarSessao(dados)
    $('campo-nome-input').value = ''
    $('campo-email').value = ''
    $('campo-senha').value = ''
    state.erroConta = ''
    state.mensagemConta = ''

    const destino = state.destinoConta || 'cardapio'
    const fazerAgora = state.checkoutPendente
    state.checkoutPendente = false
    state.destinoConta = null

    if (fazerAgora) {
      navegar('carrinho')
      await enviarPedidoDoCarrinho()
    } else {
      navegar(destino)
      if (destino === 'pedidos') {
        atualizarInterface()
        carregarPedidos()
      }
      processarOutbox()
    }
  } finally {
    botoes.forEach((botao) => (botao.disabled = false))
    renderConta()
  }
}

/* ---------- eventos ---------- */

function conectarEventos() {
  $('btn-inicio').addEventListener('click', () => navegar('cardapio'))
  $('btn-carrinho').addEventListener('click', () => navegar('carrinho'))
  $('btn-pedidos').addEventListener('click', () => {
    if (state.sessao) {
      navegar('pedidos')
      processarOutbox()
      carregarPedidos()
    } else {
      abrirConta({ destino: 'pedidos', mensagem: 'Entre para ver seus pedidos.' })
    }
  })
  $('btn-voltar-carrinho').addEventListener('click', () => navegar('cardapio'))
  $('btn-voltar-pedidos').addEventListener('click', () => navegar('cardapio'))
  $('btn-voltar-conta').addEventListener('click', () => {
    const destino = state.destinoConta || 'cardapio'
    state.checkoutPendente = false
    state.destinoConta = null
    state.erroConta = ''
    navegar(destino === 'conta' ? 'cardapio' : destino)
    if (destino === 'pedidos' && state.sessao) carregarPedidos()
  })
  $('btn-sair').addEventListener('click', () => {
    encerrarSessaoLocal()
    navegar('cardapio')
  })
  $('btn-atualizar-pedidos').addEventListener('click', () => {
    if (state.sessao) carregarPedidos()
    else abrirConta({ destino: 'pedidos', mensagem: 'Entre para ver seus pedidos.' })
  })
  $('form-conta').addEventListener('submit', aoEnviarConta)
  $('btn-fazer-pedido').addEventListener('click', () => {
    enviarPedidoDoCarrinho()
  })
  $('campo-observacao').addEventListener('input', (evento) => {
    state.observacao = evento.target.value
    salvarCarrinho()
  })

  window.addEventListener('offline', () => {
    marcarOffline(true)
    atualizarInterface()
  })

  window.addEventListener('online', () => {
    marcarOffline(false)
    atualizarInterface()
    buscarProdutos()
    if (state.sessao) {
      processarOutbox()
      if (state.tela === 'pedidos') carregarPedidos()
    }
  })

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    buscarProdutos()
    if (state.sessao) {
      processarOutbox()
      if (state.tela === 'pedidos') carregarPedidos()
    }
  })

  setInterval(() => {
    // Sem confiar só em navigator.onLine: a própria rede diz se estamos online.
    if (state.offline) buscarProdutos()
    if (!state.sessao) return
    if (state.outbox.some((e) => e.usuarioId === state.sessao.usuario.id)) processarOutbox()
    if (state.tela === 'pedidos') carregarPedidos()
  }, 4000)
}

function registrarServiceWorker() {
  if (!('serviceWorker' in navigator)) return
  const registrar = () =>
    navigator.serviceWorker.register('/app/sw.js', { scope: '/app/' }).catch(() => {})
  if (document.readyState === 'complete') registrar()
  else window.addEventListener('load', registrar, { once: true })
}

function iniciar() {
  carregarProdutosCache()
  carregarCarrinho()
  state.outbox = carregarOutbox()
  carregarSessao()
  conectarEventos()
  navegar('cardapio')

  buscarProdutos()
  if (state.sessao) processarOutbox()
  registrarServiceWorker()
}

iniciar()
