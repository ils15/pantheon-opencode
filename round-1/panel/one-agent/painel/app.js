const CHAVE_SESSAO = 'forno-mareja-painel'
const INTERVALO_ATUALIZACAO = 4000

const ROTULOS = {
  recebido: 'Recebido',
  preparando: 'Preparando',
  pronto: 'Pronto',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
}

const PROXIMA_SITUACAO = {
  recebido: { situacao: 'preparando', rotulo: 'Preparar' },
  preparando: { situacao: 'pronto', rotulo: 'Marcar pronto' },
  pronto: { situacao: 'entregue', rotulo: 'Entregar' },
}

const PODE_CANCELAR = new Set(['recebido', 'preparando'])

const el = (id) => document.getElementById(id)

let sessao = null
let pedidos = []
let filtro = 'todos'
let jaCarregou = false
let falhaInicial = false
let carregandoAgora = false
let precisaAtualizar = false
let ultimaAssinatura = ''
let pedidoParaCancelar = null
const pendentes = new Set()

const formatoDinheiro = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
})

function dinheiro(centavos) {
  const valor = Number(centavos)
  if (!Number.isFinite(valor)) return 'R$ 0,00'
  return formatoDinheiro.format(valor / 100).replace(/[\u00a0\u202f]/g, ' ')
}

function doisDigitos(numero) {
  return String(numero).padStart(2, '0')
}

function horarioPedido(iso) {
  const data = new Date(iso)
  if (Number.isNaN(data.getTime())) return ''
  const agora = new Date()
  const hora = `${doisDigitos(data.getHours())}:${doisDigitos(data.getMinutes())}`
  if (data.toDateString() === agora.toDateString()) return `Hoje, ${hora}`
  return `${doisDigitos(data.getDate())}/${doisDigitos(data.getMonth() + 1)}, ${hora}`
}

function criar(tag, classe, texto) {
  const no = document.createElement(tag)
  if (classe) no.className = classe
  if (texto !== undefined) no.textContent = texto
  return no
}

async function api(metodo, caminho, corpo, token) {
  const cabecalhos = {}
  if (corpo !== undefined) cabecalhos['Content-Type'] = 'application/json'
  if (token) cabecalhos.Authorization = `Bearer ${token}`

  let resposta
  try {
    resposta = await fetch(caminho, {
      method: metodo,
      headers: cabecalhos,
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
    })
  } catch {
    const erro = new Error('Não foi possível falar com o servidor. Confira a conexão e tente de novo.')
    erro.status = 0
    throw erro
  }

  let dados = null
  try {
    dados = await resposta.json()
  } catch {
    dados = null
  }

  if (!resposta.ok) {
    const mensagem =
      dados && typeof dados.erro === 'string' && dados.erro
        ? dados.erro
        : 'Algo deu errado. Tente de novo.'
    const erro = new Error(mensagem)
    erro.status = resposta.status
    throw erro
  }

  return dados
}

/* ---------- Avisos ---------- */

function mostrarToast(texto, tipo = 'info') {
  const container = el('toasts')
  const toast = criar('div', `toast toast-${tipo}`)
  toast.setAttribute('role', tipo === 'error' ? 'alert' : 'status')
  const textoNo = criar('span', null, texto)
  const fechar = criar('button', 'toast-fechar', '×')
  fechar.type = 'button'
  fechar.setAttribute('aria-label', 'Fechar aviso')
  fechar.addEventListener('click', () => toast.remove())
  toast.append(textoNo, fechar)
  container.append(toast)

  while (container.children.length > 4) container.firstElementChild.remove()
  setTimeout(
    () => {
      if (toast.isConnected) toast.remove()
    },
    tipo === 'error' ? 8000 : 3500,
  )
}

