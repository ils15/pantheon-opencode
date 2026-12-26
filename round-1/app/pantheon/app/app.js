const API = '/api'
const PREFIXO = 'forno.mareja.v1.'
const CHAVES = {
  cardapio: PREFIXO + 'cardapio',
  carrinho: PREFIXO + 'carrinho',
  conta: PREFIXO + 'conta',
  pedidos: PREFIXO + 'pedidos',
  outbox: PREFIXO + 'outbox',
}

const SITUACOES = {
  recebido: 'Recebido',
  preparando: 'Preparando',
  pronto: 'Pronto',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
}

const ROTAS = ['cardapio', 'carrinho', 'conta', 'pedidos']

/* ---------- utilidades ---------- */

function lerJSON(chave, padrao) {
  try {
    const bruto = localStorage.getItem(chave)
    if (!bruto) return padrao
    return JSON.parse(bruto)
  } catch {
    return padrao
  }
}

function gravarJSON(chave, valor) {
  try {
    localStorage.setItem(chave, JSON.stringify(valor))
  } catch {
    /* armazenamento indisponível: segue em memória */
  }
}

function apagarChave(chave) {
  try {
    localStorage.removeItem(chave)
  } catch {
    /* ignora */
  }
}

function formatarDinheiro(centavos) {
  const valor = Number.isFinite(Number(centavos)) ? Math.round(Number(centavos)) : 0
  const sinal = valor < 0 ? '-' : ''
  const abs = Math.abs(valor)
  const inteiros = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  const resto = String(abs % 100).padStart(2, '0')
  return `${sinal}R$ ${inteiros},${resto}`
}

function formatarData(iso) {
  const data = new Date(iso)
  if (Number.isNaN(data.getTime())) return ''
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(data)
  } catch {
    return ''
  }
}

