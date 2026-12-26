'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT) || 3000;
const DB_PATH = process.env.DB_FILE || path.join(__dirname, 'dados.db');
const PRODUTOS_FILE = path.join(__dirname, 'produtos.json');

const SITUACOES = ['recebido', 'preparando', 'pronto', 'entregue', 'cancelado'];
const TRANSICOES = {
  recebido: ['preparando', 'cancelado'],
  preparando: ['pronto', 'cancelado'],
  pronto: ['entregue'],
  entregue: [],
  cancelado: [],
};

// ---------- banco ----------

const dbExisted = fs.existsSync(DB_PATH);
if (!dbExisted) {
  fs.mkdirSync(path.dirname(path.resolve(DB_PATH)), { recursive: true });
}

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

db.exec(`
  CREATE TABLE IF NOT EXISTS produtos (
    id INTEGER PRIMARY KEY,
    nome TEXT NOT NULL,
    categoria TEXT NOT NULL,
    preco_centavos INTEGER NOT NULL,
    estoque INTEGER NOT NULL,
    ativo INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS usuarios (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nome TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    senha_hash TEXT NOT NULL,
    papel TEXT NOT NULL DEFAULT 'cliente'
  );

  CREATE TABLE IF NOT EXISTS sessoes (
    token TEXT PRIMARY KEY,
    usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
    criado_em TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS pedidos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cliente_id INTEGER NOT NULL REFERENCES usuarios(id),
    situacao TEXT NOT NULL,
    total_centavos INTEGER NOT NULL,
    observacao TEXT,
    chave TEXT,
    criado_em TEXT NOT NULL,
    UNIQUE (cliente_id, chave)
  );

  CREATE TABLE IF NOT EXISTS pedido_itens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pedido_id INTEGER NOT NULL REFERENCES pedidos(id),
    produto_id INTEGER NOT NULL,
    nome TEXT NOT NULL,
    quantidade INTEGER NOT NULL,
    preco_centavos INTEGER NOT NULL
  );
`);

const jaTemProdutos =
  db.prepare('SELECT COUNT(*) AS total FROM produtos').get().total > 0;

if (!jaTemProdutos) {
  const produtos = JSON.parse(fs.readFileSync(PRODUTOS_FILE, 'utf8'));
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

// ---------- senhas e tokens ----------

function hashSenha(senha) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(senha, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function conferirSenha(senha, armazenado) {
  const partes = String(armazenado).split('$');
  if (partes.length !== 3 || partes[0] !== 'scrypt') return false;
  const [, salt, hashHex] = partes;
  const esperado = Buffer.from(hashHex, 'hex');
  const obtido = crypto.scryptSync(senha, salt, esperado.length);
  return esperado.length === obtido.length && crypto.timingSafeEqual(esperado, obtido);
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

function usuarioPublico(row) {
  return { id: row.id, nome: row.nome, email: row.email, papel: row.papel };
}

// admin da equipe criado na subida, se ainda não existir
(function garantirAdmin() {
  const emailBruto = process.env.ADMIN_EMAIL;
  const senha = process.env.ADMIN_SENHA;
  if (!emailBruto || !senha) return;
  const email = emailBruto.trim().toLowerCase();
  if (!email) return;
  const existente = db.prepare('SELECT * FROM usuarios WHERE email = ?').get(email);
  if (!existente) {
    db.prepare(
      'INSERT INTO usuarios (nome, email, senha_hash, papel) VALUES (?, ?, ?, ?)'
    ).run('Equipe', email, hashSenha(senha), 'equipe');
  } else if (existente.papel === 'equipe') {
    // a senha configurada para a equipe é sempre a que vale
    db.prepare('UPDATE usuarios SET senha_hash = ? WHERE id = ?').run(
      hashSenha(senha),
      existente.id
    );
  } else {
    // conta de cliente com o mesmo e-mail nunca é promovida a equipe
    console.warn(
      `[aviso] ADMIN_EMAIL ${email} já pertence a um cliente; papel de equipe não foi concedido`
    );
  }
})();

// ---------- utilidades HTTP ----------

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function enviarJson(res, status, corpo) {
  const texto = JSON.stringify(corpo);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(texto),
  });
  res.end(texto);
}

function lerJson(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const partes = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 1024 * 1024) {
        reject(new HttpError(400, 'Corpo da requisição muito grande'));
        req.destroy();
        return;
      }
      partes.push(chunk);
    });
    req.on('end', () => {
      const texto = Buffer.concat(partes).toString('utf8').trim();
      if (!texto) {
        resolve({});
        return;
      }
      try {
        const dados = JSON.parse(texto);
        if (dados === null || typeof dados !== 'object' || Array.isArray(dados)) {
          reject(new HttpError(400, 'JSON inválido'));
          return;
        }
        resolve(dados);
      } catch {
        reject(new HttpError(400, 'JSON inválido'));
      }
    });
    req.on('error', () => reject(new HttpError(400, 'Não foi possível ler a requisição')));
  });
}

