const ROTULOS = {
  recebido: 'Recebido',
  preparando: 'Preparando',
  pronto: 'Pronto',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
}

const ACOES = {
  recebido: [{ situacao: 'preparando', rotulo: 'Preparar', classe: 'botao-principal' }],
  preparando: [{ situacao: 'pronto', rotulo: 'Marcar pronto', classe: 'botao-principal' }],
  pronto: [{ situacao: 'entregue', rotulo: 'Entregar', classe: 'botao-principal' }],
}

const CANCELAVEIS = new Set(['recebido', 'preparando'])
const CHAVE_SESSAO = 'forno-mareja:painel'
const INTERVALO_ATUALIZACAO = 3000

const telaEntrada = document.querySelector('#tela-entrada')
const telaPainel = document.querySelector('#tela-painel')
const formEntrada = document.querySelector('#form-entrada')
const campoEmail = document.querySelector('#email')
const campoSenha = document.querySelector('#senha')
const botaoEntrar = document.querySelector('#botao-entrar')
const erroEntrada = document.querySelector('#erro-entrada')
const botaoMostrarSenha = document.querySelector('#mostrar-senha')
const nomeUsuario = document.querySelector('#nome-usuario')
const botaoSair = document.querySelector('#botao-sair')
const tituloPedidos = document.querySelector('#titulo-pedidos')
const filtros = [...document.querySelectorAll('[data-filtro]')]
const aviso = document.querySelector('#aviso-painel')
const avisoTexto = document.querySelector('#aviso-texto')
const avisoTentar = document.querySelector('#aviso-tentar')
const avisoFechar = document.querySelector('#aviso-fechar')
const resumo = document.querySelector('#resumo')
const listaPedidos = document.querySelector('#lista-pedidos')
const vazio = document.querySelector('#vazio')
const anuncio = document.querySelector('#anuncio')

const estado = {
  token: null,
  usuario: null,
  pedidos: [],
  filtro: 'todos',
  carregou: false,
  erroCarga: false,
  pendentes: new Set(),
}

let sequencia = 0
let ultimaAssinatura = ''
let memoriaSessao = null

/* ---------- Sessão ---------- */

function salvarSessao(sessao) {
  memoriaSessao = sessao
  try {
    localStorage.setItem(CHAVE_SESSAO, JSON.stringify(sessao))
  } catch {
    /* sem localStorage: sessão só dura esta aba */
  }
}

function lerSessao() {
  try {
    const bruto = localStorage.getItem(CHAVE_SESSAO)
    if (bruto) {
      const sessao = JSON.parse(bruto)
      if (sessao?.token && sessao?.usuario?.papel === 'equipe') return sessao
      localStorage.removeItem(CHAVE_SESSAO)
      return null
    }
  } catch {
    /* ignora storage quebrado ou bloqueado */
  }
  if (memoriaSessao?.token && memoriaSessao?.usuario?.papel === 'equipe') return memoriaSessao
  return null
}

function apagarSessao() {
  memoriaSessao = null
  try {
    localStorage.removeItem(CHAVE_SESSAO)
  } catch {
    /* nada a limpar */
  }
}

/* ---------- Utilidades ---------- */

function el(tag, classe, texto) {
  const no = document.createElement(tag)
  if (classe) no.className = classe
  if (texto !== undefined) no.textContent = texto
  return no
}

function formatarDinheiro(centavos) {
  const valor = (Math.round(Number(centavos) || 0) / 100).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  return `R$ ${valor}`
}

function anunciar(texto) {
  anuncio.textContent = ''
  setTimeout(() => {
    anuncio.textContent = texto
  }, 60)
}

/* ---------- Avisos ---------- */

function mostrarAviso(texto, { tipo = 'erro', tentar = false } = {}) {
  avisoTexto.textContent = texto
  aviso.className = `aviso aviso-${tipo}`
  aviso.hidden = false
  avisoTentar.hidden = !tentar
}

