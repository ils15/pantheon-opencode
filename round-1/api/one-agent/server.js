'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT) || 3000;
const DB_FILE = process.env.DB_FILE || path.join(__dirname, 'dados.sqlite');
const ADMIN_EMAIL = process.env.ADMIN_EMAIL;
const ADMIN_SENHA = process.env.ADMIN_SENHA;

const SITUACOES = ['recebido', 'preparando', 'pronto', 'entregue', 'cancelado'];
const TRANSICOES = {
  recebido: ['preparando', 'cancelado'],
  preparando: ['pronto', 'cancelado'],
  pronto: ['entregue'],
  entregue: [],
  cancelado: [],
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ---------- Banco de dados ----------

if (DB_FILE !== ':memory:') {
  fs.mkdirSync(path.dirname(path.resolve(DB_FILE)), { recursive: true });
}

const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 5000;');
if (DB_FILE !== ':memory:') {
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = FULL;');
}

const tabelaProdutosExistia = db
  .prepare("SELECT 1 AS existe FROM sqlite_master WHERE type = 'table' AND name = 'produtos'")
  .get();

db.exec(`
  CREATE TABLE IF NOT EXISTS usuarios (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nome TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    senha_hash TEXT NOT NULL,
    papel TEXT NOT NULL DEFAULT 'cliente' CHECK (papel IN ('cliente', 'equipe'))
  );

  CREATE TABLE IF NOT EXISTS sessoes (
    token TEXT PRIMARY KEY,
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    criado_em TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS produtos (
    id INTEGER PRIMARY KEY,
    nome TEXT NOT NULL,
    categoria TEXT NOT NULL,
    preco_centavos INTEGER NOT NULL CHECK (preco_centavos >= 0),
    estoque INTEGER NOT NULL CHECK (estoque >= 0),
    ativo INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS pedidos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cliente_id INTEGER NOT NULL REFERENCES usuarios(id),
    situacao TEXT NOT NULL DEFAULT 'recebido'
      CHECK (situacao IN ('recebido', 'preparando', 'pronto', 'entregue', 'cancelado')),
    total_centavos INTEGER NOT NULL CHECK (total_centavos >= 0),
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
    quantidade INTEGER NOT NULL CHECK (quantidade >= 1),
    preco_centavos INTEGER NOT NULL CHECK (preco_centavos >= 0)
  );

  CREATE INDEX IF NOT EXISTS idx_pedidos_cliente ON pedidos(cliente_id);
  CREATE INDEX IF NOT EXISTS idx_pedidos_criado ON pedidos(criado_em DESC, id DESC);
  CREATE INDEX IF NOT EXISTS idx_itens_pedido ON pedido_itens(pedido_id);
`);

if (!tabelaProdutosExistia) {
  const produtos = JSON.parse(fs.readFileSync(path.join(__dirname, 'produtos.json'), 'utf8'));
  const inserir = db.prepare(
    'INSERT INTO produtos (id, nome, categoria, preco_centavos, estoque, ativo) VALUES (?, ?, ?, ?, ?, ?)'
  );
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const p of produtos) {
      inserir.run(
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

// ---------- Senhas e sessões ----------

function hashSenha(senha) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(senha, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function conferirSenha(senha, armazenado) {
  const partes = String(armazenado || '').split('$');
  if (partes.length !== 3 || partes[0] !== 'scrypt') return false;
  const [, salt, hashHex] = partes;
  try {
    const esperado = Buffer.from(hashHex, 'hex');
    const obtido = crypto.scryptSync(senha, salt, esperado.length);
    return esperado.length === obtido.length && crypto.timingSafeEqual(esperado, obtido);
  } catch {
    return false;
  }
}

function criarSessao(usuarioId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessoes (token, usuario_id, criado_em) VALUES (?, ?, ?)').run(
    token,
    usuarioId,
    new Date().toISOString()
  );
  return token;
}

function usuarioPublico(u) {
  return { id: u.id, nome: u.nome, email: u.email, papel: u.papel };
}

// Cria a conta da equipe configurada, se ainda não existir.
if (ADMIN_EMAIL && ADMIN_SENHA) {
  const emailAdmin = String(ADMIN_EMAIL).trim().toLowerCase();
  const existente = db.prepare('SELECT id, papel FROM usuarios WHERE email = ?').get(emailAdmin);
  if (!existente) {
    db.prepare(
      'INSERT INTO usuarios (nome, email, senha_hash, papel) VALUES (?, ?, ?, ?)'
    ).run('Equipe', emailAdmin, hashSenha(String(ADMIN_SENHA)), 'equipe');
  } else if (existente.papel !== 'equipe') {
    db.prepare("UPDATE usuarios SET papel = 'equipe' WHERE id = ?").run(existente.id);
  }
}

// ---------- Helpers HTTP ----------

function responder(res, status, corpo) {
  const texto = JSON.stringify(corpo);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(texto),
  });
  res.end(texto);
}

function lerJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let tamanho = 0;
    req.on('data', (chunk) => {
      tamanho += chunk.length;
      if (tamanho > 1024 * 1024) {
        reject(new HttpError(413, 'Requisição muito grande.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const texto = Buffer.concat(chunks).toString('utf8');
      if (!texto.trim()) {
        reject(new HttpError(400, 'Envie os dados em JSON.'));
        return;
      }
      let dados;
      try {
        dados = JSON.parse(texto);
      } catch {
        reject(new HttpError(400, 'JSON inválido.'));
        return;
      }
      if (!dados || typeof dados !== 'object' || Array.isArray(dados)) {
        reject(new HttpError(400, 'Envie um objeto JSON.'));
        return;
      }
      resolve(dados);
    });
    req.on('error', () => reject(new HttpError(400, 'Não foi possível ler a requisição.')));
  });
}

function emailValido(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function autenticar(req) {
  const cabecalho = req.headers.authorization;
  if (typeof cabecalho !== 'string') {
    throw new HttpError(401, 'Faça login para continuar.');
  }
  const m = /^Bearer\s+(.+)$/i.exec(cabecalho.trim());
  if (!m) throw new HttpError(401, 'Token inválido.');
  const token = m[1].trim();
  if (!token) throw new HttpError(401, 'Token inválido.');
  const usuario = db
    .prepare(
      `SELECT u.id, u.nome, u.email, u.papel
         FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id
        WHERE s.token = ?`
    )
    .get(token);
  if (!usuario) throw new HttpError(401, 'Sessão inválida ou expirada.');
  return usuario;
}

// ---------- Pedidos ----------

function buscarPedido(id) {
  const p = db
    .prepare(
      `SELECT p.id, p.situacao, p.total_centavos, p.observacao, p.criado_em,
              u.id AS cliente_id, u.nome AS cliente_nome
         FROM pedidos p JOIN usuarios u ON u.id = p.cliente_id
        WHERE p.id = ?`
    )
    .get(id);
  if (!p) return null;

  const itens = db
    .prepare(
      `SELECT produto_id, nome, quantidade, preco_centavos
         FROM pedido_itens WHERE pedido_id = ? ORDER BY id ASC`
    )
    .all(id);

  return {
    id: p.id,
    situacao: p.situacao,
    totalCentavos: p.total_centavos,
    observacao: p.observacao,
    criadoEm: p.criado_em,
    cliente: { id: p.cliente_id, nome: p.cliente_nome },
    itens: itens.map((i) => ({
      produtoId: i.produto_id,
      nome: i.nome,
      quantidade: i.quantidade,
      precoCentavos: i.preco_centavos,
    })),
  };
}

function podeVerPedido(usuario, pedido) {
  return usuario.papel === 'equipe' || pedido.cliente.id === usuario.id;
}

// ---------- Rotas ----------

async function cadastro(req, res) {
  const body = await lerJson(req);
  const { nome, email, senha } = body;

  if (typeof nome !== 'string' || !nome.trim()) {
    throw new HttpError(400, 'Informe seu nome.');
  }
  if (typeof email !== 'string' || !email.trim() || !emailValido(email.trim())) {
    throw new HttpError(400, 'Informe um e-mail válido.');
  }
  if (typeof senha !== 'string' || senha.length < 8) {
    throw new HttpError(400, 'A senha precisa ter pelo menos 8 caracteres.');
  }

  const nomeLimpo = nome.trim();
  const emailLimpo = email.trim().toLowerCase();

  const existente = db.prepare('SELECT id FROM usuarios WHERE email = ?').get(emailLimpo);
  if (existente) {
    throw new HttpError(409, 'Este e-mail já está cadastrado.');
  }

  let info;
  try {
    info = db
      .prepare(
        'INSERT INTO usuarios (nome, email, senha_hash, papel) VALUES (?, ?, ?, ?)'
      )
      .run(nomeLimpo, emailLimpo, hashSenha(senha), 'cliente');
  } catch (err) {
    if (String(err && err.message).includes('UNIQUE')) {
      throw new HttpError(409, 'Este e-mail já está cadastrado.');
    }
    throw err;
  }

  const usuario = db
    .prepare('SELECT id, nome, email, papel FROM usuarios WHERE id = ?')
    .get(Number(info.lastInsertRowid));
  const token = criarSessao(usuario.id);
  responder(res, 201, { token, usuario: usuarioPublico(usuario) });
}

async function login(req, res) {
  const body = await lerJson(req);
  const { email, senha } = body;

  if (typeof email !== 'string' || !email.trim()) {
    throw new HttpError(400, 'Informe o e-mail.');
  }
  if (typeof senha !== 'string' || !senha) {
    throw new HttpError(400, 'Informe a senha.');
  }

  const usuario = db
    .prepare('SELECT id, nome, email, senha_hash, papel FROM usuarios WHERE email = ?')
    .get(email.trim().toLowerCase());

  if (!usuario || !conferirSenha(senha, usuario.senha_hash)) {
    throw new HttpError(401, 'E-mail ou senha incorretos.');
  }

  const token = criarSessao(usuario.id);
  responder(res, 200, { token, usuario: usuarioPublico(usuario) });
}

function listarProdutos(req, res) {
  const produtos = db
    .prepare(
      `SELECT id, nome, categoria, preco_centavos, estoque
         FROM produtos WHERE ativo = 1 ORDER BY id ASC`
    )
    .all();
  responder(
    res,
    200,
    produtos.map((p) => ({
      id: p.id,
      nome: p.nome,
      categoria: p.categoria,
      precoCentavos: p.preco_centavos,
      estoque: p.estoque,
    }))
  );
}

async function criarPedido(req, res, usuario) {
  const body = await lerJson(req);
  const { itens, observacao, chave } = body;

  if (chave !== undefined && chave !== null && typeof chave !== 'string') {
    throw new HttpError(400, 'A chave do pedido deve ser um texto.');
  }
  if (observacao !== undefined && observacao !== null && typeof observacao !== 'string') {
    throw new HttpError(400, 'A observação deve ser um texto.');
  }

  const chaveUsada = typeof chave === 'string' ? chave : null;

  // Idempotência: mesma chave do mesmo cliente devolve o pedido já criado.
  if (chaveUsada !== null) {
    const existente = db
      .prepare('SELECT id FROM pedidos WHERE cliente_id = ? AND chave = ?')
      .get(usuario.id, chaveUsada);
    if (existente) {
      responder(res, 200, buscarPedido(existente.id));
      return;
    }
  }

  if (!Array.isArray(itens) || itens.length === 0) {
    throw new HttpError(400, 'Informe pelo menos um item no pedido.');
  }

  const linhas = [];
  for (const item of itens) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new HttpError(400, 'Item do pedido inválido.');
    }
    const { produtoId, quantidade } = item;
    if (!Number.isInteger(produtoId) || produtoId < 1) {
      throw new HttpError(400, 'Produto inválido.');
    }
    if (!Number.isInteger(quantidade) || quantidade < 1) {
      throw new HttpError(400, 'Quantidade inválida.');
    }
    linhas.push({ produtoId, quantidade });
  }

  let pedidoId;
  let erro = null;

  db.exec('BEGIN IMMEDIATE');
  try {
    if (chaveUsada !== null) {
      const existente = db
        .prepare('SELECT id FROM pedidos WHERE cliente_id = ? AND chave = ?')
        .get(usuario.id, chaveUsada);
      if (existente) {
        db.exec('ROLLBACK');
        responder(res, 200, buscarPedido(existente.id));
        return;
      }
    }

    // Agrega quantidades para validar estoque uma única vez por produto.
    const quantidadesPorProduto = new Map();
    for (const linha of linhas) {
      quantidadesPorProduto.set(
        linha.produtoId,
        (quantidadesPorProduto.get(linha.produtoId) || 0) + linha.quantidade
      );
    }

    const selecionarProduto = db.prepare(
      'SELECT id, nome, preco_centavos, estoque, ativo FROM produtos WHERE id = ?'
    );
    const produtos = new Map();
    for (const produtoId of quantidadesPorProduto.keys()) {
      const p = selecionarProduto.get(produtoId);
      if (!p || !p.ativo) {
        throw new HttpError(400, `Produto ${produtoId} não está disponível.`);
      }
      produtos.set(produtoId, p);
    }

    for (const [produtoId, quantidade] of quantidadesPorProduto) {
      const p = produtos.get(produtoId);
      if (p.estoque < quantidade) {
        throw new HttpError(409, `Estoque insuficiente para ${p.nome}.`);
      }
    }

    let totalCentavos = 0;
    for (const linha of linhas) {
      totalCentavos += produtos.get(linha.produtoId).preco_centavos * linha.quantidade;
    }

    const agora = new Date().toISOString();
    const infoPedido = db
      .prepare(
        `INSERT INTO pedidos (cliente_id, situacao, total_centavos, observacao, criado_em, chave)
         VALUES (?, 'recebido', ?, ?, ?, ?)`
      )
      .run(
        usuario.id,
        totalCentavos,
        observacao === undefined ? null : observacao,
        agora,
        chaveUsada
      );
    pedidoId = Number(infoPedido.lastInsertRowid);

    const baixarEstoque = db.prepare(
      'UPDATE produtos SET estoque = estoque - ? WHERE id = ? AND estoque >= ?'
    );
    for (const [produtoId, quantidade] of quantidadesPorProduto) {
      const r = baixarEstoque.run(quantidade, produtoId, quantidade);
      if (r.changes !== 1) {
        throw new HttpError(409, 'Estoque insuficiente.');
      }
    }

    const inserirItem = db.prepare(
      `INSERT INTO pedido_itens (pedido_id, produto_id, nome, quantidade, preco_centavos)
       VALUES (?, ?, ?, ?, ?)`
    );
    for (const linha of linhas) {
      const p = produtos.get(linha.produtoId);
      inserirItem.run(
        pedidoId,
        p.id,
        p.nome,
        linha.quantidade,
        p.preco_centavos
      );
    }

    db.exec('COMMIT');
  } catch (err) {
    erro = err;
    try {
      db.exec('ROLLBACK');
    } catch {
      // transação já encerrada
    }
  }

  if (erro) {
    if (erro instanceof HttpError) throw erro;
    if (String(erro && erro.message).includes('UNIQUE')) {
      const existente = db
        .prepare('SELECT id FROM pedidos WHERE cliente_id = ? AND chave = ?')
        .get(usuario.id, chaveUsada);
      if (existente) {
        responder(res, 200, buscarPedido(existente.id));
        return;
      }
    }
    throw erro;
  }

  responder(res, 201, buscarPedido(pedidoId));
}

