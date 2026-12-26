const STORAGE_KEY = 'forno-mareja-painel'
const POLL_MS = 4000

const SITUACOES = {
  recebido: 'Recebido',
  preparando: 'Preparando',
  pronto: 'Pronto',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
}

const ACOES = {
  recebido: [
    { texto: 'Preparar', destino: 'preparando', classe: 'acao' },
    { texto: 'Cancelar', destino: 'cancelado', classe: 'perigo', confirmar: true },
  ],
  preparando: [
    { texto: 'Marcar pronto', destino: 'pronto', classe: 'acao' },
    { texto: 'Cancelar', destino: 'cancelado', classe: 'perigo', confirmar: true },
  ],
  pronto: [{ texto: 'Entregar', destino: 'entregue', classe: 'acao' }],
  entregue: [],
  cancelado: [],
}

const telaEntrada = document.getElementById('tela-entrada')
const telaPainel = document.getElementById('tela-painel')
const formEntrada = document.getElementById('form-entrada')
const campoEmail = document.getElementById('email')
const campoSenha = document.getElementById('senha')
const botaoEntrar = document.getElementById('botao-entrar')
const entradaErro = document.getElementById('entrada-erro')
const botaoSair = document.getElementById('botao-sair')
const usuarioNome = document.getElementById('usuario-nome')
const listaPedidos = document.getElementById('pedidos')
const mensagemEl = document.getElementById('mensagem')
const botoesFiltro = [...document.querySelectorAll('.filtro')]

let sessao = null
let pedidos = null
let filtroAtual = 'todos'
let acaoEmAndamento = false
let cargaSeq = 0
let epocaMudanca = 0
let timerPoll = null
let timerMensagem = null
let ultimaAssinatura = ''

function formatarDinheiro(centavos) {
  const reais = (Number(centavos) || 0) / 100
  const numero = new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(reais)
  return `R$ ${numero}`
}

