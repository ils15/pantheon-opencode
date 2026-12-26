const CHAVE_TOKEN = 'forno.painel.token'
const CHAVE_USUARIO = 'forno.painel.usuario'
const INTERVALO_ATUALIZACAO = 3000

const ROTULOS = {
  recebido: 'Recebido',
  preparando: 'Preparando',
  pronto: 'Pronto',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
}

const ACOES = {
  recebido: { avancar: ['preparando', 'Preparar'], cancelar: true },
  preparando: { avancar: ['pronto', 'Marcar pronto'], cancelar: true },
  pronto: { avancar: ['entregue', 'Entregar'], cancelar: false },
}

const FILTROS = new Set(['todos', 'recebido', 'preparando', 'pronto', 'entregue', 'cancelado'])

const el = {
  telaEntrada: document.getElementById('tela-entrada'),
  formEntrada: document.getElementById('form-entrada'),
  email: document.getElementById('email'),
  senha: document.getElementById('senha'),
  entrar: document.getElementById('entrar'),
  entradaErro: document.getElementById('entrada-erro'),
  telaPainel: document.getElementById('tela-painel'),
  topoAcoes: document.getElementById('topo-acoes'),
  usuarioNome: document.getElementById('usuario-nome'),
  sair: document.getElementById('sair'),
  filtros: document.getElementById('filtros'),
  painelAviso: document.getElementById('painel-aviso'),
  atualizado: document.getElementById('atualizado'),
  lista: document.getElementById('lista-pedidos'),
  vazio: document.getElementById('vazio'),
}

const estado = {
  token: '',
  usuario: null,
  pedidos: [],
  filtro: 'todos',
  pendentes: new Set(),
  assinatura: '',
  requisicao: 0,
  timer: null,
}

let entrando = false

/* ---------- Utilidades ---------- */

function formatarDinheiro(centavos) {
  const valor = Math.round(Number(centavos) || 0)
  const negativo = valor < 0
  const absoluto = Math.abs(valor)
  const reais = Math.floor(absoluto / 100)
  const resto = String(absoluto % 100).padStart(2, '0')
  const inteiros = String(reais).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return `${negativo ? '-' : ''}R$ ${inteiros},${resto}`
}

function formatarQuando(iso) {
  const data = new Date(iso)
  if (Number.isNaN(data.getTime())) return ''
  const hora = data.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  const hoje = new Date()
  const mesmoDia =
    data.getFullYear() === hoje.getFullYear() &&
    data.getMonth() === hoje.getMonth() &&
    data.getDate() === hoje.getDate()
  if (mesmoDia) return `Hoje, ${hora}`
  const dia = String(data.getDate()).padStart(2, '0')
  const mes = String(data.getMonth() + 1).padStart(2, '0')
  return `${dia}/${mes}, ${hora}`
}

/* ---------- API ---------- */

async function pedir(caminho, { method = 'GET', corpo } = {}) {
  const headers = {}
  if (corpo !== undefined) headers['content-type'] = 'application/json'
  if (estado.token) headers.authorization = `Bearer ${estado.token}`
  const resposta = await fetch(caminho, {
    method,
    headers,
    body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
    cache: 'no-store',
  })
  let dados = null
  try {
    dados = await resposta.json()
  } catch {
    dados = null
  }
  return { ok: resposta.ok, status: resposta.status, dados }
}

/* ---------- Sessão e telas ---------- */

function mostrarEntrada(mensagem = '') {
  el.telaPainel.hidden = true
  el.topoAcoes.hidden = true
  el.telaEntrada.hidden = false
  if (mensagem) {
    el.entradaErro.textContent = mensagem
    el.entradaErro.hidden = false
  } else {
    el.entradaErro.textContent = ''
    el.entradaErro.hidden = true
  }
}

function mostrarPainel() {
  el.telaEntrada.hidden = true
  el.entradaErro.hidden = true
  el.telaPainel.hidden = false
  el.topoAcoes.hidden = false
  el.usuarioNome.textContent = estado.usuario?.nome ?? 'Equipe'
}

function guardarSessao(token, usuario) {
  estado.token = token
  estado.usuario = usuario
  try {
    localStorage.setItem(CHAVE_TOKEN, token)
    localStorage.setItem(CHAVE_USUARIO, JSON.stringify(usuario))
  } catch {
    // Sem armazenamento: a sessão vale só nesta aba.
  }
}

