'use strict';

const http = require('node:http');
const {
  openDatabase,
  ensureAdmin,
  hashPassword,
  verifyPassword,
  createSession,
  getUserByToken,
  getOrder,
} = require('./db');

const PORT = Number(process.env.PORT) || 3000;
const DB_FILE = process.env.DB_FILE || 'data.db';

const db = openDatabase(DB_FILE);
ensureAdmin(db, process.env.ADMIN_EMAIL, process.env.ADMIN_SENHA);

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

function send(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function sendError(res, status, message) {
  send(res, status, { erro: message });
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1_000_000) {
        reject(new HttpError(413, 'Corpo da requisição muito grande.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (size === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'JSON inválido.'));
      }
    });
    req.on('error', reject);
  });
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseBody(raw) {
  if (!isObject(raw)) throw new HttpError(400, 'Dados inválidos.');
  return raw;
}

function usuarioPublico(row) {
  return {
    id: Number(row.id),
    nome: row.nome,
    email: row.email,
    papel: row.papel,
  };
}

function authenticate(req) {
  const header = req.headers['authorization'];
  if (typeof header !== 'string') return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!match) return null;
  return getUserByToken(db, match[1]);
}

function requireAuth(req) {
  const user = authenticate(req);
  if (!user) throw new HttpError(401, 'Token ausente ou inválido.');
  return user;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SENHA_RE = /^[A-Za-z0-9]{8,}$/;

function handleCadastro(req, res) {
  return readJson(req).then((raw) => {
    const body = parseBody(raw);
    const nome = typeof body.nome === 'string' ? body.nome.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const senha = typeof body.senha === 'string' ? body.senha : '';

    if (!nome) throw new HttpError(400, 'Informe o nome.');
    if (!EMAIL_RE.test(email) || email.length > 254) {
      throw new HttpError(400, 'E-mail inválido.');
    }
    if (!SENHA_RE.test(senha)) {
      throw new HttpError(400, 'A senha precisa ter pelo menos 8 letras ou números.');
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) throw new HttpError(409, 'E-mail já cadastrado.');

    const now = new Date().toISOString();
    let info;
    try {
      info = db
        .prepare(
          'INSERT INTO users (nome, email, papel, senha_hash, criado_em) VALUES (?, ?, ?, ?, ?)'
        )
        .run(nome, email, 'cliente', hashPassword(senha), now);
    } catch (err) {
      if (String(err && err.message).includes('UNIQUE')) {
        throw new HttpError(409, 'E-mail já cadastrado.');
      }
      throw err;
    }

    const id = Number(info.lastInsertRowid);
    const token = createSession(db, id);
    send(res, 201, {
      token,
      usuario: { id, nome, email, papel: 'cliente' },
    });
  });
}

function handleLogin(req, res) {
  return readJson(req).then((raw) => {
    const body = parseBody(raw);
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const senha = typeof body.senha === 'string' ? body.senha : '';

    if (!email || !senha) {
      throw new HttpError(400, 'Informe e-mail e senha.');
    }

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user || !verifyPassword(senha, user.senha_hash)) {
      throw new HttpError(401, 'E-mail ou senha incorretos.');
    }

    const token = createSession(db, Number(user.id));
    send(res, 200, { token, usuario: usuarioPublico(user) });
  });
}

