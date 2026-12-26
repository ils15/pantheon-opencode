import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PORT = Number(process.env.PORT) || 3000;
const DB_FILE = process.env.DB_FILE || path.join(__dirname, 'padaria.db');
const ADMIN_EMAIL = process.env.ADMIN_EMAIL;
const ADMIN_SENHA = process.env.ADMIN_SENHA;

if (DB_FILE !== ':memory:') {
  const dir = path.dirname(path.resolve(DB_FILE));
  fs.mkdirSync(dir, { recursive: true });
}

const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 5000;');
if (DB_FILE !== ':memory:') {
  db.exec('PRAGMA journal_mode = WAL;');
}

db.exec(`
  CREATE TABLE IF NOT EXISTS usuarios (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nome TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    senha_hash TEXT NOT NULL,
    papel TEXT NOT NULL CHECK (papel IN ('cliente', 'equipe')),
    criado_em TEXT NOT NULL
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
    chave TEXT,
    criado_em TEXT NOT NULL
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_pedidos_chave
    ON pedidos(cliente_id, chave) WHERE chave IS NOT NULL;

  CREATE TABLE IF NOT EXISTS pedido_itens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pedido_id INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
    produto_id INTEGER NOT NULL REFERENCES produtos(id),
    nome TEXT NOT NULL,
    quantidade INTEGER NOT NULL,
    preco_centavos INTEGER NOT NULL
  );
`);

