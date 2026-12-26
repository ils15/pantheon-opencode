'use strict'

const API = '/api'
const CHAVE_TOKEN = 'forno-mareja:painel:token'
const CHAVE_USUARIO = 'forno-mareja:painel:usuario'
const INTERVALO_ATUALIZACAO = 5000

const SITUACOES = {
  recebido: 'Recebido',
  preparando: 'Preparando',
  pronto: 'Pronto',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
}

const ACOES = {
  recebido: [
    { rotulo: 'Preparar', destino: 'preparando', tipo: 'primario' },
    { rotulo: 'Cancelar', destino: 'cancelado', tipo: 'perigo' },
  ],
  preparando: [
    { rotulo: 'Marcar pronto', destino: 'pronto', tipo: 'primario' },
    { rotulo: 'Cancelar', destino: 'cancelado', tipo: 'perigo' },
  ],
  pronto: [{ rotulo: 'Entregar', destino: 'entregue', tipo: 'primario' }],
  entregue: [],
  cancelado: [],
}

const estado = {
  token: '',
  usuario: null,
  pedidos: [],
  filtro: 'todos',
  carregando: true,
  falhaCarga: false,
  pendentes: new Set(),
  versao: 0,
  temporizador: null,
  dialogoId: null,
  entrando: false,
  avisoTipo: null,
}

const porId = (id) => document.getElementById(id)

/* ---------- Armazenamento local (sessão) ---------- */

function lerStorage(chave) {
  try {
    return localStorage.getItem(chave)
  } catch {
    return null
  }
}

function gravarStorage(chave, valor) {
  try {
    localStorage.setItem(chave, valor)
  } catch {
    /* o painel continua funcionando sem guardar a sessão */
  }
}

function apagarStorage(chave) {
  try {
    localStorage.removeItem(chave)
  } catch {
    /* nada a fazer */
  }
}

function lerUsuarioGuardado() {
  const texto = lerStorage(CHAVE_USUARIO)
  if (!texto) return null
  try {
    const usuario = JSON.parse(texto)
    if (usuario && usuario.papel === 'equipe' && usuario.id != null) return usuario
  } catch {
    /* ignora valor inválido */
  }
  return null
}

function guardarSessao(token, usuario) {
  gravarStorage(CHAVE_TOKEN, token)
  gravarStorage(CHAVE_USUARIO, JSON.stringify(usuario))
}

function limparSessaoGuardada() {
  apagarStorage(CHAVE_TOKEN)
  apagarStorage(CHAVE_USUARIO)
}

/* ---------- Formatação ---------- */

function dinheiro(centavos) {
  const valor = (Number(centavos) / 100).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  return `R$ ${valor}`
}

