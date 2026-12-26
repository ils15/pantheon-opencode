'use strict'

const API = '/api'
const CHAVE_SESSAO = 'forno-mareja:painel-equipe'
const INTERVALO_ATUALIZACAO = 4000

const SITUACOES = {
  recebido: 'Recebido',
  preparando: 'Preparando',
  pronto: 'Pronto',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
}

const FILTROS = ['todos', 'recebido', 'preparando', 'pronto', 'entregue', 'cancelado']

const ACOES = {
  recebido: [
    { situacao: 'preparando', rotulo: 'Preparar', classe: 'botao-primario', principal: true },
    { situacao: 'cancelado', rotulo: 'Cancelar', classe: 'botao-perigo' },
  ],
  preparando: [
    { situacao: 'pronto', rotulo: 'Marcar pronto', classe: 'botao-primario', principal: true },
    { situacao: 'cancelado', rotulo: 'Cancelar', classe: 'botao-perigo' },
  ],
  pronto: [{ situacao: 'entregue', rotulo: 'Entregar', classe: 'botao-primario', principal: true }],
  entregue: [],
  cancelado: [],
}

const MENSAGEM_SUCESSO = {
  preparando: (id) => `Pedido ${id} em preparo.`,
  pronto: (id) => `Pedido ${id} marcado como pronto.`,
  entregue: (id) => `Pedido ${id} entregue.`,
  cancelado: (id) => `Pedido ${id} cancelado. O estoque foi devolvido.`,
}

class ErroApi extends Error {
  constructor(status, mensagem) {
    super(mensagem)
    this.name = 'ErroApi'
    this.status = status
  }
}

const el = {
  telaLogin: document.getElementById('tela-login'),
  telaPainel: document.getElementById('tela-painel'),
  formLogin: document.getElementById('form-login'),
  email: document.getElementById('email'),
  senha: document.getElementById('senha'),
  btnEntrar: document.getElementById('btn-entrar'),
  erroLogin: document.getElementById('erro-login'),
  usuarioNome: document.getElementById('usuario-nome'),
  statusConexao: document.getElementById('status-conexao'),
  btnAtualizar: document.getElementById('btn-atualizar'),
  btnSair: document.getElementById('btn-sair'),
  aviso: document.getElementById('aviso'),
  avisoTexto: document.getElementById('aviso-texto'),
  btnFecharAviso: document.getElementById('btn-fechar-aviso'),
  filtros: document.getElementById('filtros'),
  carregando: document.getElementById('carregando'),
  vazio: document.getElementById('vazio'),
  vazioTitulo: document.getElementById('vazio-titulo'),
  vazioTexto: document.getElementById('vazio-texto'),
  btnTentar: document.getElementById('btn-tentar'),
  lista: document.getElementById('lista-pedidos'),
}

const estado = {
  tela: 'login',
  sessao: 0,
  token: null,
  usuario: null,
  pedidos: [],
  filtro: 'todos',
  ocupados: new Set(),
  entrando: false,
  carregandoInicial: false,
  erroCarga: null,
  buscaEmCurso: null,
  versao: 0,
  mutadas: new Map(),
  avisoTimer: null,
  avisoTipo: null,
  avisoContexto: null,
}

function escaparHtml(valor) {
  return String(valor ?? '').replace(/[&<>"']/g, (c) => {
    switch (c) {
      case '&':
        return '&amp;'
      case '<':
        return '&lt;'
      case '>':
        return '&gt;'
      case '"':
        return '&quot;'
      default:
        return '&#39;'
    }
  })
}

function formatarDinheiro(centavos) {
  const numero = Math.round(Number(centavos) || 0)
  const sinal = numero < 0 ? '-' : ''
  const absoluto = Math.abs(numero)
  const reais = Math.floor(absoluto / 100)
  const cent = String(absoluto % 100).padStart(2, '0')
  const inteiro = String(reais).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return `${sinal}R$ ${inteiro},${cent}`
}