function definirConexao(estado) {
  const caixa = el('estado-conexao')
  const texto = el('estado-conexao-texto')
  if (estado === true) {
    caixa.dataset.estado = 'ok'
    texto.textContent = 'Conectado'
  } else if (estado === false) {
    caixa.dataset.estado = 'off'
    texto.textContent = 'Sem conexão'
  } else {
    caixa.dataset.estado = 'inicial'
    texto.textContent = 'Conectando…'
  }
}

/* ---------- Entrada e sessão ---------- */

function lerSessao() {
  try {
    const bruto = localStorage.getItem(CHAVE_SESSAO)
    if (!bruto) return null
    const dados = JSON.parse(bruto)
    if (
      !dados ||
      typeof dados.token !== 'string' ||
      !dados.usuario ||
      dados.usuario.papel !== 'equipe'
    ) {
      return null
    }
    return dados
  } catch {
    return null
  }
}

function mostrarErroEntrada(mensagem) {
  const caixa = el('entrada-erro')
  caixa.textContent = mensagem
  caixa.hidden = false
}

function ocultarErroEntrada() {
  const caixa = el('entrada-erro')
  caixa.hidden = true
  caixa.textContent = ''
}

async function entrar(evento) {
  evento.preventDefault()
  ocultarErroEntrada()

  const email = el('email').value.trim()
  const senha = el('senha').value
  if (!email || !senha) {
    mostrarErroEntrada('Preencha e-mail e senha.')
    return
  }

  const botao = el('botao-entrar')
  botao.disabled = true
  botao.textContent = 'Entrando…'

  try {
    const dados = await api('POST', '/api/login', { email, senha })
    if (!dados || typeof dados.token !== 'string' || !dados.usuario) {
      mostrarErroEntrada('Não foi possível entrar. Tente de novo.')
      return
    }
    if (dados.usuario.papel !== 'equipe') {
      mostrarErroEntrada('Este painel é só para a equipe da padaria.')
      return
    }
    sessao = { token: dados.token, usuario: dados.usuario }
    try {
      localStorage.setItem(CHAVE_SESSAO, JSON.stringify(sessao))
    } catch {
      /* segue sem persistir a sessão */
    }
    el('senha').value = ''
    abrirPainel()
  } catch (erro) {
    mostrarErroEntrada(erro.message)
  } finally {
    botao.disabled = false
    botao.textContent = 'Entrar'
  }
}

function encerrarSessao(mensagem = '') {
  sessao = null
  try {
    localStorage.removeItem(CHAVE_SESSAO)
  } catch {
    /* ignora */
  }
  pedidos = []
  pendentes.clear()
  jaCarregou = false
  falhaInicial = false
  carregandoAgora = false
  precisaAtualizar = false
  ultimaAssinatura = ''
  filtro = 'todos'
  if (el('dialog-cancelar').open) fecharDialogo()
  el('tela-painel').hidden = true
  el('tela-entrada').hidden = false
  el('form-entrada').reset()
  el('toasts').replaceChildren()
  if (mensagem) mostrarErroEntrada(mensagem)
  else ocultarErroEntrada()
  el('email').focus()
}

function abrirPainel() {
  el('tela-entrada').hidden = true
  el('tela-painel').hidden = false
  el('usuario-nome').textContent = sessao.usuario.nome || sessao.usuario.email || 'Equipe'
  pedidos = []
  pendentes.clear()
  jaCarregou = false
  falhaInicial = false
  carregandoAgora = false
  precisaAtualizar = false
  ultimaAssinatura = ''
  filtro = 'todos'
  definirConexao(null)
  renderizarPedidos()
  carregarPedidos()
}

/* ---------- Pedidos ---------- */