function esconderAviso() {
  aviso.hidden = true
  avisoTexto.textContent = ''
  avisoTentar.hidden = true
}

function mostrarErroEntrada(texto) {
  if (texto) {
    erroEntrada.textContent = texto
    erroEntrada.hidden = false
  } else {
    erroEntrada.textContent = ''
    erroEntrada.hidden = true
  }
}

/* ---------- Telas ---------- */

function mostrarEntrada(mensagem = '') {
  telaPainel.hidden = true
  telaEntrada.hidden = false
  mostrarErroEntrada(mensagem)
  document.title = 'Entrar — Painel Forno Marejá'
}

function mostrarPainel() {
  telaEntrada.hidden = true
  telaPainel.hidden = false
  document.title = 'Pedidos — Painel Forno Marejá'
}

function definirVisibilidadeSenha(visivel) {
  campoSenha.type = visivel ? 'text' : 'password'
  botaoMostrarSenha.textContent = visivel ? 'Ocultar' : 'Mostrar'
  botaoMostrarSenha.setAttribute('aria-pressed', String(visivel))
  botaoMostrarSenha.setAttribute('aria-label', visivel ? 'Ocultar senha' : 'Mostrar senha')
}

function atualizarFiltros() {
  for (const botao of filtros) {
    botao.setAttribute('aria-pressed', String(botao.dataset.filtro === estado.filtro))
  }
}

/* ---------- Entrar e sair ---------- */

function entrar(token, usuario) {
  estado.token = token
  estado.usuario = usuario
  estado.pedidos = []
  estado.filtro = 'todos'
  estado.carregou = false
  estado.erroCarga = false
  estado.pendentes.clear()
  ultimaAssinatura = ''
  sequencia++

  salvarSessao({ token, usuario })
  nomeUsuario.textContent = usuario.nome || usuario.email || 'Equipe'
  campoSenha.value = ''
  definirVisibilidadeSenha(false)
  mostrarErroEntrada('')
  esconderAviso()
  atualizarFiltros()
  mostrarPainel()
  renderPedidos()
  tituloPedidos.focus()
  carregarPedidos()
}

function sair(mensagem = '') {
  sequencia++
  estado.token = null
  estado.usuario = null
  estado.pedidos = []
  estado.filtro = 'todos'
  estado.carregou = false
  estado.erroCarga = false
  estado.pendentes.clear()
  ultimaAssinatura = ''

  apagarSessao()
  esconderAviso()
  listaPedidos.replaceChildren()
  vazio.hidden = true
  vazio.textContent = ''
  resumo.textContent = ''
  nomeUsuario.textContent = ''
  campoEmail.value = ''
  campoSenha.value = ''
  definirVisibilidadeSenha(false)
  atualizarFiltros()
  mostrarEntrada(mensagem)
  campoEmail.focus()
}

async function fazerLogin(evento) {
  evento.preventDefault()
  const email = campoEmail.value.trim()
  const senha = campoSenha.value
  if (!email || !senha) {
    mostrarErroEntrada('Preencha e-mail e senha.')
    ;(email ? campoSenha : campoEmail).focus()
    return
  }

  mostrarErroEntrada('')
  botaoEntrar.disabled = true
  botaoEntrar.textContent = 'Entrando…'
  try {
    const resposta = await fetch('/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, senha }),
    })
    const dados = await resposta.json().catch(() => null)
    if (!resposta.ok) {
      mostrarErroEntrada(dados?.erro || 'Não foi possível entrar. Tente de novo.')
      if (resposta.status === 401) {
        campoSenha.value = ''
        campoSenha.focus()
      }
      return
    }
    if (dados?.usuario?.papel !== 'equipe' || !dados?.token) {
      mostrarErroEntrada('Este painel é só da equipe. Entre com uma conta da equipe.')
      campoSenha.value = ''
      campoSenha.focus()
      return
    }
    entrar(dados.token, dados.usuario)
  } catch {
    mostrarErroEntrada('Não foi possível falar com a API. Confira a conexão e tente de novo.')
  } finally {
    botaoEntrar.disabled = false
    botaoEntrar.textContent = 'Entrar'
  }
}

