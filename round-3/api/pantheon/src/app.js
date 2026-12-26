import { normalizeEmail, safeRollback } from './database.js';
import { generateToken, hashPassword, verifyPassword } from './passwords.js';

const MAX_BODY_BYTES = 1024 * 1024;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SENHA_RE = /^[A-Za-z0-9]{8,}$/;
const SITUACOES = new Set(['recebido', 'preparando', 'pronto', 'entregue', 'cancelado']);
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

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      throw new HttpError(400, 'Corpo da requisição muito grande.');
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw.trim()) {
    throw new HttpError(400, 'Envie os dados em JSON.');
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'JSON inválido.');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpError(400, 'Envie um objeto JSON.');
  }
  return parsed;
}

function inTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    safeRollback(db);
    throw error;
  }
}

function userView(row) {
  return {
    id: Number(row.id),
    nome: row.nome,
    email: row.email,
    papel: row.papel,
  };
}

function createSession(db, userId) {
  const token = generateToken();
  db.prepare('INSERT INTO sessoes (token, usuario_id, criado_em) VALUES (?, ?, ?)').run(
    token,
    userId,
    new Date().toISOString(),
  );
  return token;
}

function requireUser(db, req) {
  const header = req.headers.authorization;
  if (typeof header !== 'string') {
    throw new HttpError(401, 'Token ausente ou inválido.');
  }
  const match = /^Bearer\s+([^\s]+)$/i.exec(header.trim());
  if (!match) {
    throw new HttpError(401, 'Token ausente ou inválido.');
  }
  const row = db.prepare(`
    SELECT u.id, u.nome, u.email, u.papel
    FROM sessoes s
    JOIN usuarios u ON u.id = s.usuario_id
    WHERE s.token = ?
  `).get(match[1]);
  if (!row) {
    throw new HttpError(401, 'Token ausente ou inválido.');
  }
  return userView(row);
}

function serializeOrder(db, row) {
  const cliente = db.prepare('SELECT id, nome FROM usuarios WHERE id = ?').get(row.cliente_id);
  const itens = db.prepare(`
    SELECT produto_id, nome, quantidade, preco_centavos
    FROM pedido_itens
    WHERE pedido_id = ?
    ORDER BY id ASC
  `).all(row.id);

  return {
    id: Number(row.id),
    situacao: row.situacao,
    totalCentavos: Number(row.total_centavos),
    observacao: row.observacao ?? null,
    criadoEm: row.criado_em,
    cliente: {
      id: Number(cliente.id),
      nome: cliente.nome,
    },
    itens: itens.map((item) => ({
      produtoId: Number(item.produto_id),
      nome: item.nome,
      quantidade: Number(item.quantidade),
      precoCentavos: Number(item.preco_centavos),
    })),
  };
}