function emailValido(email) {
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function senhaValida(senha) {
  if (typeof senha !== 'string') return false;
  const alfanumericos = senha.match(/[A-Za-z0-9]/g);
  return alfanumericos !== null && alfanumericos.length >= 8;
}

function autenticar(req) {
  const cabecalho = req.headers.authorization;
  if (typeof cabecalho !== 'string') {
    throw new HttpError(401, 'É preciso estar logado');
  }
  const m = cabecalho.match(/^Bearer\s+(\S+)$/i);
  if (!m) throw new HttpError(401, 'Token inválido');
  const token = m[1];
  const row = db
    .prepare(
      `SELECT u.id, u.nome, u.email, u.papel
         FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id
        WHERE s.token = ?`
    )
    .get(token);
  if (!row) throw new HttpError(401, 'Token inválido');
  return usuarioPublico(row);
}

// ---------- pedidos ----------

function buscarPedido(id) {
  const pedido = db.prepare('SELECT * FROM pedidos WHERE id = ?').get(id);
  if (!pedido) return null;
  const cliente = db
    .prepare('SELECT id, nome FROM usuarios WHERE id = ?')
    .get(pedido.cliente_id);
  const itens = db
    .prepare(
      'SELECT produto_id, nome, quantidade, preco_centavos FROM pedido_itens WHERE pedido_id = ? ORDER BY id'
    )
    .all(id)
    .map((i) => ({
      produtoId: i.produto_id,
      nome: i.nome,
      quantidade: i.quantidade,
      precoCentavos: i.preco_centavos,
    }));
  return {
    id: pedido.id,
    situacao: pedido.situacao,
    totalCentavos: pedido.total_centavos,
    observacao: pedido.observacao,
    criadoEm: pedido.criado_em,
    cliente: { id: cliente.id, nome: cliente.nome },
    itens,
  };
}

function listarPedidos(clienteId) {
  const rows =
    clienteId == null
      ? db.prepare('SELECT id FROM pedidos ORDER BY id DESC').all()
      : db.prepare('SELECT id FROM pedidos WHERE cliente_id = ? ORDER BY id DESC').all(clienteId);
  return rows.map((r) => buscarPedido(r.id));
}

// ---------- rotas ----------

async function cadastro(req, res) {
  const body = await lerJson(req);
  const { nome, email, senha } = body;

  if (typeof nome !== 'string' || !nome.trim()) {
    throw new HttpError(400, 'Informe seu nome');
  }
  if (!emailValido(email)) {
    throw new HttpError(400, 'Informe um e-mail válido');
  }
  if (!senhaValida(senha)) {
    throw new HttpError(400, 'A senha precisa ter pelo menos 8 letras ou números');
  }

  const emailNormalizado = email.trim().toLowerCase();
  const existente = db.prepare('SELECT id FROM usuarios WHERE email = ?').get(emailNormalizado);
  if (existente) {
    throw new HttpError(409, 'E-mail já cadastrado');
  }

  const resultado = db
    .prepare('INSERT INTO usuarios (nome, email, senha_hash, papel) VALUES (?, ?, ?, ?)')
    .run(nome.trim(), emailNormalizado, hashSenha(senha), 'cliente');
  const id = Number(resultado.lastInsertRowid);
  const usuario = db
    .prepare('SELECT id, nome, email, papel FROM usuarios WHERE id = ?')
    .get(id);
  const token = criarSessao(id);
  enviarJson(res, 201, { token, usuario: usuarioPublico(usuario) });
}

async function login(req, res) {
  const body = await lerJson(req);
  const { email, senha } = body;

  if (typeof email !== 'string' || !email.trim()) {
    throw new HttpError(400, 'Informe seu e-mail');
  }
  if (!emailValido(email)) {
    throw new HttpError(400, 'Informe um e-mail válido');
  }
  if (typeof senha !== 'string' || !senha) {
    throw new HttpError(400, 'Informe sua senha');
  }

  const emailNormalizado = email.trim().toLowerCase();
  const usuario = db.prepare('SELECT * FROM usuarios WHERE email = ?').get(emailNormalizado);
  if (!usuario || !conferirSenha(senha, usuario.senha_hash)) {
    throw new HttpError(401, 'E-mail ou senha incorretos');
  }

  const token = criarSessao(usuario.id);
  enviarJson(res, 200, { token, usuario: usuarioPublico(usuario) });
}

function listarProdutos(req, res) {
  const rows = db
    .prepare('SELECT id, nome, categoria, preco_centavos, estoque FROM produtos WHERE ativo = 1 ORDER BY id')
    .all();
  enviarJson(
    res,
    200,
    rows.map((p) => ({
      id: p.id,
      nome: p.nome,
      categoria: p.categoria,
      precoCentavos: p.preco_centavos,
      estoque: p.estoque,
    }))
  );
}

async function criarPedido(req, res) {
  const usuario = autenticar(req);
  const body = await lerJson(req);

  const { itens, observacao, chave } = body;

  if (chave !== undefined && chave !== null && typeof chave !== 'string') {
    throw new HttpError(400, 'Chave inválida');
  }
  const chaveFinal = typeof chave === 'string' && chave.length > 0 ? chave : null;

  db.exec('BEGIN IMMEDIATE');
  try {
    // idempotência vem antes da validação: reenvio da mesma chave devolve o pedido já criado
    if (chaveFinal !== null) {
      const jaExiste = db
        .prepare('SELECT id FROM pedidos WHERE cliente_id = ? AND chave = ?')
        .get(usuario.id, chaveFinal);
      if (jaExiste) {
        db.exec('COMMIT');
        enviarJson(res, 200, buscarPedido(jaExiste.id));
        return;
      }
    }

    if (!Array.isArray(itens) || itens.length === 0) {
      throw new HttpError(400, 'O pedido precisa ter pelo menos um item');
    }

    const itensValidados = [];
    for (const item of itens) {
      if (item === null || typeof item !== 'object' || Array.isArray(item)) {
        throw new HttpError(400, 'Item inválido');
      }
      const { produtoId, quantidade } = item;
      if (!Number.isInteger(produtoId) || produtoId < 1) {
        throw new HttpError(400, 'Produto inválido');
      }
      if (!Number.isInteger(quantidade) || quantidade < 1) {
        throw new HttpError(400, 'Quantidade inválida');
      }
      itensValidados.push({ produtoId, quantidade });
    }

    if (observacao !== undefined && observacao !== null && typeof observacao !== 'string') {
      throw new HttpError(400, 'Observação inválida');
    }

    // quantidade total por produto
    const totais = new Map();
    for (const item of itensValidados) {
      totais.set(item.produtoId, (totais.get(item.produtoId) || 0) + item.quantidade);
    }

    const linhas = [];
    let totalCentavos = 0;
    for (const [produtoId, quantidade] of totais) {
      const produto = db
        .prepare('SELECT * FROM produtos WHERE id = ? AND ativo = 1')
        .get(produtoId);
      if (!produto) {
        throw new HttpError(400, 'Produto não encontrado');
      }
      if (produto.estoque < quantidade) {
        throw new HttpError(409, `Estoque insuficiente para ${produto.nome}`);
      }
      linhas.push({ produto, quantidade });
    }

    for (const { produto, quantidade } of linhas) {
      totalCentavos += produto.preco_centavos * quantidade;
      const r = db
        .prepare('UPDATE produtos SET estoque = estoque - ? WHERE id = ? AND estoque >= ?')
        .run(quantidade, produto.id, quantidade);
      if (r.changes !== 1) {
        throw new HttpError(409, `Estoque insuficiente para ${produto.nome}`);
      }
    }

    const criadoEm = new Date().toISOString();
    const inserido = db
      .prepare(
        'INSERT INTO pedidos (cliente_id, situacao, total_centavos, observacao, chave, criado_em) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(
        usuario.id,
        'recebido',
        totalCentavos,
        typeof observacao === 'string' ? observacao : null,
        chaveFinal,
        criadoEm
      );
    const pedidoId = Number(inserido.lastInsertRowid);
    const inserirItem = db.prepare(
      'INSERT INTO pedido_itens (pedido_id, produto_id, nome, quantidade, preco_centavos) VALUES (?, ?, ?, ?, ?)'
    );
    for (const item of itensValidados) {
      // pega o preço/nome do produto no momento do pedido (já validado acima)
      const produto = db.prepare('SELECT id, nome, preco_centavos FROM produtos WHERE id = ?').get(item.produtoId);
      inserirItem.run(pedidoId, produto.id, produto.nome, item.quantidade, produto.preco_centavos);
    }

    db.exec('COMMIT');
    enviarJson(res, 201, buscarPedido(pedidoId));
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // transação já encerrada
    }
    throw err;
  }
}

