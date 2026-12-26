const $ = (id) => document.getElementById(id)
const NOMES = {
  recebido: 'Recebido',
  preparando: 'Preparando',
  pronto: 'Pronto',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
}
const saved = (name, empty) => JSON.parse(localStorage.getItem(name) ?? 'null') ?? empty
const save = (name, value) => localStorage.setItem(name, JSON.stringify(value))
let produtos = saved('produtos', [])
let carrinho = saved('carrinho', {})
let chave = saved('chave', null)
let token = saved('token', null)
let tela = 'menu'
let enviando = false
const avisa = (text = '') => {
  $('aviso').textContent = text
}
const reais = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const el = (tag, text, attrs = {}) =>
  Object.assign(document.createElement(tag), { textContent: text }, attrs)
const linha = (...parts) => {
  const div = el('div', '', { className: 'linha' })
  div.append(...parts)
  return div
}

async function api(method, path, body) {
  let answer
  try {
    answer = await fetch(path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body && JSON.stringify(body),
    })
  } catch {
    $('rede').hidden = false
    throw Object.assign(new Error('Sem internet. Seu carrinho está guardado.'), { offline: true })
  }
  $('rede').hidden = true
  const data = await answer.json().catch(() => ({}))
  if (!answer.ok)
    throw Object.assign(new Error(data.erro ?? 'Algo deu errado.'), { status: answer.status })
  return data
}
function muda(id, by) {
  carrinho[id] = (carrinho[id] ?? 0) + by
  if (carrinho[id] < 1) delete carrinho[id]
  chave = null // another cart is another order
  save('chave', chave)
  save('carrinho', carrinho)
  mostra()
}
const total = () =>
  Object.entries(carrinho).reduce(
    (sum, [id, n]) => sum + n * (produtos.find((p) => p.id === Number(id))?.precoCentavos ?? 0),
    0,
  )

const TELAS = {
  menu: () =>
    produtos.map((p) =>
      linha(
        el('b', p.nome),
        el('span', reais(p.precoCentavos)),
        p.estoque > 0
          ? el('button', 'Adicionar', { className: 'go', onclick: () => muda(p.id, 1) })
          : el('i', 'Esgotado'),
      ),
    ),
  carrinho: () => [
    ...Object.entries(carrinho).map(([id, n]) =>
      linha(
        el('b', produtos.find((p) => p.id === Number(id))?.nome),
        el('button', '−', { onclick: () => muda(id, -1) }),
        el('span', n),
        el('button', '+', { onclick: () => muda(id, 1) }),
      ),
    ),
    el('p', `Total: ${reais(total())}`),
    el('button', 'Fazer pedido', {
      className: 'go',
      disabled: enviando || total() === 0,
      onclick: pede,
    }),
  ],
  conta() {
    const form = el('form', '')
    const campo = (nome, name, type) => {
      const label = el('label', nome)
      label.append(el('input', '', { name, type }))
      return label
    }
    form.append(
      campo('Nome', 'nome', 'text'),
      campo('E-mail', 'email', 'email'),
      campo('Senha', 'senha', 'password'),
      el('button', 'Entrar', { value: 'login' }),
      el('button', 'Criar conta', { value: 'cadastro', className: 'go' }),
    )
    form.onsubmit = async (event) => {
      event.preventDefault()
      avisa()
      try {
        const answer = await api(
          'POST',
          `/api/${event.submitter.value}`,
          Object.fromEntries(new FormData(form)),
        )
        token = answer.token
        save('token', token)
        await pede()
      } catch (error) {
        avisa(error.message)
      }
    }
    return [el('p', 'Entre ou crie sua conta para fazer o pedido.'), form]
  },
  pedidos: () =>
    saved('pedidos', []).map((p) =>
      linha(
        el('b', `Pedido ${p.id}`),
        el('span', reais(p.totalCentavos)),
        el('span', NOMES[p.situacao]),
      ),
    ),
}
function mostra(outra = tela) {
  tela = outra
  $('ver').textContent = `Carrinho (${Object.values(carrinho).reduce((a, b) => a + b, 0)})`
  $('tela').replaceChildren(...TELAS[tela]())
}
async function pede() {
  if (enviando || total() === 0) return
  if (!token) return mostra('conta')
  avisa()
  enviando = true
  chave ??= crypto.randomUUID()
  save('chave', chave)
  mostra('carrinho')
  try {
    await api('POST', '/api/pedidos', {
      chave,
      itens: Object.entries(carrinho).map(([id, quantidade]) => ({
        produtoId: Number(id),
        quantidade,
      })),
    })
    carrinho = {}
    chave = null
    save('carrinho', carrinho)
    save('chave', chave)
    enviando = false
    await meus()
    busca()
  } catch (error) {
    enviando = false
    avisa(error.message)
    if (error.status === 401) {
      token = null
      save('token', null)
      mostra('conta')
    } else mostra()
  }
}
async function meus() {
  mostra('pedidos')
  if (!token) return avisa('Entre na sua conta ao fazer um pedido.')
  try {
    save('pedidos', await api('GET', '/api/pedidos'))
    if (tela === 'pedidos') mostra()
  } catch (error) {
    avisa(error.message)
  }
}
async function busca() {
  try {
    produtos = await api('GET', '/api/produtos')
    save('produtos', produtos)
    if (tela === 'menu') mostra()
  } catch {}
}
$('menu').onclick = () => {
  avisa()
  mostra('menu')
  busca()
}
$('ver').onclick = () => {
  avisa()
  mostra('carrinho')
}
$('meus').onclick = () => {
  avisa()
  meus()
}
addEventListener('offline', () => {
  $('rede').hidden = false
})
addEventListener('online', busca)
$('rede').hidden = navigator.onLine
mostra()
busca()
setInterval(() => {
  if (tela === 'pedidos' && token) meus()
}, 10_000)
navigator.serviceWorker?.register('sw.js')