function parseOrderId(raw) {
  if (!/^\d+$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id >= 1 ? id : null;
}

function isUniqueConstraint(error) {
  return /UNIQUE constraint failed/i.test(String(error?.message ?? ''));
}

async function handleCadastro(db, req, res) {
  const body = await readJsonBody(req);

  if (typeof body.nome !== 'string' || !body.nome.trim()) {
    throw new HttpError(400, 'Informe o nome.');
  }
  if (typeof body.email !== 'string' || !body.email.trim()) {
    throw new HttpError(400, 'Informe o e-mail.');
  }
  if (typeof body.senha !== 'string' || !body.senha) {
    throw new HttpError(400, 'Informe a senha.');
  }

  const nome = body.nome.trim();
  const email = body.email.trim();
  const emailNormalizado = normalizeEmail(email);

  if (email.length > 254 || !EMAIL_RE.test(email)) {
    throw new HttpError(400, 'E-mail inválido.');
  }
  if (!SENHA_RE.test(body.senha)) {
    throw new HttpError(400, 'A senha precisa ter pelo menos 8 letras ou números.');
  }

  const senhaHash = hashPassword(body.senha);

  const result = inTransaction(db, () => {
    const existing = db
      .prepare('SELECT id FROM usuarios WHERE email_normalizado = ?')
      .get(emailNormalizado);
    if (existing) {
      throw new HttpError(409, 'Este e-mail já está cadastrado.');
    }

    const info = db.prepare(`
      INSERT INTO usuarios (nome, email, email_normalizado, senha_hash, papel, criado_em)
      VALUES (?, ?, ?, ?, 'cliente', ?)
    `).run(nome, email, emailNormalizado, senhaHash, new Date().toISOString());

    const userId = Number(info.lastInsertRowid);
    const token = createSession(db, userId);
    const usuario = db.prepare('SELECT id, nome, email, papel FROM usuarios WHERE id = ?').get(userId);
    return { token, usuario: userView(usuario) };
  });

  sendJson(res, 201, result);
}

async function handleLogin(db, req, res) {
  const body = await readJsonBody(req);

  if (typeof body.email !== 'string' || !body.email.trim()) {
    throw new HttpError(400, 'Informe o e-mail.');
  }
  if (typeof body.senha !== 'string' || !body.senha) {
    throw new HttpError(400, 'Informe a senha.');
  }

  const email = body.email.trim();
  const emailNormalizado = normalizeEmail(email);
  if (email.length > 254 || !EMAIL_RE.test(email)) {
    throw new HttpError(400, 'E-mail inválido.');
  }
  const row = db.prepare(`
    SELECT id, nome, email, senha_hash, papel
    FROM usuarios
    WHERE email_normalizado = ?
  `).get(emailNormalizado);

  if (!row || !verifyPassword(body.senha, row.senha_hash)) {
    throw new HttpError(401, 'E-mail ou senha incorretos.');
  }

  const token = createSession(db, Number(row.id));
  sendJson(res, 200, { token, usuario: userView(row) });
}

function handleListProdutos(db, res) {
  const rows = db.prepare(`
    SELECT id, nome, categoria, preco_centavos, estoque
    FROM produtos
    WHERE ativo = 1
    ORDER BY id ASC
  `).all();

  sendJson(
    res,
    200,
    rows.map((row) => ({
      id: Number(row.id),
      nome: row.nome,
      categoria: row.categoria,
      precoCentavos: Number(row.preco_centavos),
      estoque: Number(row.estoque),
    })),
  );
}

async function handleCreateOrder(db, req, res) {
  const user = requireUser(db, req);
  const body = await readJsonBody(req);

  let observacao = null;
  let chave = null;
  if (body.chave !== undefined && body.chave !== null) {
    if (typeof body.chave !== 'string' || body.chave.trim() === '') {
      throw new HttpError(400, 'Chave inválida.');
    }
    chave = body.chave;
  }

  // Repetição da mesma chave pelo mesmo cliente devolve o pedido já criado.
  if (chave !== null) {
    const existing = db
      .prepare('SELECT * FROM pedidos WHERE cliente_id = ? AND chave = ?')
      .get(user.id, chave);
    if (existing) {
      sendJson(res, 200, serializeOrder(db, existing));
      return;
    }
  }

  if (body.observacao !== undefined && body.observacao !== null) {
    if (typeof body.observacao !== 'string') {
      throw new HttpError(400, 'Observação inválida.');
    }
    observacao = body.observacao;
  }

  if (!Array.isArray(body.itens) || body.itens.length === 0) {
    throw new HttpError(400, 'O pedido precisa ter pelo menos um item.');
  }

  const itensPedido = [];
  const quantidadePorProduto = new Map();

  for (const item of body.itens) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      throw new HttpError(400, 'Item inválido.');
    }
    const { produtoId, quantidade } = item;
    if (!Number.isSafeInteger(produtoId) || produtoId < 1) {
      throw new HttpError(400, 'Produto inválido.');
    }
    if (!Number.isSafeInteger(quantidade) || quantidade < 1) {
      throw new HttpError(400, 'Quantidade inválida.');
    }
    itensPedido.push({ produtoId, quantidade });

    const soma = (quantidadePorProduto.get(produtoId) ?? 0) + quantidade;
    if (!Number.isSafeInteger(soma)) {
      throw new HttpError(400, 'Quantidade inválida.');
    }
    quantidadePorProduto.set(produtoId, soma);
  }

  let result;
  try {
    result = inTransaction(db, () => {
      if (chave !== null) {
        const existing = db
          .prepare('SELECT id FROM pedidos WHERE cliente_id = ? AND chave = ?')
          .get(user.id, chave);
        if (existing) {
          return { status: 200, id: Number(existing.id) };
        }
      }

      const produtos = new Map();
      const produtoStmt = db.prepare(
        'SELECT id, nome, preco_centavos, estoque, ativo FROM produtos WHERE id = ?',
      );

      for (const produtoId of quantidadePorProduto.keys()) {
        const produto = produtoStmt.get(produtoId);
        if (!produto || Number(produto.ativo) !== 1) {
          throw new HttpError(400, 'Produto não encontrado ou indisponível.');
        }
        produtos.set(produtoId, produto);
      }

      for (const [produtoId, quantidade] of quantidadePorProduto) {
        const produto = produtos.get(produtoId);
        if (Number(produto.estoque) < quantidade) {
          throw new HttpError(409, `Estoque insuficiente para ${produto.nome}.`);
        }
      }

      let totalCentavos = 0;
      for (const item of itensPedido) {
        const produto = produtos.get(item.produtoId);
        totalCentavos += Number(produto.preco_centavos) * item.quantidade;
        if (!Number.isSafeInteger(totalCentavos)) {
          throw new HttpError(400, 'Valor do pedido inválido.');
        }
      }

      const baixarEstoque = db.prepare(
        'UPDATE produtos SET estoque = estoque - ? WHERE id = ? AND estoque >= ?',
      );
      for (const [produtoId, quantidade] of quantidadePorProduto) {
        const info = baixarEstoque.run(quantidade, produtoId, quantidade);
        if (Number(info.changes) !== 1) {
          throw new HttpError(409, 'Estoque insuficiente.');
        }
      }

      const pedidoInfo = db.prepare(`
        INSERT INTO pedidos (cliente_id, situacao, total_centavos, observacao, chave, criado_em)
        VALUES (?, 'recebido', ?, ?, ?, ?)
      `).run(user.id, totalCentavos, observacao, chave, new Date().toISOString());

      const pedidoId = Number(pedidoInfo.lastInsertRowid);
      const inserirItem = db.prepare(`
        INSERT INTO pedido_itens (pedido_id, produto_id, nome, quantidade, preco_centavos)
        VALUES (?, ?, ?, ?, ?)
      `);

      for (const item of itensPedido) {
        const produto = produtos.get(item.produtoId);
        inserirItem.run(
          pedidoId,
          item.produtoId,
          produto.nome,
          item.quantidade,
          Number(produto.preco_centavos),
        );
      }

      return { status: 201, id: pedidoId };
    });
  } catch (error) {
    if (chave !== null && isUniqueConstraint(error)) {
      const existing = db
        .prepare('SELECT id FROM pedidos WHERE cliente_id = ? AND chave = ?')
        .get(user.id, chave);
      if (existing) {
        result = { status: 200, id: Number(existing.id) };
      } else {
        throw error;
      }
    } else {
      throw error;
    }
  }

  const pedido = db.prepare('SELECT * FROM pedidos WHERE id = ?').get(result.id);
  sendJson(res, result.status, serializeOrder(db, pedido));
}

