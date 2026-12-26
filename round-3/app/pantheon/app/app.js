'use strict'

/* App do cliente da Forno Marejá.
 * Tudo roda no navegador e conversa com a API em /api/.
 * O cardápio, o carrinho, a sessão e os pedidos ficam guardados no aparelho
 * para funcionar sem internet. Cada pedido tem uma chave própria e só sai da
 * fila depois que a API confirma — repetir o envio nunca cria outro pedido. */

const CHAVES = {
  produtos: 'mareja_produtos_v1',
  carrinho: 'mareja_carrinho_v1',
  observacao: 'mareja_observacao_v1',
  sessao: 'mareja_sessao_v1',
  pendentes: 'mareja_pendentes_v1',
  pedidos: 'mareja_pedidos_v1',
}

const ROTAS = ['cardapio', 'carrinho', 'pedidos', 'conta']
const NOMES_ROTAS = {
  cardapio: 'Cardápio',
  carrinho: 'Carrinho',
  pedidos: 'Meus pedidos',
  conta: 'Conta',
}
const SITUACOES = {
  recebido: 'Recebido',
  preparando: 'Preparando',
  pronto: 'Pronto',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
}

/* ---------- utilidades ---------- */

function esc(valor) {
  return String(valor ?? '').replace(/[&<>"']/g, (c) => {
    if (c === '&') return '&amp;'
    if (c === '<') return '&lt;'
    if (c === '>') return '&gt;'
    if (c === '"') return '&quot;'
    return '&#39;'
  })
}

function dinheiro(centavos) {
  const numero = Number.isFinite(Number(centavos)) ? Math.round(Number(centavos)) : 0
  const sinal = numero < 0 ? '-' : ''
  const absoluto = Math.abs(numero)
  const inteiros = String(Math.floor(absoluto / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  const centavosTexto = String(absoluto % 100).padStart(2, '0')
  return `${sinal}R$ ${inteiros},${centavosTexto}`
}

function formatarData(iso) {
  const data = new Date(iso)
  if (Number.isNaN(data.getTime())) return ''
  try {
    return data.toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return ''
  }
}

function criarChave() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = crypto.getRandomValues(new Uint8Array(16))
      return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
    }
  } catch {
    /* segue para o plano B */
  }
  return `pedido-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`
}

/* ---------- armazenamento local ---------- */

function ler(chave, padrao) {
  try {
    const texto = window.localStorage.getItem(chave)
    if (texto === null) return padrao
    const valor = JSON.parse(texto)
    return valor === null || valor === undefined ? padrao : valor
  } catch {
    return padrao
  }
}

function gravar(chave, valor) {
  try {
    window.localStorage.setItem(chave, JSON.stringify(valor))
  } catch {
    /* armazenamento cheio ou bloqueado: o app segue funcionando na memória */
  }
}

function remover(chave) {
  try {
    window.localStorage.removeItem(chave)
  } catch {
    /* ignora */
  }
}

function normalizarProdutos(lista) {
  if (!Array.isArray(lista)) return []
  return lista
    .filter((p) => p && Number.isInteger(Number(p.id)))
    .map((p) => ({
      id: Number(p.id),
      nome: String(p.nome ?? ''),
      categoria: String(p.categoria ?? ''),
      precoCentavos: Number.isFinite(Number(p.precoCentavos)) ? Math.max(0, Math.round(Number(p.precoCentavos))) : 0,
      estoque: Number.isFinite(Number(p.estoque)) ? Math.max(0, Math.trunc(Number(p.estoque))) : 0,
    }))
    .filter((p) => p.nome)
}

function normalizarCarrinho(obj) {
  const saida = {}
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return saida
  for (const [chave, valor] of Object.entries(obj)) {
    const id = Number(chave)
    const quantidade = Number(valor)
    if (Number.isInteger(id) && id > 0 && Number.isInteger(quantidade) && quantidade > 0)
      saida[id] = quantidade
  }
  return saida
}

function normalizarSessao(sessao) {
  if (!sessao || typeof sessao !== 'object' || Array.isArray(sessao)) return null
  if (typeof sessao.token !== 'string' || !sessao.token) return null
  if (!sessao.usuario || typeof sessao.usuario !== 'object') return null
  const u = sessao.usuario
  if (!Number.isInteger(Number(u.id))) return null
  return {
    token: sessao.token,
    usuario: {
      id: Number(u.id),
      nome: String(u.nome ?? ''),
      email: String(u.email ?? ''),
      papel: String(u.papel ?? 'cliente'),
    },
  }
}

function normalizarPendentes(lista) {
  if (!Array.isArray(lista)) return []
  return lista
    .filter((p) => p && typeof p.chave === 'string' && p.chave && Number.isInteger(Number(p.usuarioId)))
    .map((p) => ({
      chave: String(p.chave),
      criadoEm: typeof p.criadoEm === 'string' ? p.criadoEm : new Date().toISOString(),
      usuarioId: Number(p.usuarioId),
      itens: Array.isArray(p.itens)
        ? p.itens
            .filter((i) => i && Number.isInteger(Number(i.produtoId)) && Number.isInteger(Number(i.quantidade)))
            .map((i) => ({
              produtoId: Number(i.produtoId),
              nome: String(i.nome ?? ''),
              quantidade: Number(i.quantidade),
              precoCentavos: Number.isFinite(Number(i.precoCentavos)) ? Math.round(Number(i.precoCentavos)) : 0,
            }))
            .filter((i) => i.quantidade > 0)
        : [],
      totalCentavos: Number.isFinite(Number(p.totalCentavos)) ? Math.round(Number(p.totalCentavos)) : 0,
      observacao: typeof p.observacao === 'string' && p.observacao.trim() ? p.observacao : null,
      status: p.status === 'erro' ? 'erro' : 'aguardando',
      erro: typeof p.erro === 'string' ? p.erro : null,
      erroHttp: Number.isInteger(Number(p.erroHttp)) && Number(p.erroHttp) > 0 ? Number(p.erroHttp) : null,
    }))
    .filter((p) => p.itens.length > 0)
}