function limparSessao() {
  pararAtualizacao()
  estado.token = ''
  estado.usuario = null
  estado.pedidos = []
  estado.assinatura = ''
  estado.filtro = 'todos'
  estado.pendentes.clear()
  estado.requisicao += 1
  try {
    localStorage.removeItem(CHAVE_TOKEN)
    localStorage.removeItem(CHAVE_USUARIO)
  } catch {
    // Nada a limpar.
  }
  esconderAvisoPainel()
  el.usuarioNome.textContent = ''
  el.lista.replaceChildren()
  el.vazio.hidden = true
  el.atualizado.textContent = ''
  atualizarFiltros()
}

function sairComAviso(mensagem) {
  limparSessao()
  mostrarEntrada(mensagem)
  el.email.focus()
}

/* ---------- Avisos ---------- */

function mostrarAvisoPainel(mensagem) {
  el.painelAviso.textContent = mensagem
  el.painelAviso.hidden = false
}

function esconderAvisoPainel() {
  el.painelAviso.textContent = ''
  el.painelAviso.hidden = true
}

function marcarAtualizado() {
  const agora = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  el.atualizado.textContent = `Atualizado às ${agora}`
}

/* ---------- Pedidos ---------- */

async function carregarPedidos({ forcar = false } = {}) {
  if (!estado.token) return
  const minha = ++estado.requisicao
  try {
    const { ok, status, dados } = await pedir('/api/pedidos')
    if (minha !== estado.requisicao || !estado.token) return
    if (status === 401) {
      sairComAviso('Sua sessão expirou. Entre novamente.')
      return
    }
    if (!ok || !Array.isArray(dados)) {
      el.atualizado.textContent = 'Não consegui atualizar agora — tentando de novo…'
      if (forcar) mostrarAvisoPainel(dados?.erro || 'Não consegui carregar os pedidos.')
      return
    }
    marcarAtualizado()
    const assinatura = JSON.stringify(dados)
    if (!forcar && assinatura === estado.assinatura) return
    estado.assinatura = assinatura
    estado.pedidos = dados
    desenharPedidos()
  } catch {
    if (minha !== estado.requisicao) return
    el.atualizado.textContent = 'Sem conexão — tentando de novo…'
  }
}

function iniciarAtualizacao() {
  pararAtualizacao()
  estado.timer = setInterval(() => {
    if (document.hidden || estado.pendentes.size > 0 || !estado.token) return
    carregarPedidos()
  }, INTERVALO_ATUALIZACAO)
}

function pararAtualizacao() {
  if (estado.timer) clearInterval(estado.timer)
  estado.timer = null
}

async function mudarSituacao(id, novaSituacao) {
  if (estado.pendentes.has(id)) return
  estado.pendentes.add(id)
  esconderAvisoPainel()
  desenharPedidos()
  try {
    const { ok, status, dados } = await pedir(`/api/pedidos/${id}`, {
      method: 'PATCH',
      corpo: { situacao: novaSituacao },
    })
    if (status === 401) {
      sairComAviso('Sua sessão expirou. Entre novamente.')
      return
    }
    if (!ok) {
      mostrarAvisoPainel(dados?.erro || 'Não deu para mudar esse pedido. Vou conferir a situação.')
      await carregarPedidos({ forcar: true })
      return
    }
    const indice = estado.pedidos.findIndex((p) => p.id === id)
    if (indice >= 0 && dados) estado.pedidos[indice] = dados
    await carregarPedidos({ forcar: true })
  } catch {
    mostrarAvisoPainel('Sem conexão com o servidor. Vou conferir a situação do pedido.')
    try {
      await carregarPedidos({ forcar: true })
    } catch {
      // A próxima atualização tenta de novo.
    }
  } finally {
    estado.pendentes.delete(id)
    if (estado.token) desenharPedidos()
  }
}

/* ---------- Desenho ---------- */