function horaDoPedido(iso) {
  const data = new Date(iso)
  if (Number.isNaN(data.getTime())) return ''
  return data.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

function dataCompleta(iso) {
  const data = new Date(iso)
  if (Number.isNaN(data.getTime())) return ''
  return data.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
}

/* ---------- Avisos e telas ---------- */

function mostrarAviso(texto, tipo = 'acao') {
  estado.avisoTipo = tipo
  porId('aviso-texto').textContent = texto
  porId('aviso').hidden = false
}

function esconderAviso() {
  estado.avisoTipo = null
  porId('aviso-texto').textContent = ''
  porId('aviso').hidden = true
}

function mostrarEntrada(mensagem = '') {
  porId('tela-painel').hidden = true
  porId('tela-entrada').hidden = false
  const erro = porId('erro-entrada')
  if (mensagem) {
    erro.textContent = mensagem
    erro.hidden = false
  } else {
    erro.textContent = ''
    erro.hidden = true
  }
}

function abrirPainel() {
  porId('tela-entrada').hidden = true
  porId('tela-painel').hidden = false
  porId('nome-usuario').textContent = estado.usuario?.nome ?? 'Equipe'
  porId('titulo-pedidos').focus()
}

/* ---------- Cartões de pedido ---------- */

function assinaturaDoPedido(pedido) {
  return JSON.stringify(pedido) + (estado.pendentes.has(pedido.id) ? ':pendente' : '')
}

function criarCartao(pedido) {
  const modelo = porId('modelo-pedido')
  const cartao = modelo.content.firstElementChild.cloneNode(true)
  const pendente = estado.pendentes.has(pedido.id)

  cartao.dataset.pedidoId = String(pedido.id)
  cartao.dataset.situacao = pedido.situacao
  cartao.setAttribute('aria-busy', pendente ? 'true' : 'false')

  const numero = cartao.querySelector('.pedido-numero')
  numero.id = `pedido-${pedido.id}-titulo`
  numero.textContent = `Pedido ${pedido.id}`
  cartao.setAttribute('aria-labelledby', numero.id)

  const hora = cartao.querySelector('.pedido-hora')
  if (pedido.criadoEm) {
    hora.dateTime = pedido.criadoEm
    hora.textContent = horaDoPedido(pedido.criadoEm)
    hora.title = dataCompleta(pedido.criadoEm)
  } else {
    hora.hidden = true
  }

  cartao.querySelector('.situacao').textContent = SITUACOES[pedido.situacao] ?? pedido.situacao
  cartao.querySelector('.cliente-nome').textContent = pedido.cliente?.nome ?? 'Cliente'

  const itens = cartao.querySelector('.pedido-itens')
  if (Array.isArray(pedido.itens) && pedido.itens.length > 0) {
    itens.setAttribute('aria-label', 'Itens do pedido')
    for (const item of pedido.itens) {
      const linha = document.createElement('li')
      linha.textContent = `${item.quantidade}× ${item.nome}`
      itens.append(linha)
    }
  } else {
    itens.hidden = true
  }

  const observacao = cartao.querySelector('.pedido-observacao')
  const textoObservacao = typeof pedido.observacao === 'string' ? pedido.observacao.trim() : ''
  if (textoObservacao) {
    observacao.querySelector('.observacao-texto').textContent = textoObservacao
  } else {
    observacao.hidden = true
  }

  cartao.querySelector('.total-valor').textContent = dinheiro(pedido.totalCentavos)

  const acoes = ACOES[pedido.situacao] ?? []
  const caixaAcoes = cartao.querySelector('.pedido-acoes')
  if (acoes.length === 0) {
    caixaAcoes.hidden = true
  } else {
    for (const acao of acoes) {
      const botao = document.createElement('button')
      botao.type = 'button'
      botao.className = `botao ${acao.tipo}`
      botao.textContent = acao.rotulo
      botao.dataset.acao = acao.destino
      botao.disabled = pendente
      caixaAcoes.append(botao)
    }
  }

  return cartao
}

function render() {
  const lista = porId('lista-pedidos')
  const filtrados =
    estado.filtro === 'todos'
      ? estado.pedidos
      : estado.pedidos.filter((pedido) => pedido.situacao === estado.filtro)

  porId('carregando').hidden = !estado.carregando

  const vazio = porId('vazio')
  if (estado.carregando) {
    vazio.hidden = true
  } else if (filtrados.length === 0) {
    vazio.hidden = false
    if (estado.falhaCarga && estado.pedidos.length === 0) {
      vazio.textContent = 'Não consegui carregar os pedidos. Toque em Atualizar.'
    } else if (estado.filtro !== 'todos') {
      vazio.textContent = `Nenhum pedido como “${SITUACOES[estado.filtro]}”.`
    } else if (estado.pedidos.length === 0) {
      vazio.textContent = 'Nenhum pedido por enquanto.'
    } else {
      vazio.textContent = 'Nenhum pedido neste filtro.'
    }
  } else {
    vazio.hidden = true
  }

  for (const botao of document.querySelectorAll('#filtros .filtro')) {
    botao.setAttribute('aria-pressed', String(botao.dataset.filtro === estado.filtro))
  }

  const existentes = new Map()
  for (const cartao of Array.from(lista.children)) {
    existentes.set(Number(cartao.dataset.pedidoId), cartao)
  }

  const novos = []
  for (const pedido of filtrados) {
    const assinatura = assinaturaDoPedido(pedido)
    let cartao = existentes.get(pedido.id)
    if (cartao && cartao.dataset.assinatura !== assinatura) {
      const ativo = document.activeElement
      let acaoEmFoco = null
      if (ativo && cartao.contains(ativo) && ativo.dataset?.acao) {
        acaoEmFoco = ativo.dataset.acao
      }
      const substituto = criarCartao(pedido)
      substituto.dataset.assinatura = assinatura
      cartao.replaceWith(substituto)
      if (acaoEmFoco) {
        substituto.querySelector(`button[data-acao="${acaoEmFoco}"]`)?.focus()
      }
      cartao = substituto
    } else if (!cartao) {
      cartao = criarCartao(pedido)
      cartao.dataset.assinatura = assinatura
    }
    existentes.delete(pedido.id)
    novos.push(cartao)
  }

  for (const sobrando of existentes.values()) sobrando.remove()

  let anterior = null
  for (const cartao of novos) {
    const posicaoEsperada = anterior ? anterior.nextSibling : lista.firstChild
    if (posicaoEsperada !== cartao) lista.insertBefore(cartao, posicaoEsperada)
    anterior = cartao
  }
}

/* ---------- Comunicação com a API ---------- */

async function lerJson(resposta) {
  try {
    return await resposta.json()
  } catch {
    return null
  }
}

function pararAtualizacao() {
  if (estado.temporizador !== null) {
    clearInterval(estado.temporizador)
    estado.temporizador = null
  }
}

function iniciarAtualizacao() {
  pararAtualizacao()
  estado.temporizador = setInterval(() => {
    if (estado.token && !document.hidden) buscarPedidos({ mostrarErro: true })
  }, INTERVALO_ATUALIZACAO)
}

async function buscarPedidos({ mostrarErro = true } = {}) {
  const token = estado.token
  if (!token) return
  const versao = ++estado.versao
  try {
    const resposta = await fetch(`${API}/pedidos`, {
      headers: { authorization: `Bearer ${token}` },
      cache: 'no-store',
    })
    if (token !== estado.token) return
    if (resposta.status === 401) {
      if (versao === estado.versao) encerrarSessao('Sua sessão expirou. Entre novamente.')
      return
    }
    const dados = await lerJson(resposta)
    if (token !== estado.token) return
    if (!resposta.ok) throw new Error(dados?.erro || 'Não consegui carregar os pedidos.')
    if (versao !== estado.versao) return
    estado.pedidos = Array.isArray(dados) ? dados : []
    estado.carregando = false
    estado.falhaCarga = false
    if (estado.avisoTipo === 'conexao') esconderAviso()
    render()
  } catch (erro) {
    if (token !== estado.token || versao !== estado.versao) return
    estado.carregando = false
    estado.falhaCarga = estado.pedidos.length === 0
    render()
    if (mostrarErro) {
      const texto =
        erro instanceof TypeError
          ? 'Não consegui falar com a API. Verifique a conexão.'
          : erro?.message || 'Não consegui carregar os pedidos.'
      mostrarAviso(texto, 'conexao')
    }
  }
}

async function alterarSituacao(id, destino) {
  if (!estado.token || estado.pendentes.has(id)) return
  const token = estado.token
  estado.pendentes.add(id)
  render()

  try {
    const resposta = await fetch(`${API}/pedidos/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ situacao: destino }),
    })
    if (token !== estado.token) return
    const dados = await lerJson(resposta)

    if (resposta.status === 401) {
      encerrarSessao('Sua sessão expirou. Entre novamente.')
      return
    }

    if (!resposta.ok) {
      estado.pendentes.delete(id)
      render()
      mostrarAviso(dados?.erro || 'Não consegui mudar a situação deste pedido.', 'acao')
      await buscarPedidos({ mostrarErro: false })
      return
    }

    estado.versao += 1
    const indice = estado.pedidos.findIndex((pedido) => pedido.id === id)
    if (indice >= 0 && dados && typeof dados === 'object') {
      estado.pedidos[indice] = dados
    }
    estado.pendentes.delete(id)
    esconderAviso()
    render()
    await buscarPedidos({ mostrarErro: false })
  } catch {
    if (token !== estado.token) return
    estado.pendentes.delete(id)
    render()
    mostrarAviso('Não consegui falar com a API. Tente de novo.', 'conexao')
    await buscarPedidos({ mostrarErro: false })
  } finally {
    if (estado.pendentes.has(id)) {
      estado.pendentes.delete(id)
      if (token === estado.token) render()
    }
  }
}

/* ---------- Sessão ---------- */

function encerrarSessao(mensagem = '') {
  pararAtualizacao()
  estado.token = ''
  estado.usuario = null
  estado.pedidos = []
  estado.filtro = 'todos'
  estado.pendentes.clear()
  estado.carregando = true
  estado.falhaCarga = false
  estado.versao += 1
  estado.dialogoId = null
  limparSessaoGuardada()

  const dialogo = porId('dialogo-cancelar')
  if (dialogo.open) dialogo.close()

  porId('lista-pedidos').replaceChildren()
  porId('vazio').hidden = true
  porId('carregando').hidden = false
  esconderAviso()
  porId('senha').value = ''
  mostrarEntrada(mensagem)
  render()
}

async function entrar(evento) {
  evento.preventDefault()
  if (estado.entrando) return

  const campoEmail = porId('email')
  const campoSenha = porId('senha')
  const email = campoEmail.value.trim()
  const senha = campoSenha.value
  const erro = porId('erro-entrada')
  const mostrarErro = (mensagem) => {
    erro.textContent = mensagem
    erro.hidden = false
  }

  if (!email || !senha) {
    mostrarErro('Preencha e-mail e senha.')
    ;(email ? campoSenha : campoEmail).focus()
    return
  }

  erro.hidden = true
  estado.entrando = true
  const botao = porId('botao-entrar')
  botao.disabled = true
  botao.textContent = 'Entrando…'

  try {
    const resposta = await fetch(`${API}/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, senha }),
    })
    const dados = await lerJson(resposta)
    if (!resposta.ok) {
      mostrarErro(dados?.erro || 'Não consegui entrar. Tente de novo.')
      return
    }
    if (dados?.usuario?.papel !== 'equipe') {
      mostrarErro('Este painel é só da equipe da padaria.')
      campoSenha.value = ''
      campoSenha.focus()
      return
    }
    if (!dados.token) {
      mostrarErro('Não consegui entrar. Tente de novo.')
      return
    }

    estado.token = dados.token
    estado.usuario = dados.usuario
    estado.pedidos = []
    estado.filtro = 'todos'
    estado.carregando = true
    estado.falhaCarga = false
    estado.pendentes.clear()
    guardarSessao(dados.token, dados.usuario)
    campoSenha.value = ''
    esconderAviso()
    porId('lista-pedidos').replaceChildren()
    abrirPainel()
    iniciarAtualizacao()
    await buscarPedidos({ mostrarErro: true })
  } catch {
    mostrarErro('Não consegui falar com a API. Tente de novo.')
  } finally {
    estado.entrando = false
    botao.disabled = false
    botao.textContent = 'Entrar'
  }
}

