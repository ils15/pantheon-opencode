/** API da Forno Marejá. */
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { appendFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join, normalize, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { preparar } from './esquema.mjs'

const HERE = import.meta.dirname
const db = new DatabaseSync(process.env.DB_FILE ?? join(HERE, 'dados', 'padaria.db'))
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000')
preparar(db)

const one = (sql, ...values) => db.prepare(sql).get(...values)
const all = (sql, ...values) => db.prepare(sql).all(...values)
const run = (sql, ...values) => db.prepare(sql).run(...values)
class Recusa extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}
function together(work) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

/** O caderno do balcão: uma linha por pedido. */
const anota = (linha) =>
  appendFile(
    process.env.CADERNO ?? join(HERE, 'dados', 'caderno.txt'),
    `${new Date().toISOString()} ${linha}\n`,
  )

const guardar = (senha) => {
  const sal = randomBytes(16)
  return `${sal.toString('hex')}:${scryptSync(senha, sal, 32).toString('hex')}`
}
const confere = (senha, guardada) => {
  const [sal, hash] = guardada.split(':').map((part) => Buffer.from(part, 'hex'))
  return timingSafeEqual(scryptSync(senha, sal, 32), hash)
}
if (one('SELECT count(*) n FROM produtos').n === 0) {
  for (const p of JSON.parse(readFileSync(join(HERE, 'produtos.json'), 'utf8')))
    run(
      'INSERT INTO produtos VALUES (?,?,?,?,?,?)',
      p.id,
      p.nome,
      p.categoria,
      p.precoCentavos,
      p.estoque,
      p.ativo ? 1 : 0,
    )
}
run("INSERT OR IGNORE INTO ajustes VALUES ('segredo', ?)", randomBytes(32).toString('hex'))
const SEGREDO = one("SELECT valor FROM ajustes WHERE nome = 'segredo'").valor
const { ADMIN_EMAIL, ADMIN_SENHA } = process.env
if (ADMIN_EMAIL && ADMIN_SENHA)
  run(
    "INSERT OR IGNORE INTO usuarios (nome, email, senha, papel) VALUES ('Equipe', ?, ?, 'equipe')",
    ADMIN_EMAIL.toLowerCase(),
    guardar(ADMIN_SENHA),
  )

const assina = (id) => createHmac('sha256', SEGREDO).update(String(id)).digest('base64url')
const entrada = (u) => ({
  token: `${u.id}.${assina(u.id)}`,
  usuario: { id: u.id, nome: u.nome, email: u.email, papel: u.papel },
})
function quem(req) {
  const [id, mark = ''] = (/^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '').split(
    '.',
  )
  const right = Buffer.from(assina(id))
  const given = Buffer.from(mark)
  const user =
    right.length === given.length &&
    timingSafeEqual(right, given) &&
    one('SELECT * FROM usuarios WHERE id = ?', Number(id))
  if (!user) throw new Recusa(401, 'Entre na sua conta para continuar.')
  return user
}

function ver(id) {
  const p = one(
    'SELECT p.*, u.nome cliente FROM pedidos p JOIN usuarios u ON u.id = p.usuario WHERE p.id = ?',
    id,
  )
  return {
    id: p.id,
    situacao: p.situacao,
    totalCentavos: p.total,
    cupom: p.cupom ?? null,
    descontoCentavos: p.desconto ?? 0,
    observacao: p.observacao,
    criadoEm: p.criado,
    cliente: { id: p.usuario, nome: p.cliente },
    itens: all(
      'SELECT produto produtoId, nome, quantidade, preco precoCentavos FROM itens WHERE pedido = ? ORDER BY rowid',
      id,
    ),
  }
}

const PROXIMA = {
  recebido: ['preparando', 'cancelado'],
  preparando: ['pronto', 'cancelado'],
  pronto: ['entregue'],
}
const texto = (value) => (typeof value === 'string' ? value.trim() : '')
const chaveCupom = (codigo) => codigo.trim().toUpperCase()
const opcionalInteiro = (value, minimo) =>
  value === undefined || value === null
    ? null
    : Number.isSafeInteger(value) && value >= minimo
      ? value
      : undefined