/* ---------- Carregar pedidos ---------- */

async function carregarPedidos({ silencioso = false } = {}) {
  if (!estado.token) return
  const tokenUsado = estado.token
  const minha = ++sequencia
  if (!silencioso && !estado.carregou) {
    estado.erroCarga = false
    renderPedidos()
    esconderAviso()
  }

  try {
    const resposta = await fetch('/api/pedidos', {
      headers: { authorization: `Bearer ${tokenUsado}` },
      cache: 'no-store',
    })
    const dados = await resposta.json().catch(() => null)
    if (minha !== sequencia || tokenUsado !== estado.token) return
    if (resposta.status === 401) {
      sair('Sua sessão terminou. Entre de novo.')
      return
    }
    if (!resposta.ok) throw new Error(dados?.erro || 'falha ao carregar')

    estado.pedidos = Array.isArray(dados) ? dados : []
    estado.carregou = true
    estado.erroCarga = false
    if (!silencioso) esconderAviso()
    renderPedidos()
  } catch {
    if (minha !== sequencia || tokenUsado !== estado.token) return
    if (!estado.carregou) {
      estado.erroCarga = true
      renderPedidos()
      mostrarAviso('Não foi possível carregar os pedidos. Confira a conexão e tente de novo.', {
        tentar: true,
      })
    } else if (!silencioso) {
      mostrarAviso('Não foi possível atualizar os pedidos. Confira a conexão e tente de novo.', {
        tentar: true,
      })
    }
  }
}

/* ---------- Mudar situação ---------- */

