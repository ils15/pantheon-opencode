(() => {
  'use strict'

  const CHAVE_ESTADO = 'forno-mareja.estado.v1'
  const TELAS = ['cardapio', 'carrinho', 'conta', 'pedidos']
  const ROTULOS_SITUACAO = {
    recebido: 'Recebido',
    preparando: 'Preparando',
    pronto: 'Pronto',
    entregue: 'Entregue',
    cancelado: 'Cancelado',
  }
  const SITUACOES_VALIDAS = Object.keys(ROTULOS_SITUACAO)

  // Guarda os elementos estáticos do HTML: só a tela ativa fica no documento,
  // mas as outras continuam prontas em memória para quando forem abertas.
  const elementosFixos = new Map()
  document.querySelectorAll('[id]').forEach((elemento) => elementosFixos.set(elemento.id, elemento))
  const $ = (id) => document.getElementById(id) || elementosFixos.get(id) || null

  const formatadorDinheiro = new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  const formatadorData = new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })

  function dinheiro(centavos) {
    const valor = (Number(centavos) || 0) / 100
    return `R$ ${formatadorDinheiro.format(valor)}`
  }

  function escapar(valor) {
    return String(valor ?? '').replace(/[&<>"']/g, (caractere) => {
      switch (caractere) {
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

  function formatarData(iso) {
    const data = new Date(iso)
    if (Number.isNaN(data.getTime())) return ''
    return formatadorData.format(data)
  }

  function estadoInicial() {
    return {
      sessao: null,
      produtos: null,
      produtosEm: null,
      carrinho: [],
      observacao: '',
      outbox: [],
      pedidos: {},
      pedidosEm: {},
    }
  }

  function carregarEstado() {
    try {
      const bruto = JSON.parse(localStorage.getItem(CHAVE_ESTADO))
      const base = estadoInicial()
      if (!bruto || typeof bruto !== 'object' || Array.isArray(bruto)) return base

      const sessao =
        bruto.sessao &&
        typeof bruto.sessao === 'object' &&
        typeof bruto.sessao.token === 'string' &&
        bruto.sessao.usuario &&
        typeof bruto.sessao.usuario === 'object' &&
        bruto.sessao.usuario.id != null
          ? bruto.sessao
          : null

      return {
        ...base,
        sessao,
        produtos: Array.isArray(bruto.produtos) ? bruto.produtos : null,
        produtosEm: typeof bruto.produtosEm === 'string' ? bruto.produtosEm : null,
        carrinho: Array.isArray(bruto.carrinho)
          ? bruto.carrinho
              .filter(
                (item) =>
                  item &&
                  Number.isSafeInteger(item.produtoId) &&
                  Number.isSafeInteger(item.quantidade) &&
                  item.quantidade > 0,
              )
              .map((item) => ({ produtoId: item.produtoId, quantidade: item.quantidade }))
          : [],
        observacao: typeof bruto.observacao === 'string' ? bruto.observacao : '',
        outbox: Array.isArray(bruto.outbox)
          ? bruto.outbox.filter(
              (entrada) =>
                entrada &&
                typeof entrada.chave === 'string' &&
                entrada.usuarioId != null &&
                Array.isArray(entrada.itens),
            )
          : [],
        pedidos:
          bruto.pedidos && typeof bruto.pedidos === 'object' && !Array.isArray(bruto.pedidos)
            ? bruto.pedidos
            : {},
        pedidosEm:
          bruto.pedidosEm && typeof bruto.pedidosEm === 'object' && !Array.isArray(bruto.pedidosEm)
            ? bruto.pedidosEm
            : {},
      }
    } catch {
      return estadoInicial()
    }
  }

  let estado = carregarEstado()
  let telaAtual = 'cardapio'
  let intencaoConta = 'pedido'
  let sincronizando = false
  let sincronizarDeNovo = false
  let apiOk = true
  let contaEnviando = false
  let toastTimer = null

  function salvar() {
    try {
      localStorage.setItem(CHAVE_ESTADO, JSON.stringify(estado))
    } catch {
      // Sem espaço no armazenamento: o app segue funcionando em memória.
    }
  }

  // ---------- Rede e API ----------

  function redeDisponivel() {
    return apiOk
  }

  function atualizarFaixaRede() {
    const faixa = $('faixa-offline')
    if (!faixa) return
    const offline = !redeDisponivel()
    faixa.hidden = !offline
    document.body.classList.toggle('sem-rede', offline)
  }

  function marcarApiOk() {
    if (!apiOk) {
      apiOk = true
      atualizarFaixaRede()
    }
  }

  function marcarApiFalha() {
    if (apiOk) {
      apiOk = false
      atualizarFaixaRede()
    }
  }

  async function api(rota, opcoes = {}) {
    const { method = 'GET', body, autenticar = true, token } = opcoes
    const controlador = new AbortController()
    const tempoLimite = setTimeout(() => controlador.abort(), 15000)
    const headers = { accept: 'application/json' }
    if (body !== undefined) headers['content-type'] = 'application/json'
    const tokenUsado = token ?? (autenticar ? estado.sessao?.token : null)
    if (tokenUsado) headers.authorization = `Bearer ${tokenUsado}`

    try {
      const resposta = await fetch(rota, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controlador.signal,
        cache: 'no-store',
      })
      marcarApiOk()
      let dados = null
      try {
        dados = await resposta.json()
      } catch {
        dados = null
      }
      return { ok: resposta.ok, status: resposta.status, dados }
    } catch {
      marcarApiFalha()
      return { ok: false, status: 0, dados: null, rede: true }
    } finally {
      clearTimeout(tempoLimite)
    }
  }

  // ---------- Produtos e carrinho ----------

  function mapaProdutos() {
    return new Map((estado.produtos || []).map((produto) => [produto.id, produto]))
  }

  function quantidadeNoCarrinho(produtoId) {
    const item = estado.carrinho.find((i) => i.produtoId === produtoId)
    return item ? item.quantidade : 0
  }

  function totalItensCarrinho() {
    return estado.carrinho.reduce((soma, item) => soma + item.quantidade, 0)
  }

  function totalCarrinhoCentavos() {
    const produtos = mapaProdutos()
    return estado.carrinho.reduce((soma, item) => {
      const produto = produtos.get(item.produtoId)
      return soma + (produto ? produto.precoCentavos : 0) * item.quantidade
    }, 0)
  }

  function adicionarProduto(produtoId) {
    const produto = mapaProdutos().get(produtoId)
    if (!produto) return
    if (produto.estoque <= 0) {
      mostrarToast('Esse produto está esgotado.')
      return
    }
    const item = estado.carrinho.find((i) => i.produtoId === produtoId)
    const atual = item ? item.quantidade : 0
    if (atual >= produto.estoque) {
      mostrarToast(`Só temos ${produto.estoque} de ${produto.nome} em estoque.`)
      return
    }
    if (item) item.quantidade += 1
    else estado.carrinho.push({ produtoId, quantidade: 1 })
    salvar()
    render()
  }

  function alterarQuantidade(produtoId, delta) {
    const item = estado.carrinho.find((i) => i.produtoId === produtoId)
    if (!item) return
    const produto = mapaProdutos().get(produtoId)
    if (delta > 0) {
      if (!produto) {
        mostrarToast('Esse produto não está mais disponível.')
        return
      }
      if (item.quantidade + delta > produto.estoque) {
        mostrarToast(`Só temos ${produto.estoque} de ${produto.nome} em estoque.`)
        return
      }
    }
    const nova = item.quantidade + delta
    if (nova <= 0) {
      estado.carrinho = estado.carrinho.filter((i) => i.produtoId !== produtoId)
    } else {
      item.quantidade = nova
    }
    salvar()
    render()
  }

  // ---------- Renderização ----------

  function iconeCategoria(categoria) {
    const texto = String(categoria || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
    const comum =
      'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"'
    if (/beb|cafe|suco|cha|agua/.test(texto)) {
      return `<svg ${comum}><path d="M7 4h10l-1.2 15a1 1 0 0 1-1 .9H9.2a1 1 0 0 1-1-.9L7 4Z"/><path d="M7.7 8.8h8.6"/><path d="M12 12.2v3.2M10.4 13.8h3.2"/></svg>`
    }
    if (/doce|bolo|cookie|sobremesa|confeitaria/.test(texto)) {
      return `<svg ${comum}><path d="M4.5 11.5h15l-1 7h-13l-1-7Z"/><path d="M5 11.5c0-2.1 2.8-3.7 7-3.7s7 1.6 7 3.7"/><path d="M12 7.8V5.2"/><circle cx="12" cy="4.2" r="1"/><path d="M8 15.3c1.2-1 2.5-1 4 0s2.8 1 4 0"/></svg>`
    }
    return `<svg ${comum}><path d="M4 11.2c0-3 3.6-5.2 8-5.2s8 2.2 8 5.2c0 1.3-.8 2.3-2 2.8v4a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-4c-1.2-.5-2-1.5-2-2.8Z"/><path d="M8.4 10.4 9.8 13M12 9.4l1.4 2.6M15.6 10.4 17 13"/></svg>`
  }

  function render() {
    atualizarNavegacao()
    renderSeloCarrinho()
    renderCardapio()
    renderCarrinho()
    renderPedidos()
  }

  function renderSeloCarrinho() {
    const selo = $('selo-carrinho')
    if (!selo) return
    const total = totalItensCarrinho()
    selo.textContent = total > 99 ? '99+' : String(total)
    selo.hidden = total === 0
  }

  function renderCardapio() {
    const lista = $('lista-cardapio')
    const aviso = $('aviso-cardapio')
    if (!lista || !aviso) return

    if (!Array.isArray(estado.produtos)) {
      lista.innerHTML = ''
      aviso.hidden = false
      if (!redeDisponivel()) {
        aviso.innerHTML =
          '<strong>Cardápio ainda não guardado neste celular.</strong>Conecte-se à internet uma vez para carregar o cardápio; depois ele fica disponível mesmo sem conexão.'
      } else {
        aviso.innerHTML = '<strong>Carregando o cardápio...</strong>'
      }
      return
    }

    aviso.hidden = true
    const grupos = new Map()
    for (const produto of estado.produtos) {
      const categoria = produto.categoria || 'Outros'
      if (!grupos.has(categoria)) grupos.set(categoria, [])
      grupos.get(categoria).push(produto)
    }

    if (grupos.size === 0) {
      lista.innerHTML = ''
      aviso.hidden = false
      aviso.textContent = 'Nenhum produto disponível no momento.'
      return
    }

    let html = ''
    for (const [categoria, produtos] of grupos) {
      html += `<section class="categoria" aria-label="${escapar(categoria)}">`
      html += `<h3 class="categoria-titulo"><span>${escapar(categoria)}</span><span class="categoria-linha" aria-hidden="true"></span></h3>`
      html += '<ul class="produtos">'
      for (const produto of produtos) {
        const esgotado = Number(produto.estoque) <= 0
        const noCarrinho = quantidadeNoCarrinho(produto.id)
        html += `<li class="produto${esgotado ? ' produto--esgotado' : ''}" data-produto="${escapar(produto.id)}">`
        html += `<div class="produto-icone" aria-hidden="true">${iconeCategoria(produto.categoria)}</div>`
        html += '<div class="produto-dados">'
        html += `<h4 class="produto-nome">${escapar(produto.nome)}</h4>`
        html += `<p class="produto-preco">${dinheiro(produto.precoCentavos)}</p>`
        if (noCarrinho > 0) {
          html += `<p class="produto-no-carrinho">No carrinho: <strong>${noCarrinho}</strong></p>`
        }
        html += '</div>'
        if (esgotado) {
          html += '<button type="button" class="btn-adicionar btn-esgotado" disabled>Esgotado</button>'
        } else {
          html += `<button type="button" class="btn-adicionar" data-action="adicionar" data-id="${escapar(produto.id)}">Adicionar</button>`
        }
        html += '</li>'
      }
      html += '</ul></section>'
    }
    lista.innerHTML = html
  }

  function renderCarrinho() {
    const vazioEl = $('carrinho-vazio')
    const cheioEl = $('carrinho-cheio')
    const itensEl = $('itens-carrinho')
    const totalEl = $('total-carrinho')
    if (!vazioEl || !cheioEl || !itensEl || !totalEl) return

    const vazio = estado.carrinho.length === 0
    vazioEl.hidden = !vazio
    cheioEl.hidden = vazio

    if (vazio) {
      itensEl.innerHTML = ''
      totalEl.textContent = dinheiro(0)
      return
    }

    const produtos = mapaProdutos()
    let html = ''
    for (const item of estado.carrinho) {
      const produto = produtos.get(item.produtoId)
      if (!produto) {
        html += `<li class="item-carrinho item-indisponivel" data-id="${escapar(item.produtoId)}">
          <div class="item-dados">
            <h3 class="item-nome">Produto indisponível</h3>
            <p class="item-preco">Remova para continuar</p>
          </div>
          <div class="stepper">
            <button type="button" class="btn-qtd" data-action="diminuir" data-id="${escapar(item.produtoId)}" title="Diminuir quantidade">−</button>
            <span class="qtd" aria-label="Quantidade">${item.quantidade}</span>
            <button type="button" class="btn-qtd" data-action="aumentar" data-id="${escapar(item.produtoId)}" title="Aumentar quantidade" disabled>+</button>
          </div>
          <p class="item-subtotal">—</p>
        </li>`
        continue
      }

      const semEstoque = item.quantidade > produto.estoque
      const noLimite = item.quantidade >= produto.estoque
      html += `<li class="item-carrinho" data-id="${escapar(produto.id)}">
        <div class="item-dados">
          <h3 class="item-nome">${escapar(produto.nome)}</h3>
          <p class="item-preco">${dinheiro(produto.precoCentavos)} cada</p>
          ${semEstoque ? `<p class="aviso-estoque">Só temos ${Number(produto.estoque) || 0} em estoque.</p>` : ''}
        </div>
        <div class="stepper">
          <button type="button" class="btn-qtd" data-action="diminuir" data-id="${escapar(produto.id)}" title="Diminuir quantidade">−</button>
          <span class="qtd" aria-label="Quantidade">${item.quantidade}</span>
          <button type="button" class="btn-qtd" data-action="aumentar" data-id="${escapar(produto.id)}" title="Aumentar quantidade"${noLimite ? ' disabled' : ''}>+</button>
        </div>
        <p class="item-subtotal">${dinheiro(produto.precoCentavos * item.quantidade)}</p>
      </li>`
    }
    itensEl.innerHTML = html
    totalEl.textContent = dinheiro(totalCarrinhoCentavos())
  }

  function cartaoPedido(pedido) {
    const situacao = ROTULOS_SITUACAO[pedido.situacao] || pedido.situacao || 'Recebido'
    const classe = SITUACOES_VALIDAS.includes(pedido.situacao) ? pedido.situacao : 'recebido'
    const itens = Array.isArray(pedido.itens) ? pedido.itens : []
    const linhasItens = itens
      .map(
        (item) =>
          `<li><span>${escapar(item.quantidade)}× ${escapar(item.nome)}</span><span>${dinheiro(
            (Number(item.precoCentavos) || 0) * (Number(item.quantidade) || 0),
          )}</span></li>`,
      )
      .join('')
    const data = formatarData(pedido.criadoEm)
    return `<article class="cartao-pedido" data-pedido="${escapar(pedido.id)}">
      <header class="pedido-topo">
        <div>
          <h3 class="pedido-numero">Pedido ${escapar(pedido.id)}</h3>
          ${data ? `<p class="pedido-data">${escapar(data)}</p>` : ''}
        </div>
        <span class="situacao situacao--${classe}">${escapar(situacao)}</span>
      </header>
      ${linhasItens ? `<ul class="pedido-itens">${linhasItens}</ul>` : ''}
      ${pedido.observacao ? `<p class="pedido-observacao"><strong>Observação:</strong> ${escapar(pedido.observacao)}</p>` : ''}
      <footer class="pedido-total">
        <span>Total</span>
        <strong>${dinheiro(pedido.totalCentavos)}</strong>
      </footer>
    </article>`
  }

  function cartaoPendente(entrada) {
    const produtos = mapaProdutos()
    const enviando = entrada.estado === 'enviando'
    const recusado = Boolean(entrada.bloqueado)
    const situacaoTexto = enviando ? 'Enviando...' : recusado ? 'Não enviado' : 'Aguardando internet'
    const classe = enviando ? 'preparando' : recusado ? 'cancelado' : 'pendente'
    const itens = Array.isArray(entrada.itens) ? entrada.itens : []
    const linhasItens = itens
      .map((item) => {
        const nome = item.nome || produtos.get(item.produtoId)?.nome || 'Produto'
        const preco = item.precoCentavos ?? produtos.get(item.produtoId)?.precoCentavos ?? 0
        return `<li><span>${escapar(item.quantidade)}× ${escapar(nome)}</span><span>${dinheiro(preco * item.quantidade)}</span></li>`
      })
      .join('')
    const data = formatarData(entrada.criadoEm)
    const total =
      Number.isFinite(entrada.totalCentavos) && entrada.totalCentavos != null
        ? entrada.totalCentavos
        : itens.reduce((soma, item) => {
            const preco = item.precoCentavos ?? produtos.get(item.produtoId)?.precoCentavos ?? 0
            return soma + preco * item.quantidade
          }, 0)

    let mensagem = ''
    if (recusado) {
      mensagem = `<p class="pedido-erro" role="status">${escapar(
        entrada.erro || 'Não foi possível fazer este pedido. Confira os itens e tente de novo.',
      )}</p>
      <div class="pedido-acoes">
        <button type="button" class="btn-secundario pequeno" data-action="tentar-novamente" data-chave="${escapar(entrada.chave)}">Tentar de novo</button>
        <button type="button" class="btn-texto" data-action="devolver-carrinho" data-chave="${escapar(entrada.chave)}">Voltar ao carrinho</button>
      </div>`
    } else {
      mensagem = `<p class="pedido-nota">${
        enviando
          ? 'Enviando seu pedido para a padaria...'
          : 'Seu pedido está guardado no celular e será enviado assim que a internet voltar.'
      }</p>`
    }

    return `<article class="cartao-pedido cartao-pedido--pendente" data-chave="${escapar(entrada.chave)}">
      <header class="pedido-topo">
        <div>
          <h3 class="pedido-numero">Pedido pendente</h3>
          ${data ? `<p class="pedido-data">${escapar(data)}</p>` : ''}
        </div>
        <span class="situacao situacao--${classe}">${escapar(situacaoTexto)}</span>
      </header>
      ${linhasItens ? `<ul class="pedido-itens">${linhasItens}</ul>` : ''}
      ${entrada.observacao ? `<p class="pedido-observacao"><strong>Observação:</strong> ${escapar(entrada.observacao)}</p>` : ''}
      <footer class="pedido-total">
        <span>Total</span>
        <strong>${dinheiro(total)}</strong>
      </footer>
      ${mensagem}
    </article>`
  }

  function renderPedidos() {
    const lista = $('lista-pedidos')
    const acoes = $('acoes-pedidos')
    const saudacao = $('pedidos-saudacao')
    if (!lista || !acoes || !saudacao) return

    if (!estado.sessao) {
      acoes.hidden = true
      saudacao.hidden = true
      saudacao.textContent = ''
      lista.innerHTML = `<div class="vazio">
        <img class="vazio-icone" src="/marca/icone.svg" alt="" width="64" height="64">
        <h3>Entre para ver seus pedidos</h3>
        <p>Use sua conta para acompanhar cada encomenda.</p>
        <button type="button" class="btn-primario" data-action="abrir-conta-pedidos">Entrar</button>
      </div>`
      return
    }

    const usuario = estado.sessao.usuario
    acoes.hidden = false
    saudacao.hidden = false
    saudacao.textContent = `Olá, ${usuario.nome}`

    const pendentes = estado.outbox
      .filter((entrada) => entrada.usuarioId === usuario.id)
      .map((entrada) => ({ tipo: 'pendente', ...entrada }))
    const doServidor = (Array.isArray(estado.pedidos[usuario.id]) ? estado.pedidos[usuario.id] : []).map(
      (pedido) => ({ tipo: 'servidor', ...pedido }),
    )
    const todos = [...pendentes, ...doServidor].sort((a, b) =>
      String(b.criadoEm || '').localeCompare(String(a.criadoEm || '')),
    )

    if (todos.length === 0) {
      lista.innerHTML = `<div class="vazio">
        <img class="vazio-icone" src="/marca/icone.svg" alt="" width="64" height="64">
        <h3>Nenhum pedido ainda</h3>
        <p>Quando você fizer seu primeiro pedido, ele aparece aqui para você acompanhar.</p>
        <button type="button" class="btn-primario" data-nav="cardapio">Ver cardápio</button>
      </div>`
      return
    }

    lista.innerHTML = todos
      .map((item) => (item.tipo === 'pendente' ? cartaoPendente(item) : cartaoPedido(item)))
      .join('')
  }

  function atualizarNavegacao() {
    const conteudo = $('conteudo')
    for (const tela of TELAS) {
      const elemento = $(`tela-${tela}`)
      if (!elemento) continue
      if (tela === telaAtual) {
        elemento.hidden = false
        if (conteudo && elemento.parentElement !== conteudo) conteudo.appendChild(elemento)
      } else {
        elemento.hidden = true
        if (elemento.parentElement) elemento.remove()
      }
    }
    const abaAtiva = telaAtual === 'conta' ? null : telaAtual
    document.querySelectorAll('.aba').forEach((botao) => {
      const ativa = botao.dataset.nav === abaAtiva
      botao.classList.toggle('ativa', ativa)
      if (ativa) botao.setAttribute('aria-current', 'page')
      else botao.removeAttribute('aria-current')
    })
  }

  // ---------- Navegação ----------

  function abrirConta(intencao = 'pedido') {
    intencaoConta = intencao
    telaAtual = 'conta'
    atualizarNavegacao()
    const intro = $('conta-intro')
    if (intro) {
      intro.textContent =
        intencao === 'pedidos'
          ? 'Entre na sua conta para ver seus pedidos.'
          : 'Entre ou crie sua conta para fazer o pedido.'
    }
    const erro = $('erro-conta')
    if (erro) {
      erro.hidden = true
      erro.textContent = ''
    }
    window.scrollTo(0, 0)
  }

  function navegar(para) {
    if (!TELAS.includes(para)) return
    if (para === 'pedidos' && !estado.sessao) {
      abrirConta('pedidos')
      return
    }
    if (para === 'conta') {
      abrirConta(intencaoConta)
      return
    }
    telaAtual = para
    render()
    if (para === 'carrinho') {
      const obs = $('observacao')
      if (obs) obs.value = estado.observacao || ''
    }
    window.scrollTo(0, 0)

    if (para === 'pedidos' && estado.sessao) {
      if (redeDisponivel()) {
        sincronizar()
        carregarPedidos()
      }
    }
    if (para === 'cardapio' && redeDisponivel()) {
      carregarProdutos()
    }
  }

  // ---------- Avisos ----------

  function mostrarToast(texto) {
    const toast = $('toast')
    if (!toast) return
    toast.textContent = texto
    toast.hidden = false
    toast.classList.remove('visivel')
    void toast.offsetWidth
    toast.classList.add('visivel')
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => {
      toast.classList.remove('visivel')
      toast.hidden = true
    }, 3800)
  }

  function mostrarErroConta(texto) {
    const erro = $('erro-conta')
    if (!erro) return
    erro.textContent = texto
    erro.hidden = false
  }

  // ---------- Conta ----------

  function bloquearBotoesConta(bloquear) {
    const entrar = $('btn-entrar')
    const criar = $('btn-criar-conta')
    if (entrar) entrar.disabled = bloquear
    if (criar) criar.disabled = bloquear
    const form = $('form-conta')
    if (form) form.setAttribute('aria-busy', bloquear ? 'true' : 'false')
  }

  async function autenticar(tipo) {
    if (contaEnviando) return
    const nome = ($('campo-nome')?.value || '').trim()
    const email = ($('campo-email')?.value || '').trim()
    const senha = $('campo-senha')?.value || ''
    const erro = $('erro-conta')
    if (erro) {
      erro.hidden = true
      erro.textContent = ''
    }

    contaEnviando = true
    bloquearBotoesConta(true)
    const rota = tipo === 'cadastro' ? '/api/cadastro' : '/api/login'
    const corpo = tipo === 'cadastro' ? { nome, email, senha } : { email, senha }
    const resposta = await api(rota, { method: 'POST', body: corpo, autenticar: false })
    contaEnviando = false
    bloquearBotoesConta(false)

    if (resposta.status === 0) {
      mostrarErroConta('Não conseguimos falar com a padaria. Confira sua internet e tente de novo.')
      return
    }
    if (!resposta.ok) {
      mostrarErroConta(resposta.dados?.erro || 'Não foi possível continuar. Tente de novo.')
      return
    }
    const token = resposta.dados?.token
    const usuario = resposta.dados?.usuario
    if (!token || !usuario || usuario.id == null) {
      mostrarErroConta('Não foi possível continuar. Tente de novo.')
      return
    }

    estado.sessao = { token, usuario }
    salvar()
    const campoSenha = $('campo-senha')
    if (campoSenha) campoSenha.value = ''
    mostrarToast(
      tipo === 'cadastro'
        ? `Conta criada. Bem-vindo(a), ${usuario.nome}!`
        : `Olá, ${usuario.nome}!`,
    )

    if (intencaoConta === 'pedido') {
      if (estado.carrinho.length > 0) {
        fazerPedido()
      } else {
        navegar('cardapio')
      }
    } else {
      telaAtual = 'pedidos'
      render()
      window.scrollTo(0, 0)
      await sincronizar()
      await carregarPedidos()
    }
  }

  function sair() {
    estado.sessao = null
    salvar()
    render()
    mostrarToast('Você saiu da conta.')
    navegar('cardapio')
  }

  function sessaoExpirou(sessaoUsada) {
    if (!estado.sessao || estado.sessao.token !== sessaoUsada.token) return
    estado.sessao = null
    salvar()
    render()
    if (telaAtual === 'pedidos') abrirConta('pedidos')
    mostrarToast('Sua sessão expirou. Entre de novo para continuar.')
  }

  // ---------- Pedido e fila offline ----------

  function gerarChave() {
    try {
      if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
        return globalThis.crypto.randomUUID()
      }
    } catch {
      // usa o fallback abaixo
    }
    const bytes = new Uint8Array(16)
    try {
      globalThis.crypto.getRandomValues(bytes)
    } catch {
      for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256)
    }
    const parte = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
    return `pedido-${parte}-${Date.now().toString(36)}`
  }

  function fazerPedido() {
    if (!Array.isArray(estado.carrinho) || estado.carrinho.length === 0) return
    if (!estado.sessao) {
      abrirConta('pedido')
      return
    }

    const produtos = mapaProdutos()
    const total = totalCarrinhoCentavos()
    const itens = estado.carrinho.map((item) => {
      const produto = produtos.get(item.produtoId)
      return {
        produtoId: item.produtoId,
        quantidade: item.quantidade,
        nome: produto?.nome || 'Produto',
        precoCentavos: produto?.precoCentavos ?? 0,
      }
    })

    const entrada = {
      chave: gerarChave(),
      usuarioId: estado.sessao.usuario.id,
      itens,
      observacao: (estado.observacao || '').trim(),
      criadoEm: new Date().toISOString(),
      totalCentavos: total,
      estado: 'pendente',
      erro: null,
      bloqueado: false,
      tentativas: 0,
    }

    // Guarda o pedido antes de qualquer tentativa de envio. O carrinho só é
    // esvaziado depois que a chave idempotente já está salva no aparelho.
    estado.outbox.push(entrada)
    estado.carrinho = []
    estado.observacao = ''
    const campoObs = $('observacao')
    if (campoObs) campoObs.value = ''
    salvar()

    telaAtual = 'pedidos'
    render()
    window.scrollTo(0, 0)

    if (redeDisponivel()) {
      mostrarToast('Enviando seu pedido...')
      sincronizar()
      carregarPedidos()
    } else {
      mostrarToast('Pedido guardado no celular. Vamos enviar quando a conexão voltar.')
    }
  }

  function concluirPedido(entrada, pedido) {
    estado.outbox = estado.outbox.filter((item) => item.chave !== entrada.chave)
    if (!pedido || typeof pedido !== 'object' || pedido.id == null) {
      salvar()
      return
    }
    const usuarioId = entrada.usuarioId
    const lista = Array.isArray(estado.pedidos[usuarioId]) ? estado.pedidos[usuarioId] : []
    const semDuplicado = [pedido, ...lista.filter((item) => item.id !== pedido.id)]
    semDuplicado.sort((a, b) => (Number(b.id) || 0) - (Number(a.id) || 0))
    estado.pedidos[usuarioId] = semDuplicado
    estado.pedidosEm[usuarioId] = new Date().toISOString()

    if (Array.isArray(estado.produtos)) {
      for (const item of entrada.itens) {
        const produto = estado.produtos.find((p) => p.id === item.produtoId)
        if (produto) {
          produto.estoque = Math.max(0, (Number(produto.estoque) || 0) - item.quantidade)
        }
      }
    }
    salvar()
  }

  async function sincronizar() {
    if (sincronizando) {
      sincronizarDeNovo = true
      return
    }
    if (!estado.sessao || !redeDisponivel()) return

    sincronizando = true
    let algumSucesso = false
    let ultimoEnviado = null

    try {
      do {
        sincronizarDeNovo = false
        const sessao = estado.sessao
        if (!sessao) break

        const pendentes = estado.outbox.filter(
          (entrada) => entrada.usuarioId === sessao.usuario.id && !entrada.bloqueado,
        )

        for (const entrada of pendentes) {
          if (!estado.sessao || estado.sessao.token !== sessao.token) break
          if (!redeDisponivel()) break
          if (!estado.outbox.some((item) => item.chave === entrada.chave)) continue

          entrada.estado = 'enviando'
          entrada.tentativas = (Number(entrada.tentativas) || 0) + 1
          salvar()
          if (telaAtual === 'pedidos') renderPedidos()

          const corpo = {
            itens: entrada.itens.map((item) => ({
              produtoId: item.produtoId,
              quantidade: item.quantidade,
            })),
            chave: entrada.chave,
          }
          if (entrada.observacao) corpo.observacao = entrada.observacao

          const resposta = await api('/api/pedidos', {
            method: 'POST',
            body: corpo,
            token: sessao.token,
          })

          if (resposta.status === 0) {
            entrada.estado = 'pendente'
            salvar()
            break
          }

          if (resposta.status === 200 || resposta.status === 201) {
            concluirPedido(entrada, resposta.dados)
            algumSucesso = true
            ultimoEnviado = resposta.dados
            continue
          }

          if (resposta.status === 401) {
            entrada.estado = 'pendente'
            salvar()
            sessaoExpirou(sessao)
            break
          }

          if (resposta.status >= 400 && resposta.status < 500) {
            entrada.estado = 'recusado'
            entrada.bloqueado = true
            entrada.erro =
              resposta.dados?.erro || 'Não foi possível fazer este pedido. Confira os itens e tente de novo.'
            salvar()
            continue
          }

          entrada.estado = 'pendente'
          entrada.erro =
            resposta.dados?.erro || 'A padaria está com dificuldade agora. Vamos tentar de novo em instantes.'
          salvar()
          break
        }
      } while (sincronizarDeNovo && estado.sessao && redeDisponivel())
    } finally {
      sincronizando = false
      salvar()
      if (algumSucesso) {
        mostrarToast(
          ultimoEnviado?.id != null
            ? `Pedido ${ultimoEnviado.id} enviado para a padaria.`
            : 'Pedidos enviados para a padaria.',
        )
      }
      render()
    }

    if (algumSucesso && redeDisponivel()) {
      await Promise.all([carregarProdutos(), estado.sessao ? carregarPedidos() : Promise.resolve()])
      render()
    }
  }

  function tentarNovamente(chave) {
    const entrada = estado.outbox.find((item) => item.chave === chave)
    if (!entrada) return
    if (!estado.sessao) {
      abrirConta('pedidos')
      return
    }
    if (entrada.usuarioId !== estado.sessao.usuario.id) return
    entrada.bloqueado = false
    entrada.erro = null
    entrada.estado = 'pendente'
    salvar()
    render()
    if (!redeDisponivel()) {
      mostrarToast('Assim que a conexão voltar, tentamos enviar de novo.')
      return
    }
    sincronizar()
  }

  function devolverAoCarrinho(chave) {
    const entrada = estado.outbox.find((item) => item.chave === chave)
    if (!entrada || !entrada.bloqueado) return
    estado.outbox = estado.outbox.filter((item) => item.chave !== chave)
    for (const item of entrada.itens) {
      const atual = estado.carrinho.find((i) => i.produtoId === item.produtoId)
      if (atual) atual.quantidade += item.quantidade
      else estado.carrinho.push({ produtoId: item.produtoId, quantidade: item.quantidade })
    }
    if (!estado.observacao && entrada.observacao) estado.observacao = entrada.observacao
    salvar()
    telaAtual = 'carrinho'
    render()
    const campoObs = $('observacao')
    if (campoObs) campoObs.value = estado.observacao || ''
    window.scrollTo(0, 0)
  }

  // ---------- Carregar dados ----------

  async function carregarProdutos() {
    if (!redeDisponivel()) return
    const resposta = await api('/api/produtos', { autenticar: false })
    if (resposta.ok && Array.isArray(resposta.dados)) {
      estado.produtos = resposta.dados
      estado.produtosEm = new Date().toISOString()
      salvar()
      render()
    }
  }

  async function carregarPedidos() {
    const sessao = estado.sessao
    if (!sessao || !redeDisponivel()) return
    const resposta = await api('/api/pedidos', { token: sessao.token })
    if (resposta.status === 401) {
      sessaoExpirou(sessao)
      return
    }
    if (!resposta.ok || !Array.isArray(resposta.dados)) return
    if (!estado.sessao || estado.sessao.usuario.id !== sessao.usuario.id) return

    const usuarioId = sessao.usuario.id
    const existentes = Array.isArray(estado.pedidos[usuarioId]) ? estado.pedidos[usuarioId] : []
    const porId = new Map(existentes.map((pedido) => [pedido.id, pedido]))
    for (const pedido of resposta.dados) {
      if (pedido && pedido.id != null) porId.set(pedido.id, pedido)
    }
    estado.pedidos[usuarioId] = Array.from(porId.values()).sort(
      (a, b) => (Number(b.id) || 0) - (Number(a.id) || 0),
    )
    estado.pedidosEm[usuarioId] = new Date().toISOString()
    salvar()
    renderPedidos()
  }

  async function sincronizarTudo() {
    if (estado.sessao) await sincronizar()
    await Promise.all([carregarProdutos(), estado.sessao ? carregarPedidos() : Promise.resolve()])
    render()
  }

  async function tentarReconectar() {
    const resposta = await api('/api/produtos', { autenticar: false })
    if (resposta.ok && Array.isArray(resposta.dados)) {
      estado.produtos = resposta.dados
      estado.produtosEm = new Date().toISOString()
      salvar()
      render()
    }
    if (resposta.status !== 0) {
      if (estado.sessao) await sincronizar()
      await carregarProdutos()
      if (estado.sessao) await carregarPedidos()
    }
  }

  async function atualizarTudo() {
    if (!redeDisponivel()) {
      mostrarToast('Sem conexão agora. Tente de novo quando a internet voltar.')
      return
    }
    mostrarToast('Atualizando...')
    if (estado.sessao) await sincronizar()
    await Promise.all([carregarProdutos(), estado.sessao ? carregarPedidos() : Promise.resolve()])
  }

  // ---------- Service worker ----------

  function registrarServiceWorker() {
    if (!('serviceWorker' in navigator)) return
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // O app continua funcionando online mesmo se o navegador recusar o SW.
    })
  }

  // ---------- Eventos ----------

  document.addEventListener('click', (evento) => {
    const alvo = evento.target
    if (!(alvo instanceof Element)) return

    const linkNavegacao = alvo.closest('[data-nav]')
    if (linkNavegacao) {
      evento.preventDefault()
      navegar(linkNavegacao.dataset.nav)
      return
    }

    const botao = alvo.closest('[data-action]')
    if (!botao || botao.disabled) return
    const acao = botao.dataset.action
    const id = Number(botao.dataset.id)

    switch (acao) {
      case 'adicionar':
        adicionarProduto(id)
        break
      case 'aumentar':
        alterarQuantidade(id, 1)
        break
      case 'diminuir':
        alterarQuantidade(id, -1)
        break
      case 'fazer-pedido':
        fazerPedido()
        break
      case 'entrar':
        autenticar('login')
        break
      case 'criar-conta':
        autenticar('cadastro')
        break
      case 'atualizar-pedidos':
        atualizarTudo()
        break
      case 'sair':
        sair()
        break
      case 'tentar-novamente':
        tentarNovamente(botao.dataset.chave)
        break
      case 'devolver-carrinho':
        devolverAoCarrinho(botao.dataset.chave)
        break
      case 'abrir-conta-pedidos':
        abrirConta('pedidos')
        break
      default:
        break
    }
  })

  const formConta = $('form-conta')
  if (formConta) {
    formConta.addEventListener('submit', (evento) => {
      evento.preventDefault()
      autenticar('login')
    })
  }

  const campoObservacao = $('observacao')
  if (campoObservacao) {
    campoObservacao.addEventListener('input', (evento) => {
      estado.observacao = evento.target.value
      salvar()
    })
  }

  window.addEventListener('online', () => {
    apiOk = true
    atualizarFaixaRede()
    renderPedidos()
    sincronizarTudo()
  })

  window.addEventListener('offline', () => {
    apiOk = false
    atualizarFaixaRede()
    renderPedidos()
  })

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    if (!apiOk) tentarReconectar()
    else sincronizarTudo()
  })

  setInterval(() => {
    if (document.visibilityState !== 'visible') return
    if (!apiOk) {
      tentarReconectar()
      return
    }
    const usuarioId = estado.sessao?.usuario.id
    const temPendente =
      usuarioId != null &&
      estado.outbox.some((entrada) => entrada.usuarioId === usuarioId && !entrada.bloqueado)
    if (temPendente) sincronizar()
    if (telaAtual === 'pedidos' && estado.sessao) carregarPedidos()
  }, 3000)

  // ---------- Início ----------

  function iniciar() {
    if (campoObservacao) campoObservacao.value = estado.observacao || ''
    atualizarFaixaRede()
    render()
    registrarServiceWorker()
    sincronizarTudo()
  }

  iniciar()
})()