function normalizarPedidosCache(obj) {
  const saida = {}
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return saida
  for (const [chave, lista] of Object.entries(obj)) if (Array.isArray(lista)) saida[chave] = lista
  return saida
}

function rotaAtual() {
  const achou = /^#\/([a-z]+)/.exec(window.location.hash)
  return achou && ROTAS.includes(achou[1]) ? achou[1] : 'cardapio'
}

/* ---------- estado ---------- */

class FalhaApi extends Error {
  constructor(mensagem, status = 0, rede = false) {
    super(mensagem)
    this.name = 'FalhaApi'
    this.status = status
    this.rede = rede
  }
}

const produtosIniciais = normalizarProdutos(ler(CHAVES.produtos, []))
const observacaoSalva = ler(CHAVES.observacao, '')

const estado = {
  view: rotaAtual(),
  produtos: produtosIniciais,
  produtosCarregados: produtosIniciais.length > 0,
  erroProdutos: null,
  carrinho: normalizarCarrinho(ler(CHAVES.carrinho, {})),
  observacao: typeof observacaoSalva === 'string' ? observacaoSalva : '',
  avisoCarrinho: null,
  sessao: normalizarSessao(ler(CHAVES.sessao, null)),
  sessaoInvalida: false,
  pendentes: normalizarPendentes(ler(CHAVES.pendentes, [])),
  pedidosCache: normalizarPedidosCache(ler(CHAVES.pedidos, {})),
  erroPedidos: null,
  pedidosCarregando: false,
  offline: false,
  enviando: new Set(),
  enviandoPendentes: false,
  temNovoEnvio: false,
  contaForm: { nome: '', email: '', senha: '' },
  contaErro: null,
  contaAviso: null,
  contaOcupada: false,
  pedidoAposConta: false,
  voltarPara: null,
  installPrompt: null,
}

let carregandoProdutos = false
let produtosDeNovo = false
let carregandoPedidos = false
let pedidosDeNovo = false

/* ---------- internet ---------- */

function atualizarBannerOffline() {
  let banner = document.getElementById('aviso-offline')
  if (!estado.offline) {
    if (banner) banner.remove()
    return
  }
  if (banner) return
  banner = document.createElement('div')
  banner.id = 'aviso-offline'
  banner.className = 'aviso-offline'
  banner.setAttribute('role', 'status')
  banner.setAttribute('aria-live', 'polite')
  const titulo = document.createElement('strong')
  titulo.textContent = 'Sem internet'
  const detalhe = document.createElement('span')
  detalhe.textContent =
    'O cardápio e o carrinho continuam salvos. Os pedidos serão enviados quando a conexão voltar.'
  banner.append(titulo, detalhe)
  document.body.insertBefore(banner, document.body.firstChild)
}

function marcarOffline() {
  if (!estado.offline) {
    estado.offline = true
    atualizarBannerOffline()
  }
}

function marcarOnline() {
  if (estado.offline) {
    estado.offline = false
    atualizarBannerOffline()
  }
}

/* O navegador nem sempre avisa quando a internet cai (e navigator.onLine
 * mente em alguns ambientes). Uma sondagem leve confirma se a API responde. */
let sondandoConexao = false
async function verificarConexao() {
  if (sondandoConexao) return
  sondandoConexao = true
  try {
    await fetch('/api/produtos', { cache: 'no-store', headers: { Accept: 'application/json' } })
    if (estado.offline) {
      estado.offline = false
      atualizarBannerOffline()
      render()
      carregarProdutos()
      if (estado.sessao) {
        carregarPedidos()
        enviarPendentes()
      }
    } else if (!estado.produtosCarregados) {
      carregarProdutos()
    }
  } catch {
    if (!estado.offline) {
      estado.offline = true
      atualizarBannerOffline()
      render()
    }
  } finally {
    sondandoConexao = false
  }
}

/* ---------- chamadas à API ---------- */

async function pedirApi(caminho, opcoes = {}) {
  const { method = 'GET', corpo, token, comToken = true } = opcoes
  const headers = { Accept: 'application/json' }
  if (corpo !== undefined) headers['Content-Type'] = 'application/json'
  const tokenUsado = token !== undefined ? token : comToken ? estado.sessao?.token : null
  if (tokenUsado) headers.Authorization = `Bearer ${tokenUsado}`

  let resposta
  try {
    resposta = await fetch(caminho, {
      method,
      headers,
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      cache: 'no-store',
    })
  } catch {
    marcarOffline()
    throw new FalhaApi('Sem internet. Tente quando a conexão voltar.', 0, true)
  }

  let dados = null
  try {
    dados = await resposta.json()
  } catch {
    dados = null
  }

  if (!resposta.ok) {
    marcarOnline()
    const mensagem =
      dados && typeof dados.erro === 'string' && dados.erro ? dados.erro : 'Algo deu errado. Tente de novo.'
    throw new FalhaApi(mensagem, resposta.status)
  }

  marcarOnline()
  return { status: resposta.status, dados }
}

/* ---------- produtos ---------- */

function produtoPorId(id) {
  const numero = Number(id)
  return estado.produtos.find((p) => p.id === numero) || null
}

async function carregarProdutos() {
  if (carregandoProdutos) {
    produtosDeNovo = true
    return
  }
  carregandoProdutos = true
  try {
    const { dados } = await pedirApi('/api/produtos', { comToken: false })
    if (!Array.isArray(dados)) throw new FalhaApi('Resposta inesperada do servidor.', 500)
    const novos = normalizarProdutos(dados)
    const antes = JSON.stringify(estado.produtos)
    const jaEstavaCarregado = estado.produtosCarregados
    estado.produtos = novos
    estado.produtosCarregados = true
    estado.erroProdutos = null
    gravar(CHAVES.produtos, novos)
    if (antes !== JSON.stringify(novos) || !jaEstavaCarregado) render()
  } catch (erro) {
    estado.produtosCarregados = true
    if (!erro.rede) {
      estado.erroProdutos = erro.message
      if (estado.view === 'cardapio' && estado.produtos.length === 0) render()
    } else if (estado.view === 'cardapio' && estado.produtos.length === 0) {
      render()
    }
  } finally {
    carregandoProdutos = false
    if (produtosDeNovo) {
      produtosDeNovo = false
      carregarProdutos()
    }
  }
}

