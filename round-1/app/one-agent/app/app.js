/* App do cliente da Forno Marejá — sem dependências, funciona offline. */
const CHAVES = {
  produtos: 'forno-mareja:produtos:v1',
  carrinho: 'forno-mareja:carrinho:v1',
  observacao: 'forno-mareja:observacao:v1',
  sessao: 'forno-mareja:sessao:v1',
  outbox: 'forno-mareja:outbox:v1',
  pedidos: (usuarioId) => `forno-mareja:pedidos:${usuarioId}:v1`,
}

const SITUACOES = {
  recebido: 'Recebido',
  preparando: 'Preparando',
  pronto: 'Pronto',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
}

const $ = (seletor, raiz = document) => raiz.querySelector(seletor)
const $$ = (seletor, raiz = document) => [...raiz.querySelectorAll(seletor)]

function ler(chave, padrao) {
  try {
    const bruto = localStorage.getItem(chave)
    return bruto == null ? padrao : JSON.parse(bruto)
  } catch {
    return padrao
  }
}

function gravar(chave, valor) {
  try {
    localStorage.setItem(chave, JSON.stringify(valor))
  } catch {
    /* Sem espaço ou storage bloqueado: o app segue funcionando nesta sessão. */
  }
}

function escapar(valor) {
  return String(valor ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function formatarPreco(centavos) {
  const valor = Number.isFinite(Number(centavos)) ? Math.round(Number(centavos)) : 0
  const sinal = valor < 0 ? '-' : ''
  const absoluto = Math.abs(valor)
  const reais = Math.floor(absoluto / 100)
  const resto = String(absoluto % 100).padStart(2, '0')
  return `${sinal}R$ ${reais},${resto}`
}

function formatarData(iso) {
  if (!iso) return ''
  const data = new Date(iso)
  if (Number.isNaN(data.getTime())) return ''
  return data.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function gerarChave() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID()
  }
  return `pedido-${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`
}

function normalizarCarrinho(valor) {
  const carrinho = {}
  if (valor && typeof valor === 'object' && !Array.isArray(valor)) {
    for (const [id, qtd] of Object.entries(valor)) {
      const quantidade = Math.floor(Number(qtd))
      if (Number.isSafeInteger(Number(id)) && Number.isFinite(quantidade) && quantidade > 0) {
        carrinho[String(Number(id))] = quantidade
      }
    }
  }
  return carrinho
}

function normalizarOutbox(valor) {
  if (!Array.isArray(valor)) return []
  return valor.filter(
    (entrada) =>
      entrada &&
      typeof entrada.chave === 'string' &&
      entrada.chave &&
      Number.isSafeInteger(entrada.usuarioId) &&
      Array.isArray(entrada.itens) &&
      entrada.itens.length > 0,
  )
}

const state = {
  produtos: Array.isArray(ler(CHAVES.produtos, [])) ? ler(CHAVES.produtos, []) : [],
  carrinho: normalizarCarrinho(ler(CHAVES.carrinho, {})),
  observacao: typeof ler(CHAVES.observacao, '') === 'string' ? ler(CHAVES.observacao, '') : '',
  sessao: ler(CHAVES.sessao, null),
  outbox: normalizarOutbox(ler(CHAVES.outbox, [])),
  pedidos: [],
  offline: typeof navigator !== 'undefined' && navigator.onLine === false,
  view: 'cardapio',
  acaoConta: null,
  contaVoltar: 'cardapio',
  autenticando: false,
  erroConta: '',
  mensagemCarrinho: '',
  mensagemCarrinhoTipo: '',
  mensagemPedidos: '',
  mensagemPedidosTipo: '',
  toastTimer: null,
}

if (!state.sessao || !state.sessao.token || !state.sessao.usuario) state.sessao = null
if (state.sessao) {
  const salvo = ler(CHAVES.pedidos(state.sessao.usuario.id), [])
  state.pedidos = Array.isArray(salvo) ? salvo : []
}

/* ---------- API e estado de conexão ---------- */

class FalhaDeRede extends Error {}

function marcarOffline(offline) {
  const mudou = state.offline !== offline
  state.offline = offline
  const banner = $('#banner-offline')
  if (banner) banner.hidden = !offline
  document.body.classList.toggle('offline', offline)
  if (mudou) render()
}

async function api(caminho, { method = 'GET', body, token } = {}) {
  let resposta
  try {
    resposta = await fetch(caminho, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    })
  } catch {
    marcarOffline(true)
    throw new FalhaDeRede('Sem conexão com a API.')
  }

  marcarOffline(false)
  let dados = null
  try {
    dados = await resposta.json()
  } catch {
    dados = null
  }
  return { ok: resposta.ok, status: resposta.status, data: dados }
}