function listarPedidosRota(req, res) {
  const usuario = autenticar(req);
  if (usuario.papel === 'equipe') {
    enviarJson(res, 200, listarPedidos(null));
  } else {
    enviarJson(res, 200, listarPedidos(usuario.id));
  }
}

function verPedido(req, res, idTexto) {
  const usuario = autenticar(req);
  if (!/^\d+$/.test(idTexto)) {
    throw new HttpError(404, 'Pedido não encontrado');
  }
  const pedido = buscarPedido(Number(idTexto));
  if (!pedido || (usuario.papel !== 'equipe' && pedido.cliente.id !== usuario.id)) {
    throw new HttpError(404, 'Pedido não encontrado');
  }
  enviarJson(res, 200, pedido);
}

async function atualizarPedido(req, res, idTexto) {
  const usuario = autenticar(req);
  if (usuario.papel !== 'equipe') {
    throw new HttpError(403, 'Somente a equipe pode alterar a situação do pedido');
  }
  if (!/^\d+$/.test(idTexto)) {
    throw new HttpError(404, 'Pedido não encontrado');
  }
  const body = await lerJson(req);
  const { situacao } = body;
  if (typeof situacao !== 'string' || !situacao) {
    throw new HttpError(400, 'Informe a situação');
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const pedido = db.prepare('SELECT * FROM pedidos WHERE id = ?').get(Number(idTexto));
    if (!pedido) {
      throw new HttpError(404, 'Pedido não encontrado');
    }
    const permitidas = TRANSICOES[pedido.situacao] || [];
    if (!permitidas.includes(situacao)) {
      throw new HttpError(409, 'Mudança de situação não permitida');
    }

    db.prepare('UPDATE pedidos SET situacao = ? WHERE id = ?').run(situacao, pedido.id);
    if (situacao === 'cancelado') {
      const itens = db
        .prepare('SELECT produto_id, quantidade FROM pedido_itens WHERE pedido_id = ?')
        .all(pedido.id);
      const devolver = db.prepare('UPDATE produtos SET estoque = estoque + ? WHERE id = ?');
      for (const item of itens) {
        devolver.run(item.quantidade, item.produto_id);
      }
    }

    db.exec('COMMIT');
    enviarJson(res, 200, buscarPedido(pedido.id));
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // transação já encerrada
    }
    throw err;
  }
}