function gerarChave() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID()
    }
  } catch {
    /* usa o fallback */
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random()
    .toString(36)
    .slice(2)}`
}

function el(tag, atributos = {}, ...filhos) {
  const node = document.createElement(tag)
  for (const [chave, valor] of Object.entries(atributos)) {
    if (valor === null || valor === undefined || valor === false) continue
    if (chave === 'class') node.className = valor
    else if (chave === 'text') node.textContent = valor
    else if (chave === 'html') node.innerHTML = valor
    else if (chave === 'dataset') Object.assign(node.dataset, valor)
    else if (valor === true) node.setAttribute(chave, '')
    else node.setAttribute(chave, String(valor))
  }
  for (const filho of filhos.flat()) {
    if (filho === null || filho === undefined || filho === false) continue
    node.append(filho instanceof Node ? filho : document.createTextNode(String(filho)))
  }
  return node
}

const ICONES = {
  paes: '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M5 15c0-4.4 4.9-8 11-8s11 3.6 11 8c0 1.8-1.2 3-2.7 3H7.7C6.2 18 5 16.8 5 15Z"/><path d="M8 24h16a1 1 0 0 0 1-1v-5H7v5a1 1 0 0 0 1 1Z"/><path d="m11.5 11 2.6 4M16.5 10l2.6 4M21.5 11l2 3"/></svg>',
  doces:
    '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M9 14h14l-1.4 11a2 2 0 0 1-2 1.8h-7.2a2 2 0 0 1-2-1.8L9 14Z"/><path d="M8 14c0-3.4 3.6-6 8-6s8 2.6 8 6"/><path d="M12.5 22.5c1.3 0 1.3 1 2.6 1s1.3-1 2.6-1 1.3 1 2.6 1"/><path d="M16 5v3"/></svg>',
  bebidas:
    '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M8.5 9h15l-1.5 16a2 2 0 0 1-2 1.8h-8a2 2 0 0 1-2-1.8L8.5 9Z"/><path d="M7 9h18"/><path d="M13 9V5h5v4"/><path d="M12 15h8"/></svg>',
  outros:
    '<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="16" cy="16" r="9"/><path d="M11 13c2 1 3 3 3 5M16 11v10M21 13c-1.5 1-2.5 2.5-2.8 4"/></svg>',
}

function iconeCategoria(categoria) {
  const texto = String(categoria || '')
    .toLowerCase()
  if (texto.includes('pã') || texto.includes('pao') || texto.includes('pão')) return ICONES.paes
  if (texto.includes('doce') || texto.includes('bolo') || texto.includes('cookie')) return ICONES.doces
  if (texto.includes('beb') || texto.includes('café') || texto.includes('cafe') || texto.includes('suco'))
    return ICONES.bebidas
  return ICONES.outros
}

/* ---------- estado ---------- */

function carrinhoValido(valor) {
  if (!valor || typeof valor !== 'object') return { itens: [], observacao: '' }
  const itens = Array.isArray(valor.itens)
    ? valor.itens
        .filter(
          (i) =>
            i &&
            Number.isInteger(i.produtoId) &&
            Number.isInteger(i.quantidade) &&
            i.quantidade > 0,
        )
        .map((i) => ({ produtoId: i.produtoId, quantidade: i.quantidade }))
    : []
  return { itens, observacao: typeof valor.observacao === 'string' ? valor.observacao : '' }
}

function contaValida(valor) {
  if (!valor || typeof valor !== 'object') return null
  if (typeof valor.token !== 'string' || !valor.token) return null
  const u = valor.usuario
  if (!u || typeof u !== 'object' || !Number.isInteger(u.id) || typeof u.nome !== 'string') return null
  return {
    token: valor.token,
    usuario: { id: u.id, nome: u.nome, email: u.email || '', papel: u.papel || 'cliente' },
  }
}

function outboxValida(valor) {
  if (!Array.isArray(valor)) return []
  return valor
    .filter(
      (e) =>
        e &&
        typeof e.chave === 'string' &&
        e.chave &&
        Number.isInteger(e.usuarioId) &&
        Array.isArray(e.itens) &&
        e.itens.length > 0 &&
        Number.isInteger(e.itens[0].produtoId),
    )
    .map((e) => ({
      chave: e.chave,
      usuarioId: e.usuarioId,
      itens: e.itens
        .filter(
          (i) =>
            i && Number.isInteger(i.produtoId) && Number.isInteger(i.quantidade) && i.quantidade > 0,
        )
        .map((i) => ({ produtoId: i.produtoId, quantidade: i.quantidade })),
      itensTela: Array.isArray(e.itensTela)
        ? e.itensTela.map((i) => ({
            nome: typeof i?.nome === 'string' ? i.nome : 'Produto',
            quantidade: Number.isInteger(i?.quantidade) ? i.quantidade : 1,
            precoCentavos: Number.isInteger(i?.precoCentavos) ? i.precoCentavos : 0,
          }))
        : [],
      totalCentavos: Number.isInteger(e.totalCentavos) ? e.totalCentavos : 0,
      observacao: typeof e.observacao === 'string' && e.observacao ? e.observacao : null,
      criadoEm: typeof e.criadoEm === 'string' ? e.criadoEm : new Date().toISOString(),
      estado: e.estado === 'falhou' ? 'falhou' : 'pendente',
      erro: typeof e.erro === 'string' ? e.erro : null,
      bloqueado: e.bloqueado === true,
      falhouEm: typeof e.falhouEm === 'string' ? e.falhouEm : null,
    }))
    .filter((e) => e.itens.length > 0)
}

const estado = {
  cardapio: null,
  carrinho: carrinhoValido(lerJSON(CHAVES.carrinho, null)),
  conta: contaValida(lerJSON(CHAVES.conta, null)),
  pedidosCache: lerJSON(CHAVES.pedidos, null),
  outbox: outboxValida(lerJSON(CHAVES.outbox, [])),
  offline: typeof navigator.onLine === 'boolean' ? !navigator.onLine : false,
  carregandoCardapio: false,
  erroCardapio: '',
  rota: 'cardapio',
  contaDestino: null,
  atualizandoPedidos: false,
  erroPedidos: '',
  processandoOutbox: false,
  enviandoPedido: false,
}

const cardapioSalvo = lerJSON(CHAVES.cardapio, null)
if (cardapioSalvo && Array.isArray(cardapioSalvo.produtos)) {
  const produtos = cardapioSalvo.produtos.filter(
    (p) => p && Number.isInteger(p.id) && typeof p.nome === 'string',
  )
  estado.cardapio = { produtos, atualizadoEm: cardapioSalvo.atualizadoEm || null }
}
if (
  estado.pedidosCache &&
  (!Number.isInteger(estado.pedidosCache.usuarioId) || !Array.isArray(estado.pedidosCache.pedidos))
) {
  estado.pedidosCache = null
}

/* ---------- elementos ---------- */

const $ = (id) => document.getElementById(id)
const avisoOffline = $('aviso-offline')
const linkPular = $('link-pular')
const conteudo = $('conteudo')
const btnCarrinho = $('btn-carrinho')
const btnPedidos = $('btn-pedidos')
const badgeCarrinho = $('badge-carrinho')
const listaProdutos = $('lista-produtos')
const itensCarrinho = $('itens-carrinho')
const carrinhoVazio = $('carrinho-vazio')
const totalCarrinho = $('total-carrinho')
const observacao = $('observacao')
const carrinhoErro = $('carrinho-erro')
const btnFazerPedido = $('btn-fazer-pedido')
const tituloCarrinho = $('titulo-carrinho')
const formConta = $('form-conta')
const contaConectada = $('conta-conectada')
const contaConectadaTexto = $('conta-conectada-texto')
const contaIntro = $('conta-intro')
const contaErro = $('conta-erro')
const campoNome = $('campo-nome')
const campoEmail = $('campo-email')
const campoSenha = $('campo-senha')
const btnEntrar = $('btn-entrar')
const btnCriar = $('btn-criar')
const btnContaVoltar = $('btn-conta-voltar')
const btnContaContinuar = $('btn-conta-continuar')
const btnContaSair = $('btn-conta-sair')
const listaPedidos = $('lista-pedidos')
const pedidosDeslogado = $('pedidos-deslogado')
const pedidosCarregando = $('pedidos-carregando')
const pedidosErro = $('pedidos-erro')
const pedidosAcoes = $('pedidos-acoes')
const pedidosRodape = $('pedidos-rodape')
const pedidosUsuario = $('pedidos-usuario')
const btnEntrarPedidos = $('btn-entrar-pedidos')
const btnAtualizar = $('btn-atualizar')
const btnSair = $('btn-sair')
const toast = $('toast')

/* ---------- toast e offline ---------- */

let toastTimer = null
function mostrarToast(texto) {
  if (!toast) return
  toast.textContent = texto
  toast.classList.add('visivel')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    toast.classList.remove('visivel')
  }, 3400)
}

function definirOffline(valor) {
  if (estado.offline === valor) return
  estado.offline = valor
  renderOffline()
  if (valor) {
    renderCardapio()
    renderCarrinho()
    renderPedidos()
  }
}

function renderOffline() {
  avisoOffline.hidden = !estado.offline
}

/* ---------- API ---------- */

async function pedirApi(caminho, opcoes = {}) {
  const { method = 'GET', body, token } = opcoes
  const headers = { accept: 'application/json' }
  if (body !== undefined) headers['content-type'] = 'application/json'
  if (token) headers.authorization = `Bearer ${token}`
  let sinal
  try {
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      sinal = AbortSignal.timeout(12000)
    }
  } catch {
    sinal = undefined
  }
  let resposta
  try {
    resposta = await fetch(API + caminho, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: 'no-store',
      signal: sinal,
    })
  } catch {
    definirOffline(true)
    return { rede: true, ok: false, erro: 'Sem conexão com a internet.' }
  }
  definirOffline(false)
  let dados = null
  try {
    dados = await resposta.json()
  } catch {
    dados = null
  }
  if (!resposta.ok) {
    return {
      ok: false,
      status: resposta.status,
      erro:
        dados && typeof dados.erro === 'string' && dados.erro
          ? dados.erro
          : 'Algo deu errado. Tente de novo.',
    }
  }
  return { ok: true, status: resposta.status, dados }
}

/* ---------- cardápio ---------- */

function produtos() {
  return estado.cardapio?.produtos || []
}

function quantidadeNoCarrinho(produtoId) {
  const item = estado.carrinho.itens.find((i) => i.produtoId === produtoId)
  return item ? item.quantidade : 0
}

function salvarCarrinho() {
  gravarJSON(CHAVES.carrinho, estado.carrinho)
}

function salvarOutbox() {
  gravarJSON(CHAVES.outbox, estado.outbox)
}

async function carregarCardapio() {
  if (estado.carregandoCardapio) return
  estado.carregandoCardapio = true
  if (!estado.cardapio) renderCardapio()
  const r = await pedirApi('/produtos')
  estado.carregandoCardapio = false
  if (r.ok && Array.isArray(r.dados)) {
    const lista = r.dados.filter((p) => p && Number.isInteger(p.id) && typeof p.nome === 'string')
    estado.cardapio = { produtos: lista, atualizadoEm: new Date().toISOString() }
    gravarJSON(CHAVES.cardapio, estado.cardapio)
    estado.erroCardapio = ''
    renderCardapio()
    renderCarrinho()
    renderBadge()
  } else if (r.rede) {
    estado.erroCardapio = ''
    if (!estado.cardapio) renderCardapio()
  } else {
    estado.erroCardapio = r.erro || 'Não foi possível carregar o cardápio.'
    renderCardapio()
  }
}

function criarCartaoProduto(p) {
  const qtd = quantidadeNoCarrinho(p.id)
  const estoque = Number.isFinite(Number(p.estoque)) ? Number(p.estoque) : 0
  const semEstoque = estoque <= 0

  const icone = el('span', { class: 'produto-icone', 'aria-hidden': 'true' })
  icone.innerHTML = iconeCategoria(p.categoria)

  const info = el(
    'div',
    { class: 'produto-info' },
    el('h3', { class: 'produto-nome', text: p.nome }),
    el('p', { class: 'produto-preco', text: formatarDinheiro(p.precoCentavos) }),
    qtd > 0
      ? el('span', { class: 'produto-no-carrinho', text: `No carrinho: ${qtd}` })
      : null,
  )

  let acao
  if (semEstoque) {
    acao = el('button', {
      type: 'button',
      class: 'btn-esgotado',
      disabled: true,
      text: 'Esgotado',
    })
  } else {
    acao = el('button', {
      type: 'button',
      class: 'btn-adicionar',
      'data-add': p.id,
      title: `Adicionar ${p.nome}`,
      text: 'Adicionar',
    })
  }

  const acaoWrap = el('div', { class: 'produto-acao' }, acao)
  if (!semEstoque && qtd >= estoque) {
    acaoWrap.append(el('span', { class: 'limite-estoque', text: `Máximo: ${estoque}` }))
  }

  return el('li', { class: 'produto', 'data-produto': p.id }, icone, info, acaoWrap)
}

function renderCardapio() {
  const foco = document.activeElement?.dataset?.add
  const lista = produtos()
  listaProdutos.replaceChildren()

  if (lista.length === 0) {
    let texto = 'Nenhum produto disponível agora.'
    if (estado.carregandoCardapio) texto = 'Carregando cardápio…'
    else if (estado.erroCardapio) texto = estado.erroCardapio
    else if (estado.offline)
      texto = 'O cardápio ainda não foi salvo neste aparelho. Conecte à internet para carregar.'
    listaProdutos.append(el('p', { class: 'estado-vazio', text: texto }))
    return
  }

  const grupos = new Map()
  for (const p of lista) {
    const categoria = p.categoria || 'Outros'
    if (!grupos.has(categoria)) grupos.set(categoria, [])
    grupos.get(categoria).push(p)
  }

  for (const [categoria, itens] of grupos) {
    const ul = el('ul', { class: 'produtos' })
    for (const p of itens) ul.append(criarCartaoProduto(p))
    listaProdutos.append(
      el(
        'section',
        { class: 'categoria', 'aria-label': categoria },
        el('h2', { class: 'categoria-titulo', text: categoria }),
        ul,
      ),
    )
  }

  if (foco) {
    const botao = listaProdutos.querySelector(`[data-add="${foco}"]`)
    if (botao) botao.focus({ preventScroll: true })
  }
}

function adicionarAoCarrinho(produtoId) {
  const p = produtos().find((x) => x.id === produtoId)
  if (!p) return
  const estoque = Number.isFinite(Number(p.estoque)) ? Number(p.estoque) : 0
  if (estoque <= 0) return
  const item = estado.carrinho.itens.find((i) => i.produtoId === produtoId)
  const atual = item ? item.quantidade : 0
  if (atual >= estoque) {
    mostrarToast(`Só temos ${estoque} de ${p.nome}.`)
    return
  }
  if (item) item.quantidade += 1
  else estado.carrinho.itens.push({ produtoId, quantidade: 1 })
  salvarCarrinho()
  renderCardapio()
  renderCarrinho()
  renderBadge()
  mostrarToast(`${p.nome} no carrinho.`)
}

/* ---------- carrinho ---------- */

function alterarQuantidade(produtoId, delta) {
  const item = estado.carrinho.itens.find((i) => i.produtoId === produtoId)
  if (!item) return
  const p = produtos().find((x) => x.id === produtoId)
  const nova = item.quantidade + delta
  if (nova <= 0) {
    estado.carrinho.itens = estado.carrinho.itens.filter((i) => i.produtoId !== produtoId)
  } else {
    if (delta > 0 && p) {
      const estoque = Number.isFinite(Number(p.estoque)) ? Number(p.estoque) : 0
      if (estoque <= 0) {
        mostrarToast(`${p.nome} está esgotado.`)
        return
      }
      if (nova > estoque) {
        mostrarToast(`Só temos ${estoque} de ${p.nome}.`)
        return
      }
    }
    item.quantidade = nova
  }
  salvarCarrinho()
  renderCardapio()
  renderCarrinho()
  renderBadge()
}

function renderBadge() {
  const total = estado.carrinho.itens.reduce((soma, i) => soma + i.quantidade, 0)
  badgeCarrinho.textContent = String(total)
  badgeCarrinho.hidden = total === 0
  btnCarrinho.title = total > 0 ? `${total} item(ns) no carrinho` : 'Carrinho'
}

function renderCarrinho() {
  const ativo = document.activeElement?.dataset
  const focoProduto = ativo?.produtoCarrinho
  const focoAcao = ativo?.acaoCarrinho

  const porId = new Map(produtos().map((p) => [p.id, p]))
  let total = 0
  const temItens = estado.carrinho.itens.length > 0
  itensCarrinho.replaceChildren()

  for (const item of estado.carrinho.itens) {
    const p = porId.get(item.produtoId)
    const nome = p ? p.nome : `Produto ${item.produtoId}`
    const preco = p && Number.isFinite(Number(p.precoCentavos)) ? Number(p.precoCentavos) : 0
    const subtotal = preco * item.quantidade
    total += subtotal

    const stepper = el(
      'div',
      { class: 'stepper', role: 'group', 'aria-label': `Quantidade de ${nome}` },
      el('button', {
        type: 'button',
        'data-menos': item.produtoId,
        'data-produto-carrinho': item.produtoId,
        'data-acao-carrinho': 'menos',
        title: 'Diminuir',
        text: '−',
      }),
      el('span', { class: 'qtd', text: String(item.quantidade) }),
      el('button', {
        type: 'button',
        'data-mais': item.produtoId,
        'data-produto-carrinho': item.produtoId,
        'data-acao-carrinho': 'mais',
        title: 'Aumentar',
        text: '+',
      }),
    )

    const linha = el(
      'li',
      { class: 'item-carrinho', 'data-produto': item.produtoId },
      el('p', { class: 'item-nome', text: nome }),
      el(
        'p',
        { class: 'item-unitario' },
        p ? `${formatarDinheiro(preco)} cada · ` : 'Produto indisponível · ',
        el('span', { class: 'item-total', text: formatarDinheiro(subtotal) }),
      ),
      stepper,
    )
    itensCarrinho.append(linha)
  }

  carrinhoVazio.hidden = temItens
  totalCarrinho.textContent = formatarDinheiro(total)
  btnFazerPedido.disabled = !temItens
  if (document.activeElement !== observacao) {
    observacao.value = estado.carrinho.observacao || ''
  }

  if (focoProduto) {
    const seletor = `[data-produto-carrinho="${focoProduto}"][data-acao-carrinho="${focoAcao}"]`
    const alvo = itensCarrinho.querySelector(seletor)
    if (alvo) alvo.focus({ preventScroll: true })
    else tituloCarrinho.focus({ preventScroll: true })
  }
}

function mostrarErroCarrinho(mensagem) {
  carrinhoErro.textContent = mensagem
  carrinhoErro.hidden = !mensagem
}

function esconderErroCarrinho() {
  carrinhoErro.textContent = ''
  carrinhoErro.hidden = true
}

/* ---------- conta ---------- */

function mostrarErroConta(mensagem) {
  contaErro.textContent = mensagem
  contaErro.hidden = false
}

function esconderErroConta() {
  contaErro.textContent = ''
  contaErro.hidden = true
}

function atualizarBotoesConta(ocupado) {
  btnEntrar.disabled = ocupado
  btnCriar.disabled = ocupado
}

function renderConta() {
  const logado = Boolean(estado.conta?.token && estado.conta?.usuario)
  contaConectada.hidden = !logado
  formConta.hidden = logado
  if (logado) {
    contaIntro.textContent =
      estado.contaDestino === 'checkout'
        ? 'Sua conta está pronta para fazer o pedido.'
        : 'Sua conta está conectada.'
    contaConectadaTexto.textContent = `Você está conectado como ${estado.conta.usuario.nome}${
      estado.conta.usuario.email ? ` (${estado.conta.usuario.email})` : ''
    }.`
    btnContaContinuar.textContent =
      estado.contaDestino === 'checkout' ? 'Fazer pedido' : 'Ver meus pedidos'
  } else {
    contaIntro.textContent =
      estado.contaDestino === 'checkout'
        ? 'Entre ou crie sua conta para fazer o pedido.'
        : 'Entre ou crie sua conta.'
  }
}

async function enviarConta(modo) {
  if (btnEntrar.disabled || btnCriar.disabled) return
  const nome = campoNome.value.trim()
  const email = campoEmail.value.trim()
  const senha = campoSenha.value
  esconderErroConta()

  if (modo === 'criar' && !nome) {
    mostrarErroConta('Diga seu nome.')
    campoNome.focus()
    return
  }
  if (!email) {
    mostrarErroConta('Digite seu e-mail.')
    campoEmail.focus()
    return
  }
  if (!senha) {
    mostrarErroConta('Digite sua senha.')
    campoSenha.focus()
    return
  }
  if (modo === 'criar' && senha.length < 8) {
    mostrarErroConta('A senha precisa de pelo menos 8 letras ou números.')
    campoSenha.focus()
    return
  }

  campoSenha.autocomplete = modo === 'criar' ? 'new-password' : 'current-password'
  atualizarBotoesConta(true)
  const r = await pedirApi(modo === 'criar' ? '/cadastro' : '/login', {
    method: 'POST',
    body: modo === 'criar' ? { nome, email, senha } : { email, senha },
  })
  atualizarBotoesConta(false)

  if (r.ok && r.dados && typeof r.dados.token === 'string' && r.dados.usuario) {
    estado.conta = contaValida(r.dados)
    if (!estado.conta) {
      mostrarErroConta('Não foi possível entrar. Tente de novo.')
      return
    }
    gravarJSON(CHAVES.conta, estado.conta)
    campoSenha.value = ''
    for (const entrada of estado.outbox) {
      if (entrada.usuarioId === estado.conta.usuario.id && entrada.bloqueado) {
        entrada.bloqueado = false
        entrada.erro = null
      }
    }
    salvarOutbox()
    const destino = estado.contaDestino
    estado.contaDestino = null
    mostrarToast(`Olá, ${estado.conta.usuario.nome}!`)
    renderTudo()
    if (destino === 'checkout' && estado.carrinho.itens.length) {
      criarEEnviarPedido()
    } else {
      irPara(destino === 'checkout' ? 'carrinho' : destino === 'pedidos' ? 'pedidos' : 'cardapio')
      processarOutbox()
      if (estado.rota === 'pedidos') carregarPedidos()
    }
  } else if (r.rede) {
    mostrarErroConta('Sem internet. Tente de novo quando a conexão voltar.')
  } else {
    mostrarErroConta(r.erro || 'Não foi possível continuar.')
  }
}

function sairDaConta() {
  estado.conta = null
  apagarChave(CHAVES.conta)
  estado.erroPedidos = ''
  renderTudo()
  mostrarToast('Você saiu da conta.')
}

/* ---------- pedidos e envio ---------- */

function guardarPedidoNoCache(pedido) {
  if (!pedido || !Number.isInteger(pedido.id)) return
  const uid = estado.conta?.usuario?.id
  if (!Number.isInteger(uid)) return
  const base =
    estado.pedidosCache && estado.pedidosCache.usuarioId === uid
      ? estado.pedidosCache
      : { usuarioId: uid, pedidos: [] }
  const lista = base.pedidos.filter((p) => p && p.id !== pedido.id)
  lista.unshift(pedido)
  lista.sort((a, b) => b.id - a.id)
  estado.pedidosCache = { usuarioId: uid, pedidos: lista }
  gravarJSON(CHAVES.pedidos, estado.pedidosCache)
}

async function carregarPedidos() {
  if (!estado.conta?.token || !estado.conta?.usuario) {
    renderPedidos()
    return
  }
  if (estado.atualizandoPedidos) return
  estado.atualizandoPedidos = true
  estado.erroPedidos = ''
  renderPedidos()
  const uid = estado.conta.usuario.id
  const r = await pedirApi('/pedidos', { token: estado.conta.token })
  estado.atualizandoPedidos = false
  if (r.ok && Array.isArray(r.dados)) {
    if (estado.conta?.usuario?.id === uid) {
      estado.pedidosCache = { usuarioId: uid, pedidos: r.dados.filter((p) => p && Number.isInteger(p.id)) }
      gravarJSON(CHAVES.pedidos, estado.pedidosCache)
    }
    estado.erroPedidos = ''
  } else if (r.rede) {
    /* mantém o que já está guardado */
  } else {
    estado.erroPedidos = r.erro || 'Não foi possível atualizar os pedidos.'
  }
  renderPedidos()
}

async function processarOutbox() {
  if (estado.processandoOutbox) return
  if (!estado.conta?.token || !estado.conta?.usuario) return
  const usuarioId = estado.conta.usuario.id
  const token = estado.conta.token
  const alvos = estado.outbox
    .filter((e) => e.usuarioId === usuarioId && e.estado === 'pendente' && !e.bloqueado)
    .sort((a, b) => String(a.criadoEm).localeCompare(String(b.criadoEm)))
  if (alvos.length === 0) return

  estado.processandoOutbox = true
  try {
    for (const entrada of alvos) {
      if (
        !estado.outbox.some(
          (e) => e.chave === entrada.chave && e.estado === 'pendente' && !e.bloqueado,
        )
      ) {
        continue
      }
      if (!estado.conta?.token || estado.conta.usuario.id !== usuarioId) break
      const corpo = { itens: entrada.itens, chave: entrada.chave }
      if (entrada.observacao) corpo.observacao = entrada.observacao
      const r = await pedirApi('/pedidos', { method: 'POST', token, body: corpo })
      if (r.ok && r.dados && Number.isInteger(r.dados.id)) {
        estado.outbox = estado.outbox.filter((e) => e.chave !== entrada.chave)
        salvarOutbox()
        guardarPedidoNoCache(r.dados)
        renderPedidos()
        renderBadge()
        mostrarToast(`Pedido ${r.dados.id} enviado!`)
      } else if (r.rede) {
        renderPedidos()
        break
      } else if (r.status === 401) {
        entrada.erro = r.erro || 'Entre na sua conta para enviar este pedido.'
        entrada.bloqueado = true
        salvarOutbox()
        renderPedidos()
        break
      } else if (r.status >= 500) {
        entrada.erro = 'O servidor não respondeu. Vamos tentar de novo.'
        salvarOutbox()
        renderPedidos()
      } else {
        entrada.estado = 'falhou'
        entrada.erro = r.erro || 'Não conseguimos enviar este pedido.'
        entrada.falhouEm = new Date().toISOString()
        salvarOutbox()
        renderPedidos()
      }
    }
  } finally {
    estado.processandoOutbox = false
  }
}

function criarEEnviarPedido() {
  if (!estado.conta?.token || !estado.conta?.usuario) {
    estado.contaDestino = 'checkout'
    irPara('conta')
    return
  }
  const itens = estado.carrinho.itens
    .filter(
      (i) => Number.isInteger(i.produtoId) && Number.isInteger(i.quantidade) && i.quantidade > 0,
    )
    .map((i) => ({ produtoId: i.produtoId, quantidade: i.quantidade }))
  if (itens.length === 0) return

  const porId = new Map(produtos().map((p) => [p.id, p]))
  const itensTela = itens.map((i) => {
    const p = porId.get(i.produtoId)
    return {
      nome: p ? p.nome : `Produto ${i.produtoId}`,
      quantidade: i.quantidade,
      precoCentavos: p && Number.isFinite(Number(p.precoCentavos)) ? Number(p.precoCentavos) : 0,
    }
  })
  const totalCentavos = itensTela.reduce((soma, i) => soma + i.precoCentavos * i.quantidade, 0)

  const entrada = {
    chave: gerarChave(),
    usuarioId: estado.conta.usuario.id,
    itens,
    itensTela,
    totalCentavos,
    observacao: (estado.carrinho.observacao || '').trim() || null,
    criadoEm: new Date().toISOString(),
    estado: 'pendente',
    erro: null,
    bloqueado: false,
    falhouEm: null,
  }
  estado.outbox.unshift(entrada)
  salvarOutbox()

  estado.carrinho = { itens: [], observacao: '' }
  salvarCarrinho()
  observacao.value = ''
  esconderErroCarrinho()
  renderTudo()
  irPara('pedidos')
  processarOutbox()
}

function fazerPedido() {
  if (estado.carrinho.itens.length === 0) return
  if (!estado.conta?.token) {
    estado.contaDestino = 'checkout'
    irPara('conta')
    return
  }
  criarEEnviarPedido()
}

function entrarParaPedidos() {
  estado.contaDestino = 'pedidos'
  irPara('conta')
}

function reenviarEntrada(chave) {
  const entrada = estado.outbox.find((e) => e.chave === chave)
  if (!entrada) return
  if (!estado.conta?.token || estado.conta.usuario.id !== entrada.usuarioId) {
    entrarParaPedidos()
    return
  }
  entrada.estado = 'pendente'
  entrada.erro = null
  entrada.bloqueado = false
  salvarOutbox()
  renderPedidos()
  processarOutbox()
}

function devolverAoCarrinho(chave) {
  const entrada = estado.outbox.find((e) => e.chave === chave)
  if (!entrada) return
  for (const item of entrada.itens) {
    const atual = estado.carrinho.itens.find((i) => i.produtoId === item.produtoId)
    if (atual) atual.quantidade += item.quantidade
    else estado.carrinho.itens.push({ produtoId: item.produtoId, quantidade: item.quantidade })
  }
  estado.outbox = estado.outbox.filter((e) => e.chave !== chave)
  salvarOutbox()
  salvarCarrinho()
  renderTudo()
  irPara('carrinho')
  mostrarToast('Itens voltaram para o carrinho.')
}

function removerEntrada(chave) {
  estado.outbox = estado.outbox.filter((e) => e.chave !== chave)
  salvarOutbox()
  renderPedidos()
  mostrarToast('Pedido removido.')
}

function textoItens(itens) {
  const lista = el('ul', { class: 'pedido-itens' })
  for (const item of itens) {
    const nome = typeof item.nome === 'string' ? item.nome : 'Produto'
    const qtd = Number.isInteger(item.quantidade) ? item.quantidade : 1
    lista.append(el('li', { text: `${qtd}× ${nome}` }))
  }
  return lista
}

function criarCartaoPedido(pedido) {
  const situacao = String(pedido.situacao || '')
  const rotulo = SITUACOES[situacao] || situacao || 'Recebido'
  const classe = SITUACOES[situacao] ? `situacao-${situacao}` : 'situacao-recebido'
  const itens = Array.isArray(pedido.itens) ? pedido.itens : []

  const artigo = el(
    'article',
    { class: 'pedido', 'data-pedido': pedido.id },
    el(
      'header',
      { class: 'pedido-topo' },
      el('h2', { text: `Pedido ${pedido.id}` }),
      el('span', { class: `situacao ${classe}`, text: rotulo }),
    ),
    el(
      'p',
      { class: 'pedido-total' },
      'Total: ',
      el('strong', { text: formatarDinheiro(pedido.totalCentavos) }),
    ),
    itens.length
      ? textoItens(
          itens.map((i) => ({
            nome: i.nome,
            quantidade: i.quantidade,
          })),
        )
      : null,
    pedido.observacao
      ? el('p', { class: 'pedido-obs', text: `Observação: ${pedido.observacao}` })
      : null,
    pedido.criadoEm
      ? el('p', { class: 'pedido-nota', text: `Feito em ${formatarData(pedido.criadoEm)}` })
      : null,
  )
  return artigo
}

function criarCartaoLocal(entrada, logado, uid) {
  const itensTela =
    entrada.itensTela && entrada.itensTela.length
      ? entrada.itensTela
      : entrada.itens.map((i) => ({
          nome: `Produto ${i.produtoId}`,
          quantidade: i.quantidade,
          precoCentavos: 0,
        }))
  const total =
    entrada.itensTela && entrada.itensTela.length
      ? entrada.itensTela.reduce((s, i) => s + i.precoCentavos * i.quantidade, 0)
      : entrada.totalCentavos || 0

  const corpo = []
  const topo = el('header', { class: 'pedido-topo' })
  corpo.push(topo)
  corpo.push(
    el(
      'p',
      { class: 'pedido-total' },
      'Total: ',
      el('strong', { text: formatarDinheiro(total) }),
    ),
  )
  corpo.push(textoItens(itensTela))

  if (entrada.estado === 'falhou') {
    topo.append(
      el('h2', { text: 'Pedido não enviado' }),
      el('span', { class: 'situacao situacao-cancelado', text: 'Não enviado' }),
    )
    corpo.push(
      el('p', { class: 'erro', text: entrada.erro || 'Não conseguimos enviar este pedido.' }),
    )
    const acoes = el('div', { class: 'acoes-pedido' })
    const meu = logado && uid === entrada.usuarioId
    if (meu) {
      acoes.append(
        el('button', {
          type: 'button',
          class: 'btn secundario',
          'data-reenviar': entrada.chave,
          text: 'Tentar de novo',
        }),
        el('button', {
          type: 'button',
          class: 'btn secundario',
          'data-voltar-carrinho': entrada.chave,
          text: 'Voltar ao carrinho',
        }),
        el('button', {
          type: 'button',
          class: 'btn-link',
          'data-remover': entrada.chave,
          text: 'Remover',
        }),
      )
    } else {
      acoes.append(
        el('button', {
          type: 'button',
          class: 'btn primario',
          'data-abrir-conta': 'sim',
          text: 'Entrar',
        }),
      )
    }
    corpo.push(acoes)
    return el('article', { class: 'pedido falhou', 'data-chave': entrada.chave }, corpo)
  }

  topo.append(
    el('h2', { text: 'Pedido pendente' }),
    el('span', { class: 'situacao situacao-pendente', text: 'Aguardando envio' }),
  )

  const meu = logado && uid === entrada.usuarioId
  let nota = ''
  if (!meu) {
    nota = 'Entre na sua conta para enviar este pedido.'
  } else if (entrada.bloqueado) {
    nota = entrada.erro || 'Entre na sua conta para enviar este pedido.'
  } else if (estado.offline) {
    nota = 'Sem internet. O pedido fica guardado e vai sozinho quando a conexão voltar.'
  } else if (entrada.erro) {
    nota = entrada.erro
  } else {
    nota = 'Enviando o pedido…'
  }
  corpo.push(el('p', { class: 'pedido-nota', text: nota }))
  if (entrada.criadoEm) {
    corpo.push(el('p', { class: 'pedido-nota', text: `Criado em ${formatarData(entrada.criadoEm)}` }))
  }
  if (entrada.observacao) {
    corpo.push(el('p', { class: 'pedido-obs', text: `Observação: ${entrada.observacao}` }))
  }
  if (!meu) {
    corpo.push(
      el(
        'div',
        { class: 'acoes-pedido' },
        el('button', {
          type: 'button',
          class: 'btn primario',
          'data-abrir-conta': 'sim',
          text: 'Entrar',
        }),
      ),
    )
  }
  return el('article', { class: 'pedido pendente', 'data-chave': entrada.chave }, corpo)
}

function renderPedidos() {
  const logado = Boolean(estado.conta?.token && estado.conta?.usuario)
  const uid = logado ? estado.conta.usuario.id : null

  const locais = estado.outbox
    .filter((e) => (logado ? e.usuarioId === uid : true))
    .slice()
    .sort((a, b) => String(b.criadoEm).localeCompare(String(a.criadoEm)))

  const servidor =
    logado && estado.pedidosCache && estado.pedidosCache.usuarioId === uid
      ? estado.pedidosCache.pedidos.slice().sort((a, b) => b.id - a.id)
      : []

  listaPedidos.replaceChildren()
  for (const entrada of locais) {
    listaPedidos.append(criarCartaoLocal(entrada, logado, uid))
  }
  for (const pedido of servidor) {
    listaPedidos.append(criarCartaoPedido(pedido))
  }

  pedidosDeslogado.hidden = logado
  pedidosAcoes.hidden = logado
  pedidosRodape.hidden = !logado
  btnAtualizar.hidden = !logado
  btnAtualizar.disabled = estado.atualizandoPedidos
  btnAtualizar.textContent = estado.atualizandoPedidos ? 'Atualizando…' : 'Atualizar'

  if (logado) {
    pedidosUsuario.textContent = `Conta de ${estado.conta.usuario.nome}`
    pedidosErro.hidden = !estado.erroPedidos
    pedidosErro.textContent = estado.erroPedidos || ''
    const carregando = estado.atualizandoPedidos && listaPedidos.childElementCount === 0
    pedidosCarregando.hidden = !carregando
    if (listaPedidos.childElementCount === 0 && !carregando) {
      listaPedidos.append(
        el('p', { class: 'estado-vazio', text: 'Você ainda não fez pedidos.' }),
      )
    }
  } else {
    pedidosCarregando.hidden = true
    pedidosErro.hidden = true
    pedidosErro.textContent = ''
  }
}

/* ---------- rotas e render ---------- */

function rotaDaHash() {
  const nome = location.hash.replace(/^#\/?/, '').split('?')[0]
  return ROTAS.includes(nome) ? nome : 'cardapio'
}

function renderRota() {
  for (const nome of ROTAS) {
    const secao = document.getElementById('view-' + nome)
    if (secao) secao.hidden = nome !== estado.rota
  }
  document.body.dataset.rota = estado.rota
  btnCarrinho.classList.toggle('ativo', estado.rota === 'carrinho')
  btnPedidos.classList.toggle('ativo', estado.rota === 'pedidos')
}

function aoMudarRota(focar = true) {
  const nova = rotaDaHash()
  const mudou = nova !== estado.rota
  estado.rota = nova
  renderRota()

  if (estado.rota === 'cardapio') {
    renderCardapio()
    if (!estado.cardapio && !estado.carregandoCardapio) carregarCardapio()
  } else if (estado.rota === 'carrinho') {
    renderCarrinho()
  } else if (estado.rota === 'conta') {
    if (mudou) esconderErroConta()
    renderConta()
  } else if (estado.rota === 'pedidos') {
    renderPedidos()
    if (estado.conta?.token) carregarPedidos()
  }

  if (mudou) window.scrollTo(0, 0)
  if (focar && mudou) {
    const titulo = document.querySelector(`#view-${estado.rota} h1`)
    if (titulo) titulo.focus({ preventScroll: true })
  }
}