function salvarOutbox() {
  gravar(CHAVES.outbox, state.outbox)
}

function salvarCarrinho() {
  gravar(CHAVES.carrinho, state.carrinho)
}

function salvarObservacao() {
  gravar(CHAVES.observacao, state.observacao)
}

function salvarPedidosCache(usuarioId, pedidos) {
  gravar(CHAVES.pedidos(usuarioId), pedidos)
}

/* ---------- Dados ---------- */

function acharProduto(id) {
  return state.produtos.find((produto) => Number(produto.id) === Number(id))
}

function itensDoCarrinho() {
  return Object.entries(state.carrinho)
    .map(([id, quantidade]) => {
      const produto = acharProduto(id) || {
        id: Number(id),
        nome: 'Produto indisponível',
        precoCentavos: 0,
        estoque: 0,
        indisponivel: true,
      }
      return { produto, quantidade }
    })
    .filter((item) => item.quantidade > 0)
}

function quantidadeNoCarrinho() {
  return Object.values(state.carrinho).reduce((soma, qtd) => soma + qtd, 0)
}

function totalDoCarrinho() {
  return itensDoCarrinho().reduce(
    (soma, { produto, quantidade }) => soma + Number(produto.precoCentavos || 0) * quantidade,
    0,
  )
}

function pendentesDoUsuario(usuarioId) {
  return state.outbox.filter((entrada) => entrada.usuarioId === usuarioId)
}

/* ---------- Renderização ---------- */

function render() {
  renderTopo()
  renderViews()
  renderCardapio()
  renderCarrinho()
  renderConta()
  renderPedidos()
}

function renderTopo() {
  const banner = $('#banner-offline')
  if (banner) banner.hidden = !state.offline
  const badge = $('#badge-carrinho')
  if (badge) {
    const total = quantidadeNoCarrinho()
    badge.textContent = String(total)
    badge.hidden = total === 0
  }
}

function renderViews() {
  for (const nome of ['cardapio', 'carrinho', 'conta', 'pedidos']) {
    const secao = $(`#view-${nome}`)
    if (secao) secao.hidden = state.view !== nome
  }
}

function renderCardapio() {
  const lista = $('#lista-produtos')
  if (!lista) return
  const status = $('#status-cardapio')
  if (status) {
    if (state.offline && state.produtos.length > 0) {
      status.textContent = 'Cardápio salvo'
      status.hidden = false
    } else {
      status.hidden = true
    }
  }

  if (!Array.isArray(state.produtos) || state.produtos.length === 0) {
    lista.innerHTML = `<div class="vazio"><p>${
      state.offline
        ? 'O cardápio vai aparecer aqui assim que a internet voltar.'
        : 'Carregando cardápio…'
    }</p></div>`
    return
  }

  const grupos = new Map()
  for (const produto of state.produtos) {
    const categoria = produto.categoria || 'Outros'
    if (!grupos.has(categoria)) grupos.set(categoria, [])
    grupos.get(categoria).push(produto)
  }

  lista.innerHTML = [...grupos.entries()]
    .map(([categoria, produtos]) => {
      const cards = produtos
        .map((produto) => {
          const esgotado = !(Number(produto.estoque) > 0)
          const estoqueBaixo =
            !esgotado && Number(produto.estoque) <= 5
              ? `<span class="baixo-estoque">Últimas ${Number(produto.estoque)} unidades</span>`
              : ''
          const botao = esgotado
            ? '<button type="button" class="btn-adicionar" disabled>Esgotado</button>'
            : `<button type="button" class="btn-adicionar" data-adicionar="${escapar(produto.id)}">Adicionar</button>`
          return `<article class="produto" data-produto="${escapar(produto.id)}">
            <div>
              <h3>${escapar(produto.nome)}</h3>
              <span class="preco">${formatarPreco(produto.precoCentavos)}</span>
              ${estoqueBaixo}
            </div>
            ${botao}
          </article>`
        })
        .join('')

      return `<section class="categoria-produtos" aria-label="${escapar(categoria)}">
        <h2>${escapar(categoria)}</h2>
        <div class="grade-produtos">${cards}</div>
      </section>`
    })
    .join('')
}