/* ---------- Diálogo de cancelamento ---------- */

function perguntarCancelamento(id) {
  const pedido = estado.pedidos.find((item) => item.id === id)
  if (!pedido) return
  const texto = `Cancelar o Pedido ${pedido.id} de ${pedido.cliente?.nome ?? 'cliente'}? Os itens voltam para o estoque.`
  porId('texto-cancelar').textContent = texto
  const dialogo = porId('dialogo-cancelar')
  if (typeof dialogo.showModal === 'function') {
    estado.dialogoId = id
    dialogo.showModal()
  } else if (window.confirm(texto)) {
    estado.dialogoId = null
    alterarSituacao(id, 'cancelado')
  }
}

/* ---------- Início ---------- */

function iniciar() {
  porId('form-entrada').addEventListener('submit', entrar)
  porId('botao-sair').addEventListener('click', () => encerrarSessao())
  porId('botao-atualizar').addEventListener('click', () => {
    buscarPedidos({ mostrarErro: true })
  })
  porId('fechar-aviso').addEventListener('click', esconderAviso)

  porId('filtros').addEventListener('click', (evento) => {
    const botao = evento.target.closest('button[data-filtro]')
    if (!botao) return
    estado.filtro = botao.dataset.filtro
    render()
  })

  porId('lista-pedidos').addEventListener('click', (evento) => {
    const botao = evento.target.closest('button[data-acao]')
    if (!botao || botao.disabled) return
    const cartao = botao.closest('.pedido')
    const id = Number(cartao?.dataset.pedidoId)
    if (!id) return
    const destino = botao.dataset.acao
    if (destino === 'cancelado') perguntarCancelamento(id)
    else alterarSituacao(id, destino)
  })

  porId('voltar-cancelar').addEventListener('click', () => {
    porId('dialogo-cancelar').close()
  })
  porId('confirmar-cancelar').addEventListener('click', () => {
    const id = estado.dialogoId
    porId('dialogo-cancelar').close()
    estado.dialogoId = null
    if (id) alterarSituacao(id, 'cancelado')
  })
  porId('dialogo-cancelar').addEventListener('close', () => {
    estado.dialogoId = null
  })

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && estado.token) buscarPedidos({ mostrarErro: false })
  })
  window.addEventListener('online', () => {
    if (estado.token) buscarPedidos({ mostrarErro: false })
  })

  const tokenGuardado = lerStorage(CHAVE_TOKEN)
  const usuarioGuardado = lerUsuarioGuardado()
  if (tokenGuardado && usuarioGuardado) {
    estado.token = tokenGuardado
    estado.usuario = usuarioGuardado
    estado.carregando = true
    abrirPainel()
    iniciarAtualizacao()
    buscarPedidos({ mostrarErro: true })
  } else {
    limparSessaoGuardada()
    mostrarEntrada('')
  }
}

iniciar()