/* ---------- carrinho ---------- */

function itensDoCarrinho() {
  return Object.entries(estado.carrinho)
    .map(([chave, quantidade]) => {
      const produtoId = Number(chave)
      const produto = produtoPorId(produtoId)
      const estoque = produto ? produto.estoque : 0
      return {
        produtoId,
        nome: produto ? produto.nome : 'Produto indisponível',
        precoCentavos: produto ? produto.precoCentavos : 0,
        estoque,
        quantidade,
        disponivel: Boolean(produto) && estoque > 0 && quantidade <= estoque,
      }
    })
    .sort((a, b) => a.produtoId - b.produtoId)
}

function totalDoCarrinho(itens) {
  return itens.reduce((soma, item) => soma + item.precoCentavos * item.quantidade, 0)
}

function quantidadeNoCarrinho() {
  return Object.values(estado.carrinho).reduce((soma, quantidade) => soma + quantidade, 0)
}

function persistirCarrinho() {
  if (Object.keys(estado.carrinho).length === 0) remover(CHAVES.carrinho)
  else gravar(CHAVES.carrinho, estado.carrinho)
}

function adicionarAoCarrinho(produtoId) {
  const produto = produtoPorId(produtoId)
  if (!produto || produto.estoque <= 0) return
  const atual = estado.carrinho[produtoId] || 0
  if (atual >= produto.estoque) {
    estado.avisoCarrinho = `${produto.nome}: só temos ${produto.estoque} em estoque.`
    render()
    return
  }
  estado.carrinho[produtoId] = atual + 1
  estado.avisoCarrinho = null
  persistirCarrinho()
  render()
}

function alterarQuantidade(produtoId, diferenca) {
  const atual = estado.carrinho[produtoId] || 0
  const novo = atual + diferenca
  if (novo <= 0) {
    delete estado.carrinho[produtoId]
    estado.avisoCarrinho = null
    persistirCarrinho()
    render()
    return
  }
  const produto = produtoPorId(produtoId)
  if (diferenca > 0 && produto && novo > produto.estoque) {
    estado.avisoCarrinho = `${produto.nome}: só temos ${produto.estoque} em estoque.`
    render()
    return
  }
  estado.carrinho[produtoId] = novo
  estado.avisoCarrinho = null
  persistirCarrinho()
  render()
}

function limparCarrinho() {
  estado.carrinho = {}
  estado.avisoCarrinho = null
  persistirCarrinho()
}

/* ---------- pedidos ---------- */

function situacaoTexto(situacao) {
  return SITUACOES[situacao] ?? String(situacao || '')
}

function situacaoClasse(situacao) {
  return Object.prototype.hasOwnProperty.call(SITUACOES, situacao) ? situacao : 'desconhecida'
}

function atualizarPendente(chave, mudancas) {
  const pendente = estado.pendentes.find((p) => p.chave === chave)
  if (!pendente) return
  Object.assign(pendente, mudancas)
  gravar(CHAVES.pendentes, estado.pendentes)
}

function salvarPedidoConfirmado(usuarioId, pedido) {
  if (!pedido || pedido.id === undefined || pedido.id === null) return
  const chave = String(usuarioId)
  const lista = Array.isArray(estado.pedidosCache[chave]) ? estado.pedidosCache[chave].slice() : []
  if (!lista.some((p) => p && p.id === pedido.id)) lista.unshift(pedido)
  lista.sort((a, b) => Number(b.id) - Number(a.id))
  estado.pedidosCache[chave] = lista
  gravar(CHAVES.pedidos, estado.pedidosCache)
}

async function carregarPedidos() {
  if (!estado.sessao) return
  if (carregandoPedidos) {
    pedidosDeNovo = true
    return
  }
  carregandoPedidos = true
  estado.pedidosCarregando = true
  const sessaoUsada = estado.sessao
  const usuarioId = sessaoUsada.usuario.id
  let mudou = false
  try {
    const { dados } = await pedirApi('/api/pedidos', { token: sessaoUsada.token })
    if (!Array.isArray(dados)) throw new FalhaApi('Resposta inesperada do servidor.', 500)
    if (estado.sessao && estado.sessao.usuario.id === usuarioId) {
      const chave = chaveUsuario(usuarioId)
      const anterior = JSON.stringify(estado.pedidosCache[chave] || [])
      const novo = JSON.stringify(dados)
      if (anterior !== novo) {
        estado.pedidosCache[chave] = dados
        gravar(CHAVES.pedidos, estado.pedidosCache)
        mudou = true
      }
      if (estado.erroPedidos) {
        estado.erroPedidos = null
        mudou = true
      }
      if (estado.sessaoInvalida) {
        estado.sessaoInvalida = false
        mudou = true
      }
    }
  } catch (erro) {
    if (erro.status === 401) {
      estado.sessaoInvalida = true
      estado.erroPedidos = 'Sua sessão expirou. Entre novamente na sua conta.'
      mudou = true
    } else if (!erro.rede) {
      estado.erroPedidos = erro.message
      mudou = true
    } else if (estado.view === 'pedidos') {
      mudou = true
    }
  } finally {
    carregandoPedidos = false
    estado.pedidosCarregando = false
    if (mudou && (estado.view === 'pedidos' || (estado.sessaoInvalida && estado.view === 'conta')))
      render()
    if (pedidosDeNovo) {
      pedidosDeNovo = false
      if (estado.sessao) carregarPedidos()
    }
  }
}

function chaveUsuario(usuarioId) {
  return String(usuarioId)
}