function irPara(rota) {
  const alvo = '#/' + rota
  if (location.hash === alvo) {
    aoMudarRota(false)
  } else {
    location.hash = alvo
  }
}

function renderTudo() {
  renderOffline()
  renderBadge()
  renderCardapio()
  renderCarrinho()
  renderPedidos()
  renderConta()
}

/* ---------- eventos ---------- */

btnCarrinho.addEventListener('click', () => irPara('carrinho'))
btnPedidos.addEventListener('click', () => irPara('pedidos'))
linkPular.addEventListener('click', (ev) => {
  ev.preventDefault()
  conteudo.focus()
})

document.querySelectorAll('[data-ir]').forEach((botao) => {
  botao.addEventListener('click', () => irPara(botao.dataset.ir))
})

listaProdutos.addEventListener('click', (ev) => {
  const botao = ev.target.closest('[data-add]')
  if (!botao) return
  const id = Number(botao.dataset.add)
  if (Number.isInteger(id)) adicionarAoCarrinho(id)
})

itensCarrinho.addEventListener('click', (ev) => {
  const botao = ev.target.closest('button')
  if (!botao) return
  if (botao.dataset.mais) alterarQuantidade(Number(botao.dataset.mais), 1)
  else if (botao.dataset.menos) alterarQuantidade(Number(botao.dataset.menos), -1)
})

