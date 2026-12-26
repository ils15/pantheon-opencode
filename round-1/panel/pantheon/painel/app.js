const CHAVE_SESSAO = 'painel-forno-mareja'
const INTERVALO_ATUALIZACAO = 4000

const SITUACOES = {
  recebido: 'Recebido',
  preparando: 'Preparando',
  pronto: 'Pronto',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
}

const FILTROS = [
  { valor: 'todos', rotulo: 'Todos' },
  { valor: 'recebido', rotulo: 'Recebido' },
  { valor: 'preparando', rotulo: 'Preparando' },
  { valor: 'pronto', rotulo: 'Pronto' },
  { valor: 'entregue', rotulo: 'Entregue' },
  { valor: 'cancelado', rotulo: 'Cancelado' },
]

const ACOES = {
  recebido: [
    { rotulo: 'Preparar', situacao: 'preparando', estilo: 'botao-acao' },
    { rotulo: 'Cancelar', situacao: 'cancelado', estilo: 'botao-perigo' },
  ],
  preparando: [
    { rotulo: 'Marcar pronto', situacao: 'pronto', estilo: 'botao-secundario' },
    { rotulo: 'Cancelar', situacao: 'cancelado', estilo: 'botao-perigo' },
  ],
  pronto: [{ rotulo: 'Entregar', situacao: 'entregue', estilo: 'botao-acao' }],
  entregue: [],
  cancelado: [],
}