function renderCarrinho() {
  const itens = itensDoCarrinho()
  const vazio = itens.length === 0
  const areaVazia = $('#carrinho-vazio')
  const conteudo = $('#carrinho-conteudo')
  const ul = $('#carrinho-itens')
  if (!areaVazia || !conteudo || !ul) return

  areaVazia.hidden = !vazio
  conteudo.hidden = vazio

  if (!vazio) {
    ul.innerHTML = itens
      .map(({ produto, quantidade }) => {
        const id = escapar(produto.id)
        const subtotal = Number(produto.precoCentavos || 0) * quantidade
        const indisponivel = produto.indisponivel
          ? ' <span class="baixo-estoque">(indisponível)</span>'
          : ''
        return `<li class="item-carrinho" data-item="${id}">
          <div>
            <h3>${escapar(produto.nome)}${indisponivel}</h3>
            <p class="preco-unitario">${formatarPreco(produto.precoCentavos)} cada</p>
          </div>
          <div class="quantidade">
            <button type="button" class="qtd-btn" data-menos="${id}">−</button>
            <span class="qtd-valor">${quantidade}</span>
            <button type="button" class="qtd-btn" data-mais="${id}">+</button>
          </div>
          <div class="item-subtotal">Subtotal: ${formatarPreco(subtotal)}</div>
        </li>`
      })
      .join('')
  }

  const totalEl = $('#carrinho-total')
  if (totalEl) totalEl.textContent = formatarPreco(totalDoCarrinho())

  const botaoPedido = $('#btn-fazer-pedido')
  if (botaoPedido) botaoPedido.disabled = vazio

  const msgEl = $('#carrinho-msg')
  if (msgEl) {
    msgEl.hidden = !state.mensagemCarrinho
    msgEl.textContent = state.mensagemCarrinho
    msgEl.className = `mensagem ${state.mensagemCarrinhoTipo || ''}`.trim()
  }

  const dica = $('#dica-carrinho')
  if (dica) {
    if (!state.sessao) {
      dica.textContent = 'Você entra ou cria sua conta na hora de fazer o pedido.'
    } else if (state.offline) {
      dica.textContent =
        'Você está sem conexão agora: o pedido fica guardado e é enviado quando a internet voltar.'
    } else {
      dica.textContent = `Pedido como ${state.sessao.usuario.nome}.`
    }
  }

  const campoObservacao = $('#campo-observacao')
  if (campoObservacao && document.activeElement !== campoObservacao) {
    campoObservacao.value = state.observacao
  }
}

function renderConta() {
  const form = $('#form-conta')
  const logada = $('#conta-logada')
  if (!form || !logada) return

  if (state.sessao) {
    form.hidden = true
    logada.hidden = false
    const nomeEl = $('#conta-nome')
    const emailEl = $('#conta-email')
    if (nomeEl) nomeEl.textContent = state.sessao.usuario.nome
    if (emailEl) emailEl.textContent = state.sessao.usuario.email
    return
  }

  form.hidden = false
  logada.hidden = true

  const dica = $('#dica-conta')
  if (dica) {
    dica.textContent =
      state.acaoConta === 'pedidos'
        ? 'Entre ou crie sua conta para ver seus pedidos.'
        : 'Entre ou crie sua conta para fazer o pedido.'
  }

  const erro = $('#conta-erro')
  if (erro) {
    erro.hidden = !state.erroConta
    erro.textContent = state.erroConta
  }

  const btnEntrar = $('#btn-entrar')
  const btnCadastrar = $('#btn-cadastrar')
  if (btnEntrar) btnEntrar.disabled = state.autenticando
  if (btnCadastrar) btnCadastrar.disabled = state.autenticando
}