async function carregarPedidos({ silencioso = false, forcar = false } = {}) {
  if (!sessao) return
  if (!forcar && pendentes.size > 0) return
  if (carregandoAgora) {
    precisaAtualizar = true
    return
  }

  const token = sessao.token
  carregandoAgora = true
  let dados = null
  let erro = null
  try {
    dados = await api('GET', '/api/pedidos', undefined, token)
  } catch (falha) {
    erro = falha
  }
  carregandoAgora = false

  if (!sessao || sessao.token !== token) return

  if (erro) {
    if (erro.status === 401) {
      encerrarSessao('Sua sessão expirou. Entre de novo.')
      return
    }
    definirConexao(false)
    if (!jaCarregou) {
      falhaInicial = true
      renderizarPedidos()
    }
    if (!silencioso) mostrarToast(erro.message, 'error')
    return
  }

  if (pendentes.size > 0) {
    precisaAtualizar = true
    return
  }

  definirConexao(true)
  jaCarregou = true
  falhaInicial = false
  pedidos = Array.isArray(dados) ? dados : []

  const assinatura = JSON.stringify(pedidos)
  const mudou = assinatura !== ultimaAssinatura
  ultimaAssinatura = assinatura
  if (mudou || !silencioso) renderizarPedidos()

  if (precisaAtualizar && pendentes.size === 0) {
    precisaAtualizar = false
    carregarPedidos({ silencioso: true })
  }
}

function atualizarFiltros() {
  const contagens = { todos: pedidos.length }
  for (const situacao of Object.keys(ROTULOS)) contagens[situacao] = 0
  for (const pedido of pedidos) {
    if (contagens[pedido.situacao] !== undefined) contagens[pedido.situacao] += 1
  }

  document.querySelectorAll('[data-filtro]').forEach((botao) => {
    const valor = botao.dataset.filtro
    const ativo = valor === filtro
    botao.classList.toggle('ativo', ativo)
    botao.setAttribute('aria-pressed', ativo ? 'true' : 'false')
    const contagem = botao.querySelector('.contagem')
    if (contagem) contagem.textContent = String(contagens[valor] ?? 0)
  })
}

function criarEstadoVazio(titulo, texto, acao) {
  const caixa = criar('div', 'estado-vazio-conteudo')
  caixa.append(criar('p', 'estado-vazio-titulo', titulo), criar('p', 'estado-vazio-texto', texto))
  if (acao) caixa.append(acao)
  return caixa
}

function criarCartao(pedido) {
  const ocupado = pendentes.has(pedido.id)
  const article = criar(
    'article',
    `pedido situacao-${pedido.situacao}${ocupado ? ' ocupado' : ''}`,
  )
  article.dataset.id = String(pedido.id)
  article.setAttribute('aria-busy', ocupado ? 'true' : 'false')

  const topo = criar('header', 'pedido-topo')
  const blocoTitulo = criar('div')
  blocoTitulo.append(
    criar('h2', 'pedido-titulo', `Pedido ${pedido.id}`),
    criar('p', 'pedido-hora', horarioPedido(pedido.criadoEm)),
  )
  const situacao = criar('span', `situacao situacao-${pedido.situacao}`)
  situacao.append(
    criar('span', 'situacao-ponto'),
    document.createTextNode(ROTULOS[pedido.situacao] ?? pedido.situacao),
  )
  topo.append(blocoTitulo, situacao)

  const cliente = criar('p', 'cliente')
  const clienteRotulo = criar('span', 'cliente-rotulo', 'Cliente')
  const clienteNome = criar('strong', null, pedido.cliente?.nome || 'Cliente')
  cliente.append(clienteRotulo, clienteNome)

  const itens = criar('ul', 'itens')
  for (const item of Array.isArray(pedido.itens) ? pedido.itens : []) {
    const li = criar('li', 'item')
    li.append(
      criar('span', 'item-quantidade', `${item.quantidade}×`),
      criar('span', 'item-nome', item.nome),
    )
    itens.append(li)
  }

  article.append(topo, cliente, itens)

  const observacao = typeof pedido.observacao === 'string' ? pedido.observacao.trim() : ''
  if (observacao) {
    const caixaObs = criar('p', 'observacao')
    caixaObs.append(
      criar('span', 'observacao-rotulo', 'Observação'),
      criar('span', 'observacao-texto', observacao),
    )
    article.append(caixaObs)
  }

  const rodape = criar('footer', 'pedido-rodape')
  const total = criar('div', 'total')
  total.append(
    criar('span', 'total-rotulo', 'Total'),
    criar('strong', 'total-valor', dinheiro(pedido.totalCentavos)),
  )
  rodape.append(total)

  const acoes = criar('div', 'acoes')
  const proxima = PROXIMA_SITUACAO[pedido.situacao]
  if (proxima) {
    const botao = criar('button', 'botao botao-primario', proxima.rotulo)
    botao.type = 'button'
    botao.disabled = ocupado
    botao.addEventListener('click', () => mudarSituacao(pedido.id, proxima.situacao))
    acoes.append(botao)
  }
  if (PODE_CANCELAR.has(pedido.situacao)) {
    const botao = criar('button', 'botao botao-cancelar', 'Cancelar')
    botao.type = 'button'
    botao.disabled = ocupado
    botao.addEventListener('click', () => abrirConfirmacao(pedido))
    acoes.append(botao)
  }
  if (acoes.childElementCount > 0) rodape.append(acoes)

  article.append(rodape)
  return article
}