function desenharPedidos() {
  const ativo = document.activeElement
  let foco = null
  if (ativo && el.lista.contains(ativo)) {
    const cartao = ativo.closest('.pedido')
    foco = {
      pedidoId: cartao?.dataset.pedidoId ?? null,
      acao: ativo.dataset.acao ?? null,
    }
  }

  const visiveis =
    estado.filtro === 'todos'
      ? estado.pedidos
      : estado.pedidos.filter((p) => p.situacao === estado.filtro)

  const fragmento = document.createDocumentFragment()
  for (const pedido of visiveis) fragmento.append(criarCartao(pedido))
  el.lista.replaceChildren(fragmento)

  if (visiveis.length === 0) {
    el.vazio.textContent =
      estado.pedidos.length === 0
        ? 'Nenhum pedido ainda. Os pedidos novos aparecem sozinhos aqui.'
        : 'Nenhum pedido nessa situação.'
    el.vazio.hidden = false
  } else {
    el.vazio.hidden = true
  }

  atualizarFiltros()

  if (foco?.pedidoId) {
    const cartao = el.lista.querySelector(`.pedido[data-pedido-id="${foco.pedidoId}"]`)
    const mesmoBotao = foco.acao
      ? cartao?.querySelector(`button[data-acao="${foco.acao}"]`)
      : null
    if (mesmoBotao) mesmoBotao.focus({ preventScroll: true })
    else cartao?.querySelector('.pedido-titulo')?.focus({ preventScroll: true })
  }
}

function atualizarFiltros() {
  for (const botao of el.filtros.querySelectorAll('button[data-filtro]')) {
    botao.setAttribute('aria-pressed', String(botao.dataset.filtro === estado.filtro))
  }
}

function criarBotaoAcao(pedidoId, novaSituacao, texto, classe, pendente, confirmar = false) {
  const botao = document.createElement('button')
  botao.type = 'button'
  botao.className = `botao ${classe}`
  botao.textContent = texto
  botao.dataset.pedidoId = String(pedidoId)
  botao.dataset.acao = novaSituacao
  if (pendente) botao.setAttribute('aria-disabled', 'true')
  botao.addEventListener('click', () => {
    if (estado.pendentes.has(pedidoId)) return
    if (confirmar && !window.confirm(`Cancelar o Pedido ${pedidoId}? Essa ação não pode ser desfeita.`)) {
      return
    }
    mudarSituacao(pedidoId, novaSituacao)
  })
  return botao
}

function criarCartao(pedido) {
  const artigo = document.createElement('article')
  artigo.className = 'pedido'
  artigo.dataset.situacao = pedido.situacao
  artigo.dataset.pedidoId = String(pedido.id)
  const pendente = estado.pendentes.has(pedido.id)

  const topo = document.createElement('header')
  topo.className = 'pedido-topo'

  const titulo = document.createElement('h2')
  titulo.className = 'pedido-titulo'
  titulo.tabIndex = -1
  titulo.textContent = `Pedido ${pedido.id}`

  const selo = document.createElement('span')
  selo.className = 'selo'
  selo.textContent = ROTULOS[pedido.situacao] ?? pedido.situacao

  topo.append(titulo, selo)

  const meta = document.createElement('div')
  meta.className = 'pedido-meta'

  const cliente = document.createElement('p')
  cliente.className = 'pedido-cliente'
  const clienteRotulo = document.createElement('span')
  clienteRotulo.className = 'rotulo'
  clienteRotulo.textContent = 'Cliente: '
  const clienteNome = document.createElement('strong')
  clienteNome.textContent = pedido.cliente?.nome ?? '—'
  cliente.append(clienteRotulo, clienteNome)

  const quando = document.createElement('span')
  quando.className = 'pedido-quando'
  quando.textContent = formatarQuando(pedido.criadoEm)

  meta.append(cliente, quando)

  const itens = document.createElement('ul')
  itens.className = 'pedido-itens'
  for (const item of pedido.itens ?? []) {
    const li = document.createElement('li')
    const qtd = document.createElement('span')
    qtd.className = 'item-qtd'
    qtd.textContent = `${item.quantidade}× `
    const nome = document.createElement('span')
    nome.className = 'item-nome'
    nome.textContent = item.nome
    li.append(qtd, nome)
    itens.append(li)
  }

  artigo.append(topo, meta, itens)

  const observacao = (pedido.observacao ?? '').trim()
  if (observacao) {
    const bloco = document.createElement('p')
    bloco.className = 'pedido-observacao'
    const rotulo = document.createElement('span')
    rotulo.className = 'rotulo'
    rotulo.textContent = 'Observação: '
    const texto = document.createElement('span')
    texto.textContent = observacao
    bloco.append(rotulo, texto)
    artigo.append(bloco)
  }

  const rodape = document.createElement('footer')
  rodape.className = 'pedido-rodape'

  const total = document.createElement('p')
  total.className = 'pedido-total'
  const totalRotulo = document.createElement('span')
  totalRotulo.textContent = 'Total:'
  const totalValor = document.createElement('strong')
  totalValor.textContent = formatarDinheiro(pedido.totalCentavos)
  total.append(totalRotulo, document.createTextNode(' '), totalValor)
  rodape.append(total)

  const regra = ACOES[pedido.situacao]
  if (regra?.avancar || regra?.cancelar) {
    const acoes = document.createElement('div')
    acoes.className = 'pedido-acoes'
    if (regra.avancar) {
      const [nova, texto] = regra.avancar
      acoes.append(criarBotaoAcao(pedido.id, nova, texto, 'botao-principal', pendente))
    }
    if (regra.cancelar) {
      acoes.append(criarBotaoAcao(pedido.id, 'cancelado', 'Cancelar', 'botao-perigo', pendente, true))
    }
    rodape.append(acoes)
  }

  artigo.append(rodape)
  return artigo
}