function handleListOrders(db, req, res) {
  const user = requireUser(db, req);
  const rows = user.papel === 'equipe'
    ? db.prepare('SELECT * FROM pedidos ORDER BY criado_em DESC, id DESC').all()
    : db.prepare('SELECT * FROM pedidos WHERE cliente_id = ? ORDER BY criado_em DESC, id DESC').all(user.id);

  sendJson(res, 200, rows.map((row) => serializeOrder(db, row)));
}

function handleGetOrder(db, req, res, rawId) {
  const user = requireUser(db, req);
  const id = parseOrderId(rawId);
  if (id === null) {
    throw new HttpError(404, 'Pedido não encontrado.');
  }

  const pedido = db.prepare('SELECT * FROM pedidos WHERE id = ?').get(id);
  if (!pedido) {
    throw new HttpError(404, 'Pedido não encontrado.');
  }
  if (user.papel !== 'equipe' && Number(pedido.cliente_id) !== user.id) {
    throw new HttpError(404, 'Pedido não encontrado.');
  }

  sendJson(res, 200, serializeOrder(db, pedido));
}

async function handleUpdateOrder(db, req, res, rawId) {
  const user = requireUser(db, req);
  if (user.papel !== 'equipe') {
    throw new HttpError(403, 'Apenas a equipe pode alterar pedidos.');
  }

  const id = parseOrderId(rawId);
  if (id === null) {
    throw new HttpError(404, 'Pedido não encontrado.');
  }

  const body = await readJsonBody(req);
  if (typeof body.situacao !== 'string' || !body.situacao) {
    throw new HttpError(400, 'Informe a situação.');
  }
  const novaSituacao = body.situacao;
  if (!SITUACOES.has(novaSituacao)) {
    throw new HttpError(409, 'Mudança de situação inválida.');
  }

  inTransaction(db, () => {
    const pedido = db.prepare('SELECT * FROM pedidos WHERE id = ?').get(id);
    if (!pedido) {
      throw new HttpError(404, 'Pedido não encontrado.');
    }

    const permitidas = TRANSICOES[pedido.situacao] ?? [];
    if (!permitidas.includes(novaSituacao)) {
      throw new HttpError(409, 'Mudança de situação inválida.');
    }

    if (novaSituacao === 'cancelado') {
      const itens = db
        .prepare('SELECT produto_id, quantidade FROM pedido_itens WHERE pedido_id = ?')
        .all(id);
      const devolver = new Map();
      for (const item of itens) {
        const produtoId = Number(item.produto_id);
        devolver.set(produtoId, (devolver.get(produtoId) ?? 0) + Number(item.quantidade));
      }
      const reporEstoque = db.prepare('UPDATE produtos SET estoque = estoque + ? WHERE id = ?');
      for (const [produtoId, quantidade] of devolver) {
        reporEstoque.run(quantidade, produtoId);
      }
    }

    db.prepare('UPDATE pedidos SET situacao = ? WHERE id = ?').run(novaSituacao, id);
  });

  const atualizado = db.prepare('SELECT * FROM pedidos WHERE id = ?').get(id);
  sendJson(res, 200, serializeOrder(db, atualizado));
}