function renderizarPedidos() {
  atualizarFiltros()

  const lista = el('lista-pedidos')
  const carregando = el('carregando')

  if (!jaCarregou) {
    lista.hidden = true
    lista.replaceChildren()
    if (falhaInicial) {
      carregando.hidden = true
      lista.hidden = false
      const tentar = criar('button', 'botao botao-primario', 'Tentar de novo')
      tentar.type = 'button'
      tentar.addEventListener('click', () => {
        falhaInicial = false
        renderizarPedidos()
        carregarPedidos()
      })
      lista.append(
        criarEstadoVazio(
          'Não foi possível carregar os pedidos',
          'Confira a conexão com o servidor e tente de novo.',
          tentar,
        ),
      )
    } else {
      carregando.hidden = false
    }
    return
  }

  carregando.hidden = true
  lista.hidden = false
  lista.replaceChildren()

  const visiveis =
    filtro === 'todos' ? pedidos : pedidos.filter((pedido) => pedido.situacao === filtro)

  if (visiveis.length === 0) {
    if (filtro === 'todos') {
      lista.append(
        criarEstadoVazio(
          'Nenhum pedido por aqui',
          'Quando os clientes pedirem, os pedidos aparecem nesta tela.',
        ),
      )
    } else {
      const verTodos = criar('button', 'botao botao-neutro', 'Ver todos')
      verTodos.type = 'button'
      verTodos.addEventListener('click', () => {
        filtro = 'todos'
        renderizarPedidos()
      })
      lista.append(
        criarEstadoVazio(
          `Nenhum pedido como ${ROTULOS[filtro] ?? filtro}`,
          'Escolha outro filtro para ver os pedidos.',
          verTodos,
        ),
      )
    }
    return
  }

  const fragmento = document.createDocumentFragment()
  for (const pedido of visiveis) fragmento.append(criarCartao(pedido))
  lista.append(fragmento)
}