function formatarHora(iso) {
  const data = new Date(iso)
  if (Number.isNaN(data.getTime())) return ''
  return data.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

function criar(tag, classe, texto) {
  const el = document.createElement(tag)
  if (classe) el.className = classe
  if (texto !== undefined && texto !== null) el.textContent = texto
  return el
}

function mostrarMensagem(texto, tipo = 'sucesso') {
  if (!texto) return
  clearTimeout(timerMensagem)
  mensagemEl.textContent = texto
  mensagemEl.className = `mensagem flutuante ${tipo}`
  mensagemEl.setAttribute('role', tipo === 'erro' ? 'alert' : 'status')
  mensagemEl.hidden = false
  timerMensagem = setTimeout(
    () => {
      mensagemEl.hidden = true
    },
    tipo === 'erro' ? 8000 : 4500,
  )
}

function mostrarErroEntrada(texto) {
  if (!texto) {
    entradaErro.hidden = true
    entradaErro.textContent = ''
    return
  }
  entradaErro.textContent = texto
  entradaErro.hidden = false
}

function lerSessaoSalva() {
  try {
    const salvo = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null')
    if (
      salvo &&
      typeof salvo.token === 'string' &&
      salvo.usuario &&
      salvo.usuario.papel === 'equipe'
    )
      return salvo
  } catch {
    /* armazenamento inválido: ignora */
  }
  localStorage.removeItem(STORAGE_KEY)
  return null
}

function salvarSessao(valor) {
  if (valor) localStorage.setItem(STORAGE_KEY, JSON.stringify(valor))
  else localStorage.removeItem(STORAGE_KEY)
}

function pararPoll() {
  if (timerPoll) {
    clearInterval(timerPoll)
    timerPoll = null
  }
}

function iniciarPoll() {
  pararPoll()
  timerPoll = setInterval(() => {
    if (sessao && !acaoEmAndamento && !document.hidden) carregarPedidos({ silencioso: true })
  }, POLL_MS)
}

function mostrarEntrada(mensagem) {
  pararPoll()
  telaPainel.hidden = true
  telaEntrada.hidden = false
  mostrarErroEntrada(mensagem || '')
  if (!campoEmail.value) campoEmail.focus()
  else campoSenha.focus()
}

function mostrarPainel() {
  telaEntrada.hidden = true
  telaPainel.hidden = false
  usuarioNome.textContent = sessao?.usuario?.nome ? `${sessao.usuario.nome} · Equipe` : 'Equipe'
  mostrarErroEntrada('')
  iniciarPoll()
}

function encerrarSessao(mensagem) {
  sessao = null
  pedidos = null
  ultimaAssinatura = ''
  acaoEmAndamento = false
  salvarSessao(null)
  listaPedidos.replaceChildren()
  mostrarEntrada(mensagem)
}

async function lerJson(res) {
  try {
    return await res.json()
  } catch {
    return null
  }
}

async function carregarPedidos({ silencioso = true } = {}) {
  if (!sessao) return
  const seq = ++cargaSeq
  const epoca = epocaMudanca
  try {
    const res = await fetch('/api/pedidos', {
      headers: { Authorization: `Bearer ${sessao.token}` },
    })
    const dados = await lerJson(res)

    // Uma resposta antiga não pode sobrescrever algo mais novo.
    if (seq !== cargaSeq || epoca !== epocaMudanca || !sessao) return

    if (res.status === 401) {
      encerrarSessao(dados?.erro || 'Sua sessão terminou. Entre de novo.')
      return
    }
    if (!res.ok) {
      if (!silencioso) {
        mostrarMensagem(dados?.erro || 'Não consegui carregar os pedidos.', 'erro')
      }
      return
    }
    pedidos = Array.isArray(dados) ? dados : []
    renderizarPedidos()
  } catch {
    if (seq !== cargaSeq || epoca !== epocaMudanca || !sessao) return
    if (!silencioso) {
      mostrarMensagem('Sem conexão com o servidor. Vou tentar de novo.', 'erro')
    }
  }
}

function pedidoFiltrado(pedido) {
  return filtroAtual === 'todos' || pedido.situacao === filtroAtual
}

function montarCartao(pedido) {
  const artigo = criar('article', 'cartao-pedido')
  artigo.dataset.situacao = pedido.situacao
  artigo.dataset.pedidoId = String(pedido.id)

  const topo = criar('div', 'pedido-topo')
  const tituloWrap = criar('div')
  const titulo = criar('h2', 'pedido-titulo', `Pedido ${pedido.id}`)
  tituloWrap.append(titulo)
  const hora = formatarHora(pedido.criadoEm)
  if (hora) {
    const horaEl = criar('span', 'pedido-hora', `Feito às ${hora}`)
    titulo.append(horaEl)
  }

  const situacao = SITUACOES[pedido.situacao] || pedido.situacao
  const selo = criar('span', `situacao situacao-${pedido.situacao}`, situacao)
  topo.append(tituloWrap, selo)

  const cliente = criar('p', 'pedido-cliente')
  const rotuloCliente = criar('span', 'rotulo', 'Cliente')
  const nomeCliente = criar('strong', '', pedido.cliente?.nome || 'Cliente')
  cliente.append(rotuloCliente, nomeCliente)

  const itens = criar('ul', 'itens')
  for (const item of pedido.itens || []) {
    const li = criar('li')
    const qtd = criar('span', 'item-qtd', `${item.quantidade}×`)
    const nome = criar('span', 'item-nome', item.nome)
    li.append(qtd, nome)
    itens.append(li)
  }

  artigo.append(topo, cliente, itens)

  if (pedido.observacao) {
    const obs = criar('p', 'observacao')
    const rotuloObs = criar('span', 'rotulo-obs', 'Observação: ')
    obs.append(rotuloObs, document.createTextNode(pedido.observacao))
    artigo.append(obs)
  }

  const rodape = criar('div', 'pedido-rodape')
  const total = criar('span', 'total')
  total.append('Total ', criar('strong', '', formatarDinheiro(pedido.totalCentavos)))

  const acoes = criar('div', 'acoes')
  for (const acao of ACOES[pedido.situacao] || []) {
    const botao = criar('button', `botao ${acao.classe}`, acao.texto)
    botao.type = 'button'
    botao.dataset.acao = acao.destino
    botao.dataset.confirmar = acao.confirmar ? 'sim' : 'nao'
    botao.dataset.pedido = String(pedido.id)
    botao.disabled = acaoEmAndamento
    acoes.append(botao)
  }

  rodape.append(total, acoes)
  artigo.append(rodape)
  return artigo
}

function renderizarPedidos() {
  if (!pedidos) {
    const carregando = criar('p', 'pedidos-vazio', 'Carregando pedidos…')
    listaPedidos.replaceChildren(carregando)
    return
  }

  const visiveis = pedidos.filter(pedidoFiltrado)
  const assinatura = JSON.stringify([
    filtroAtual,
    acaoEmAndamento,
    visiveis.map((p) => [p.id, p.situacao, p.totalCentavos, p.observacao]),
  ])
  if (assinatura === ultimaAssinatura) return
  ultimaAssinatura = assinatura

  if (visiveis.length === 0) {
    const vazio = criar(
      'p',
      'pedidos-vazio',
      filtroAtual === 'todos'
        ? 'Nenhum pedido por enquanto.'
        : `Nenhum pedido com a situação ${SITUACOES[filtroAtual] || filtroAtual}.`,
    )
    listaPedidos.replaceChildren(vazio)
    return
  }

  const fragmento = document.createDocumentFragment()
  for (const pedido of visiveis) fragmento.append(montarCartao(pedido))
  listaPedidos.replaceChildren(fragmento)
}

function atualizarFiltros() {
  for (const botao of botoesFiltro) {
    const ativo = botao.dataset.filtro === filtroAtual
    botao.classList.toggle('ativo', ativo)
    botao.setAttribute('aria-pressed', String(ativo))
  }
}

async function mudarSituacao(pedidoId, destino, precisaConfirmar) {
  if (acaoEmAndamento || !sessao) return
  const pedido = pedidos?.find((p) => p.id === pedidoId)
  if (!pedido) return

  const confirmar = precisaConfirmar || destino === 'cancelado'
  if (confirmar) {
    const ok = window.confirm(`Cancelar o Pedido ${pedido.id}? Essa ação devolve os itens ao estoque.`)
    if (!ok) return
  }

  acaoEmAndamento = true
  epocaMudanca++
  renderizarPedidos()

  try {
    const res = await fetch(`/api/pedidos/${pedidoId}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${sessao.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ situacao: destino }),
    })
    const dados = await lerJson(res)

    if (res.status === 401) {
      encerrarSessao(dados?.erro || 'Sua sessão terminou. Entre de novo.')
      return
    }

    if (!res.ok) {
      mostrarMensagem(dados?.erro || 'Não consegui mudar a situação do pedido.', 'erro')
      acaoEmAndamento = false
      renderizarPedidos()
      await carregarPedidos({ silencioso: true })
      return
    }

    const indice = pedidos.findIndex((p) => p.id === dados.id)
    if (indice >= 0) pedidos[indice] = dados
    else pedidos.unshift(dados)
    mostrarMensagem(`Pedido ${dados.id}: ${SITUACOES[dados.situacao] || dados.situacao}.`, 'sucesso')
    acaoEmAndamento = false
    renderizarPedidos()
    await carregarPedidos({ silencioso: true })
  } catch {
    mostrarMensagem('Sem conexão com o servidor. Tente de novo.', 'erro')
    acaoEmAndamento = false
    renderizarPedidos()
    await carregarPedidos({ silencioso: true })
  } finally {
    acaoEmAndamento = false
    renderizarPedidos()
  }
}

formEntrada.addEventListener('submit', async (evento) => {
  evento.preventDefault()
  mostrarErroEntrada('')

  const email = campoEmail.value.trim()
  const senha = campoSenha.value
  if (!email || !senha) {
    mostrarErroEntrada('Preencha o e-mail e a senha.')
    return
  }

  botaoEntrar.disabled = true
  botaoEntrar.textContent = 'Entrando…'
  try {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, senha }),
    })
    const dados = await lerJson(res)
    if (!res.ok) {
      mostrarErroEntrada(dados?.erro || 'E-mail ou senha errados.')
      return
    }
    if (dados?.usuario?.papel !== 'equipe') {
      mostrarErroEntrada('Só a equipe pode entrar no painel.')
      return
    }

    sessao = { token: dados.token, usuario: dados.usuario }
    salvarSessao(sessao)
    campoSenha.value = ''
    pedidos = null
    ultimaAssinatura = ''
    mostrarPainel()
    renderizarPedidos()
    await carregarPedidos({ silencioso: false })
  } catch {
    mostrarErroEntrada('Sem conexão com o servidor. Tente de novo.')
  } finally {
    botaoEntrar.disabled = false
    botaoEntrar.textContent = 'Entrar'
  }
})

botaoSair.addEventListener('click', () => {
  encerrarSessao('')
  campoEmail.value = ''
  campoSenha.value = ''
})

for (const botao of botoesFiltro) {
  botao.addEventListener('click', () => {
    filtroAtual = botao.dataset.filtro
    ultimaAssinatura = ''
    atualizarFiltros()
    renderizarPedidos()
  })
}

listaPedidos.addEventListener('click', (evento) => {
  const botao = evento.target.closest('button[data-acao]')
  if (!botao) return
  const pedidoId = Number(botao.dataset.pedido)
  mudarSituacao(pedidoId, botao.dataset.acao, botao.dataset.confirmar === 'sim')
})

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && sessao && !acaoEmAndamento) carregarPedidos({ silencioso: true })
})

async function iniciar() {
  atualizarFiltros()
  const salva = lerSessaoSalva()
  if (!salva) {
    mostrarEntrada('')
    return
  }
  sessao = salva
  pedidos = null
  ultimaAssinatura = ''
  mostrarPainel()
  renderizarPedidos()
  await carregarPedidos({ silencioso: false })
}

iniciar()
