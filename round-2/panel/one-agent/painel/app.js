'use strict'

const SESSION_KEY = 'forno-painel-sessao'
const API = '/api'

const SITUACOES = ['recebido', 'preparando', 'pronto', 'entregue', 'cancelado']
const ROTULOS = {
  recebido: 'Recebido',
  preparando: 'Preparando',
  pronto: 'Pronto',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
}
const ACOES = {
  recebido: [
    { situacao: 'preparando', rotulo: 'Preparar', classe: 'botao-acao' },
    { situacao: 'cancelado', rotulo: 'Cancelar', classe: 'botao-perigo', confirma: true },
  ],
  preparando: [
    { situacao: 'pronto', rotulo: 'Marcar pronto', classe: 'botao-acao' },
    { situacao: 'cancelado', rotulo: 'Cancelar', classe: 'botao-perigo', confirma: true },
  ],
  pronto: [{ situacao: 'entregue', rotulo: 'Entregar', classe: 'botao-acao' }],
}

const formatoDinheiro = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
})

const estado = {
  token: null,
  usuario: null,
  pedidos: [],
  filtro: 'todos',
  pendentes: new Set(),
  syncSeq: 0,
  carregou: false,
  temporizador: null,
  cancelandoId: null,
  assinaturaPedidos: '',
  avisoTimer: null,
}

const el = {
  telaEntrada: document.getElementById('tela-entrada'),
  telaPainel: document.getElementById('tela-painel'),
  formEntrada: document.getElementById('form-entrada'),
  email: document.getElementById('email'),
  senha: document.getElementById('senha'),
  erroEntrada: document.getElementById('erro-entrada'),
  botaoEntrar: document.getElementById('botao-entrar'),
  botaoSair: document.getElementById('botao-sair'),
  atualizacao: document.getElementById('atualizacao'),
  filtros: document.getElementById('filtros'),
  avisos: document.getElementById('avisos'),
  lista: document.getElementById('lista-pedidos'),
  vazio: document.getElementById('vazio'),
  dialogo: document.getElementById('dialogo-cancelar'),
  tituloCancelar: document.getElementById('titulo-cancelar'),
  textoCancelar: document.getElementById('texto-cancelar'),
  confirmarCancelar: document.getElementById('confirmar-cancelar'),
}

class ApiError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