export function createRequestHandler(db) {
  return async function handleRequest(req, res) {
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization',
          'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
        });
        res.end();
        return;
      }

      const url = new URL(req.url ?? '/', 'http://localhost');
      const pathname = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : url.pathname;
      const method = req.method ?? 'GET';

      if (pathname === '/api/produtos' && method === 'GET') {
        handleListProdutos(db, res);
        return;
      }
      if (pathname === '/api/cadastro' && method === 'POST') {
        await handleCadastro(db, req, res);
        return;
      }
      if (pathname === '/api/login' && method === 'POST') {
        await handleLogin(db, req, res);
        return;
      }
      if (pathname === '/api/pedidos' && method === 'POST') {
        await handleCreateOrder(db, req, res);
        return;
      }
      if (pathname === '/api/pedidos' && method === 'GET') {
        handleListOrders(db, req, res);
        return;
      }

      const orderMatch = /^\/api\/pedidos\/([^/]+)$/.exec(pathname);
      if (orderMatch && method === 'GET') {
        handleGetOrder(db, req, res, orderMatch[1]);
        return;
      }
      if (orderMatch && method === 'PATCH') {
        await handleUpdateOrder(db, req, res, orderMatch[1]);
        return;
      }

      throw new HttpError(404, 'Rota não encontrada.');
    } catch (error) {
      if (res.headersSent) {
        res.end();
        return;
      }
      if (error instanceof HttpError) {
        sendJson(res, error.status, { erro: error.message });
        return;
      }
      console.error('Erro inesperado:', error);
      sendJson(res, 500, { erro: 'Erro interno do servidor.' });
    }
  };
}