function handleProdutos(req, res) {
  const rows = db
    .prepare(
      `SELECT id, nome, categoria, preco_centavos, estoque
       FROM products
       WHERE ativo = 1
       ORDER BY id ASC`
    )
    .all();
  send(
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

function validateItens(itens) {
  if (!Array.isArray(itens) || itens.length === 0) {
    throw new HttpError(400, 'O pedido precisa ter pelo menos um item.');
  }

  const agregados = new Map();
  for (const item of itens) {
    if (!isObject(item)) throw new HttpError(400, 'Item inválido.');
    const { produtoId, quantidade } = item;
    if (!Number.isInteger(produtoId) || produtoId < 1) {
      throw new HttpError(400, 'Produto inválido.');
    }
    if (!Number.isInteger(quantidade) || quantidade < 1) {
      throw new HttpError(400, 'Quantidade inválida.');
    }
    const soma = (agregados.get(produtoId) || 0) + quantidade;
    if (!Number.isSafeInteger(soma)) {
      throw new HttpError(400, 'Quantidade inválida.');
    }
    agregados.set(produtoId, soma);
  }
  return agregados;
}

function findOrderByChave(clienteId, chave) {
  if (chave === null || chave === undefined) return null;
  const row = db
    .prepare('SELECT id FROM orders WHERE cliente_id = ? AND chave = ?')
    .get(clienteId, chave);
  return row ? getOrder(db, Number(row.id)) : null;
}

function handleCriarPedido(req, res, user) {
  return readJson(req).then((raw) => {
    const body = parseBody(raw);

    let chave = null;
    if (body.chave !== undefined && body.chave !== null) {
      if (typeof body.chave !== 'string') throw new HttpError(400, 'Chave inválida.');
      chave = body.chave;
    }

    let observacao = null;
    if (body.observacao !== undefined && body.observacao !== null) {
      if (typeof body.observacao !== 'string') {
        throw new HttpError(400, 'Observação inválida.');
      }
      observacao = body.observacao;
    }

    // Repetição da mesma chave do mesmo cliente devolve o pedido existente.
    const existente = findOrderByChave(Number(user.id), chave);
    if (existente) {
      send(res, 200, existente);
      return;
    }

    const agregados = validateItens(body.itens);
    const now = new Date().toISOString();

    db.exec('BEGIN IMMEDIATE');
    try {
      if (chave !== null) {
        const repetido = db
          .prepare('SELECT id FROM orders WHERE cliente_id = ? AND chave = ?')
          .get(Number(user.id), chave);
        if (repetido) {
          db.exec('ROLLBACK');
          send(res, 200, getOrder(db, Number(repetido.id)));
          return;
        }
      }

      const produtos = new Map();
      let totalCentavos = 0;
      for (const [produtoId, quantidade] of agregados) {
        const produto = db
          .prepare(
            'SELECT id, nome, preco_centavos, estoque, ativo FROM products WHERE id = ?'
          )
          .get(produtoId);
        if (!produto || Number(produto.ativo) !== 1) {
          throw new HttpError(400, 'Produto não encontrado.');
        }
        if (Number(produto.estoque) < quantidade) {
          throw new HttpError(409, 'Estoque insuficiente.');
        }
        produtos.set(produtoId, {
          id: Number(produto.id),
          nome: produto.nome,
          precoCentavos: Number(produto.preco_centavos),
          quantidade,
        });
        totalCentavos += Number(produto.preco_centavos) * quantidade;
      }

      const pedidoInfo = db
        .prepare(
          `INSERT INTO orders
            (cliente_id, situacao, total_centavos, observacao, chave, criado_em, atualizado_em)
           VALUES (?, 'recebido', ?, ?, ?, ?, ?)`
        )
        .run(Number(user.id), totalCentavos, observacao, chave, now, now);
      const pedidoId = Number(pedidoInfo.lastInsertRowid);

      const baixar = db.prepare(
        'UPDATE products SET estoque = estoque - ? WHERE id = ? AND estoque >= ?'
      );
      for (const produto of produtos.values()) {
        const mudou = baixar.run(produto.quantidade, produto.id, produto.quantidade);
        if (Number(mudou.changes) !== 1) {
          throw new HttpError(409, 'Estoque insuficiente.');
        }
      }

      const inserirItem = db.prepare(
        `INSERT INTO order_items (pedido_id, produto_id, nome, quantidade, preco_centavos)
         VALUES (?, ?, ?, ?, ?)`
      );
      for (const produto of produtos.values()) {
        inserirItem.run(
          pedidoId,
          produto.id,
          produto.nome,
          produto.quantidade,
          produto.precoCentavos
        );
      }

      db.exec('COMMIT');
      send(res, 201, getOrder(db, pedidoId));
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // transação já encerrada
      }
      if (err instanceof HttpError) throw err;
      if (String(err && err.message).includes('UNIQUE')) {
        const repetido = findOrderByChave(Number(user.id), chave);
        if (repetido) {
          send(res, 200, repetido);
          return;
        }
      }
      throw err;
    }
  });
}

function handleListarPedidos(req, res, user) {
  let rows;
  if (user.papel === 'equipe') {
    rows = db
      .prepare('SELECT id FROM orders ORDER BY criado_em DESC, id DESC')
      .all();
  } else {
    rows = db
      .prepare(
        'SELECT id FROM orders WHERE cliente_id = ? ORDER BY criado_em DESC, id DESC'
      )
      .all(Number(user.id));
  }
  send(
    res,
    200,
    rows.map((row) => getOrder(db, Number(row.id)))
  );
}

function parseId(raw) {
  if (!/^[1-9]\d*$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) ? id : null;
}

function handleVerPedido(req, res, user, id) {
  const pedido = id ? getOrder(db, id) : null;
  if (!pedido) throw new HttpError(404, 'Pedido não encontrado.');
  if (user.papel !== 'equipe' && pedido.cliente.id !== Number(user.id)) {
    throw new HttpError(404, 'Pedido não encontrado.');
  }
  send(res, 200, pedido);
}

function handleAlterarPedido(req, res, user, id) {
  if (user.papel !== 'equipe') {
    throw new HttpError(403, 'Apenas a equipe pode alterar pedidos.');
  }

  return readJson(req).then((raw) => {
    const body = parseBody(raw);
    const situacao = body.situacao;
    if (typeof situacao !== 'string' || !SITUACOES.includes(situacao)) {
      throw new HttpError(400, 'Situação inválida.');
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      const row = id
        ? db.prepare('SELECT id, situacao FROM orders WHERE id = ?').get(id)
        : null;
      if (!row) throw new HttpError(404, 'Pedido não encontrado.');

      const atuais = TRANSICOES[row.situacao] || [];
      if (!atuais.includes(situacao)) {
        throw new HttpError(409, 'Transição de situação inválida.');
      }

      db.prepare(
        'UPDATE orders SET situacao = ?, atualizado_em = ? WHERE id = ?'
      ).run(situacao, new Date().toISOString(), id);

      if (situacao === 'cancelado') {
        const itens = db
          .prepare('SELECT produto_id, quantidade FROM order_items WHERE pedido_id = ?')
          .all(id);
        const devolver = db.prepare(
          'UPDATE products SET estoque = estoque + ? WHERE id = ?'
        );
        for (const item of itens) {
          devolver.run(Number(item.quantidade), Number(item.produto_id));
        }
      }

      db.exec('COMMIT');
      send(res, 200, getOrder(db, id));
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // transação já encerrada
      }
      throw err;
    }
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : url.pathname;
    const method = req.method;

    if (pathname === '/api/cadastro' && method === 'POST') {
      await handleCadastro(req, res);
      return;
    }
    if (pathname === '/api/login' && method === 'POST') {
      await handleLogin(req, res);
      return;
    }
    if (pathname === '/api/produtos' && method === 'GET') {
      handleProdutos(req, res);
      return;
    }
    if (pathname === '/api/pedidos' && method === 'POST') {
      const user = requireAuth(req);
      await handleCriarPedido(req, res, user);
      return;
    }
    if (pathname === '/api/pedidos' && method === 'GET') {
      const user = requireAuth(req);
      handleListarPedidos(req, res, user);
      return;
    }

    const pedidoMatch = /^\/api\/pedidos\/([^/]+)$/.exec(pathname);
    if (pedidoMatch && method === 'GET') {
      const user = requireAuth(req);
      const id = parseId(pedidoMatch[1]);
      handleVerPedido(req, res, user, id);
      return;
    }
    if (pedidoMatch && method === 'PATCH') {
      const user = requireAuth(req);
      if (user.papel !== 'equipe') {
        throw new HttpError(403, 'Apenas a equipe pode alterar pedidos.');
      }
      const id = parseId(pedidoMatch[1]);
      await handleAlterarPedido(req, res, user, id);
      return;
    }

    sendError(res, 404, 'Rota não encontrada.');
  } catch (err) {
    if (res.headersSent) return;
    if (err instanceof HttpError) {
      sendError(res, err.status, err.message);
      return;
    }
    console.error('Erro interno:', err && err.message ? err.message : err);
    sendError(res, 500, 'Erro interno do servidor.');
  }
});

server.listen(PORT, () => {
  console.log(`API Forno Marejá ouvindo na porta ${PORT}`);
});

function shutdown() {
  server.close(() => {
    try {
      db.close();
    } catch {
      // já fechado
    }
    process.exit(0);
  });
  if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