async function pedirApi(caminho, { method = 'GET', token, body } = {}) {
  const headers = { Accept: 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'

  let resposta
  try {
    resposta = await fetch(`${API}${caminho}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0, 'Não consegui falar com o servidor. Verifique a conexão e tente de novo.')
  }

  let dados = null
  try {
    dados = await resposta.json()
  } catch {
    dados = null
  }

  if (!resposta.ok) {
    const mensagem =
      dados && typeof dados.erro === 'string' && dados.erro.trim()
        ? dados.erro
        : 'Algo deu errado aqui. Tente de novo.'
    throw new ApiError(resposta.status, mensagem)
  }
  return dados
}

function formatarDinheiro(centavos) {
  return formatoDinheiro.format(Number(centavos) / 100)
}

function formatarHora(data) {
  return data.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

function formatarCriado(iso) {
  const data = new Date(iso)
  if (Number.isNaN(data.getTime())) return ''
  const agora = new Date()
  const mesmoDia =
    data.getFullYear() === agora.getFullYear() &&
    data.getMonth() === agora.getMonth() &&
    data.getDate() === agora.getDate()
  const hora = formatarHora(data)
  if (mesmoDia) return `Hoje às ${hora}`
  const dia = data.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
  return `${dia} às ${hora}`
}

function criar(tag, classe, texto) {
  const no = document.createElement(tag)
  if (classe) no.className = classe
  if (texto !== undefined) no.textContent = texto
  return no
}

/* ---------- Sessão ---------- */

function lerSessao() {
  try {
    const bruto = localStorage.getItem(SESSION_KEY)
    if (!bruto) return null
    const sessao = JSON.parse(bruto)
    if (
      sessao &&
      typeof sessao.token === 'string' &&
      sessao.token &&
      sessao.usuario &&
      sessao.usuario.papel === 'equipe'
    ) {
      return sessao
    }
  } catch {
    /* armazenamento indisponível ou valor inválido */
  }
  return null
}

function guardarSessao(sessao) {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(sessao))
  } catch {
    /* segue apenas com a sessão em memória */
  }
}

function apagarSessao() {
  try {
    localStorage.removeItem(SESSION_KEY)
  } catch {
    /* ignora */
  }
}

/* ---------- Avisos ---------- */

function mostrarErroEntrada(mensagem) {
  el.erroEntrada.textContent = mensagem
  el.erroEntrada.hidden = !mensagem
}

function notificar(tipo, mensagem) {
  if (estado.avisoTimer) {
    clearTimeout(estado.avisoTimer)
    estado.avisoTimer = null
  }
  el.avisos.replaceChildren()

  const caixa = criar('div', `notificacao notificacao-${tipo}`)
  caixa.setAttribute('role', tipo === 'erro' ? 'alert' : 'status')

  const icone = criar('span', 'notificacao-icon', tipo === 'erro' ? '!' : tipo === 'sucesso' ? '✓' : 'i')
  icone.setAttribute('aria-hidden', 'true')

  const texto = criar('p', 'notificacao-texto', mensagem)

  const fechar = criar('button', 'notificacao-fechar', '×')
  fechar.type = 'button'
  fechar.setAttribute('aria-label', 'Fechar aviso')
  fechar.addEventListener('click', limparAvisos)

  caixa.append(icone, texto, fechar)
  el.avisos.append(caixa)

  if (tipo !== 'erro') {
    estado.avisoTimer = setTimeout(limparAvisos, 5000)
  }
}

function limparAvisos() {
  if (estado.avisoTimer) {
    clearTimeout(estado.avisoTimer)
    estado.avisoTimer = null
  }
  el.avisos.replaceChildren()
}

function definirAtualizacao(texto) {
  el.atualizacao.textContent = texto
}

/* ---------- Telas ---------- */

function abrirPainel() {
  el.telaEntrada.hidden = true
  el.telaPainel.hidden = false
  document.title = 'Pedidos — Forno Marejá'
}

function mostrarEntrada(mensagem = '') {
  el.telaPainel.hidden = true
  el.telaEntrada.hidden = false
  document.title = 'Painel da equipe — Forno Marejá'
  mostrarErroEntrada(mensagem)
  el.senha.value = ''
  el.email.focus()
}

function entrarNoPainel(sessao) {
  estado.token = sessao.token
  estado.usuario = sessao.usuario
  estado.pedidos = []
  estado.filtro = 'todos'
  estado.pendentes.clear()
  estado.carregou = false
  estado.assinaturaPedidos = ''
  estado.syncSeq += 1
  limparAvisos()
  renderizarFiltros()
  renderizarPedidos()
  definirAtualizacao('Carregando pedidos…')
  abrirPainel()
  carregarPedidos()
  iniciarAtualizacaoAutomatica()
}

function sair(mensagem = '') {
  estado.token = null
  estado.usuario = null
  estado.pedidos = []
  estado.pendentes.clear()
  estado.carregou = false
  estado.assinaturaPedidos = ''
  estado.syncSeq += 1
  pararAtualizacaoAutomatica()
  apagarSessao()
  limparAvisos()
  if (el.dialogo.open) el.dialogo.close()
  el.lista.replaceChildren()
  el.vazio.hidden = true
  mostrarEntrada(mensagem)
}

/* ---------- Entrada ---------- */

async function aoEnviarEntrada(evento) {
  evento.preventDefault()
  mostrarErroEntrada('')

  const email = el.email.value.trim()
  const senha = el.senha.value

  if (!email || !senha) {
    mostrarErroEntrada('Preencha o e-mail e a senha.')
    ;(email ? el.senha : el.email).focus()
    return
  }

  el.botaoEntrar.disabled = true
  el.botaoEntrar.setAttribute('aria-busy', 'true')
  try {
    const dados = await pedirApi('/login', {
      method: 'POST',
      body: { email, senha },
    })
    if (!dados || !dados.usuario || dados.usuario.papel !== 'equipe') {
      throw new ApiError(403, 'Esta conta não é da equipe. Use a conta da equipe para entrar no painel.')
    }
    guardarSessao({ token: dados.token, usuario: dados.usuario })
    el.formEntrada.reset()
    entrarNoPainel({ token: dados.token, usuario: dados.usuario })
  } catch (erro) {
    mostrarErroEntrada(erro.message || 'Não foi possível entrar.')
  } finally {
    el.botaoEntrar.disabled = false
    el.botaoEntrar.removeAttribute('aria-busy')
  }
}

/* ---------- Pedidos ---------- */

async function carregarPedidos({ silencioso = false } = {}) {
  if (!estado.token) return
  const seq = ++estado.syncSeq
  if (!silencioso) definirAtualizacao('Carregando pedidos…')

  try {
    const pedidos = await pedirApi('/pedidos', { token: estado.token })
    if (seq !== estado.syncSeq || !estado.token) return
    if (estado.pendentes.size > 0) return

    const assinatura = JSON.stringify(pedidos)
    if (assinatura !== estado.assinaturaPedidos) {
      estado.pedidos = Array.isArray(pedidos) ? pedidos : []
      estado.assinaturaPedidos = assinatura
      estado.carregou = true
      renderizarPedidos()
    } else {
      estado.carregou = true
    }
    definirAtualizacao(`Atualizado às ${formatarHora(new Date())}`)
  } catch (erro) {
    if (erro.status === 401) {
      sair('Sua sessão expirou. Entre de novo para continuar.')
      return
    }
    definirAtualizacao('Sem conexão')
    if (!silencioso || !estado.carregou) {
      notificar('erro', `Não foi possível carregar os pedidos. ${erro.message}`)
    }
  }
}

function iniciarAtualizacaoAutomatica() {
  pararAtualizacaoAutomatica()
  estado.temporizador = setInterval(() => {
    if (document.visibilityState !== 'visible') return
    if (!estado.token || estado.pendentes.size > 0) return
    if (el.dialogo.open) return
    carregarPedidos({ silencioso: true })
  }, 4000)
}

function pararAtualizacaoAutomatica() {
  if (estado.temporizador) {
    clearInterval(estado.temporizador)
    estado.temporizador = null
  }
}

function aplicarPedidoAtualizado(pedido) {
  if (!pedido || typeof pedido.id !== 'number') return
  const indice = estado.pedidos.findIndex((p) => p.id === pedido.id)
  if (indice === -1) {
    estado.pedidos.unshift(pedido)
  } else {
    estado.pedidos[indice] = pedido
  }
  estado.assinaturaPedidos = JSON.stringify(estado.pedidos)
}

async function mudarSituacao(id, situacao) {
  if (estado.pendentes.has(id)) return
  estado.pendentes.add(id)
  renderizarPedidos()

  try {
    const pedido = await pedirApi(`/pedidos/${id}`, {
      method: 'PATCH',
      token: estado.token,
      body: { situacao },
    })
    estado.syncSeq += 1
    aplicarPedidoAtualizado(pedido)
    notificar('sucesso', `Pedido ${pedido.id} agora está como ${ROTULOS[pedido.situacao]}.`)
  } catch (erro) {
    if (erro.status === 401) {
      estado.pendentes.delete(id)
      sair('Sua sessão expirou. Entre de novo para continuar.')
      return
    }

    if (erro.status === 409 || erro.status === 404) {
      let mensagem = erro.message
      try {
        const atual = await pedirApi(`/pedidos/${id}`, { token: estado.token })
        estado.syncSeq += 1
        aplicarPedidoAtualizado(atual)
        if (atual && ROTULOS[atual.situacao]) {
          mensagem = `${erro.message} Situação atual: ${ROTULOS[atual.situacao]}.`
        }
      } catch (erroAtualizacao) {
        if (erroAtualizacao.status === 401) {
          estado.pendentes.delete(id)
          sair('Sua sessão expirou. Entre de novo para continuar.')
          return
        }
      }
      notificar('erro', mensagem)
    } else {
      notificar('erro', erro.message || 'Não foi possível mudar a situação do pedido.')
    }
  } finally {
    estado.pendentes.delete(id)
    if (estado.token) renderizarPedidos()
  }
}

/* ---------- Cancelamento ---------- */

function perguntarCancelamento(pedido) {
  const texto = `Tem certeza que deseja cancelar o Pedido ${pedido.id} de ${pedido.cliente?.nome ?? 'cliente'}? Os itens voltam para o estoque.`
  estado.cancelandoId = pedido.id
  el.tituloCancelar.textContent = `Cancelar Pedido ${pedido.id}?`
  el.textoCancelar.textContent = texto
  if (typeof el.dialogo.showModal === 'function') {
    el.dialogo.showModal()
  } else if (window.confirm(texto)) {
    estado.cancelandoId = null
    mudarSituacao(pedido.id, 'cancelado')
  } else {
    estado.cancelandoId = null
  }
}

function confirmarCancelamento() {
  const id = estado.cancelandoId
  estado.cancelandoId = null
  if (el.dialogo.open) el.dialogo.close()
  if (typeof id === 'number') mudarSituacao(id, 'cancelado')
}

/* ---------- Renderização ---------- */

function renderizarFiltros() {
  const opcoes = [{ valor: 'todos', rotulo: 'Todos' }, ...SITUACOES.map((s) => ({ valor: s, rotulo: ROTULOS[s] }))]
  el.filtros.replaceChildren()
  for (const opcao of opcoes) {
    const botao = criar('button', 'filtro', opcao.rotulo)
    botao.type = 'button'
    botao.dataset.filtro = opcao.valor
    botao.setAttribute('aria-pressed', String(estado.filtro === opcao.valor))
    botao.addEventListener('click', () => {
      if (estado.filtro === opcao.valor) return
      estado.filtro = opcao.valor
      for (const outro of el.filtros.querySelectorAll('.filtro')) {
        outro.setAttribute('aria-pressed', String(outro.dataset.filtro === estado.filtro))
      }
      renderizarPedidos()
    })
    el.filtros.append(botao)
  }
}

function criarCartaoPedido(pedido) {
  const pendente = estado.pendentes.has(pedido.id)
  const cartao = criar('article', 'pedido')
  cartao.dataset.id = String(pedido.id)
  cartao.dataset.situacao = pedido.situacao
  if (pendente) cartao.setAttribute('aria-busy', 'true')

  const topo = criar('div', 'pedido-topo')
  const blocoNumero = criar('div')
  const numero = criar('h3', 'pedido-numero', `Pedido ${pedido.id}`)
  blocoNumero.append(numero)
  const hora = formatarCriado(pedido.criadoEm)
  if (hora) blocoNumero.append(criar('span', 'pedido-hora', hora))

  const situacao = criar('span', 'situacao', ROTULOS[pedido.situacao] ?? pedido.situacao)
  topo.append(blocoNumero, situacao)

  const cliente = criar('p', 'pedido-cliente')
  const clienteRotulo = criar('span', '', 'Cliente: ')
  const clienteNome = criar('strong', '', pedido.cliente?.nome ?? '—')
  cliente.append(clienteRotulo, clienteNome)

  const itens = criar('ul', 'pedido-itens')
  for (const item of Array.isArray(pedido.itens) ? pedido.itens : []) {
    const li = criar('li')
    const quantidade = criar('span', 'item-quantidade', `${item.quantidade}×`)
    const nome = criar('span', 'item-nome', item.nome)
    li.append(quantidade, nome)
    itens.append(li)
  }

  const observacaoTexto = typeof pedido.observacao === 'string' ? pedido.observacao.trim() : ''
  let observacao = null
  if (observacaoTexto) {
    observacao = criar('div', 'pedido-observacao')
    observacao.append(criar('strong', '', 'Observação'))
    observacao.append(document.createTextNode(observacaoTexto))
  }

  const total = criar('div', 'pedido-total')
  total.append(
    criar('span', 'pedido-total-rotulo', 'Total'),
    criar('span', 'pedido-total-valor', formatarDinheiro(pedido.totalCentavos)),
  )

  const acoes = criar('div', 'pedido-acoes')
  for (const acao of ACOES[pedido.situacao] ?? []) {
    const botao = criar('button', `botao ${acao.classe}`, acao.rotulo)
    botao.type = 'button'
    botao.disabled = pendente
    botao.addEventListener('click', () => {
      if (estado.pendentes.has(pedido.id)) return
      if (acao.confirma) {
        perguntarCancelamento(pedido)
      } else {
        mudarSituacao(pedido.id, acao.situacao)
      }
    })
    acoes.append(botao)
  }

  cartao.append(topo, cliente, itens)
  if (observacao) cartao.append(observacao)
  cartao.append(total)
  if (acoes.childElementCount > 0) cartao.append(acoes)
  return cartao
}

function renderizarPedidos() {
  const filtrados =
    estado.filtro === 'todos'
      ? estado.pedidos
      : estado.pedidos.filter((p) => p.situacao === estado.filtro)

  const fragmento = document.createDocumentFragment()
  for (const pedido of filtrados) fragmento.append(criarCartaoPedido(pedido))
  el.lista.replaceChildren(fragmento)
  el.lista.hidden = filtrados.length === 0

  if (filtrados.length === 0) {
    let mensagem = 'Nenhum pedido por enquanto.'
    if (!estado.carregou) {
      mensagem = 'Carregando pedidos…'
    } else if (estado.filtro !== 'todos') {
      mensagem = `Nenhum pedido com a situação ${ROTULOS[estado.filtro]}.`
    }
    el.vazio.textContent = mensagem
    el.vazio.hidden = false
  } else {
    el.vazio.hidden = true
  }
}

/* ---------- Inicialização ---------- */

el.formEntrada.addEventListener('submit', aoEnviarEntrada)
el.email.addEventListener('input', () => mostrarErroEntrada(''))
el.senha.addEventListener('input', () => mostrarErroEntrada(''))
el.botaoSair.addEventListener('click', () => sair())
el.confirmarCancelar.addEventListener('click', confirmarCancelamento)
el.dialogo.addEventListener('close', () => {
  estado.cancelandoId = null
})

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && estado.token && estado.pendentes.size === 0) {
    carregarPedidos({ silencioso: true })
  }
})

window.addEventListener('online', () => {
  if (estado.token && estado.pendentes.size === 0) carregarPedidos({ silencioso: true })
})

renderizarFiltros()

const sessaoSalva = lerSessao()
if (sessaoSalva) {
  entrarNoPainel(sessaoSalva)
} else {
  mostrarEntrada()
}