async function enviarPendentes() {
  if (estado.enviandoPendentes) {
    estado.temNovoEnvio = true
    return
  }
  if (!estado.sessao) return
  const usuarioId = estado.sessao.usuario.id
  const temElegivel = estado.pendentes.some(
    (p) => p.usuarioId === usuarioId && p.status !== 'erro' && !estado.enviando.has(p.chave),
  )
  if (!temElegivel) return

  estado.enviandoPendentes = true
  let enviouAlgum = false
  let mudou = false
  let parou = false
  const tentados = new Set()

  try {
    while (!parou) {
      if (!estado.sessao) break
      const tokenAtual = estado.sessao.token
      const proximo = estado.pendentes
        .filter(
          (p) =>
            p.usuarioId === usuarioId &&
            p.status !== 'erro' &&
            !tentados.has(p.chave) &&
            !estado.enviando.has(p.chave),
        )
        .sort((a, b) => String(a.criadoEm).localeCompare(String(b.criadoEm)))[0]
      if (!proximo) break

      tentados.add(proximo.chave)
      estado.enviando.add(proximo.chave)
      if (estado.view === 'pedidos') render()

      try {
        const corpo = {
          itens: proximo.itens.map((i) => ({ produtoId: i.produtoId, quantidade: i.quantidade })),
          chave: proximo.chave,
        }
        if (proximo.observacao) corpo.observacao = proximo.observacao
        const { dados } = await pedirApi('/api/pedidos', { method: 'POST', corpo, token: tokenAtual })
        estado.pendentes = estado.pendentes.filter((p) => p.chave !== proximo.chave)
        gravar(CHAVES.pendentes, estado.pendentes)
        salvarPedidoConfirmado(usuarioId, dados)
        enviouAlgum = true
        mudou = true
      } catch (erro) {
        mudou = true
        if (erro.rede) {
          parou = true
        } else if (erro.status === 401) {
          estado.sessaoInvalida = true
          atualizarPendente(proximo.chave, {
            status: 'erro',
            erro: 'Sua sessão expirou. Entre novamente na sua conta para enviar este pedido.',
            erroHttp: 401,
          })
        } else if (erro.status === 408 || erro.status === 429 || erro.status >= 500) {
          atualizarPendente(proximo.chave, {
            status: 'aguardando',
            erro: erro.message,
            erroHttp: erro.status,
          })
        } else {
          atualizarPendente(proximo.chave, {
            status: 'erro',
            erro: erro.message,
            erroHttp: erro.status,
          })
          if (erro.status === 409) carregarProdutos()
        }
      } finally {
        estado.enviando.delete(proximo.chave)
      }
    }
  } finally {
    estado.enviandoPendentes = false
    if (mudou || enviouAlgum) render()
    if (enviouAlgum) {
      carregarProdutos()
      if (estado.sessao) await carregarPedidos()
      render()
    }
    const deNovo = estado.temNovoEnvio
    estado.temNovoEnvio = false
    if (deNovo && estado.sessao) enviarPendentes()
  }
}

async function fazerPedido() {
  if (!estado.sessao || estado.sessaoInvalida) {
    estado.pedidoAposConta = true
    estado.voltarPara = null
    estado.contaAviso = estado.sessaoInvalida
      ? 'Sua sessão expirou. Entre novamente para fazer o pedido.'
      : 'Entre ou crie sua conta para fazer o pedido.'
    estado.contaErro = null
    estado.contaForm.senha = ''
    navegar('conta')
    return
  }
  if (estado.pedidoAposConta) estado.pedidoAposConta = false
  const itens = itensDoCarrinho()
  if (itens.length === 0) return
  if (itens.some((i) => !i.disponivel)) {
    estado.avisoCarrinho =
      'Algum item do carrinho está indisponível ou sem estoque suficiente. Ajuste as quantidades.'
    render()
    return
  }

  const pendente = {
    chave: criarChave(),
    criadoEm: new Date().toISOString(),
    usuarioId: estado.sessao.usuario.id,
    itens: itens.map((i) => ({
      produtoId: i.produtoId,
      nome: i.nome,
      quantidade: i.quantidade,
      precoCentavos: i.precoCentavos,
    })),
    totalCentavos: totalDoCarrinho(itens),
    observacao: estado.observacao.trim() ? estado.observacao.trim() : null,
    status: 'aguardando',
    erro: null,
    erroHttp: null,
  }

  // Guarda o pedido antes de limpar o carrinho e antes de chamar a API.
  estado.pendentes.push(pendente)
  gravar(CHAVES.pendentes, estado.pendentes)
  estado.observacao = ''
  remover(CHAVES.observacao)
  limparCarrinho()
  navegar('pedidos')
  await enviarPendentes()
}

function tentarNovamente(chave) {
  const pendente = estado.pendentes.find((p) => p.chave === chave)
  if (!pendente) return
  Object.assign(pendente, { status: 'aguardando', erro: null, erroHttp: null })
  gravar(CHAVES.pendentes, estado.pendentes)
  render()
  if (estado.sessao) enviarPendentes()
}

function removerPendente(chave) {
  estado.pendentes = estado.pendentes.filter((p) => p.chave !== chave)
  gravar(CHAVES.pendentes, estado.pendentes)
  if (estado.pendentes.length === 0) remover(CHAVES.pendentes)
  render()
}

/* ---------- conta ---------- */

function limparSaidaConta() {
  estado.contaForm.senha = ''
  estado.contaErro = null
  estado.contaAviso = null
  estado.pedidoAposConta = false
  estado.voltarPara = null
}

function sair() {
  estado.sessao = null
  estado.sessaoInvalida = false
  estado.erroPedidos = null
  remover(CHAVES.sessao)
  estado.contaForm = { nome: '', email: '', senha: '' }
  estado.contaErro = null
  estado.contaAviso = null
  render()
}