// ---------- servidor ----------

const servidor = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const caminho = url.pathname;
    const metodo = req.method;

    if (metodo === 'POST' && caminho === '/api/cadastro') return await cadastro(req, res);
    if (metodo === 'POST' && caminho === '/api/login') return await login(req, res);
    if (metodo === 'GET' && caminho === '/api/produtos') return listarProdutos(req, res);
    if (metodo === 'POST' && caminho === '/api/pedidos') return await criarPedido(req, res);
    if (metodo === 'GET' && caminho === '/api/pedidos') return listarPedidosRota(req, res);

    let m = caminho.match(/^\/api\/pedidos\/([^/]+)$/);
    if (m) {
      if (metodo === 'GET') return verPedido(req, res, m[1]);
      if (metodo === 'PATCH') return await atualizarPedido(req, res, m[1]);
    }

    throw new HttpError(404, 'Rota não encontrada');
  } catch (err) {
    if (res.headersSent) return;
    if (err instanceof HttpError) {
      enviarJson(res, err.status, { erro: err.message });
    } else {
      console.error(err);
      enviarJson(res, 500, { erro: 'Erro interno do servidor' });
    }
  }
});

servidor.listen(PORT, () => {
  console.log(`API da Forno Marejá ouvindo na porta ${PORT}`);
});

function encerrar() {
  servidor.closeAllConnections?.();
  servidor.close(() => {
    try {
      db.close();
    } catch {
      // ignore
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 1000).unref();
}
process.on('SIGTERM', encerrar);
process.on('SIGINT', encerrar);