function renderPedidos() {
  const lista = $('#lista-pedidos')
  const vazio = $('#pedidos-vazio')
  const msgEl = $('#pedidos-msg')
  const ola = $('#ola-pedidos')
  if (!lista || !vazio) return

  if (ola) {
    ola.textContent = state.sessao ? `Olá, ${state.sessao.usuario.nome}` : ''
  }

  if (msgEl) {
    msgEl.hidden = !state.mensagemPedidos
    msgEl.textContent = state.mensagemPedidos
    msgEl.className = `mensagem ${state.mensagemPedidosTipo || ''}`.trim()
  }

  const pendentes = state.sessao ? pendentesDoUsuario(state.sessao.usuario.id) : []
  const pedidos = Array.isArray(state.pedidos) ? state.pedidos : []
  const temAlgo = pendentes.length > 0 || pedidos.length > 0

  vazio.hidden = temAlgo
  if (!temAlgo) {
    const texto = vazio.querySelector('p')
    if (texto) {
      texto.textContent = state.offline
        ? 'Você está sem conexão agora. Seus pedidos aparecem aqui quando a internet voltar.'
        : 'Você ainda não fez pedidos.'
    }
    lista.innerHTML = ''
    return
  }

  const cardsPendentes = [...pendentes]
    .reverse()
    .map((entrada) => {
      const detalhes = Array.isArray(entrada.itensDetalhe)
        ? entrada.itensDetalhe
        : (entrada.itens || []).map((item) => ({ nome: 'Produto', quantidade: item.quantidade }))
      const total =
        entrada.totalCentavos != null
          ? entrada.totalCentavos
          : detalhes.reduce(
              (soma, item) =>
                soma + Number(item.precoCentavos || 0) * Number(item.quantidade || 0),
              0,
            )
      const itensHtml = detalhes
        .map(
          (item) =>
            `<li>${Number(item.quantidade) || 0}× ${escapar(item.nome || 'Produto')}${
              item.precoCentavos != null
                ? ` — ${formatarPreco(Number(item.precoCentavos) * Number(item.quantidade))}`
                : ''
            }</li>`,
        )
        .join('')
      return `<article class="pedido pedido-pendente" data-chave="${escapar(entrada.chave)}">
        <div class="pedido-topo">
          <h2>Pedido pendente</h2>
          <span class="situacao situacao-pendente">Pendente</span>
        </div>
        <p class="pedido-total">Total: ${formatarPreco(total)}</p>
        ${itensHtml ? `<ul class="pedido-itens">${itensHtml}</ul>` : ''}
        ${
          entrada.observacao
            ? `<p class="pedido-obs">Observação: ${escapar(entrada.observacao)}</p>`
            : ''
        }
        <p class="pedido-dica">${
          state.offline
            ? 'Aguardando a internet voltar para enviar.'
            : 'Enviando o pedido…'
        }</p>
      </article>`
    })
    .join('')

  const cardsPedidos = pedidos
    .map((pedido) => {
      const situacao = String(pedido.situacao || 'recebido')
      const rotulo = SITUACOES[situacao] || situacao
      const itensHtml = Array.isArray(pedido.itens)
        ? pedido.itens
            .map(
              (item) =>
                `<li>${Number(item.quantidade) || 0}× ${escapar(item.nome)}${
                  item.precoCentavos != null
                    ? ` — ${formatarPreco(Number(item.precoCentavos) * Number(item.quantidade))}`
                    : ''
                }</li>`,
            )
            .join('')
        : ''
      const data = formatarData(pedido.criadoEm)
      return `<article class="pedido" data-pedido="${escapar(pedido.id)}">
        <div class="pedido-topo">
          <h2>Pedido ${escapar(pedido.id)}</h2>
          <span class="situacao situacao-${escapar(situacao)}">${escapar(rotulo)}</span>
        </div>
        <p class="pedido-total">Total: ${formatarPreco(pedido.totalCentavos)}</p>
        ${itensHtml ? `<ul class="pedido-itens">${itensHtml}</ul>` : ''}
        ${
          pedido.observacao
            ? `<p class="pedido-obs">Observação: ${escapar(pedido.observacao)}</p>`
            : ''
        }
        ${data ? `<p class="pedido-data">Feito em ${escapar(data)}</p>` : ''}
      </article>`
    })
    .join('')

  lista.innerHTML = cardsPendentes + cardsPedidos
}