async function enviarConta(acao) {
  if (estado.contaOcupada) return
  const nome = estado.contaForm.nome.trim()
  const email = estado.contaForm.email.trim()
  const senha = estado.contaForm.senha
  estado.contaErro = null

  if (!email || !senha) {
    estado.contaErro = 'Preencha o e-mail e a senha.'
    render()
    return
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    estado.contaErro = 'Confira o e-mail.'
    render()
    return
  }
  if (acao === 'criar' && !nome) {
    estado.contaErro = 'Diga seu nome.'
    render()
    return
  }
  if (senha.length < 8) {
    estado.contaErro = 'A senha precisa de pelo menos 8 letras ou números.'
    render()
    return
  }

  estado.contaOcupada = true
  render()
  try {
    const corpo = acao === 'criar' ? { nome, email, senha } : { email, senha }
    const { dados } = await pedirApi(acao === 'criar' ? '/api/cadastro' : '/api/login', {
      method: 'POST',
      corpo,
      comToken: false,
    })
    if (!dados || !dados.token || !dados.usuario) throw new FalhaApi('Resposta inesperada do servidor.', 500)
    estado.sessao = normalizarSessao(dados)
    if (!estado.sessao) throw new FalhaApi('Resposta inesperada do servidor.', 500)
    gravar(CHAVES.sessao, estado.sessao)
    estado.sessaoInvalida = false
    estado.erroPedidos = null
    estado.contaForm = { nome: '', email: '', senha: '' }
    estado.contaErro = null
    estado.contaAviso = null
    estado.contaOcupada = false

    // Se algum pedido tinha parado por sessão vencida, volta para a fila.
    let reativou = false
    for (const pendente of estado.pendentes) {
      if (pendente.usuarioId === estado.sessao.usuario.id && pendente.status === 'erro' && pendente.erroHttp === 401) {
        Object.assign(pendente, { status: 'aguardando', erro: null, erroHttp: null })
        reativou = true
      }
    }
    if (reativou) gravar(CHAVES.pendentes, estado.pendentes)

    if (estado.pedidoAposConta) {
      if (itensDoCarrinho().length > 0) {
        await fazerPedido()
      } else {
        estado.pedidoAposConta = false
        navegar('carrinho')
      }
      return
    }

    const destino = estado.voltarPara
    if (destino && ROTAS.includes(destino)) {
      navegar(destino)
    } else {
      render()
    }
    carregarPedidos()
    enviarPendentes()
  } catch (erro) {
    estado.contaOcupada = false
    estado.contaErro = erro.message || 'Não foi possível entrar agora. Tente de novo.'
    render()
  }
}

/* ---------- desenho das telas ---------- */

function montarTopo() {
  const total = quantidadeNoCarrinho()
  const abas = ROTAS.map((rota) => {
    const ativa = estado.view === rota
    const contador =
      rota === 'carrinho' && total > 0 ? `<span class="contador" aria-hidden="true">${total}</span>` : ''
    return `
      <div class="aba-wrap">
        <button type="button" class="aba ${ativa ? 'ativa' : ''}" data-acao="ir" data-rota="${rota}" data-foco="nav-${rota}" ${ativa ? 'aria-current="page"' : ''}>${NOMES_ROTAS[rota]}</button>
        ${contador}
      </div>`
  }).join('')

  return `
    <header class="topo">
      <div class="topo-marca">
        <img class="logo" src="/app/logo.svg" alt="Forno Marejá" width="211" height="46" />
      </div>
      <div class="topo-acoes">
        ${estado.installPrompt ? '<button type="button" class="botao botao-secundario botao-pequeno" data-acao="instalar" data-foco="instalar">Instalar app</button>' : ''}
      </div>
    </header>
    <nav class="abas" aria-label="Navegação do app">${abas}</nav>`
}

function cardProduto(produto) {
  const esgotado = produto.estoque <= 0
  const quantidade = estado.carrinho[produto.id] || 0
  const nomeId = `produto-nome-${produto.id}`
  return `
    <article class="produto ${esgotado ? 'esgotado' : ''}" aria-labelledby="${nomeId}">
      <div class="produto-info">
        <h3 class="produto-nome" id="${nomeId}">${esc(produto.nome)}</h3>
        <p class="produto-preco">${dinheiro(produto.precoCentavos)}</p>
        ${esgotado ? '<p class="tag-esgotado">Esgotado</p>' : quantidade > 0 ? `<p class="no-carrinho">No carrinho: ${quantidade}</p>` : ''}
      </div>
      <button type="button" class="botao botao-adicionar" data-acao="adicionar" data-id="${produto.id}" data-foco="add-${produto.id}" aria-describedby="${nomeId}" ${esgotado ? 'disabled' : ''}>Adicionar</button>
    </article>`
}

function montarCardapio() {
  let corpo = ''
  if (estado.produtos.length === 0) {
    if (!estado.produtosCarregados) {
      corpo = '<div class="vazio"><p>Carregando o cardápio…</p></div>'
    } else {
      corpo = `
        <div class="vazio">
          <p>${estado.offline ? 'Sem conexão para carregar o cardápio.' : 'Não foi possível carregar o cardápio agora.'}</p>
          <button type="button" class="botao botao-principal" data-acao="tentar-produtos" data-foco="tentar-produtos">Tentar de novo</button>
        </div>`
    }
  } else {
    const grupos = new Map()
    for (const produto of estado.produtos) {
      const categoria = produto.categoria || 'Outros'
      if (!grupos.has(categoria)) grupos.set(categoria, [])
      grupos.get(categoria).push(produto)
    }
    let indice = 0
    for (const [categoria, produtos] of grupos) {
      corpo += `
        <section class="secao-categoria" aria-labelledby="categoria-${indice}">
          <h2 class="categoria-titulo" id="categoria-${indice}">${esc(categoria)}</h2>
          <div class="grade">${produtos.map(cardProduto).join('')}</div>
        </section>`
      indice += 1
    }
  }

  return `
    <section class="tela" aria-labelledby="titulo-cardapio">
      <h1 id="titulo-cardapio">Cardápio</h1>
      <p class="sub">Pão fresquinho da Forno Marejá. Escolha seus favoritos e monte o carrinho.</p>
      ${corpo}
    </section>`
}