async function mudarSituacao(id, situacao) {
  if (!sessao || pendentes.has(id)) return
  pendentes.add(id)
  renderizarPedidos()

  let atualizado = null
  let falhou = false

  try {
    atualizado = await api('PATCH', `/api/pedidos/${id}`, { situacao }, sessao.token)
  } catch (erro) {
    falhou = true
    if (erro.status === 401) {
      pendentes.delete(id)
      encerrarSessao('Sua sessão expirou. Entre de novo.')
      return
    }
    mostrarToast(`Pedido ${id}: ${erro.message}`, 'error')
  } finally {
    pendentes.delete(id)
  }

  if (!sessao) return

  if (!falhou && atualizado) {
    const indice = pedidos.findIndex((pedido) => pedido.id === id)
    if (indice >= 0) pedidos[indice] = atualizado
    else pedidos.push(atualizado)
    pedidos.sort((a, b) => b.id - a.id)
    ultimaAssinatura = JSON.stringify(pedidos)
    renderizarPedidos()
    const rotulo = ROTULOS[atualizado.situacao] ?? situacao
    mostrarToast(`Pedido ${id} agora está como ${rotulo}.`, 'success')
    if (precisaAtualizar) {
      precisaAtualizar = false
      carregarPedidos({ silencioso: true })
    }
    return
  }

  renderizarPedidos()
  await carregarPedidos({ silencioso: true, forcar: true })
  if (!sessao) return

  if (filtro !== 'todos') {
    const atual = pedidos.find((pedido) => pedido.id === id)
    if (!atual || atual.situacao !== filtro) {
      filtro = 'todos'
      renderizarPedidos()
    }
  }
}

/* ---------- Confirmação de cancelamento ---------- */

function abrirConfirmacao(pedido) {
  pedidoParaCancelar = pedido
  const nome = pedido.cliente?.nome || 'cliente'
  el('dialog-cancelar-texto').textContent =
    `O Pedido ${pedido.id}, de ${nome}, será cancelado e o estoque dos itens volta a ficar disponível.`
  const dialogo = el('dialog-cancelar')
  if (typeof dialogo.showModal === 'function') {
    dialogo.showModal()
    el('dialog-voltar').focus()
  } else if (window.confirm(`Cancelar o Pedido ${pedido.id}, de ${nome}?`)) {
    const id = pedido.id
    pedidoParaCancelar = null
    mudarSituacao(id, 'cancelado')
  } else {
    pedidoParaCancelar = null
  }
}

function fecharDialogo() {
  const dialogo = el('dialog-cancelar')
  if (dialogo.open) dialogo.close()
  pedidoParaCancelar = null
}

function confirmarCancelamento() {
  const pedido = pedidoParaCancelar
  fecharDialogo()
  if (pedido) mudarSituacao(pedido.id, 'cancelado')
}

function iniciar() {
  el('form-entrada').addEventListener('submit', entrar)
  el('email').addEventListener('input', ocultarErroEntrada)
  el('senha').addEventListener('input', ocultarErroEntrada)
  el('botao-sair').addEventListener('click', () => encerrarSessao())

  document.querySelectorAll('[data-filtro]').forEach((botao) => {
    botao.addEventListener('click', () => {
      filtro = botao.dataset.filtro
      renderizarPedidos()
    })
  })

  const dialogo = el('dialog-cancelar')
  el('dialog-voltar').addEventListener('click', fecharDialogo)
  el('dialog-confirmar').addEventListener('click', confirmarCancelamento)
  dialogo.addEventListener('cancel', (evento) => {
    evento.preventDefault()
    fecharDialogo()
  })
  dialogo.addEventListener('click', (evento) => {
    if (evento.target !== dialogo) return
    const area = dialogo.getBoundingClientRect()
    const fora =
      evento.clientX < area.left ||
      evento.clientX > area.right ||
      evento.clientY < area.top ||
      evento.clientY > area.bottom
    if (fora) fecharDialogo()
  })

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && sessao) {
      carregarPedidos({ silencioso: true })
    }
  })
  window.addEventListener('online', () => {
    if (sessao) carregarPedidos({ silencioso: true })
  })

  setInterval(() => {
    if (!sessao || document.visibilityState !== 'visible') return
    carregarPedidos({ silencioso: true })
  }, INTERVALO_ATUALIZACAO)

  sessao = lerSessao()
  if (sessao) {
    abrirPainel()
  } else {
    try {
      localStorage.removeItem(CHAVE_SESSAO)
    } catch {
      /* ignora */
    }
    el('tela-painel').hidden = true
    el('tela-entrada').hidden = false
    el('email').focus()
  }
}

iniciar()