function hashSenha(senha) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(senha, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verificarSenha(senha, armazenado) {
  const [salt, hash] = String(armazenado).split(':');
  if (!salt || !hash) return false;
  const calculado = crypto.scryptSync(senha, salt, 64);
  const esperado = Buffer.from(hash, 'hex');
  if (calculado.length !== esperado.length) return false;
  return crypto.timingSafeEqual(calculado, esperado);
}

// Seed de produtos apenas quando a tabela está vazia.
const qtdProdutos = db.prepare('SELECT COUNT(*) AS n FROM produtos').get().n;
if (qtdProdutos === 0) {
  const produtos = JSON.parse(fs.readFileSync(path.join(__dirname, 'produtos.json'), 'utf8'));
  const inserir = db.prepare(
    'INSERT INTO produtos (id, nome, categoria, preco_centavos, estoque, ativo) VALUES (?, ?, ?, ?, ?, ?)'
  );
  db.exec('BEGIN');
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
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// Conta da equipe, criada na subida se ainda não existir.
if (ADMIN_EMAIL && ADMIN_SENHA) {
  const emailAdmin = String(ADMIN_EMAIL).trim().toLowerCase();
  const existente = db.prepare('SELECT id, papel FROM usuarios WHERE email = ?').get(emailAdmin);
  if (!existente) {
    db.prepare(
      'INSERT INTO usuarios (nome, email, senha_hash, papel, criado_em) VALUES (?, ?, ?, ?, ?)'
    ).run('Equipe', emailAdmin, hashSenha(String(ADMIN_SENHA)), 'equipe', new Date().toISOString());
  } else if (existente.papel !== 'equipe') {
    db.prepare("UPDATE usuarios SET papel = 'equipe' WHERE id = ?").run(existente.id);
  }
}

function usuarioPublico(row) {
  return { id: row.id, nome: row.nome, email: row.email, papel: row.papel };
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

function autenticar(req) {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const m = header.match(/^Bearer\s+(.+)$/i);
  if (!m) return null;
  const token = m[1].trim();
  if (!token) return null;
  return (
    db
      .prepare(
        `SELECT u.id, u.nome, u.email, u.papel
         FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id
         WHERE s.token = ?`
      )
      .get(token) || null
  );
}

function pedidoCompleto(id) {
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
       FROM pedido_itens WHERE pedido_id = ? ORDER BY id`
    )
    .all(id)
    .map((i) => ({
      produtoId: i.produto_id,
      nome: i.nome,
      quantidade: i.quantidade,
      precoCentavos: i.preco_centavos,
    }));
  return {
    id: p.id,
    situacao: p.situacao,
    totalCentavos: p.total_centavos,
    observacao: p.observacao,
    criadoEm: p.criado_em,
    cliente: { id: p.cliente_id, nome: p.cliente_nome },
    itens,
  };
}

function enviar(res, status, corpo) {
  const data = JSON.stringify(corpo);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
  });
  res.end(data);
}

function erro(res, status, mensagem) {
  enviar(res, status, { erro: mensagem });
}

function lerJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let tamanho = 0;
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      tamanho += Buffer.byteLength(chunk);
      if (tamanho > 1024 * 1024) {
        reject(new Error('PAYLOAD_GRANDE'));
        req.destroy();
        return;
      }
      raw += chunk;
    });
    req.on('end', () => {
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        const obj = JSON.parse(raw);
        if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
          reject(new Error('JSON_INVALIDO'));
          return;
        }
        resolve(obj);
      } catch {
        reject(new Error('JSON_INVALIDO'));
      }
    });
    req.on('error', reject);
  });
}

function emailValido(email) {
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

function senhaValida(senha) {
  if (typeof senha !== 'string') return false;
  const alfanumericos = senha.replace(/[^A-Za-z0-9]/g, '').length;
  return alfanumericos >= 8;
}

function parseId(valor) {
  if (!/^\d+$/.test(valor)) return null;
  const n = Number(valor);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

const TRANSICOES = {
  recebido: new Set(['preparando', 'cancelado']),
  preparando: new Set(['pronto', 'cancelado']),
  pronto: new Set(['entregue']),
  entregue: new Set(),
  cancelado: new Set(),
};
const SITUACOES = new Set(['recebido', 'preparando', 'pronto', 'entregue', 'cancelado']);

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const caminho = url.pathname;
  const metodo = req.method;

  if (metodo === 'GET' && caminho === '/api/produtos') {
    const rows = db
      .prepare(
        `SELECT id, nome, categoria, preco_centavos, estoque
         FROM produtos WHERE ativo = 1 ORDER BY id`
      )
      .all();
    enviar(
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
    return;
  }

  if (metodo === 'POST' && caminho === '/api/cadastro') {
    const body = await lerJson(req);
    const nome = typeof body.nome === 'string' ? body.nome.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const senha = body.senha;
    if (!nome) return erro(res, 400, 'Informe o nome.');
    if (!emailValido(email)) return erro(res, 400, 'Informe um e-mail válido.');
    if (!senhaValida(senha)) {
      return erro(res, 400, 'A senha precisa ter pelo menos 8 letras ou números.');
    }
    const existente = db.prepare('SELECT id FROM usuarios WHERE email = ?').get(email);
    if (existente) return erro(res, 409, 'Este e-mail já está cadastrado.');
    try {
      const info = db
        .prepare(
          'INSERT INTO usuarios (nome, email, senha_hash, papel, criado_em) VALUES (?, ?, ?, ?, ?)'
        )
        .run(nome, email, hashSenha(senha), 'cliente', new Date().toISOString());
      const usuario = { id: Number(info.lastInsertRowid), nome, email, papel: 'cliente' };
      const token = criarSessao(usuario.id);
      return enviar(res, 201, { token, usuario });
    } catch (e) {
      if (String(e.message).includes('UNIQUE')) {
        return erro(res, 409, 'Este e-mail já está cadastrado.');
      }
      throw e;
    }
  }

  if (metodo === 'POST' && caminho === '/api/login') {
    const body = await lerJson(req);
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const senha = body.senha;
    if (!email || typeof senha !== 'string') {
      return erro(res, 400, 'Informe e-mail e senha.');
    }
    const row = db.prepare('SELECT * FROM usuarios WHERE email = ?').get(email);
    if (!row || !verificarSenha(senha, row.senha_hash)) {
      return erro(res, 401, 'E-mail ou senha incorretos.');
    }
    const token = criarSessao(row.id);
    return enviar(res, 200, { token, usuario: usuarioPublico(row) });
  }

  if (caminho === '/api/pedidos' || caminho.startsWith('/api/pedidos/')) {
    const usuario = autenticar(req);
    if (!usuario) return erro(res, 401, 'Faça login para continuar.');

    if (metodo === 'POST' && caminho === '/api/pedidos') {
      const body = await lerJson(req);

      let chave = body.chave;
      if (chave !== undefined && chave !== null && typeof chave !== 'string') {
        return erro(res, 400, 'Chave inválida.');
      }
      if (typeof chave === 'string' && chave.length === 0) chave = null;
      if (chave === undefined) chave = null;

      let observacao = body.observacao;
      if (observacao === undefined || observacao === null) {
        observacao = null;
      } else if (typeof observacao !== 'string') {
        return erro(res, 400, 'Observação inválida.');
      }

      db.exec('BEGIN IMMEDIATE');
      try {
        if (chave !== null) {
          const existente = db
            .prepare('SELECT id FROM pedidos WHERE cliente_id = ? AND chave = ?')
            .get(usuario.id, chave);
          if (existente) {
            const pedido = pedidoCompleto(existente.id);
            db.exec('COMMIT');
            return enviar(res, 200, pedido);
          }
        }

        const itens = body.itens;
        if (!Array.isArray(itens) || itens.length === 0) {
          db.exec('ROLLBACK');
          return erro(res, 400, 'O pedido precisa ter pelo menos um item.');
        }

        // Agrupa itens repetidos do mesmo produto.
        const quantidades = new Map();
        for (const item of itens) {
          if (!item || typeof item !== 'object' || Array.isArray(item)) {
            db.exec('ROLLBACK');
            return erro(res, 400, 'Item inválido.');
          }
          const { produtoId, quantidade } = item;
          if (typeof produtoId !== 'number' || !Number.isInteger(produtoId)) {
            db.exec('ROLLBACK');
            return erro(res, 400, 'Produto inválido.');
          }
          if (typeof quantidade !== 'number' || !Number.isInteger(quantidade) || quantidade < 1) {
            db.exec('ROLLBACK');
            return erro(res, 400, 'Quantidade inválida.');
          }
          quantidades.set(produtoId, (quantidades.get(produtoId) || 0) + quantidade);
        }

        const itensPedido = [];
        let total = 0;
        const produtos = [];
        for (const [produtoId, quantidade] of quantidades) {
          const prod = db
            .prepare('SELECT id, nome, preco_centavos, estoque, ativo FROM produtos WHERE id = ?')
            .get(produtoId);
          if (!prod || !prod.ativo) {
            db.exec('ROLLBACK');
            return erro(res, 400, 'Produto não encontrado.');
          }
          if (prod.estoque < quantidade) {
            db.exec('ROLLBACK');
            return erro(res, 409, `Estoque insuficiente para ${prod.nome}.`);
          }
          total += prod.preco_centavos * quantidade;
          itensPedido.push({
            produtoId,
            nome: prod.nome,
            quantidade,
            precoCentavos: prod.preco_centavos,
          });
          produtos.push({ id: produtoId, quantidade });
        }

        const criadoEm = new Date().toISOString();
        const info = db
          .prepare(
            `INSERT INTO pedidos (cliente_id, situacao, total_centavos, observacao, chave, criado_em)
             VALUES (?, 'recebido', ?, ?, ?, ?)`
          )
          .run(usuario.id, total, observacao, chave, criadoEm);
        const pedidoId = Number(info.lastInsertRowid);

        const inserirItem = db.prepare(
          `INSERT INTO pedido_itens (pedido_id, produto_id, nome, quantidade, preco_centavos)
           VALUES (?, ?, ?, ?, ?)`
        );
        const baixarEstoque = db.prepare(
          'UPDATE produtos SET estoque = estoque - ? WHERE id = ? AND estoque >= ?'
        );
        for (const item of itensPedido) {
          inserirItem.run(
            pedidoId,
            item.produtoId,
            item.nome,
            item.quantidade,
            item.precoCentavos
          );
        }
        for (const p of produtos) {
          const r = baixarEstoque.run(p.quantidade, p.id, p.quantidade);
          if (Number(r.changes) !== 1) {
            db.exec('ROLLBACK');
            return erro(res, 409, 'Estoque insuficiente.');
          }
        }

        const pedido = pedidoCompleto(pedidoId);
        db.exec('COMMIT');
        return enviar(res, 201, pedido);
      } catch (e) {
        try {
          db.exec('ROLLBACK');
        } catch {}
        throw e;
      }
    }

    if (metodo === 'GET' && caminho === '/api/pedidos') {
      const rows =
        usuario.papel === 'equipe'
          ? db.prepare('SELECT id FROM pedidos ORDER BY criado_em DESC, id DESC').all()
          : db
              .prepare(
                'SELECT id FROM pedidos WHERE cliente_id = ? ORDER BY criado_em DESC, id DESC'
              )
              .all(usuario.id);
      return enviar(
        res,
        200,
        rows.map((r) => pedidoCompleto(r.id))
      );
    }

    const match = caminho.match(/^\/api\/pedidos\/([^/]+)$/);
    if (match) {
      const id = parseId(match[1]);
      if (id === null) return erro(res, 404, 'Pedido não encontrado.');
      const row = db.prepare('SELECT cliente_id FROM pedidos WHERE id = ?').get(id);

      if (metodo === 'GET') {
        if (!row) return erro(res, 404, 'Pedido não encontrado.');
        if (usuario.papel !== 'equipe' && row.cliente_id !== usuario.id) {
          return erro(res, 404, 'Pedido não encontrado.');
        }
        return enviar(res, 200, pedidoCompleto(id));
      }

      if (metodo === 'PATCH') {
        if (usuario.papel !== 'equipe') {
          return erro(res, 403, 'Apenas a equipe pode alterar pedidos.');
        }
        const body = await lerJson(req);
        const nova = body.situacao;
        if (typeof nova !== 'string' || !SITUACOES.has(nova)) {
          return erro(res, 400, 'Situação inválida.');
        }
        if (!row) return erro(res, 404, 'Pedido não encontrado.');

        db.exec('BEGIN IMMEDIATE');
        try {
          const atual = db.prepare('SELECT situacao FROM pedidos WHERE id = ?').get(id);
          if (!TRANSICOES[atual.situacao].has(nova)) {
            db.exec('ROLLBACK');
            return erro(res, 409, 'Mudança de situação não permitida.');
          }
          db.prepare('UPDATE pedidos SET situacao = ? WHERE id = ?').run(nova, id);
          if (nova === 'cancelado') {
            const itens = db
              .prepare('SELECT produto_id, quantidade FROM pedido_itens WHERE pedido_id = ?')
              .all(id);
            const devolver = db.prepare('UPDATE produtos SET estoque = estoque + ? WHERE id = ?');
            for (const item of itens) {
              devolver.run(item.quantidade, item.produto_id);
            }
          }
          const pedido = pedidoCompleto(id);
          db.exec('COMMIT');
          return enviar(res, 200, pedido);
        } catch (e) {
          try {
            db.exec('ROLLBACK');
          } catch {}
          throw e;
        }
      }
    }
  }

  erro(res, 404, 'Rota não encontrada.');
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    if (e && e.message === 'JSON_INVALIDO') {
      if (!res.headersSent) erro(res, 400, 'JSON inválido.');
      return;
    }
    if (e && e.message === 'PAYLOAD_GRANDE') {
      if (!res.headersSent) erro(res, 413, 'Corpo muito grande.');
      return;
    }
    console.error(e);
    if (!res.headersSent) erro(res, 500, 'Erro interno do servidor.');
  });
});

server.listen(PORT, () => {
  console.log(`API da Forno Marejá ouvindo na porta ${PORT}`);
});

process.on('SIGINT', () => server.close(() => process.exit(0)));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