function montarCarrinho() {
  const itens = itensDoCarrinho()
  const total = totalDoCarrinho(itens)

  if (itens.length === 0) {
    return `
      <section class="tela" aria-labelledby="titulo-carrinho">
        <h1 id="titulo-carrinho">Carrinho</h1>
        <div class="vazio">
          <p>Seu carrinho está vazio.</p>
          <button type="button" class="botao botao-principal" data-acao="ir" data-rota="cardapio" data-foco="ver-cardapio">Ver cardápio</button>
        </div>
      </section>`
  }

  const linhas = itens
    .map((item) => {
      const nomeId = `carrinho-nome-${item.produtoId}`
      const semEstoque = item.estoque <= 0
      return `
        <li class="item-carrinho">
          <div class="item-dados">
            <span class="item-nome" id="${nomeId}">${esc(item.nome)}</span>
            <span class="item-preco">${dinheiro(item.precoCentavos)} cada</span>
            ${semEstoque ? '<span class="tag-esgotado">Esgotado</span>' : ''}
            ${!semEstoque && item.quantidade > item.estoque ? `<span class="aviso-item">Só temos ${item.estoque} em estoque.</span>` : ''}
          </div>
          <div class="controle-quantidade" role="group" aria-label="Quantidade de ${esc(item.nome)}">
            <button type="button" class="botao-qtd" data-acao="menos" data-id="${item.produtoId}" data-foco="menos-${item.produtoId}" aria-describedby="${nomeId}">−</button>
            <span class="quantidade">${item.quantidade}</span>
            <button type="button" class="botao-qtd" data-acao="mais" data-id="${item.produtoId}" data-foco="mais-${item.produtoId}" aria-describedby="${nomeId}">+</button>
          </div>
        </li>`
    })
    .join('')

  const temProblema = itens.some((item) => !item.disponivel)

  return `
    <section class="tela" aria-labelledby="titulo-carrinho">
      <h1 id="titulo-carrinho">Carrinho</h1>
      <p class="sub">Confira os itens e as quantidades do seu pedido.</p>
      <ul class="lista-carrinho">${linhas}</ul>
      ${estado.avisoCarrinho ? `<p class="aviso erro" role="alert">${esc(estado.avisoCarrinho)}</p>` : ''}
      <div class="campo">
        <label for="observacao">Observação (opcional)</label>
        <textarea id="observacao" data-campo="observacao" rows="2" maxlength="500" placeholder="Ex.: sem cortar, bem passado…">${esc(estado.observacao)}</textarea>
      </div>
      <div class="resumo-carrinho">
        <div class="linha-total"><span>Total</span><strong>${dinheiro(total)}</strong></div>
        <button type="button" class="botao botao-cta botao-grande" data-acao="fazer-pedido" data-foco="fazer-pedido" ${temProblema ? 'disabled' : ''}>Fazer pedido</button>
        ${temProblema ? '<p class="dica">Ajuste os itens sem estoque para continuar.</p>' : ''}
        ${!estado.sessao ? '<p class="dica">Você vai entrar ou criar sua conta na hora do pedido.</p>' : ''}
      </div>
    </section>`
}

function cardPendente(pendente) {
  const enviando = estado.enviando.has(pendente.chave)
  let rotulo = 'Aguardando envio'
  let classe = 'situacao-pendente'
  if (enviando) {
    rotulo = 'Enviando…'
  } else if (pendente.status === 'erro') {
    rotulo = 'Não enviado'
    classe = 'situacao-cancelado'
  } else if (estado.offline) {
    rotulo = 'Aguardando internet'
  }
  const itens = pendente.itens
    .map(
      (item) =>
        `<li><span>${item.quantidade}× ${esc(item.nome)}</span><span>${dinheiro(item.precoCentavos * item.quantidade)}</span></li>`,
    )
    .join('')
  const data = formatarData(pendente.criadoEm)

  return `
    <article class="pedido pedido-pendente" aria-labelledby="pedido-pendente-${esc(pendente.chave)}">
      <div class="pedido-topo">
        <h2 class="pedido-titulo" id="pedido-pendente-${esc(pendente.chave)}">Pedido pendente</h2>
        <span class="situacao ${classe}">${esc(rotulo)}</span>
      </div>
      ${data ? `<p class="pedido-data">Feito em ${esc(data)}</p>` : ''}
      ${pendente.erro ? `<p class="aviso erro" role="alert">${esc(pendente.erro)}</p>` : ''}
      <ul class="pedido-itens">${itens}</ul>
      ${pendente.observacao ? `<p class="pedido-obs">Observação: ${esc(pendente.observacao)}</p>` : ''}
      <div class="pedido-rodape"><span>Total</span><strong>${dinheiro(pendente.totalCentavos)}</strong></div>
      <div class="pedido-acoes">
        ${
          !enviando
            ? `<button type="button" class="botao botao-secundario" data-acao="tentar" data-chave="${esc(pendente.chave)}" data-foco="tentar-${esc(pendente.chave)}">Tentar novamente</button>`
            : ''
        }
        ${
          pendente.status === 'erro'
            ? `<button type="button" class="botao botao-perigo" data-acao="remover" data-chave="${esc(pendente.chave)}" data-foco="remover-${esc(pendente.chave)}">Remover pedido</button>`
            : ''
        }
      </div>
    </article>`
}

function cardPedido(pedido) {
  const situacao = String(pedido.situacao ?? '')
  const classe = situacaoClasse(situacao)
  const texto = situacaoTexto(situacao)
  const data = pedido.criadoEm ? formatarData(pedido.criadoEm) : ''
  const itens = Array.isArray(pedido.itens) ? pedido.itens : []
  const linhas = itens
    .map((item) => {
      const quantidade = Number(item.quantidade) || 0
      const preco = Number(item.precoCentavos) || 0
      return `<li><span>${quantidade}× ${esc(item.nome)}</span><span>${dinheiro(preco * quantidade)}</span></li>`
    })
    .join('')

  return `
    <article class="pedido" data-pedido-id="${esc(pedido.id)}">
      <div class="pedido-topo">
        <h2 class="pedido-titulo">Pedido ${esc(pedido.id)}</h2>
        <span class="situacao situacao-${classe}">${esc(texto)}</span>
      </div>
      ${data ? `<p class="pedido-data">Feito em ${esc(data)}</p>` : ''}
      <ul class="pedido-itens">${linhas}</ul>
      ${pedido.observacao ? `<p class="pedido-obs">Observação: ${esc(pedido.observacao)}</p>` : ''}
      <div class="pedido-rodape"><span>Total</span><strong>${dinheiro(pedido.totalCentavos)}</strong></div>
    </article>`
}