function atualizarBadge() {
  renderTopo()
}

function mostrarView(view) {
  state.view = view
  render()
  try {
    window.scrollTo({ top: 0, behavior: 'auto' })
  } catch {
    /* ok */
  }
}

let toastTimer = null
function mostrarToast(mensagem) {
  const toast = $('#toast')
  if (!toast) return
  toast.textContent = mensagem
  toast.hidden = false
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    toast.hidden = true
  }, 3200)
}

/* ---------- Cardápio e carrinho ---------- */

function adicionarAoCarrinho(produtoId) {
  const produto = acharProduto(produtoId)
  if (!produto || !(Number(produto.estoque) > 0)) return
  const id = String(produto.id)
  state.carrinho[id] = (state.carrinho[id] || 0) + 1
  salvarCarrinho()
  state.mensagemCarrinho = ''
  state.mensagemCarrinhoTipo = ''
  atualizarBadge()
  renderCarrinho()
  mostrarToast(`${produto.nome} no carrinho`)
}

function alterarQuantidade(produtoId, delta) {
  const id = String(produtoId)
  const atual = state.carrinho[id] || 0
  const nova = atual + delta
  if (nova <= 0) delete state.carrinho[id]
  else state.carrinho[id] = nova
  salvarCarrinho()
  renderTopo()
  renderCarrinho()
}

/* ---------- Conta ---------- */

function abrirConta(acao) {
  state.acaoConta = acao
  state.contaVoltar = state.view === 'conta' ? 'cardapio' : state.view
  state.erroConta = ''
  mostrarView('conta')
}

async function autenticar(tipo) {
  if (state.autenticando) return
  const nome = $('#campo-nome')?.value.trim() ?? ''
  const email = $('#campo-email')?.value.trim() ?? ''
  const senha = $('#campo-senha')?.value ?? ''

  state.autenticando = true
  state.erroConta = ''
  renderConta()

  let resposta
  try {
    resposta = await api(tipo === 'cadastro' ? '/api/cadastro' : '/api/login', {
      method: 'POST',
      body: tipo === 'cadastro' ? { nome, email, senha } : { email, senha },
    })
  } catch {
    state.autenticando = false
    state.erroConta = 'Você está sem conexão agora. Tente de novo quando a internet voltar.'
    renderConta()
    return
  }

  state.autenticando = false

  if (!resposta.ok || !resposta.data?.token) {
    state.erroConta = resposta.data?.erro || 'Não foi possível entrar agora. Tente de novo.'
    renderConta()
    return
  }

  state.sessao = { token: resposta.data.token, usuario: resposta.data.usuario }
  gravar(CHAVES.sessao, state.sessao)
  const salvo = ler(CHAVES.pedidos(state.sessao.usuario.id), [])
  state.pedidos = Array.isArray(salvo) ? salvo : []
  state.erroConta = ''
  const campoSenha = $('#campo-senha')
  if (campoSenha) campoSenha.value = ''

  const acao = state.acaoConta
  state.acaoConta = null

  if (acao === 'pedido') {
    await iniciarPedido()
    return
  }

  mostrarView('pedidos')
  await Promise.allSettled([enviarPendentes(), carregarPedidos()])
}