observacao.addEventListener('input', () => {
  estado.carrinho.observacao = observacao.value
  salvarCarrinho()
})

btnFazerPedido.addEventListener('click', fazerPedido)

formConta.addEventListener('submit', (ev) => {
  ev.preventDefault()
  enviarConta('entrar')
})
btnCriar.addEventListener('click', () => enviarConta('criar'))

btnContaVoltar.addEventListener('click', () => {
  const destino = estado.contaDestino
  estado.contaDestino = null
  esconderErroConta()
  irPara(destino === 'checkout' ? 'carrinho' : destino === 'pedidos' ? 'pedidos' : 'cardapio')
})

btnContaContinuar.addEventListener('click', () => {
  const destino = estado.contaDestino
  estado.contaDestino = null
  if (destino === 'checkout' && estado.carrinho.itens.length > 0) {
    criarEEnviarPedido()
  } else {
    irPara(destino === 'checkout' ? 'carrinho' : 'pedidos')
    if (estado.conta?.token) {
      processarOutbox()
      carregarPedidos()
    }
  }
})

btnContaSair.addEventListener('click', sairDaConta)
btnSair.addEventListener('click', sairDaConta)
btnEntrarPedidos.addEventListener('click', entrarParaPedidos)

btnAtualizar.addEventListener('click', () => {
  if (estado.conta?.token) carregarPedidos()
})