function montarPedidos() {
  if (!estado.sessao) {
    return `
      <section class="tela" aria-labelledby="titulo-pedidos">
        <h1 id="titulo-pedidos">Meus pedidos</h1>
        <div class="vazio">
          <p>Entre na sua conta para ver seus pedidos.</p>
          <button type="button" class="botao botao-principal" data-acao="entrar-pedidos" data-foco="entrar-pedidos">Entrar</button>
        </div>
      </section>`
  }

  const usuarioId = estado.sessao.usuario.id
  const pendentes = estado.pendentes
    .filter((p) => p.usuarioId === usuarioId)
    .slice()
    .sort((a, b) => String(b.criadoEm).localeCompare(String(a.criadoEm)))
  const confirmados = (estado.pedidosCache[chaveUsuario(usuarioId)] || [])
    .slice()
    .sort((a, b) => Number(b.id) - Number(a.id))

  let corpo = ''
  if (pendentes.length === 0 && confirmados.length === 0) {
    corpo = `
      <div class="vazio">
        <p>Você ainda não fez pedidos.</p>
        <button type="button" class="botao botao-principal" data-acao="ir" data-rota="cardapio" data-foco="ver-cardapio-pedidos">Ver cardápio</button>
      </div>`
  } else {
    corpo = `<div class="lista-pedidos">${pendentes.map(cardPendente).join('')}${confirmados.map(cardPedido).join('')}</div>`
  }

  return `
    <section class="tela" aria-labelledby="titulo-pedidos">
      <div class="cabecalho-lista">
        <div>
          <h1 id="titulo-pedidos">Meus pedidos</h1>
          <p class="sub">Acompanhe o preparo dos seus pedidos.</p>
        </div>
        <button type="button" class="botao botao-secundario botao-pequeno" data-acao="atualizar-pedidos" data-foco="atualizar-pedidos">Atualizar</button>
      </div>
      ${
        estado.sessaoInvalida
          ? `<p class="aviso erro" role="alert">Sua sessão expirou. Entre novamente na sua conta. <button type="button" class="botao-link" data-acao="entrar-pedidos" data-foco="entrar-pedidos-sessao">Entrar novamente</button></p>`
          : ''
      }
      ${
        estado.erroPedidos && !estado.sessaoInvalida
          ? `<p class="aviso erro" role="alert">${esc(estado.erroPedidos)}</p>`
          : ''
      }
      ${corpo}
    </section>`
}

function montarConta() {
  const mostrarFormulario = !estado.sessao || estado.sessaoInvalida

  if (!mostrarFormulario) {
    const usuario = estado.sessao.usuario
    return `
      <section class="tela" aria-labelledby="titulo-conta">
        <h1 id="titulo-conta">Conta</h1>
        <div class="cartao conta-logada">
          <p class="ola">Olá, <strong>${esc(usuario.nome)}</strong>!</p>
          <p class="dica">Você entrou com <strong>${esc(usuario.email)}</strong>.</p>
          <button type="button" class="botao botao-secundario" data-acao="sair" data-foco="sair">Sair</button>
        </div>
      </section>`
  }

  const ocupada = estado.contaOcupada
  const aviso =
    estado.contaAviso ||
    (estado.sessaoInvalida ? 'Sua sessão expirou. Entre novamente para continuar.' : null)

  return `
    <section class="tela" aria-labelledby="titulo-conta">
      <h1 id="titulo-conta">Conta</h1>
      <p class="sub">Entre ou crie sua conta para fazer seu pedido.</p>
      ${
        aviso
          ? `<div class="aviso-conta"><p class="aviso info" role="status">${esc(aviso)}</p></div>`
          : ''
      }
      <form id="form-conta" class="cartao formulario" novalidate aria-busy="${ocupada}">
        <div class="campo">
          <label for="campo-nome">Nome</label>
          <input id="campo-nome" name="nome" type="text" autocomplete="name" value="${esc(estado.contaForm.nome)}" data-foco="campo-nome" ${ocupada ? 'disabled' : ''} />
        </div>
        <div class="campo">
          <label for="campo-email">E-mail</label>
          <input id="campo-email" name="email" type="email" inputmode="email" autocomplete="email" value="${esc(estado.contaForm.email)}" data-foco="campo-email" ${ocupada ? 'disabled' : ''} />
        </div>
        <div class="campo">
          <label for="campo-senha">Senha</label>
          <input id="campo-senha" name="senha" type="password" autocomplete="current-password" minlength="8" value="${esc(estado.contaForm.senha)}" data-foco="campo-senha" ${ocupada ? 'disabled' : ''} />
          <small class="dica">Pelo menos 8 letras ou números.</small>
        </div>
        ${estado.contaErro ? `<p class="aviso erro" role="alert">${esc(estado.contaErro)}</p>` : ''}
        <div class="acoes-conta">
          <button type="submit" name="acao" value="entrar" class="botao botao-principal" data-foco="entrar" ${ocupada ? 'disabled' : ''}>Entrar</button>
          <button type="submit" name="acao" value="criar" class="botao botao-secundario" data-foco="criar" ${ocupada ? 'disabled' : ''}>Criar conta</button>
        </div>
        ${estado.sessao && estado.sessaoInvalida ? '<button type="button" class="botao-link" data-acao="sair" data-foco="sair-invalida">Sair da conta</button>' : ''}
      </form>
    </section>`
}

function montarApp() {
  let conteudo = ''
  if (estado.view === 'carrinho') conteudo = montarCarrinho()
  else if (estado.view === 'pedidos') conteudo = montarPedidos()
  else if (estado.view === 'conta') conteudo = montarConta()
  else conteudo = montarCardapio()
  return `${montarTopo()}<main id="conteudo" class="conteudo">${conteudo}</main>`
}

function render() {
  const app = document.getElementById('app')
  if (!app) return
  let foco = null
  try {
    const ativo = document.activeElement
    if (ativo && ativo.dataset && ativo.dataset.foco) foco = ativo.dataset.foco
  } catch {
    foco = null
  }
  app.innerHTML = montarApp()
  app.setAttribute('aria-busy', 'false')
  atualizarBannerOffline()
  if (foco) {
    try {
      const alvo = app.querySelector(`[data-foco="${String(foco).replace(/"/g, '\\"')}"]`)
      if (alvo && !alvo.disabled) alvo.focus({ preventScroll: true })
    } catch {
      /* foco é um extra */
    }
  }
}