async function mudarSituacao(pedido, destino) {
  if (!estado.token || estado.pendentes.has(pedido.id)) return
  if (destino === 'cancelado') {
    const confirmou = window.confirm(
      `Cancelar o Pedido ${pedido.id}? O estoque dos itens volta e não dá para desfazer.`,
    )
    if (!confirmou) return
  }
  if (!estado.token || estado.pendentes.has(pedido.id)) return

  const tokenUsado = estado.token
  esconderAviso()
  estado.pendentes.add(pedido.id)
  renderPedidos()
  ++sequencia // descarta buscas antigas que ainda estejam a caminho

  try {
    const resposta = await fetch(`/api/pedidos/${pedido.id}`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${tokenUsado}`,
      },
      body: JSON.stringify({ situacao: destino }),
    })
    const dados = await resposta.json().catch(() => null)
    if (tokenUsado !== estado.token) return

    if (resposta.ok && dados && typeof dados === 'object') {
      ++sequencia
      const indice = estado.pedidos.findIndex((p) => p.id === pedido.id)
      if (indice >= 0) estado.pedidos[indice] = dados
      else estado.pedidos.unshift(dados)
      const rotulo = ROTULOS[dados.situacao] ?? dados.situacao
      anunciar(`Pedido ${pedido.id}: ${rotulo}.`)
      return
    }

    if (resposta.status === 401) {
      sair('Sua sessão terminou. Entre de novo.')
      return
    }

    const motivo = dados?.erro || 'Não foi possível mudar a situação do pedido.'
    mostrarAviso(`Pedido ${pedido.id}: ${motivo}`)
    estado.pendentes.delete(pedido.id)
    renderPedidos()
    await carregarPedidos({ silencioso: true })
  } catch {
    if (tokenUsado === estado.token) {
      mostrarAviso('Não foi possível falar com a API. Confira a conexão e tente de novo.')
    }
  } finally {
    if (estado.token === tokenUsado) {
      estado.pendentes.delete(pedido.id)
      renderPedidos()
    }
  }
}

/* ---------- Renderização ---------- */

function criarCartao(pedido) {
  const id = pedido.id
  const situacao = ROTULOS[pedido.situacao] ? pedido.situacao : String(pedido.situacao ?? '')
  const pendente = estado.pendentes.has(id)

  const artigo = el('article', `pedido pedido-${situacao}${pendente ? ' pendente' : ''}`)
  artigo.dataset.id = String(id)
  artigo.dataset.situacao = situacao
  const tituloId = `pedido-${id}-titulo`
  artigo.setAttribute('aria-labelledby', tituloId)

  const topo = el('header', 'pedido-topo')
  const titulo = el('h2', 'pedido-titulo', `Pedido ${id}`)
  titulo.id = tituloId
  titulo.tabIndex = -1
  topo.append(titulo, el('span', `selo selo-${situacao}`, ROTULOS[situacao] ?? situacao))
  artigo.append(topo)

  const cliente = el('p', 'pedido-cliente')
  cliente.append(
    el('span', 'pedido-rotulo', 'Cliente'),
    el('span', 'pedido-cliente-nome', pedido.cliente?.nome || 'Cliente'),
  )
  artigo.append(cliente)

  const itens = el('ul', 'pedido-itens')
  itens.setAttribute('aria-label', 'Itens do pedido')
  for (const item of Array.isArray(pedido.itens) ? pedido.itens : []) {
    const quantidade = Number(item.quantidade) || 0
    const preco = Number(item.precoCentavos) || 0
    const linha = el('li', 'pedido-item')
    linha.append(
      el('span', 'item-qtd', `${quantidade}×`),
      el('span', 'item-nome', item.nome ?? ''),
      el('span', 'item-subtotal', formatarDinheiro(preco * quantidade)),
    )
    itens.append(linha)
  }
  artigo.append(itens)

  const observacao = typeof pedido.observacao === 'string' ? pedido.observacao.trim() : ''
  if (observacao) {
    const texto = el('p', 'pedido-observacao')
    texto.append(
      el('strong', 'observacao-rotulo', 'Observação: '),
      el('span', 'observacao-texto', observacao),
    )
    artigo.append(texto)
  }

  const rodape = el('footer', 'pedido-rodape')
  const total = el('p', 'pedido-total')
  total.append(
    el('span', 'total-rotulo', 'Total'),
    el('strong', 'total-valor', formatarDinheiro(pedido.totalCentavos)),
  )
  rodape.append(total)

  const acoes = [...(ACOES[situacao] ?? [])]
  if (CANCELAVEIS.has(situacao)) {
    acoes.push({ situacao: 'cancelado', rotulo: 'Cancelar', classe: 'botao-perigo-contorno' })
  }
  if (acoes.length) {
    const grupo = el('div', 'pedido-acoes')
    for (const acao of acoes) {
      const botao = el('button', `botao ${acao.classe}`, acao.rotulo)
      botao.type = 'button'
      botao.dataset.acao = acao.situacao
      botao.dataset.id = String(id)
      botao.disabled = pendente
      grupo.append(botao)
    }
    rodape.append(grupo)
  }

  artigo.append(rodape)
  return artigo
}

function restaurarFoco(foco) {
  if (!foco) return
  const cartao = listaPedidos.querySelector(`.pedido[data-id="${CSS.escape(foco.id)}"]`)
  if (!cartao) {
    const filtroAtivo = filtros.find((botao) => botao.getAttribute('aria-pressed') === 'true')
    filtroAtivo?.focus()
    return
  }
  const botao = foco.acao
    ? cartao.querySelector(`button[data-acao="${CSS.escape(foco.acao)}"]:not(:disabled)`)
    : null
  const alvo = botao ?? cartao.querySelector('.pedido-titulo') ?? cartao
  alvo.focus?.()
}

function renderPedidos() {
  const pendentes = [...estado.pendentes].sort((a, b) => a - b)
  const assinatura = JSON.stringify([
    estado.pedidos,
    estado.filtro,
    pendentes,
    estado.carregou,
    estado.erroCarga,
  ])
  if (assinatura === ultimaAssinatura) return
  ultimaAssinatura = assinatura

  const ativo = document.activeElement
  const cartaoAtivo = ativo && listaPedidos.contains(ativo) ? ativo.closest('.pedido') : null
  const foco = cartaoAtivo
    ? { id: cartaoAtivo.dataset.id, acao: ativo.dataset?.acao || null }
    : null

  listaPedidos.replaceChildren()

  if (!estado.carregou) {
    vazio.textContent = estado.erroCarga
      ? 'Não foi possível carregar os pedidos.'
      : 'Carregando pedidos…'
    vazio.hidden = false
    resumo.textContent = ''
    restaurarFoco(foco)
    return
  }

  const visiveis =
    estado.filtro === 'todos'
      ? estado.pedidos
      : estado.pedidos.filter((pedido) => pedido.situacao === estado.filtro)

  for (const pedido of visiveis) listaPedidos.append(criarCartao(pedido))

  const total = estado.pedidos.length
  if (total === 0) {
    vazio.textContent = 'Nenhum pedido ainda. Os pedidos novos aparecem aqui sozinhos.'
    vazio.hidden = false
    resumo.textContent = ''
  } else if (visiveis.length === 0) {
    const rotulo = ROTULOS[estado.filtro] ?? estado.filtro
    vazio.textContent = `Nenhum pedido com a situação ${rotulo}.`
    vazio.hidden = false
    resumo.textContent = `0 pedidos em ${rotulo} · ${total} no total`
  } else {
    vazio.hidden = true
    vazio.textContent = ''
    if (estado.filtro === 'todos') {
      resumo.textContent = total === 1 ? '1 pedido' : `${total} pedidos`
    } else {
      resumo.textContent = `${visiveis.length} ${visiveis.length === 1 ? 'pedido' : 'pedidos'} em ${ROTULOS[estado.filtro]} · ${total} no total`
    }
  }

  restaurarFoco(foco)
}

/* ---------- Eventos ---------- */

formEntrada.addEventListener('submit', fazerLogin)

botaoMostrarSenha.addEventListener('click', () => {
  definirVisibilidadeSenha(campoSenha.type === 'password')
  campoSenha.focus()
})

botaoSair.addEventListener('click', () => sair())

for (const botao of filtros) {
  botao.addEventListener('click', () => {
    const filtro = botao.dataset.filtro
    if (!filtro || estado.filtro === filtro) return
    estado.filtro = filtro
    atualizarFiltros()
    renderPedidos()
  })
}

listaPedidos.addEventListener('click', (evento) => {
  const botao = evento.target.closest('button[data-acao]')
  if (!botao || !listaPedidos.contains(botao) || botao.disabled) return
  const id = Number(botao.dataset.id)
  const destino = botao.dataset.acao
  const pedido = estado.pedidos.find((p) => p.id === id)
  if (!pedido || estado.pendentes.has(id)) return
  mudarSituacao(pedido, destino)
})

avisoFechar.addEventListener('click', esconderAviso)

avisoTentar.addEventListener('click', () => {
  if (!estado.token) return
  esconderAviso()
  if (!estado.carregou) {
    estado.erroCarga = false
    renderPedidos()
  }
  carregarPedidos()
})

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && estado.token) {
    carregarPedidos({ silencioso: true })
  }
})

window.addEventListener('focus', () => {
  if (estado.token) carregarPedidos({ silencioso: true })
})

window.addEventListener('online', () => {
  if (estado.token) carregarPedidos({ silencioso: true })
})

setInterval(() => {
  if (estado.token && document.visibilityState === 'visible') {
    carregarPedidos({ silencioso: true })
  }
}, INTERVALO_ATUALIZACAO)

/* ---------- Início ---------- */

atualizarFiltros()
const sessaoInicial = lerSessao()
if (sessaoInicial) {
  entrar(sessaoInicial.token, sessaoInicial.usuario)
} else {
  mostrarEntrada()
}
