'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT) || 3000;
const DB_FILE = process.env.DB_FILE || path.join(__dirname, 'forno-mareja.db');

// ---------------------------------------------------------------------------
// Banco de dados
// ---------------------------------------------------------------------------

if (DB_FILE !== ':memory:') {
  fs.mkdirSync(path.dirname(path.resolve(DB_FILE)), { recursive: true });
}

const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA foreign_keys = ON');
if (DB_FILE !== ':memory:') {
  db.exec('PRAGMA journal_mode = WAL');
}
db.exec('PRAGMA busy_timeout = 5000');

db.exec(`
  CREATE TABLE IF NOT EXISTS usuarios (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nome TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    senha_hash TEXT NOT NULL,
    papel TEXT NOT NULL CHECK (papel IN ('cliente', 'equipe'))
  );

  CREATE TABLE IF NOT EXISTS sessoes (
    token_hash TEXT PRIMARY KEY,
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    criado_em TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS produtos (
    id INTEGER PRIMARY KEY,
    nome TEXT NOT NULL,
    categoria TEXT NOT NULL,
    preco_centavos INTEGER NOT NULL,
    estoque INTEGER NOT NULL,
    ativo INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS pedidos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cliente_id INTEGER NOT NULL REFERENCES usuarios(id),
    situacao TEXT NOT NULL,
    total_centavos INTEGER NOT NULL,
    observacao TEXT,
    criado_em TEXT NOT NULL,
    chave TEXT,
    UNIQUE (cliente_id, chave)
  );

  CREATE TABLE IF NOT EXISTS pedido_itens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pedido_id INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
    produto_id INTEGER NOT NULL,
    nome TEXT NOT NULL,
    quantidade INTEGER NOT NULL,
    preco_centavos INTEGER NOT NULL
  );
`);