/* ---------- Eventos ---------- */

el.formEntrada.addEventListener('submit', async (evento) => {
  evento.preventDefault()
  if (entrando) return
  const email = el.email.value.trim()
  const senha = el.senha.value
  el.entradaErro.hidden = true
  if (!email || !senha) {
    el.entradaErro.textContent = 'Preencha o e-mail e a senha.'
    el.entradaErro.hidden = false
    return
  }
  entrando = true
  el.entrar.setAttribute('aria-disabled', 'true')
  el.entrar.textContent = 'Entrando…'
  try {
    const { ok, dados } = await pedir('/api/login', {
      method: 'POST',
      corpo: { email, senha },
    })
    if (!ok) {
      el.entradaErro.textContent = dados?.erro || 'Não consegui entrar. Tente de novo.'
      el.entradaErro.hidden = false
      return
    }
    if (dados?.usuario?.papel !== 'equipe') {
      el.entradaErro.textContent = 'Este painel é só para a equipe da padaria.'
      el.entradaErro.hidden = false
      return
    }
    guardarSessao(dados.token, dados.usuario)
    el.senha.value = ''
    mostrarPainel()
    iniciarAtualizacao()
    await carregarPedidos({ forcar: true })
  } catch {
    el.entradaErro.textContent = 'Sem conexão com o servidor. Confira a rede e tente de novo.'
    el.entradaErro.hidden = false
  } finally {
    entrando = false
    el.entrar.removeAttribute('aria-disabled')
    el.entrar.textContent = 'Entrar'
  }
})

el.sair.addEventListener('click', () => {
  limparSessao()
  mostrarEntrada()
  el.email.focus()
})

el.filtros.addEventListener('click', (evento) => {
  const botao = evento.target.closest('button[data-filtro]')
  if (!botao || !el.filtros.contains(botao)) return
  const filtro = botao.dataset.filtro
  if (!FILTROS.has(filtro)) return
  estado.filtro = filtro
  desenharPedidos()
})

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && estado.token && estado.pendentes.size === 0) carregarPedidos()
})

/* ---------- Início ---------- */

function iniciar() {
  let token = ''
  let usuario = null
  try {
    token = localStorage.getItem(CHAVE_TOKEN) || ''
    usuario = JSON.parse(localStorage.getItem(CHAVE_USUARIO) || 'null')
  } catch {
    token = ''
    usuario = null
  }
  if (token && usuario && usuario.papel === 'equipe') {
    estado.token = token
    estado.usuario = usuario
    mostrarPainel()
    iniciarAtualizacao()
    carregarPedidos({ forcar: true })
  } else {
    if (token) {
      try {
        localStorage.removeItem(CHAVE_TOKEN)
        localStorage.removeItem(CHAVE_USUARIO)
      } catch {
        // Nada a limpar.
      }
    }
    mostrarEntrada()
  }
}

iniciar()