function sairDaConta() {
  if (!state.sessao) return
  if (pendentesDoUsuario(state.sessao.usuario.id).length > 0) {
    mostrarToast('Tem um pedido aguardando envio. Conecte-se para acompanhar.')
    return
  }
  try {
    localStorage.removeItem(CHAVES.sessao)
  } catch {
    /* ok */
  }
  state.sessao = null
  state.pedidos = []
  state.acaoConta = null
  mostrarView('cardapio')
}

/* ---------- Pedido e fila de envio (outbox) ---------- */

async function iniciarPedido() {
  if (!state.sessao) {
    abrirConta('pedido')
    return
  }

  const itensCarrinho = itensDoCarrinho()
  if (itensCarrinho.length === 0) {
    state.mensagemCarrinho = 'Seu carrinho está vazio.'
    state.mensagemCarrinhoTipo = 'erro'
    renderCarrinho()
    return
  }

  const itens = itensCarrinho.map(({ produto, quantidade }) => ({
    produtoId: Number(produto.id),
    quantidade,
  }))
  const itensDetalhe = itensCarrinho.map(({ produto, quantidade }) => ({
    produtoId: Number(produto.id),
    nome: produto.nome,
    quantidade,
    precoCentavos: Number(produto.precoCentavos || 0),
  }))
  const totalCentavos = totalDoCarrinho()

  // A chave nasce junto com o pedido e é persistida antes de qualquer envio.
  const entrada = {
    chave: gerarChave(),
    usuarioId: state.sessao.usuario.id,
    token: state.sessao.token,
    itens,
    itensDetalhe,
    totalCentavos,
    observacao: state.observacao.trim(),
    criadoEm: new Date().toISOString(),
  }

  state.outbox.push(entrada)
  salvarOutbox()

  state.carrinho = {}
  salvarCarrinho()
  state.observacao = ''
  salvarObservacao()
  const campoObservacao = $('#campo-observacao')
  if (campoObservacao) campoObservacao.value = ''
  state.mensagemCarrinho = ''
  state.mensagemCarrinhoTipo = ''
  state.mensagemPedidos = ''
  state.mensagemPedidosTipo = ''

  mostrarView('pedidos')
  await enviarPendentes()
}

let sincronizando = false

function removerDaOutbox(chave) {
  state.outbox = state.outbox.filter((entrada) => entrada.chave !== chave)
  salvarOutbox()
}

function guardarPedidoConfirmado(entrada, pedido) {
  if (!pedido || !Number.isSafeInteger(Number(pedido.id))) return
  const usuarioId = entrada.usuarioId
  const atual = state.sessao?.usuario?.id === usuarioId ? state.pedidos : ler(CHAVES.pedidos(usuarioId), [])
  const lista = Array.isArray(atual) ? atual : []
  const semDuplicado = lista.filter((item) => Number(item.id) !== Number(pedido.id))
  const novaLista = [pedido, ...semDuplicado]
  salvarPedidosCache(usuarioId, novaLista)
  if (state.sessao?.usuario?.id === usuarioId) state.pedidos = novaLista
}

function restaurarCarrinho(entrada) {
  for (const item of entrada.itens || []) {
    const id = String(Number(item.produtoId))
    const quantidade = Math.floor(Number(item.quantidade))
    if (Number.isSafeInteger(Number(id)) && quantidade > 0) {
      state.carrinho[id] = (state.carrinho[id] || 0) + quantidade
    }
  }
  salvarCarrinho()
  if (entrada.observacao && !state.observacao) {
    state.observacao = entrada.observacao
    salvarObservacao()
    const campo = $('#campo-observacao')
    if (campo) campo.value = state.observacao
  }
}