function listarPedidos(req, res, usuario) {
  const linhas =
    usuario.papel === 'equipe'
      ? db
          .prepare('SELECT id FROM pedidos ORDER BY criado_em DESC, id DESC')
          .all()
      : db
          .prepare(
            'SELECT id FROM pedidos WHERE cliente_id = ? ORDER BY criado_em DESC, id DESC'
          )
          .all(usuario.id);
  responder(res, 200, linhas.map((l) => buscarPedido(l.id)));
}

function verPedido(req, res, usuario, id) {
  const pedido = buscarPedido(id);
  if (!pedido || !podeVerPedido(usuario, pedido)) {
    throw new HttpError(404, 'Pedido não encontrado.');
  }
  responder(res, 200, pedido);
}

async function atualizarPedido(req, res, usuario, id) {
  if (usuario.papel !== 'equipe') {
    throw new HttpError(403, 'Somente a equipe pode alterar pedidos.');
  }

  const body = await lerJson(req);
  const { situacao } = body;
  if (typeof situacao !== 'string' || !SITUACOES.includes(situacao)) {
    throw new HttpError(400, 'Situação inválida.');
  }

  let erro = null;
  db.exec('BEGIN IMMEDIATE');
  try {
    const pedido = db
      .prepare('SELECT id, situacao FROM pedidos WHERE id = ?')
      .get(id);
    if (!pedido) {
      throw new HttpError(404, 'Pedido não encontrado.');
    }

    const permitidas = TRANSICOES[pedido.situacao] || [];
    if (!permitidas.includes(situacao)) {
      throw new HttpError(
        409,
        `Não é possível mudar de "${pedido.situacao}" para "${situacao}".`
      );
    }

    if (situacao === 'cancelado') {
      const itens = db
        .prepare('SELECT produto_id, quantidade FROM pedido_itens WHERE pedido_id = ?')
        .all(id);
      const devolver = db.prepare(
        'UPDATE produtos SET estoque = estoque + ? WHERE id = ?'
      );
      for (const item of itens) {
        devolver.run(item.quantidade, item.produto_id);
      }
    }

    db.prepare('UPDATE pedidos SET situacao = ? WHERE id = ?').run(situacao, id);
    db.exec('COMMIT');
  } catch (err) {
    erro = err;
    try {
      db.exec('ROLLBACK');
    } catch {
      // transação já encerrada
    }
  }
  if (erro) throw erro;

  responder(res, 200, buscarPedido(id));
}