/* ---------- navegação ---------- */

function navegar(rota) {
  if (!ROTAS.includes(rota)) rota = 'cardapio'
  const anterior = estado.view
  if (anterior === 'conta' && rota !== 'conta') limparSaidaConta()
  estado.view = rota
  const hash = `#/${rota}`
  if (window.location.hash !== hash) {
    try {
      window.history.pushState(null, '', hash)
    } catch {
      window.location.hash = hash
    }
  }
  render()
  if (anterior !== rota) window.scrollTo(0, 0)
  if (rota === 'pedidos' && estado.sessao) carregarPedidos()
}

function aoMudarRota() {
  const rota = rotaAtual()
  if (rota === estado.view) return
  if (estado.view === 'conta' && rota !== 'conta') limparSaidaConta()
  estado.view = rota
  render()
  window.scrollTo(0, 0)
  if (rota === 'pedidos' && estado.sessao) carregarPedidos()
}

/* ---------- instalação ---------- */

async function instalarApp() {
  const evento = estado.installPrompt
  if (!evento) return
  estado.installPrompt = null
  render()
  try {
    evento.prompt()
    await evento.userChoice
  } catch {
    /* o navegador decide se mostra o convite */
  }
}

/* ---------- eventos ---------- */

function aoClicar(evento) {
  const botao = evento.target.closest ? evento.target.closest('button[data-acao]') : null
  if (!botao || botao.disabled) return
  const acao = botao.dataset.acao
  if (acao === 'ir') {
    const rota = botao.dataset.rota
    if (rota === 'conta') {
      estado.pedidoAposConta = false
      estado.voltarPara = null
      estado.contaAviso = null
      estado.contaErro = null
    }
    navegar(rota)
  } else if (acao === 'adicionar') {
    adicionarAoCarrinho(Number(botao.dataset.id))
  } else if (acao === 'mais') {
    alterarQuantidade(Number(botao.dataset.id), 1)
  } else if (acao === 'menos') {
    alterarQuantidade(Number(botao.dataset.id), -1)
  } else if (acao === 'fazer-pedido') {
    fazerPedido()
  } else if (acao === 'tentar-produtos') {
    estado.erroProdutos = null
    estado.produtosCarregados = false
    render()
    carregarProdutos()
  } else if (acao === 'atualizar-pedidos') {
    estado.erroPedidos = null
    carregarPedidos()
  } else if (acao === 'entrar-pedidos') {
    estado.voltarPara = 'pedidos'
    estado.pedidoAposConta = false
    estado.contaAviso = null
    estado.contaErro = null
    navegar('conta')
  } else if (acao === 'sair') {
    sair()
  } else if (acao === 'tentar') {
    tentarNovamente(botao.dataset.chave)
  } else if (acao === 'remover') {
    removerPendente(botao.dataset.chave)
  } else if (acao === 'instalar') {
    instalarApp()
  }
}

function aoDigitar(evento) {
  const alvo = evento.target
  if (!alvo || !alvo.id) return
  if (alvo.id === 'observacao') {
    estado.observacao = alvo.value
    if (estado.observacao) gravar(CHAVES.observacao, estado.observacao)
    else remover(CHAVES.observacao)
  } else if (alvo.id === 'campo-nome') {
    estado.contaForm.nome = alvo.value
  } else if (alvo.id === 'campo-email') {
    estado.contaForm.email = alvo.value
  } else if (alvo.id === 'campo-senha') {
    estado.contaForm.senha = alvo.value
  }
}

function aoEnviarConta(evento) {
  if (!evento.target || evento.target.id !== 'form-conta') return
  evento.preventDefault()
  const nome = document.getElementById('campo-nome')
  const email = document.getElementById('campo-email')
  const senha = document.getElementById('campo-senha')
  estado.contaForm = {
    nome: nome ? nome.value : estado.contaForm.nome,
    email: email ? email.value : estado.contaForm.email,
    senha: senha ? senha.value : estado.contaForm.senha,
  }
  const escolhida = evento.submitter && evento.submitter.value === 'criar' ? 'criar' : 'entrar'
  enviarConta(escolhida)
}

function ligarEventos() {
  const app = document.getElementById('app')
  app.addEventListener('click', aoClicar)
  app.addEventListener('input', aoDigitar)
  app.addEventListener('submit', aoEnviarConta)

  window.addEventListener('popstate', aoMudarRota)
  window.addEventListener('hashchange', aoMudarRota)

  window.addEventListener('offline', () => {
    estado.offline = true
    atualizarBannerOffline()
    render()
  })

  window.addEventListener('online', () => {
    estado.offline = false
    atualizarBannerOffline()
    render()
    carregarProdutos()
    if (estado.sessao) {
      carregarPedidos()
      enviarPendentes()
    }
  })

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    verificarConexao()
    if (estado.sessao) {
      enviarPendentes()
      if (estado.view === 'pedidos') carregarPedidos()
    }
  })

  window.addEventListener('beforeinstallprompt', (evento) => {
    evento.preventDefault()
    estado.installPrompt = evento
    render()
  })

  window.addEventListener('appinstalled', () => {
    estado.installPrompt = null
    render()
  })

  window.setInterval(() => {
    if (estado.offline) return
    if (estado.sessao) {
      const temFila = estado.pendentes.some(
        (p) => p.usuarioId === estado.sessao.usuario.id && p.status !== 'erro',
      )
      if (temFila) enviarPendentes()
      if (estado.view === 'pedidos' && document.visibilityState === 'visible' && !estado.pedidosCarregando)
        carregarPedidos()
    }
  }, 5000)

  window.setInterval(verificarConexao, 1000)
}

/* ---------- início ---------- */

function iniciar() {
  ligarEventos()
  render()
  atualizarBannerOffline()
  carregarProdutos()
  if (estado.sessao) {
    if (estado.view === 'pedidos') carregarPedidos()
    enviarPendentes()
  }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar)
else iniciar()