async function enviarUma(entrada) {
  const token =
    state.sessao && state.sessao.usuario.id === entrada.usuarioId
      ? state.sessao.token
      : entrada.token
  if (!token) return 'parar'

  let resposta
  try {
    resposta = await api('/api/pedidos', {
      method: 'POST',
      token,
      body: {
        itens: entrada.itens.map((item) => ({
          produtoId: item.produtoId,
          quantidade: item.quantidade,
        })),
        ...(entrada.observacao ? { observacao: entrada.observacao } : {}),
        chave: entrada.chave,
      },
    })
  } catch {
    // Falha de rede: mantém o pedido na fila com a mesma chave para reenviar.
    return 'parar'
  }

  if (resposta.ok) {
    removerDaOutbox(entrada.chave)
    guardarPedidoConfirmado(entrada, resposta.data)
    const id = resposta.data?.id
    mostrarToast(id ? `Pedido ${id} confirmado!` : 'Pedido confirmado!')
    return 'confirmado'
  }

  if (resposta.status === 401) {
    if (state.sessao && state.sessao.usuario.id === entrada.usuarioId) {
      state.mensagemPedidos = 'Entre de novo na sua conta para enviar o pedido pendente.'
      state.mensagemPedidosTipo = 'erro'
    }
    return 'parar'
  }

  if ([400, 404, 409, 422].includes(resposta.status)) {
    // A API recusou de vez: devolve os itens ao carrinho para o cliente ajustar.
    removerDaOutbox(entrada.chave)
    restaurarCarrinho(entrada)
    const erro = resposta.data?.erro || 'Não deu para fazer o pedido.'
    state.mensagemCarrinho = erro
    state.mensagemCarrinhoTipo = 'erro'
    state.mensagemPedidos = erro
    state.mensagemPedidosTipo = 'erro'
    mostrarToast(erro)
    return 'retirado'
  }

  // 5xx ou outro erro temporário: tenta de novo mais tarde com a mesma chave.
  return 'parar'
}

async function enviarPendentes() {
  if (sincronizando) return
  if (state.outbox.length === 0) return
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    marcarOffline(true)
    return
  }

  sincronizando = true
  let confirmouAlgum = false
  let parar = false
  try {
    while (state.outbox.length > 0 && !parar) {
      const entrada = state.outbox[0]
      const resultado = await enviarUma(entrada)
      if (resultado === 'confirmado') {
        confirmouAlgum = true
        render()
      } else if (resultado === 'retirado') {
        render()
        if (state.view === 'carrinho' || state.view === 'pedidos') renderCarrinho()
        parar = true
      } else {
        parar = true
      }
    }
  } finally {
    sincronizando = false
    render()
  }

  if (confirmouAlgum) {
    await Promise.allSettled([
      carregarProdutos(),
      state.sessao ? carregarPedidos() : Promise.resolve(),
    ])
  }
}

/* ---------- Carregar da API ---------- */

async function carregarProdutos() {
  try {
    const resposta = await api('/api/produtos')
    if (resposta.ok && Array.isArray(resposta.data)) {
      state.produtos = resposta.data
      gravar(CHAVES.produtos, estadoProdutosParaSalvar(state.produtos))
      renderCardapio()
      renderCarrinho()
    }
  } catch {
    /* Mantém o cardápio salvo; o banner já avisa que está sem internet. */
  }
}

function estadoProdutosParaSalvar(produtos) {
  return produtos.map((produto) => ({
    id: produto.id,
    nome: produto.nome,
    categoria: produto.categoria,
    precoCentavos: produto.precoCentavos,
    estoque: produto.estoque,
  }))
}

async function carregarPedidos() {
  if (!state.sessao) return
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    marcarOffline(true)
    return
  }
  try {
    const resposta = await api('/api/pedidos', { token: state.sessao.token })
    if (resposta.ok && Array.isArray(resposta.data)) {
      state.pedidos = resposta.data
      salvarPedidosCache(state.sessao.usuario.id, state.pedidos)
      state.mensagemPedidos = ''
      state.mensagemPedidosTipo = ''
      if (state.view === 'pedidos') renderPedidos()
    } else if (resposta.status === 401) {
      state.mensagemPedidos = resposta.data?.erro || 'Entre de novo na sua conta para ver seus pedidos.'
      state.mensagemPedidosTipo = 'erro'
      if (state.view === 'pedidos') renderPedidos()
    }
  } catch {
    /* Mantém os pedidos salvos no aparelho. */
  }
}

/* ---------- Eventos ---------- */