function seedProdutos() {
  const count = Number(db.prepare('SELECT COUNT(*) AS n FROM produtos').get().n);
  if (count > 0) return;

  const produtos = JSON.parse(
    fs.readFileSync(path.join(__dirname, 'produtos.json'), 'utf8')
  );
  const insert = db.prepare(`
    INSERT OR IGNORE INTO produtos
      (id, nome, categoria, preco_centavos, estoque, ativo)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  db.exec('BEGIN IMMEDIATE');
  try {
    for (const p of produtos) {
      insert.run(
        p.id,
        p.nome,
        p.categoria,
        p.precoCentavos,
        p.estoque,
        p.ativo ? 1 : 0
      );
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

seedProdutos();

// ---------------------------------------------------------------------------
// Senhas e sessões
// ---------------------------------------------------------------------------

function hashSenha(senha) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(senha, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function verificarSenha(senha, armazenado) {
  const partes = String(armazenado).split('$');
  if (partes.length !== 3 || partes[0] !== 'scrypt') return false;
  const [, salt, esperadoHex] = partes;
  const esperado = Buffer.from(esperadoHex, 'hex');
  const obtido = crypto.scryptSync(senha, salt, esperado.length);
  return (
    esperado.length === obtido.length &&
    crypto.timingSafeEqual(esperado, obtido)
  );
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function criarSessao(usuarioId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare(
    'INSERT INTO sessoes (token_hash, usuario_id, criado_em) VALUES (?, ?, ?)'
  ).run(hashToken(token), usuarioId, new Date().toISOString());
  return token;
}

function usuarioPublico(row) {
  return {
    id: Number(row.id),
    nome: row.nome,
    email: row.email,
    papel: row.papel,
  };
}

// Cria a conta da equipe configurada por ambiente, se ainda não existir.
function garantirAdmin() {
  const emailBruto = process.env.ADMIN_EMAIL;
  const senha = process.env.ADMIN_SENHA;
  if (!emailBruto || !senha) return;

  const email = String(emailBruto).trim().toLowerCase();
  if (!email) return;

  const existente = db
    .prepare('SELECT id, papel FROM usuarios WHERE email = ?')
    .get(email);

  if (!existente) {
    db.prepare(
      `INSERT INTO usuarios (nome, email, senha_hash, papel)
       VALUES (?, ?, ?, 'equipe')`
    ).run('Equipe', email, hashSenha(String(senha)));
  } else if (existente.papel !== 'equipe') {
    db.prepare("UPDATE usuarios SET papel = 'equipe' WHERE id = ?").run(
      existente.id
    );
  }
}

garantirAdmin();

// ---------------------------------------------------------------------------
// Utilidades HTTP
// ---------------------------------------------------------------------------

function responder(res, status, corpo) {
  const texto = JSON.stringify(corpo);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(texto),
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
  });
  res.end(texto);
}

function erro(res, status, mensagem) {
  responder(res, status, { erro: mensagem });
}

const MAX_BODY = 1024 * 1024;

function lerCorpo(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const partes = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY) {
        reject(Object.assign(new Error('Corpo muito grande'), { status: 413 }));
        req.destroy();
        return;
      }
      partes.push(chunk);
    });
    req.on('end', () => {
      const texto = Buffer.concat(partes).toString('utf8');
      if (!texto.trim()) {
        resolve({});
        return;
      }
      try {
        const valor = JSON.parse(texto);
        if (valor === null || typeof valor !== 'object' || Array.isArray(valor)) {
          reject(Object.assign(new Error('JSON inválido'), { status: 400 }));
          return;
        }
        resolve(valor);
      } catch {
        reject(Object.assign(new Error('JSON inválido'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function autenticar(req) {
  const cabecalho = req.headers.authorization;
  if (typeof cabecalho !== 'string') return null;
  const m = /^Bearer\s+(\S+)$/i.exec(cabecalho.trim());
  if (!m) return null;
  const token = m[1];
  const row = db
    .prepare(
      `SELECT u.id, u.nome, u.email, u.papel
         FROM sessoes s
         JOIN usuarios u ON u.id = s.usuario_id
        WHERE s.token_hash = ?`
    )
    .get(hashToken(token));
  return row ? usuarioPublico(row) : null;
}

// ---------------------------------------------------------------------------
// Validações
// ---------------------------------------------------------------------------

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SENHA_RE = /^[A-Za-z0-9]{8,}$/;

function validarCadastro(body) {
  const { nome, email, senha } = body;
  if (typeof nome !== 'string' || !nome.trim()) {
    return { erro: 'Informe seu nome.' };
  }
  if (typeof email !== 'string' || !EMAIL_RE.test(email.trim())) {
    return { erro: 'Informe um e-mail válido.' };
  }
  if (typeof senha !== 'string' || !SENHA_RE.test(senha)) {
    return { erro: 'A senha precisa ter pelo menos 8 letras ou números.' };
  }
  return {
    nome: nome.trim(),
    email: email.trim().toLowerCase(),
    senha,
  };
}

// ---------------------------------------------------------------------------
// Pedidos (serialização e consultas)
// ---------------------------------------------------------------------------

function buscarPedido(id) {
  const pedido = db
    .prepare(
      `SELECT p.id, p.cliente_id, p.situacao, p.total_centavos,
              p.observacao, p.criado_em,
              u.nome AS cliente_nome
         FROM pedidos p
         JOIN usuarios u ON u.id = p.cliente_id
        WHERE p.id = ?`
    )
    .get(id);
  if (!pedido) return null;

  const itens = db
    .prepare(
      `SELECT produto_id, nome, quantidade, preco_centavos
         FROM pedido_itens
        WHERE pedido_id = ?
        ORDER BY id ASC`
    )
    .all(id);

  return {
    id: Number(pedido.id),
    situacao: pedido.situacao,
    totalCentavos: Number(pedido.total_centavos),
    observacao: pedido.observacao === null ? null : pedido.observacao,
    criadoEm: pedido.criado_em,
    cliente: {
      id: Number(pedido.cliente_id),
      nome: pedido.cliente_nome,
    },
    itens: itens.map((i) => ({
      produtoId: Number(i.produto_id),
      nome: i.nome,
      quantidade: Number(i.quantidade),
      precoCentavos: Number(i.preco_centavos),
    })),
  };
}

function listarPedidos(clienteId) {
  const rows = clienteId
    ? db
        .prepare(
          `SELECT id FROM pedidos
            WHERE cliente_id = ?
            ORDER BY criado_em DESC, id DESC`
        )
        .all(clienteId)
    : db.prepare('SELECT id FROM pedidos ORDER BY criado_em DESC, id DESC').all();
  return rows.map((r) => buscarPedido(r.id));
}

function transacao(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const resultado = fn();
    db.exec('COMMIT');
    return resultado;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignora falha no rollback
    }
    throw err;
  }
}

class ErroHttp extends Error {
  constructor(status, mensagem) {
    super(mensagem);
    this.status = status;
  }
}

// ---------------------------------------------------------------------------
// Rotas
// ---------------------------------------------------------------------------

async function cadastro(req, res) {
  const body = await lerCorpo(req);
  const dados = validarCadastro(body);
  if (dados.erro) return erro(res, 400, dados.erro);

  const existente = db
    .prepare('SELECT id FROM usuarios WHERE email = ?')
    .get(dados.email);
  if (existente) return erro(res, 409, 'Este e-mail já está cadastrado.');

  let id;
  try {
    const r = db
      .prepare(
        `INSERT INTO usuarios (nome, email, senha_hash, papel)
         VALUES (?, ?, ?, 'cliente')`
      )
      .run(dados.nome, dados.email, hashSenha(dados.senha));
    id = Number(r.lastInsertRowid);
  } catch (err) {
    if (String(err.message || '').includes('UNIQUE')) {
      return erro(res, 409, 'Este e-mail já está cadastrado.');
    }
    throw err;
  }

  const usuario = usuarioPublico(
    db.prepare('SELECT id, nome, email, papel FROM usuarios WHERE id = ?').get(id)
  );
  const token = criarSessao(usuario.id);
  responder(res, 201, { token, usuario });
}

async function login(req, res) {
  const body = await lerCorpo(req);
  const { email, senha } = body;
  if (
    typeof email !== 'string' ||
    typeof senha !== 'string' ||
    !email.trim() ||
    !senha
  ) {
    return erro(res, 400, 'Informe e-mail e senha.');
  }

  const row = db
    .prepare(
      'SELECT id, nome, email, papel, senha_hash FROM usuarios WHERE email = ?'
    )
    .get(email.trim().toLowerCase());

  if (!row || !verificarSenha(senha, row.senha_hash)) {
    return erro(res, 401, 'E-mail ou senha incorretos.');
  }

  const usuario = usuarioPublico(row);
  const token = criarSessao(usuario.id);
  responder(res, 200, { token, usuario });
}

function produtos(req, res) {
  const rows = db
    .prepare(
      `SELECT id, nome, categoria, preco_centavos, estoque
         FROM produtos
        WHERE ativo = 1
        ORDER BY id ASC`
    )
    .all();
  responder(
    res,
    200,
    rows.map((p) => ({
      id: Number(p.id),
      nome: p.nome,
      categoria: p.categoria,
      precoCentavos: Number(p.preco_centavos),
      estoque: Number(p.estoque),
    }))
  );
}

async function criarPedido(req, res, usuario) {
  const body = await lerCorpo(req);

  // Chave de idempotência (escopo por cliente)
  let chave = null;
  if (body.chave !== undefined && body.chave !== null) {
    if (typeof body.chave !== 'string') {
      return erro(res, 400, 'Chave inválida.');
    }
    chave = body.chave;
  }

  if (chave !== null) {
    const existente = db
      .prepare('SELECT id FROM pedidos WHERE cliente_id = ? AND chave = ?')
      .get(usuario.id, chave);
    if (existente) {
      return responder(res, 200, buscarPedido(Number(existente.id)));
    }
  }

  if (
    body.observacao !== undefined &&
    body.observacao !== null &&
    typeof body.observacao !== 'string'
  ) {
    return erro(res, 400, 'Observação inválida.');
  }
  const observacao =
    body.observacao === undefined || body.observacao === null
      ? null
      : body.observacao;

  if (!Array.isArray(body.itens) || body.itens.length === 0) {
    return erro(res, 400, 'O pedido precisa ter pelo menos um item.');
  }

  // Agrega quantidades repetidas do mesmo produto, preservando a ordem.
  const quantidades = new Map();
  for (const item of body.itens) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      return erro(res, 400, 'Item inválido.');
    }
    const produtoId = item.produtoId;
    const quantidade = item.quantidade;
    if (!Number.isInteger(produtoId) || produtoId <= 0) {
      return erro(res, 400, 'Produto inválido.');
    }
    if (!Number.isInteger(quantidade) || quantidade < 1) {
      return erro(res, 400, 'Quantidade inválida.');
    }
    quantidades.set(produtoId, (quantidades.get(produtoId) || 0) + quantidade);
  }

  const resultado = transacao(() => {
    // Recheca a chave dentro da transação (proteção contra corrida)
    if (chave !== null) {
      const existente = db
        .prepare('SELECT id FROM pedidos WHERE cliente_id = ? AND chave = ?')
        .get(usuario.id, chave);
      if (existente) {
        return { status: 200, pedidoId: Number(existente.id) };
      }
    }

    const itensPreparados = [];
    let total = 0;

    for (const [produtoId, quantidade] of quantidades) {
      const produto = db
        .prepare(
          `SELECT id, nome, preco_centavos, estoque, ativo
             FROM produtos WHERE id = ?`
        )
        .get(produtoId);

      if (!produto || Number(produto.ativo) !== 1) {
        throw new ErroHttp(400, 'Produto não encontrado ou indisponível.');
      }
      if (Number(produto.estoque) < quantidade) {
        throw new ErroHttp(
          409,
          `Não há estoque suficiente para ${produto.nome}.`
        );
      }

      const preco = Number(produto.preco_centavos);
      total += preco * quantidade;
      itensPreparados.push({
        produtoId: Number(produto.id),
        nome: produto.nome,
        quantidade,
        precoCentavos: preco,
      });
    }

    // Baixa estoque de forma condicional; falha => nada muda.
    const baixar = db.prepare(
      `UPDATE produtos
          SET estoque = estoque - ?
        WHERE id = ? AND ativo = 1 AND estoque >= ?`
    );
    for (const item of itensPreparados) {
      const r = baixar.run(item.quantidade, item.produtoId, item.quantidade);
      if (Number(r.changes) !== 1) {
        throw new ErroHttp(409, `Não há estoque suficiente para ${item.nome}.`);
      }
    }

    const criadoEm = new Date().toISOString();
    const rPedido = db
      .prepare(
        `INSERT INTO pedidos
           (cliente_id, situacao, total_centavos, observacao, criado_em, chave)
         VALUES (?, 'recebido', ?, ?, ?, ?)`
      )
      .run(usuario.id, total, observacao, criadoEm, chave);
    const pedidoId = Number(rPedido.lastInsertRowid);

    const insertItem = db.prepare(
      `INSERT INTO pedido_itens
         (pedido_id, produto_id, nome, quantidade, preco_centavos)
       VALUES (?, ?, ?, ?, ?)`
    );
    for (const item of itensPreparados) {
      insertItem.run(
        pedidoId,
        item.produtoId,
        item.nome,
        item.quantidade,
        item.precoCentavos
      );
    }

    return { status: 201, pedidoId };
  });

  responder(res, resultado.status, buscarPedido(resultado.pedidoId));
}

function listarPedidosRota(req, res, usuario) {
  const todos = usuario.papel === 'equipe';
  responder(res, 200, listarPedidos(todos ? null : usuario.id));
}

function obterPedidoRota(req, res, usuario, idParam) {
  if (!/^\d+$/.test(idParam)) return erro(res, 404, 'Pedido não encontrado.');
  const id = Number(idParam);
  const pedido = buscarPedido(id);
  if (!pedido) return erro(res, 404, 'Pedido não encontrado.');
  if (usuario.papel !== 'equipe' && pedido.cliente.id !== usuario.id) {
    return erro(res, 404, 'Pedido não encontrado.');
  }
  responder(res, 200, pedido);
}

const TRANSICOES = {
  recebido: ['preparando', 'cancelado'],
  preparando: ['pronto', 'cancelado'],
  pronto: ['entregue'],
  entregue: [],
  cancelado: [],
};
const SITUACOES = new Set(Object.keys(TRANSICOES));

async function atualizarPedido(req, res, usuario, idParam) {
  if (usuario.papel !== 'equipe') {
    return erro(res, 403, 'Sem permissão para alterar pedidos.');
  }
  if (!/^\d+$/.test(idParam)) {
    return erro(res, 404, 'Pedido não encontrado.');
  }
  const id = Number(idParam);
  const body = await lerCorpo(req);
  const nova = body.situacao;
  if (typeof nova !== 'string' || !SITUACOES.has(nova)) {
    return erro(res, 400, 'Situação inválida.');
  }

  transacao(() => {
    const pedido = db
      .prepare('SELECT id, situacao FROM pedidos WHERE id = ?')
      .get(id);
    if (!pedido) throw new ErroHttp(404, 'Pedido não encontrado.');

    const atual = pedido.situacao;
    if (!TRANSICOES[atual].includes(nova)) {
      throw new ErroHttp(
        409,
        `Não é possível mudar de ${atual} para ${nova}.`
      );
    }

    if (nova === 'cancelado') {
      const itens = db
        .prepare(
          'SELECT produto_id, quantidade FROM pedido_itens WHERE pedido_id = ?'
        )
        .all(id);
      const devolver = db.prepare(
        'UPDATE produtos SET estoque = estoque + ? WHERE id = ?'
      );
      for (const item of itens) {
        devolver.run(Number(item.quantidade), Number(item.produto_id));
      }
    }

    db.prepare('UPDATE pedidos SET situacao = ? WHERE id = ?').run(nova, id);
  });

  responder(res, 200, buscarPedido(id));
}

// ---------------------------------------------------------------------------
// Servidor
// ---------------------------------------------------------------------------

const servidor = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const caminho =
      url.pathname.length > 1 && url.pathname.endsWith('/')
        ? url.pathname.slice(0, -1)
        : url.pathname;
    const metodo = req.method || 'GET';

    if (metodo === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
      });
      res.end();
      return;
    }

    if (caminho === '/api/cadastro' && metodo === 'POST') {
      return await cadastro(req, res);
    }
    if (caminho === '/api/login' && metodo === 'POST') {
      return await login(req, res);
    }
    if (caminho === '/api/produtos' && metodo === 'GET') {
      return produtos(req, res);
    }

    if (caminho === '/api/pedidos' || caminho.startsWith('/api/pedidos/')) {
      const usuario = autenticar(req);
      if (!usuario) {
        return erro(res, 401, 'Token ausente ou inválido.');
      }

      if (caminho === '/api/pedidos') {
        if (metodo === 'POST') return await criarPedido(req, res, usuario);
        if (metodo === 'GET') return listarPedidosRota(req, res, usuario);
        return erro(res, 405, 'Método não permitido.');
      }

      const idParam = caminho.slice('/api/pedidos/'.length);
      if (!idParam || idParam.includes('/')) {
        return erro(res, 404, 'Rota não encontrada.');
      }
      if (metodo === 'GET') return obterPedidoRota(req, res, usuario, idParam);
      if (metodo === 'PATCH') {
        return await atualizarPedido(req, res, usuario, idParam);
      }
      return erro(res, 405, 'Método não permitido.');
    }

    return erro(res, 404, 'Rota não encontrada.');
  } catch (err) {
    if (err instanceof ErroHttp) {
      return erro(res, err.status, err.message);
    }
    if (err && (err.status === 400 || err.status === 413)) {
      return erro(res, err.status, err.message);
    }
    console.error(err);
    if (!res.headersSent) {
      erro(res, 500, 'Erro interno do servidor.');
    } else {
      res.end();
    }
  }
});

servidor.listen(PORT, () => {
  console.log(`API da Forno Marejá ouvindo na porta ${PORT}`);
});