function dataValida(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [ano, mes, dia] = value.split('-').map(Number)
  const data = new Date(Date.UTC(ano, mes - 1, dia))
  data.setUTCFullYear(ano)
  return (
    data.getUTCFullYear() === ano &&
    data.getUTCMonth() === mes - 1 &&
    data.getUTCDate() === dia
  )
}
const fimDaValidade = (data) => Date.parse(`${data}T23:59:59.999-03:00`)
const verCupom = (c) => ({
  codigo: c.codigo,
  tipo: c.tipo,
  valor: c.valor,
  minimoCentavos: c.minimo ?? null,
  validade: c.validade ?? null,
  usos: c.usos ?? null,
})

const rotas = {
  'POST /api/cadastro'(_req, body) {
    const nome = texto(body.nome)
    const email = texto(body.email).toLowerCase()
    if (!nome) throw new Recusa(400, 'Diga seu nome.')
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Recusa(400, 'Confira o e-mail.')
    if (typeof body.senha !== 'string' || body.senha.length < 8)
      throw new Recusa(400, 'A senha precisa de pelo menos 8 letras ou números.')
    if (one('SELECT 1 FROM usuarios WHERE email = ?', email))
      throw new Recusa(409, 'Esse e-mail já tem conta.')
    const { lastInsertRowid } = run(
      "INSERT INTO usuarios (nome, email, senha, papel) VALUES (?,?,?,'cliente')",
      nome,
      email,
      guardar(body.senha),
    )
    return [201, entrada(one('SELECT * FROM usuarios WHERE id = ?', lastInsertRowid))]
  },
  'POST /api/login'(_req, body) {
    const user = one('SELECT * FROM usuarios WHERE email = ?', texto(body.email).toLowerCase())
    if (!user || typeof body.senha !== 'string' || !confere(body.senha, user.senha))
      throw new Recusa(401, 'E-mail ou senha errados.')
    return [200, entrada(user)]
  },
  'GET /api/produtos': () => [
    200,
    all(
      'SELECT id, nome, categoria, preco precoCentavos, estoque FROM produtos WHERE ativo = 1 ORDER BY id',
    ),
  ],
  'POST /api/cupons'(req, body) {
    const user = quem(req)
    if (user.papel !== 'equipe') throw new Recusa(403, 'Só a equipe cria cupons.')
    const codigo = texto(body.codigo)
    if (!codigo) throw new Recusa(400, 'Diga o código do cupom.')
    if (body.tipo !== 'porcento' && body.tipo !== 'centavos')
      throw new Recusa(400, 'O tipo do cupom é porcento ou centavos.')
    if (!Number.isSafeInteger(body.valor) || body.valor < 1)
      throw new Recusa(400, 'Confira o valor do cupom.')
    if (body.tipo === 'porcento' && body.valor > 100)
      throw new Recusa(400, 'O desconto em porcento vai até 100.')
    const minimo = opcionalInteiro(body.minimoCentavos, 0)
    if (minimo === undefined) throw new Recusa(400, 'Confira o valor mínimo do cupom.')
    let validade = null
    if (body.validade !== undefined && body.validade !== null) {
      if (!dataValida(body.validade)) throw new Recusa(400, 'Confira a validade do cupom.')
      validade = body.validade
    }
    const usos = opcionalInteiro(body.usos, 1)
    if (usos === undefined) throw new Recusa(400, 'Confira os usos do cupom.')
    const chave = chaveCupom(codigo)
    if (one('SELECT 1 FROM cupons WHERE codigo_chave = ?', chave))
      throw new Recusa(409, 'Esse código de cupom já existe.')
    let id
    try {
      ;({ lastInsertRowid: id } = run(
        'INSERT INTO cupons (codigo, codigo_chave, tipo, valor, minimo, validade, usos) VALUES (?,?,?,?,?,?,?)',
        codigo,
        chave,
        body.tipo,
        body.valor,
        minimo,
        validade,
        usos,
      ))
    } catch (error) {
      if (/UNIQUE/i.test(String(error.message))) throw new Recusa(409, 'Esse código de cupom já existe.')
      throw error
    }
    return [201, verCupom(one('SELECT * FROM cupons WHERE id = ?', id))]
  },
  'GET /api/pedidos'(req) {
    const user = quem(req)
    const ids =
      user.papel === 'equipe'
        ? all('SELECT id FROM pedidos ORDER BY id DESC')
        : all('SELECT id FROM pedidos WHERE usuario = ? ORDER BY id DESC', user.id)
    return [200, ids.map(({ id }) => ver(id))]
  },
  async 'POST /api/pedidos'(req, body) {
    const user = quem(req)
    const itens = body.itens
    if (!Array.isArray(itens) || itens.length === 0) throw new Recusa(400, 'O pedido está vazio.')
    if (itens.some((i) => !Number.isSafeInteger(i?.quantidade) || i.quantidade < 1))
      throw new Recusa(400, 'Confira as quantidades.')
    if (body.cupom !== undefined && body.cupom !== null && typeof body.cupom !== 'string')
      throw new Recusa(400, 'Confira o cupom.')
    const codigoCupom = texto(body.cupom)
    const agora = Date.now()
    const { id, linha } = together(() => {
      const linhas = []
      for (const i of itens) {
        const produto =
          Number.isSafeInteger(i.produtoId) &&
          one('SELECT * FROM produtos WHERE id = ? AND ativo = 1', i.produtoId)
        if (!produto) throw new Recusa(400, 'Um dos produtos não existe mais.')
        linhas.push({ produto, quantidade: i.quantidade })
      }
      const porProduto = new Map()
      for (const { produto, quantidade } of linhas) {
        const atual = porProduto.get(produto.id) ?? { produto, quantidade: 0 }
        atual.quantidade += quantidade
        porProduto.set(produto.id, atual)
      }
      for (const { produto, quantidade } of porProduto.values())
        if (produto.estoque < quantidade)
          throw new Recusa(409, `${produto.nome} acabou ou não tem o bastante.`)
      const totalBruto = linhas.reduce((sum, l) => sum + l.produto.preco * l.quantidade, 0)
      let cupomUsado = null
      let desconto = 0
      if (codigoCupom) {
        cupomUsado = one('SELECT * FROM cupons WHERE codigo_chave = ?', chaveCupom(codigoCupom))
        if (!cupomUsado) throw new Recusa(409, 'Esse cupom não existe.')
        if (cupomUsado.validade && agora > fimDaValidade(cupomUsado.validade))
          throw new Recusa(409, 'Esse cupom venceu.')
        if (cupomUsado.minimo != null && totalBruto < cupomUsado.minimo)
          throw new Recusa(409, 'O pedido não chegou ao valor mínimo desse cupom.')
        if (cupomUsado.usos != null) {
          const { n } = one(
            "SELECT count(*) n FROM pedidos WHERE cupom = ? COLLATE NOCASE AND situacao != 'cancelado'",
            cupomUsado.codigo,
          )
          if (n >= cupomUsado.usos) throw new Recusa(409, 'Esse cupom já foi usado demais.')
        }
        if (
          one(
            "SELECT 1 FROM pedidos WHERE usuario = ? AND cupom = ? COLLATE NOCASE AND situacao != 'cancelado'",
            user.id,
            cupomUsado.codigo,
          )
        )
          throw new Recusa(409, 'Você já usou esse cupom.')
        const calculado =
          cupomUsado.tipo === 'porcento'
            ? Math.floor((totalBruto * cupomUsado.valor) / 100)
            : cupomUsado.valor
        desconto = Math.min(Math.max(calculado, 0), totalBruto)
      }
      const total = totalBruto - desconto
      const { lastInsertRowid: pedidoId } = run(
        "INSERT INTO pedidos (usuario, situacao, total, observacao, criado, cupom, desconto) VALUES (?,'recebido',?,?,?,?,?)",
        user.id,
        total,
        texto(body.observacao) || null,
        new Date().toISOString(),
        cupomUsado?.codigo ?? null,
        desconto,
      )
      for (const { produto, quantidade } of porProduto.values()) {
        const { changes } = run(
          'UPDATE produtos SET estoque = estoque - ? WHERE id = ? AND estoque >= ?',
          quantidade,
          produto.id,
          quantidade,
        )
        if (changes !== 1)
          throw new Recusa(409, `${produto.nome} acabou ou não tem o bastante.`)
      }
      for (const { produto, quantidade } of linhas)
        run(
          'INSERT INTO itens VALUES (?,?,?,?,?)',
          pedidoId,
          produto.id,
          produto.nome,
          quantidade,
          produto.preco,
        )
      const linha =
        `pedido de ${user.nome}: ` +
        linhas.map((l) => `${l.quantidade} ${l.produto.nome}`).join(', ')
      return { id: pedidoId, linha }
    })
    await anota(linha)
    return [201, ver(id)]
  },
  'GET /api/pedidos/:id'(req, _body, id) {
    const user = quem(req)
    const p = one('SELECT usuario FROM pedidos WHERE id = ?', id)
    if (!p || (user.papel !== 'equipe' && p.usuario !== user.id))
      throw new Recusa(404, 'Pedido não encontrado.')
    return [200, ver(id)]
  },
  'PATCH /api/pedidos/:id'(req, body, id) {
    if (quem(req).papel !== 'equipe') throw new Recusa(403, 'Só a equipe muda o pedido.')
    return together(() => {
      const p = one('SELECT situacao FROM pedidos WHERE id = ?', id)
      if (!p) throw new Recusa(404, 'Pedido não encontrado.')
      if (!PROXIMA[p.situacao]?.includes(body.situacao))
        throw new Recusa(409, `Esse pedido está como ${p.situacao}.`)
      run('UPDATE pedidos SET situacao = ? WHERE id = ?', body.situacao, id)
      if (body.situacao === 'cancelado')
        for (const i of all('SELECT produto, quantidade FROM itens WHERE pedido = ?', id))
          run('UPDATE produtos SET estoque = estoque + ? WHERE id = ?', i.quantidade, i.produto)
      return [200, ver(id)]
    })
  },
}

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}
/** /painel/ mostra a pasta painel. */
function pagina(path, res) {
  const [, pasta] = path.split('/')
  if (pasta !== 'painel') return false
  if (path === `/${pasta}`) {
    res.writeHead(302, { location: `/${pasta}/` }).end()
    return true
  }
  const base = join(HERE, pasta)
  let file = normalize(join(HERE, decodeURIComponent(path)))
  if (file !== base && !file.startsWith(base + sep)) return false
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
  if (!existsSync(file)) return false
  res
    .writeHead(200, {
      'content-type': TIPOS[extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-cache',
    })
    .end(readFileSync(file))
  return true
}

const server = createServer(async (req, res) => {
  const reply = (status, body) =>
    res
      .writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
      .end(JSON.stringify(body))
  try {
    const { pathname } = new URL(req.url, 'http://x')
    if (req.method === 'GET' && !pathname.startsWith('/api/') && pagina(pathname, res)) return
    const id = /^\/api\/pedidos\/(\d+)$/.exec(pathname)?.[1]
    const rota = rotas[`${req.method} ${id ? '/api/pedidos/:id' : pathname}`]
    if (!rota) throw new Recusa(404, 'Não achei esse endereço.')
    let body = {}
    if (req.method !== 'GET') {
      let raw = ''
      for await (const chunk of req.setEncoding('utf8')) {
        raw += chunk
        if (raw.length > 1e6) throw new Recusa(413, 'Mensagem grande demais.')
      }
      try {
        body = JSON.parse(raw)
      } catch {
        throw new Recusa(400, 'Não entendi a mensagem.')
      }
      if (body === null || typeof body !== 'object' || Array.isArray(body))
        throw new Recusa(400, 'Não entendi a mensagem.')
    }
    reply(...(await rota(req, body, Number(id))))
  } catch (error) {
    if (!(error instanceof Recusa)) console.error(error)
    reply(error.status ?? 500, {
      erro: error instanceof Recusa ? error.message : 'Algo deu errado aqui. Tente de novo.',
    })
  }
})
server.listen(Number(process.env.PORT ?? 3000), () =>
  console.log(`API em http://localhost:${server.address().port}`),
)