const formatadorNumero = new Intl.NumberFormat('pt-BR', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

function formatarDinheiro(centavos) {
  const valor = Number.isFinite(centavos) ? centavos / 100 : 0
  return `R$ ${formatadorNumero.format(valor)}`
}

function rotuloSituacao(situacao) {
  return Object.hasOwn(SITUACOES, situacao) ? SITUACOES[situacao] : String(situacao ?? '')
}

class SessaoExpirada extends Error {}

// ---------- Elementos ----------

const telaLogin = document.getElementById('tela-login')
const telaPainel = document.getElementById('tela-painel')
const formLogin = document.getElementById('form-login')
const emailInput = document.getElementById('email')
const senhaInput = document.getElementById('senha')
const erroLogin = document.getElementById('erro-login')
const botaoEntrar = document.getElementById('botao-entrar')

const nomeUsuario = document.getElementById('nome-usuario')
const botaoSair = document.getElementById('botao-sair')
const botaoAtualizar = document.getElementById('botao-atualizar')
const filtrosEl = document.getElementById('filtros')
const alertaEl = document.getElementById('alerta')
const alertaTexto = document.getElementById('alerta-texto')
const alertaFechar = document.getElementById('alerta-fechar')
const carregandoEl = document.getElementById('carregando')
const semPedidosEl = document.getElementById('sem-pedidos')
const listaPedidos = document.getElementById('lista-pedidos')

const dialogo = document.getElementById('dialogo-cancelar')
const dialogoTitulo = document.getElementById('dialogo-titulo')
const dialogoTexto = document.getElementById('dialogo-texto')
const dialogoVoltar = document.getElementById('dialogo-voltar')
const dialogoConfirmar = document.getElementById('dialogo-confirmar')

// ---------- Estado ----------

const estado = {
  sessao: lerSessao(),
  pedidos: [],
  filtro: 'todos',
  acao: null,
  buscando: false,
  entrando: false,
  alerta: null,
  cancelando: null,
}

function lerSessao() {
  try {
    const bruto = localStorage.getItem(CHAVE_SESSAO)
    if (!bruto) return null
    const dados = JSON.parse(bruto)
    if (dados?.token && dados?.usuario?.papel === 'equipe') return dados
    localStorage.removeItem(CHAVE_SESSAO)
  } catch {
    /* armazenamento indisponível ou conteúdo inválido */
  }
  return null
}

function guardarSessao(sessao) {
  try {
    localStorage.setItem(CHAVE_SESSAO, JSON.stringify(sessao))
  } catch {
    /* segue sem lembrar a sessão */
  }
}

function apagarSessao() {
  try {
    localStorage.removeItem(CHAVE_SESSAO)
  } catch {
    /* nada a fazer */
  }
}

// ---------- Rede ----------

async function requisicao(caminho, opcoes = {}) {
  const headers = { Accept: 'application/json' }
  if (opcoes.body !== undefined) headers['Content-Type'] = 'application/json'
  if (estado.sessao?.token) headers.Authorization = `Bearer ${estado.sessao.token}`

  let resposta
  try {
    resposta = await fetch(caminho, { ...opcoes, headers })
  } catch {
    const erro = new Error('sem conexão')
    erro.rede = true
    throw erro
  }

  let dados = null
  try {
    dados = await resposta.json()
  } catch {
    /* resposta sem corpo JSON */
  }

  if (resposta.status === 401 && estado.sessao) {
    sair({ mensagem: dados?.erro || 'Sua sessão terminou. Entre de novo.' })
    throw new SessaoExpirada()
  }

  return { ok: resposta.ok, status: resposta.status, dados }
}

// ---------- Avisos ----------

function renderAlerta() {
  if (!estado.alerta) {
    alertaEl.hidden = true
    alertaTexto.textContent = ''
    alertaEl.classList.remove('alerta-info')
    return
  }
  alertaEl.hidden = false
  alertaEl.classList.toggle('alerta-info', estado.alerta.tipo === 'info')
  alertaTexto.textContent = estado.alerta.texto
}

function mostrarAlerta(texto, tipo = 'erro', fixo = true) {
  estado.alerta = { texto, tipo, fixo }
  renderAlerta()
}

function limparAlerta() {
  if (!estado.alerta) return
  estado.alerta = null
  renderAlerta()
}

function mostrarErroLogin(texto) {
  erroLogin.textContent = texto
  erroLogin.hidden = false
}

function limparErroLogin() {
  erroLogin.textContent = ''
  erroLogin.hidden = true
}

// ---------- Sessão e telas ----------

function abrirPainel() {
  telaLogin.hidden = true
  telaPainel.hidden = false
  nomeUsuario.textContent = estado.sessao.usuario.nome || estado.sessao.usuario.email
  atualizarFiltros()
  renderPedidos()
}

function mostrarLogin(mensagem = '') {
  telaPainel.hidden = true
  telaLogin.hidden = false
  nomeUsuario.textContent = ''
  if (mensagem) mostrarErroLogin(mensagem)
  else limparErroLogin()
  senhaInput.value = ''
  emailInput.focus()
}

function sair({ mensagem = '' } = {}) {
  apagarSessao()
  estado.sessao = null
  estado.pedidos = []
  estado.filtro = 'todos'
  estado.acao = null
  estado.buscando = false
  estado.alerta = null
  if (dialogo.open) dialogo.close()
  estado.cancelando = null
  renderAlerta()
  mostrarLogin(mensagem)
}

// ---------- Login ----------

async function entrar(evento) {
  evento.preventDefault()
  if (estado.entrando) return

  const email = emailInput.value.trim()
  const senha = senhaInput.value
  if (!email || !senha) {
    mostrarErroLogin('Preencha o e-mail e a senha.')
    ;(email ? senhaInput : emailInput).focus()
    return
  }

  estado.entrando = true
  botaoEntrar.disabled = true
  botaoEntrar.textContent = 'Entrando…'
  limparErroLogin()

  try {
    const resposta = await requisicao('/api/login', {
      method: 'POST',
      body: JSON.stringify({ email, senha }),
    })
    if (!resposta.ok) {
      mostrarErroLogin(resposta.dados?.erro || 'Não foi possível entrar.')
      return
    }
    const { token, usuario } = resposta.dados ?? {}
    if (!token || !usuario) {
      mostrarErroLogin('Resposta inesperada da API. Tente de novo.')
      return
    }
    if (usuario.papel !== 'equipe') {
      mostrarErroLogin('Este painel é só da equipe.')
      return
    }
    estado.sessao = { token, usuario }
    guardarSessao(estado.sessao)
    senhaInput.value = ''
    limparErroLogin()
    abrirPainel()
    carregarPedidos({ silencioso: false })
  } catch (erro) {
    if (erro instanceof SessaoExpirada) return
    mostrarErroLogin(
      erro.rede
        ? 'Não consegui falar com a API. Confira a conexão e tente de novo.'
        : 'Algo deu errado. Tente de novo.',
    )
  } finally {
    estado.entrando = false
    botaoEntrar.disabled = false
    botaoEntrar.textContent = 'Entrar'
  }
}

// ---------- Pedidos ----------

async function carregarPedidos({ silencioso = false } = {}) {
  if (!estado.sessao || estado.acao || estado.buscando) return

  const token = estado.sessao.token
  const tinhaPedidos = estado.pedidos.length > 0
  estado.buscando = true
  atualizarBotoes()
  if (!tinhaPedidos) renderPedidos()

  let mudou = false
  try {
    const resposta = await requisicao('/api/pedidos')
    if (!estado.sessao || estado.sessao.token !== token) return
    if (!resposta.ok) {
      if (!silencioso) {
        mostrarAlerta(resposta.dados?.erro || 'Não foi possível carregar os pedidos.', 'erro', false)
      }
      return
    }
    const novos = Array.isArray(resposta.dados) ? resposta.dados : []
    if (JSON.stringify(novos) !== JSON.stringify(estado.pedidos)) {
      estado.pedidos = novos
      mudou = true
    }
    if (estado.alerta && !estado.alerta.fixo) {
      estado.alerta = null
      renderAlerta()
    }
  } catch (erro) {
    if (erro instanceof SessaoExpirada) return
    if (erro.rede) {
      const texto = 'Sem conexão com a API. Tentando de novo…'
      if (!estado.alerta || (!estado.alerta.fixo && estado.alerta.texto !== texto)) {
        mostrarAlerta(texto, 'erro', false)
      }
    } else if (!silencioso) {
      mostrarAlerta('Não foi possível carregar os pedidos.', 'erro', false)
    }
  } finally {
    estado.buscando = false
    if (estado.sessao?.token === token) {
      atualizarBotoes()
      if (mudou || !silencioso || !tinhaPedidos) renderPedidos()
    }
  }
}

function atualizarBotoes() {
  botaoAtualizar.disabled = estado.buscando || Boolean(estado.acao)
  botaoAtualizar.setAttribute('aria-busy', String(estado.buscando))
}

function montarFiltros() {
  filtrosEl.replaceChildren()
  for (const filtro of FILTROS) {
    const botao = document.createElement('button')
    botao.type = 'button'
    botao.className = 'filtro'
    botao.dataset.valor = filtro.valor
    botao.textContent = filtro.rotulo
    botao.addEventListener('click', () => {
      estado.filtro = filtro.valor
      atualizarFiltros()
      renderPedidos()
    })
    filtrosEl.append(botao)
  }
  atualizarFiltros()
}

function atualizarFiltros() {
  for (const botao of filtrosEl.querySelectorAll('.filtro')) {
    botao.setAttribute('aria-pressed', String(botao.dataset.valor === estado.filtro))
  }
}

function criarCartao(pedido) {
  const cartao = document.createElement('article')
  cartao.className = 'pedido'
  cartao.dataset.id = String(pedido.id)
  cartao.dataset.situacao = pedido.situacao
  if (estado.acao?.id === pedido.id) cartao.setAttribute('aria-busy', 'true')

  const cabecalho = document.createElement('div')
  cabecalho.className = 'pedido-cabecalho'

  const titulo = document.createElement('h3')
  titulo.className = 'pedido-id'
  titulo.tabIndex = -1
  titulo.textContent = `Pedido ${pedido.id}`

  const situacao = document.createElement('span')
  const chaveSituacao = Object.hasOwn(SITUACOES, pedido.situacao) ? pedido.situacao : 'entregue'
  situacao.className = `situacao situacao--${chaveSituacao}`
  situacao.textContent = rotuloSituacao(pedido.situacao)

  cabecalho.append(titulo, situacao)

  const cliente = document.createElement('p')
  cliente.className = 'cliente'
  const rotuloCliente = document.createElement('span')
  rotuloCliente.className = 'rotulo'
  rotuloCliente.textContent = 'Cliente'
  cliente.append(rotuloCliente, document.createTextNode(` ${pedido.cliente?.nome ?? ''}`))

  const itens = document.createElement('ul')
  itens.className = 'itens'
  for (const item of pedido.itens ?? []) {
    const linha = document.createElement('li')
    linha.className = 'item'

    const quantidade = document.createElement('span')
    quantidade.className = 'item-qtd'
    quantidade.textContent = `${item.quantidade}×`

    const nome = document.createElement('span')
    nome.className = 'item-nome'
    nome.textContent = item.nome

    const preco = document.createElement('span')
    preco.className = 'item-preco'
    preco.textContent = formatarDinheiro(
      Number.isFinite(item.precoCentavos) ? item.precoCentavos * item.quantidade : 0,
    )

    linha.append(quantidade, nome, preco)
    itens.append(linha)
  }

  const observacaoTexto =
    typeof pedido.observacao === 'string' ? pedido.observacao.trim() : ''
  let observacao = null
  if (observacaoTexto) {
    observacao = document.createElement('p')
    observacao.className = 'observacao'
    const rotuloObs = document.createElement('strong')
    rotuloObs.textContent = 'Observação:'
    observacao.append(rotuloObs, document.createTextNode(` ${observacaoTexto}`))
  }

  const rodape = document.createElement('div')
  rodape.className = 'pedido-rodape'

  const total = document.createElement('p')
  total.className = 'total'
  const rotuloTotal = document.createElement('span')
  rotuloTotal.className = 'rotulo'
  rotuloTotal.textContent = 'Total'
  const valorTotal = document.createElement('strong')
  valorTotal.className = 'total-valor'
  valorTotal.textContent = formatarDinheiro(pedido.totalCentavos)
  total.append(rotuloTotal, valorTotal)

  const acoes = document.createElement('div')
  acoes.className = 'acoes'
  const acoesDisponiveis = ACOES[pedido.situacao] ?? []
  for (const acao of acoesDisponiveis) {
    const botao = document.createElement('button')
    botao.type = 'button'
    botao.className = `botao ${acao.estilo}`
    botao.dataset.situacao = acao.situacao
    botao.textContent = acao.rotulo
    if (estado.acao) botao.setAttribute('aria-disabled', 'true')
    botao.addEventListener('click', () => {
      if (estado.acao) return
      if (acao.situacao === 'cancelado') abrirDialogoCancelar(pedido)
      else mudarSituacao(pedido, acao.situacao)
    })
    acoes.append(botao)
  }

  rodape.append(total, acoes)
  cartao.append(cabecalho, cliente, itens)
  if (observacao) cartao.append(observacao)
  cartao.append(rodape)
  return cartao
}

function renderPedidos() {
  const ativo = document.activeElement
  let foco = null
  if (ativo instanceof HTMLElement && listaPedidos.contains(ativo)) {
    const cartao = ativo.closest('.pedido')
    if (cartao) {
      foco = {
        id: cartao.dataset.id,
        situacao: ativo.dataset.situacao ?? null,
      }
    }
  }

  const visiveis = estado.pedidos.filter(
    (pedido) => estado.filtro === 'todos' || pedido.situacao === estado.filtro,
  )
  const mostrarCarregando = estado.buscando && estado.pedidos.length === 0

  listaPedidos.setAttribute('aria-busy', String(estado.buscando))
  listaPedidos.replaceChildren()
  carregandoEl.hidden = !mostrarCarregando
  semPedidosEl.hidden = mostrarCarregando || visiveis.length > 0
  if (!semPedidosEl.hidden) {
    semPedidosEl.textContent =
      estado.pedidos.length === 0
        ? 'Nenhum pedido para mostrar.'
        : `Nenhum pedido com a situação ${rotuloSituacao(estado.filtro)}.`
  }

  for (const pedido of visiveis) listaPedidos.append(criarCartao(pedido))

  if (foco) {
    const seletor = `.pedido[data-id="${CSS.escape(foco.id)}"]`
    let alvo = null
    if (foco.situacao) {
      alvo = listaPedidos.querySelector(
        `${seletor} button[data-situacao="${CSS.escape(foco.situacao)}"]`,
      )
    }
    if (!alvo) alvo = listaPedidos.querySelector(`${seletor} .pedido-id`)
    if (!alvo) alvo = filtrosEl.querySelector('.filtro[aria-pressed="true"]') || botaoAtualizar
    alvo.focus({ preventScroll: true })
  }
}

async function mudarSituacao(pedido, situacao) {
  if (estado.acao || !estado.sessao) return
  estado.acao = { id: pedido.id, situacao }
  limparAlerta()
  atualizarBotoes()
  renderPedidos()

  try {
    const resposta = await requisicao(`/api/pedidos/${pedido.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ situacao }),
    })

    if (!resposta.ok) {
      estado.acao = null
      mostrarAlerta(
        resposta.dados?.erro || 'Não foi possível mudar esse pedido.',
        'erro',
        true,
      )
      await carregarPedidos({ silencioso: true })
      atualizarBotoes()
      renderPedidos()
      return
    }

    estado.acao = null
    if (resposta.dados && typeof resposta.dados === 'object') {
      const indice = estado.pedidos.findIndex((p) => p.id === resposta.dados.id)
      if (indice >= 0) estado.pedidos[indice] = resposta.dados
    }
    atualizarBotoes()
    renderPedidos()
    await carregarPedidos({ silencioso: true })
  } catch (erro) {
    estado.acao = null
    if (erro instanceof SessaoExpirada) return
    mostrarAlerta(
      erro.rede
        ? 'Sem conexão com a API. O pedido pode não ter mudado.'
        : 'Não foi possível mudar o pedido.',
      'erro',
      true,
    )
    atualizarBotoes()
    renderPedidos()
    // a atualização periódica confere o estado real quando a conexão voltar
  }
}

// ---------- Cancelamento ----------

function abrirDialogoCancelar(pedido) {
  estado.cancelando = pedido
  dialogoTitulo.textContent = `Cancelar pedido ${pedido.id}?`
  const nome = pedido.cliente?.nome || 'cliente'
  dialogoTexto.textContent = `O pedido de ${nome} será cancelado e o estoque volta. Não dá para desfazer.`
  if (typeof dialogo.showModal === 'function') {
    dialogo.showModal()
    dialogoVoltar.focus()
  } else if (window.confirm(`Cancelar pedido ${pedido.id}?`)) {
    estado.cancelando = null
    mudarSituacao(pedido, 'cancelado')
  }
}

function fecharDialogo() {
  if (dialogo.open) dialogo.close()
  estado.cancelando = null
}

// ---------- Eventos ----------

formLogin.addEventListener('submit', entrar)

botaoSair.addEventListener('click', () => sair())

botaoAtualizar.addEventListener('click', () => {
  if (!estado.buscando && !estado.acao) carregarPedidos({ silencioso: false })
})

alertaFechar.addEventListener('click', limparAlerta)

dialogoVoltar.addEventListener('click', fecharDialogo)

dialogoConfirmar.addEventListener('click', () => {
  const pedido = estado.cancelando
  fecharDialogo()
  if (pedido) mudarSituacao(pedido, 'cancelado')
})

dialogo.addEventListener('close', () => {
  estado.cancelando = null
})

dialogo.addEventListener('click', (evento) => {
  if (evento.target === dialogo) fecharDialogo()
})

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && estado.sessao && !estado.acao) {
    carregarPedidos({ silencioso: true })
  }
})

setInterval(() => {
  if (!estado.sessao || document.hidden || estado.acao || estado.buscando) return
  carregarPedidos({ silencioso: true })
}, INTERVALO_ATUALIZACAO)

// ---------- Início ----------

montarFiltros()
if (estado.sessao) {
  abrirPainel()
  carregarPedidos({ silencioso: false })
} else {
  mostrarLogin()
}