// ---------- Servidor ----------

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    let pathname = url.pathname;
    if (pathname.length > 1 && pathname.endsWith('/')) {
      pathname = pathname.slice(0, -1);
    }
    const metodo = req.method || 'GET';

    if (metodo === 'POST' && pathname === '/api/cadastro') {
      await cadastro(req, res);
      return;
    }
    if (metodo === 'POST' && pathname === '/api/login') {
      await login(req, res);
      return;
    }
    if (metodo === 'GET' && pathname === '/api/produtos') {
      listarProdutos(req, res);
      return;
    }
    if (metodo === 'POST' && pathname === '/api/pedidos') {
      const usuario = autenticar(req);
      await criarPedido(req, res, usuario);
      return;
    }
    if (metodo === 'GET' && pathname === '/api/pedidos') {
      const usuario = autenticar(req);
      listarPedidos(req, res, usuario);
      return;
    }

    const matchPedido = /^\/api\/pedidos\/(\d+)$/.exec(pathname);
    if (matchPedido) {
      const id = Number(matchPedido[1]);
      if (metodo === 'GET') {
        const usuario = autenticar(req);
        verPedido(req, res, usuario, id);
        return;
      }
      if (metodo === 'PATCH') {
        const usuario = autenticar(req);
        await atualizarPedido(req, res, usuario, id);
        return;
      }
    }

    throw new HttpError(404, 'Rota não encontrada.');
  } catch (err) {
    if (res.headersSent) return;
    if (err instanceof HttpError) {
      responder(res, err.status, { erro: err.message });
    } else {
      console.error(err);
      responder(res, 500, { erro: 'Erro interno do servidor.' });
    }
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`API da Forno Marejá ouvindo na porta ${PORT}`);
});