function formatarDataHora(iso) {
  if (!iso) return ''
  const data = new Date(iso)
  if (Number.isNaN(data.getTime())) return ''
  const dia = String(data.getDate()).padStart(2, '0')
  const mes = String(data.getMonth() + 1).padStart(2, '0')
  const hora = String(data.getHours()).padStart(2, '0')
  const minuto = String(data.getMinutes()).padStart(2, '0')
  return `${dia}/${mes} às ${hora}:${minuto}`
}

async function chamarApi(caminho, opcoes = {}) {
  const { method = 'GET', body, auth = true, token = estado.token } = opcoes
  const headers = { Accept: 'application/json' }
  if (auth && token) headers.Authorization = `Bearer ${token}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'

  let resposta
  try {
    resposta = await fetch(API + caminho, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new ErroApi(0, 'Não deu para falar com o servidor. Confira a conexão e tente de novo.')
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
        : 'Algo deu errado. Tente de novo.'
    throw new ErroApi(resposta.status, mensagem)
  }
  return dados
}

/* Sessão */

function lerSessao() {
  try {
    const bruto = localStorage.getItem(CHAVE_SESSAO)
    if (!bruto) return null
    const dados = JSON.parse(bruto)
    if (
      !dados ||
      typeof dados.token !== 'string' ||
      !dados.token ||
      !dados.usuario ||
      dados.usuario.papel !== 'equipe'
    ) {
      localStorage.removeItem(CHAVE_SESSAO)
      return null
    }
    return { token: dados.token, usuario: dados.usuario }
  } catch {
    try {
      localStorage.removeItem(CHAVE_SESSAO)
    } catch {
      /* armazenamento indisponível */
    }
    return null
  }
}

function guardarSessao() {
  try {
    localStorage.setItem(
      CHAVE_SESSAO,
      JSON.stringify({ token: estado.token, usuario: estado.usuario }),
    )
  } catch {
    /* armazenamento indisponível */
  }
}

function apagarSessao() {
  try {
    localStorage.removeItem(CHAVE_SESSAO)
  } catch {
    /* armazenamento indisponível */
  }
}

function limparEstadoSessao() {
  estado.sessao += 1
  estado.token = null
  estado.usuario = null
  estado.pedidos = []
  estado.filtro = 'todos'
  estado.ocupados.clear()
  estado.entrando = false
  estado.carregandoInicial = false
  estado.erroCarga = null
  estado.buscaEmCurso = null
  estado.versao = 0
  estado.mutadas.clear()
}

/* Avisos e mensagens */

function esconderAviso() {
  if (estado.avisoTimer) {
    clearTimeout(estado.avisoTimer)
    estado.avisoTimer = null
  }
  el.aviso.hidden = true
  el.avisoTexto.textContent = ''
  estado.avisoTipo = null
  estado.avisoContexto = null
}

function mostrarAviso(texto, tipo = 'erro', contexto = 'acao') {
  if (estado.avisoTimer) {
    clearTimeout(estado.avisoTimer)
    estado.avisoTimer = null
  }
  estado.avisoTipo = tipo
  estado.avisoContexto = contexto
  el.avisoTexto.textContent = texto
  el.aviso.classList.toggle('alerta-erro', tipo === 'erro')
  el.aviso.classList.toggle('alerta-sucesso', tipo === 'sucesso')
  el.aviso.setAttribute('role', tipo === 'erro' ? 'alert' : 'status')
  el.aviso.hidden = false

  if (tipo === 'sucesso') {
    estado.avisoTimer = setTimeout(() => {
      if (estado.avisoTipo === 'sucesso') esconderAviso()
    }, 4500)
  }
}

function mostrarErroLogin(mensagem) {
  el.erroLogin.textContent = mensagem
  el.erroLogin.hidden = false
}

function esconderErroLogin() {
  el.erroLogin.hidden = true
  el.erroLogin.textContent = ''
}

function definirSemConexao(sim) {
  el.statusConexao.hidden = !sim
}

/* Telas */

function irParaLogin(mensagem) {
  estado.tela = 'login'
  el.telaPainel.hidden = true
  el.telaLogin.hidden = false
  definirSemConexao(false)
  esconderAviso()
  if (mensagem) mostrarErroLogin(mensagem)
  else esconderErroLogin()
  document.title = 'Entrar • Painel Forno Marejá'
}

function prepararPainel() {
  estado.sessao += 1
  estado.tela = 'painel'
  estado.pedidos = []
  estado.filtro = 'todos'
  estado.ocupados.clear()
  estado.carregandoInicial = true
  estado.erroCarga = null
  estado.buscaEmCurso = null
  estado.versao = 0
  estado.mutadas.clear()
  el.telaLogin.hidden = true
  el.telaPainel.hidden = false
  el.usuarioNome.textContent = estado.usuario?.nome ?? ''
  esconderErroLogin()
  esconderAviso()
  definirSemConexao(false)
  document.title = 'Pedidos • Painel Forno Marejá'
  renderPedidos()
}

function encerrarSessao(mensagem) {
  apagarSessao()
  limparEstadoSessao()
  el.formLogin.reset()
  irParaLogin(mensagem)
}

function sair() {
  apagarSessao()
  limparEstadoSessao()
  el.formLogin.reset()
  irParaLogin()
  el.email.focus()
}

/* Login */

async function entrar(evento) {
  evento.preventDefault()
  if (estado.entrando) return
  esconderErroLogin()

  const email = el.email.value.trim()
  const senha = el.senha.value

  estado.entrando = true
  el.btnEntrar.disabled = true
  el.btnEntrar.setAttribute('aria-busy', 'true')
  try {
    const dados = await chamarApi('/login', {
      method: 'POST',
      body: { email, senha },
      auth: false,
    })
    if (!dados || typeof dados.token !== 'string' || !dados.usuario) {
      throw new ErroApi(500, 'Não foi possível entrar. Tente de novo.')
    }
    if (dados.usuario.papel !== 'equipe') {
      mostrarErroLogin('Essa conta é de cliente e não tem acesso ao painel da equipe.')
      el.senha.value = ''
      el.senha.focus()
      return
    }

    estado.token = dados.token
    estado.usuario = dados.usuario
    guardarSessao()
    el.formLogin.reset()
    prepararPainel()
    carregarPedidos({ inicial: true })
  } catch (erro) {
    if (erro instanceof ErroApi) mostrarErroLogin(erro.message)
    else mostrarErroLogin('Algo deu errado. Tente de novo.')
  } finally {
    estado.entrando = false
    el.btnEntrar.disabled = false
    el.btnEntrar.removeAttribute('aria-busy')
  }
}

/* Pedidos */

function carregarPedidos(opcoes = {}) {
  if (!estado.token) return Promise.resolve()
  if (estado.buscaEmCurso) return estado.buscaEmCurso

  const { silencioso = false, inicial = false } = opcoes
  const sessaoUsada = estado.sessao
  const tokenUsado = estado.token
  const versaoUsada = estado.versao

  const promessa = (async () => {
    try {
      const dados = await chamarApi('/pedidos', { token: tokenUsado })
      if (estado.sessao !== sessaoUsada) return

      const lista = (Array.isArray(dados) ? dados : []).map((pedido) => {
        // Não sobrescreve um pedido que já foi atualizado por uma ação depois
        // que esta busca começou; os demais vêm com a situação do servidor.
        const mutadaEm = estado.mutadas.get(pedido.id)
        if (mutadaEm !== undefined && mutadaEm > versaoUsada) {
          const local = estado.pedidos.find((p) => p.id === pedido.id)
          if (local) return local
        }
        return pedido
      })
      const tinhaErro = Boolean(estado.erroCarga)
      const mudou = JSON.stringify(lista) !== JSON.stringify(estado.pedidos)
      estado.pedidos = lista
      estado.erroCarga = null
      definirSemConexao(false)
      if (estado.avisoTipo === 'erro' && estado.avisoContexto === 'carga') esconderAviso()
      if (!inicial && (mudou || tinhaErro)) renderPedidos()
    } catch (erro) {
      if (estado.sessao !== sessaoUsada) return
      if (erro instanceof ErroApi && erro.status === 401) {
        encerrarSessao(erro.message)
        return
      }
      const mensagem =
        erro instanceof ErroApi ? erro.message : 'Não foi possível carregar os pedidos.'
      if (erro instanceof ErroApi && erro.status === 0) definirSemConexao(true)
      if (!silencioso) {
        estado.erroCarga = mensagem
        mostrarAviso(mensagem, 'erro', 'carga')
        if (!inicial && estado.pedidos.length === 0) renderPedidos()
      }
    } finally {
      if (estado.buscaEmCurso === promessa) estado.buscaEmCurso = null
      if (inicial && estado.sessao === sessaoUsada) {
        estado.carregandoInicial = false
        renderPedidos()
      }
    }
  })()

  estado.buscaEmCurso = promessa
  return promessa
}

async function sincronizarPedidos(opcoes = {}) {
  if (!estado.token) return
  const emCurso = estado.buscaEmCurso
  if (emCurso) await emCurso
  if (!estado.token) return
  await carregarPedidos(opcoes)
}

async function atualizarManual() {
  if (el.btnAtualizar.disabled) return
  el.btnAtualizar.disabled = true
  el.btnAtualizar.setAttribute('aria-busy', 'true')
  try {
    await sincronizarPedidos({})
  } finally {
    el.btnAtualizar.disabled = false
    el.btnAtualizar.removeAttribute('aria-busy')
  }
}

async function tentarDeNovo() {
  if (estado.buscaEmCurso) return
  estado.carregandoInicial = true
  estado.erroCarga = null
  esconderAviso()
  renderPedidos()
  await carregarPedidos({ inicial: true })
}

async function acionarPedido(botao) {
  const artigo = botao.closest('.pedido')
  if (!artigo) return
  const id = Number(artigo.dataset.id)
  const novaSituacao = botao.dataset.acao
  if (!Number.isSafeInteger(id) || !novaSituacao) return
  if (estado.ocupados.has(id)) return

  const pedido = estado.pedidos.find((p) => p.id === id)
  if (!pedido) return

  if (novaSituacao === 'cancelado') {
    const confirmou = window.confirm(
      `Cancelar o Pedido ${id}? O estoque dos itens será devolvido.`,
    )
    if (!confirmou) return
  }

  const sessaoUsada = estado.sessao
  const tokenUsado = estado.token
  esconderAviso()
  estado.ocupados.add(id)
  renderPedidos()

  try {
    const atualizado = await chamarApi(`/pedidos/${id}`, {
      method: 'PATCH',
      body: { situacao: novaSituacao },
      token: tokenUsado,
    })
    if (estado.sessao !== sessaoUsada) return

    const indice = estado.pedidos.findIndex((p) => p.id === id)
    if (atualizado && atualizado.id === id) {
      estado.versao += 1
      estado.mutadas.set(id, estado.versao)
      if (indice >= 0) estado.pedidos[indice] = atualizado
      else estado.pedidos.unshift(atualizado)
      const montarMensagem = MENSAGEM_SUCESSO[atualizado.situacao]
      mostrarAviso(
        montarMensagem ? montarMensagem(id) : `Pedido ${id} atualizado.`,
        'sucesso',
        'acao',
      )
    } else {
      await sincronizarPedidos({ silencioso: true })
      mostrarAviso(`Pedido ${id} atualizado.`, 'sucesso', 'acao')
    }
  } catch (erro) {
    if (estado.sessao !== sessaoUsada) return
    if (erro instanceof ErroApi && erro.status === 401) {
      encerrarSessao(erro.message)
      return
    }
    const mensagem =
      erro instanceof ErroApi ? erro.message : 'Não foi possível atualizar o pedido. Tente de novo.'
    mostrarAviso(mensagem, 'erro', 'acao')
    if (erro instanceof ErroApi && erro.status === 0) definirSemConexao(true)
    if (!(erro instanceof ErroApi) || erro.status !== 0) {
      await sincronizarPedidos({ silencioso: true })
    }
  } finally {
    if (estado.sessao === sessaoUsada) {
      estado.ocupados.delete(id)
      renderPedidos()
    }
  }
}

/* Renderização */

function htmlPedido(pedido) {
  const id = pedido.id
  const situacao = SITUACOES[pedido.situacao] ? pedido.situacao : 'recebido'
  const rotulo = SITUACOES[situacao]
  const ocupado = estado.ocupados.has(id)
  const itens = Array.isArray(pedido.itens) ? pedido.itens : []
  const acoes = ACOES[situacao] ?? []
  const nomeCliente = pedido.cliente?.nome ?? ''
  const observacao =
    typeof pedido.observacao === 'string' ? pedido.observacao.trim() : ''
  const hora = formatarDataHora(pedido.criadoEm)

  const acoesHtml = acoes.length
    ? `<div class="acoes-pedido">${acoes
        .map(
          (acao) =>
            `<button type="button" class="botao ${acao.classe}" data-acao="${acao.situacao}"` +
            `${acao.principal ? ' data-acao-principal="true"' : ''}` +
            `${ocupado ? ' disabled' : ''}>${acao.rotulo}</button>`,
        )
        .join('')}</div>`
    : ''

  const itensHtml = itens
    .map((item) => {
      const quantidade = Number.isFinite(Number(item.quantidade)) ? Number(item.quantidade) : 0
      return `<li class="item"><span class="item-qtd">${quantidade}x</span> <span class="item-nome">${escaparHtml(item.nome)}</span></li>`
    })
    .join('')

  return `<article class="pedido${ocupado ? ' esta-ocupado' : ''}" data-id="${escaparHtml(id)}" data-situacao="${situacao}" tabindex="-1" aria-labelledby="pedido-${escaparHtml(id)}-titulo"${ocupado ? ' aria-busy="true"' : ''}>
  <header class="pedido-topo">
    <div class="pedido-identificacao">
      <h2 class="pedido-titulo" id="pedido-${escaparHtml(id)}-titulo">Pedido ${escaparHtml(id)}</h2>
      <p class="pedido-cliente"><span class="pedido-cliente-rotulo">Cliente</span> <strong class="pedido-cliente-nome">${escaparHtml(nomeCliente)}</strong></p>
      ${hora ? `<p class="pedido-hora"><time datetime="${escaparHtml(pedido.criadoEm)}">${hora}</time></p>` : ''}
    </div>
    <span class="situacao situacao-${situacao}"><span class="situacao-ponto" aria-hidden="true"></span>${rotulo}</span>
  </header>
  <ul class="itens" aria-label="Itens do pedido">${itensHtml}</ul>
  ${observacao ? `<div class="observacao"><span class="observacao-rotulo">Observação</span><p class="observacao-texto">${escaparHtml(observacao)}</p></div>` : ''}
  <footer class="pedido-rodape">
    <div class="total"><span class="total-rotulo">Total</span> <strong class="total-valor">${formatarDinheiro(pedido.totalCentavos)}</strong></div>
    ${acoesHtml}
  </footer>
</article>`
}

function renderPedidos() {
  if (estado.tela !== 'painel') return

  const ativo = document.activeElement
  let focoId = null
  let focoAcao = null
  if (ativo && el.lista.contains(ativo)) {
    const artigoAtivo = ativo.closest('.pedido')
    if (artigoAtivo) {
      focoId = artigoAtivo.dataset.id
      focoAcao = ativo.dataset ? ativo.dataset.acao || null : null
    }
  }

  const contagens = { todos: estado.pedidos.length }
  for (const filtro of FILTROS) {
    if (filtro !== 'todos') contagens[filtro] = 0
  }
  for (const pedido of estado.pedidos) {
    if (Object.prototype.hasOwnProperty.call(contagens, pedido.situacao) && pedido.situacao !== 'todos') {
      contagens[pedido.situacao] += 1
    }
  }

  el.filtros.querySelectorAll('[data-filtro]').forEach((botao) => {
    const filtro = botao.dataset.filtro
    botao.setAttribute('aria-pressed', filtro === estado.filtro ? 'true' : 'false')
    const contagem = botao.querySelector('[data-contagem]')
    if (contagem) contagem.textContent = String(contagens[filtro] ?? 0)
  })

  if (estado.carregandoInicial) {
    el.carregando.hidden = false
    el.lista.hidden = true
    el.lista.innerHTML = ''
    el.vazio.hidden = true
    return
  }

  el.carregando.hidden = true

  const filtrados =
    estado.filtro === 'todos'
      ? estado.pedidos
      : estado.pedidos.filter((pedido) => pedido.situacao === estado.filtro)

  if (filtrados.length === 0) {
    el.lista.hidden = true
    el.lista.innerHTML = ''
    el.vazio.hidden = false
    if (estado.erroCarga && estado.pedidos.length === 0) {
      el.vazioTitulo.textContent = 'Não foi possível carregar os pedidos.'
      el.vazioTexto.textContent = estado.erroCarga
      el.btnTentar.hidden = false
    } else if (estado.pedidos.length === 0) {
      el.vazioTitulo.textContent = 'Nenhum pedido ainda.'
      el.vazioTexto.textContent = 'Quando um cliente fizer um pedido, ele aparece aqui.'
      el.btnTentar.hidden = true
    } else {
      el.vazioTitulo.textContent = `Nenhum pedido com situação ${SITUACOES[estado.filtro] ?? estado.filtro}.`
      el.vazioTexto.textContent = 'Escolha outro filtro para ver os outros pedidos.'
      el.btnTentar.hidden = true
    }
    return
  }

  el.vazio.hidden = true
  el.lista.hidden = false
  el.lista.innerHTML = filtrados.map(htmlPedido).join('')

  if (focoId) {
    const artigo = Array.from(el.lista.querySelectorAll('.pedido')).find(
      (candidato) => candidato.dataset.id === focoId,
    )
    if (artigo) {
      let alvo = null
      if (focoAcao) {
        alvo = Array.from(artigo.querySelectorAll('button[data-acao]')).find(
          (botao) => botao.dataset.acao === focoAcao && !botao.disabled,
        )
      }
      if (!alvo) alvo = artigo.querySelector('button[data-acao-principal]:not(:disabled)')
      if (alvo) alvo.focus({ preventScroll: true })
      else artigo.focus({ preventScroll: true })
    }
  }
}

/* Eventos */

function registrarEventos() {
  el.formLogin.addEventListener('submit', entrar)
  el.btnSair.addEventListener('click', sair)
  el.btnAtualizar.addEventListener('click', atualizarManual)
  el.btnTentar.addEventListener('click', tentarDeNovo)
  el.btnFecharAviso.addEventListener('click', esconderAviso)

  el.email.addEventListener('input', () => {
    if (!el.erroLogin.hidden) esconderErroLogin()
  })
  el.senha.addEventListener('input', () => {
    if (!el.erroLogin.hidden) esconderErroLogin()
  })

  el.filtros.addEventListener('click', (evento) => {
    const botao = evento.target.closest('button[data-filtro]')
    if (!botao) return
    const filtro = botao.dataset.filtro
    if (!FILTROS.includes(filtro) || estado.filtro === filtro) return
    estado.filtro = filtro
    renderPedidos()
  })

  el.lista.addEventListener('click', (evento) => {
    const botao = evento.target.closest('button[data-acao]')
    if (!botao || botao.disabled) return
    acionarPedido(botao)
  })

  document.addEventListener('visibilitychange', () => {
    if (
      document.visibilityState === 'visible' &&
      estado.tela === 'painel' &&
      estado.token &&
      estado.ocupados.size === 0
    ) {
      carregarPedidos({ silencioso: true })
    }
  })

  window.addEventListener('online', () => {
    if (estado.tela === 'painel' && estado.token && estado.ocupados.size === 0) {
      carregarPedidos({ silencioso: true })
    }
  })
}

function iniciar() {
  registrarEventos()
  const sessao = lerSessao()
  if (sessao) {
    estado.token = sessao.token
    estado.usuario = sessao.usuario
    prepararPainel()
    carregarPedidos({ inicial: true })
  } else {
    irParaLogin()
  }

  setInterval(() => {
    if (
      estado.tela === 'painel' &&
      estado.token &&
      estado.ocupados.size === 0 &&
      document.visibilityState === 'visible'
    ) {
      carregarPedidos({ silencioso: true })
    }
  }, INTERVALO_ATUALIZACAO)
}

iniciar()