function ligarEventos() {
  $('#btn-inicio')?.addEventListener('click', () => mostrarView('cardapio'))
  $('#btn-carrinho')?.addEventListener('click', () => mostrarView('carrinho'))
  $('#btn-meus-pedidos')?.addEventListener('click', () => {
    if (!state.sessao) {
      abrirConta('pedidos')
      return
    }
    state.mensagemPedidos = ''
    state.mensagemPedidosTipo = ''
    mostrarView('pedidos')
    Promise.allSettled([enviarPendentes(), carregarPedidos()])
  })

  $('#lista-produtos')?.addEventListener('click', (evento) => {
    const botao = evento.target.closest('[data-adicionar]')
    if (!botao) return
    adicionarAoCarrinho(botao.dataset.adicionar)
  })

  $('#carrinho-itens')?.addEventListener('click', (evento) => {
    const mais = evento.target.closest('[data-mais]')
    if (mais) {
      alterarQuantidade(mais.dataset.mais, 1)
      return
    }
    const menos = evento.target.closest('[data-menos]')
    if (menos) alterarQuantidade(menos.dataset.menos, -1)
  })

  $('#campo-observacao')?.addEventListener('input', (evento) => {
    state.observacao = evento.target.value
    salvarObservacao()
  })

  $('#btn-fazer-pedido')?.addEventListener('click', () => {
    iniciarPedido()
  })

  document.addEventListener('click', (evento) => {
    if (evento.target.closest('[data-ir-cardapio]')) mostrarView('cardapio')
  })

  $('#btn-voltar-conta')?.addEventListener('click', () => {
    const voltar = state.contaVoltar || 'cardapio'
    state.acaoConta = null
    state.erroConta = ''
    mostrarView(voltar)
  })

  $('#form-conta')?.addEventListener('submit', (evento) => {
    evento.preventDefault()
    autenticar('login')
  })

  $('#btn-cadastrar')?.addEventListener('click', () => autenticar('cadastro'))

  for (const campo of ['#campo-nome', '#campo-email', '#campo-senha']) {
    $(campo)?.addEventListener('input', () => {
      if (state.erroConta) {
        state.erroConta = ''
        const erro = $('#conta-erro')
        if (erro) erro.hidden = true
      }
    })
  }

  $('#btn-sair')?.addEventListener('click', sairDaConta)

  $('#btn-atualizar')?.addEventListener('click', async () => {
    const botao = $('#btn-atualizar')
    if (botao) botao.disabled = true
    try {
      await enviarPendentes()
      await Promise.allSettled([carregarProdutos(), carregarPedidos()])
      if (!state.offline) mostrarToast('Pedidos atualizados')
    } finally {
      if (botao) botao.disabled = false
    }
  })

  window.addEventListener('offline', () => marcarOffline(true))
  window.addEventListener('online', () => {
    marcarOffline(false)
    Promise.allSettled([
      carregarProdutos(),
      enviarPendentes().then(() => (state.sessao ? carregarPedidos() : undefined)),
    ])
  })

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    if (navigator.onLine === false) return
    if (state.outbox.length) enviarPendentes()
    if (state.view === 'pedidos' && state.sessao) carregarPedidos()
  })

  setInterval(() => {
    if (navigator.onLine === false) return
    if (state.outbox.length) enviarPendentes()
    if (state.view === 'pedidos' && state.sessao) carregarPedidos()
  }, 6000)
}

function registrarServiceWorker() {
  if (!('serviceWorker' in navigator) || !navigator.serviceWorker?.register) return
  navigator.serviceWorker.register('./sw.js').catch(() => {
    /* O app continua funcionando; só não fica instalável/offline no primeiro acesso. */
  })
}

async function iniciar() {
  const campoObservacao = $('#campo-observacao')
  if (campoObservacao) campoObservacao.value = state.observacao

  ligarEventos()
  render()
  registrarServiceWorker()

  await Promise.allSettled([
    carregarProdutos(),
    (async () => {
      if (state.outbox.length) await enviarPendentes()
      if (state.sessao) await carregarPedidos()
    })(),
  ])
}

iniciar()