listaPedidos.addEventListener('click', (ev) => {
  const botao = ev.target.closest('button')
  if (!botao) return
  if (botao.dataset.reenviar) reenviarEntrada(botao.dataset.reenviar)
  else if (botao.dataset.voltarCarrinho) devolverAoCarrinho(botao.dataset.voltarCarrinho)
  else if (botao.dataset.remover) removerEntrada(botao.dataset.remover)
  else if (botao.dataset.abrirConta) entrarParaPedidos()
})

window.addEventListener('hashchange', () => aoMudarRota(true))

window.addEventListener('online', () => {
  definirOffline(false)
  carregarCardapio()
  processarOutbox()
  if (estado.rota === 'pedidos' && estado.conta?.token) carregarPedidos()
  renderPedidos()
})

window.addEventListener('offline', () => {
  definirOffline(true)
})

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return
  if (!estado.cardapio) carregarCardapio()
  if (estado.outbox.length > 0) processarOutbox()
  if (estado.rota === 'pedidos' && estado.conta?.token) carregarPedidos()
})

let ticksPedidos = 0
setInterval(() => {
  if (estado.offline && !estado.carregandoCardapio) {
    /* tenta de novo: a internet pode ter voltado sem avisar */
    carregarCardapio()
  }
  const temPendente =
    Boolean(estado.conta?.token) &&
    estado.outbox.some(
      (e) =>
        e.estado === 'pendente' && !e.bloqueado && e.usuarioId === estado.conta?.usuario?.id,
    )
  if (temPendente) processarOutbox()
  if (estado.rota === 'pedidos' && estado.conta?.token) {
    ticksPedidos += 1
    if (ticksPedidos % 2 === 0) carregarPedidos()
  } else {
    ticksPedidos = 0
  }
}, 4000)

/* ---------- início ---------- */

estado.rota = rotaDaHash()
renderRota()
renderTudo()

if (typeof navigator.onLine === 'boolean' && !navigator.onLine) {
  definirOffline(true)
}

carregarCardapio()
processarOutbox()
if (estado.rota === 'pedidos' && estado.conta?.token) carregarPedidos()

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/app/sw.js', { scope: '/app/' }).catch(() => {})
  })
}
