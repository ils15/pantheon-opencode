import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PORT = Number(process.env.PORT || 3000);
const DB_FILE = path.resolve(process.env.DB_FILE || path.join(__dirname, 'data', 'forno.sqlite'));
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

fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA busy_timeout = 5000');
db.exec('PRAGMA foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS usuarios (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nome TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    senha_hash TEXT NOT NULL,
    papel TEXT NOT NULL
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
    criado_em TEXT NOT NULL,
    chave TEXT
  );

  CREATE UNIQUE INDEX IF NOT EXISTS pedidos_cliente_chave
    ON pedidos(cliente_id, chave) WHERE chave IS NOT NULL;

  CREATE TABLE IF NOT EXISTS pedido_itens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pedido_id INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
    produto_id INTEGER NOT NULL,
    nome TEXT NOT NULL,
    quantidade INTEGER NOT NULL,
    preco_centavos INTEGER NOT NULL
  );
`);

// Produtos iniciais
const produtoCount = db.prepare('SELECT COUNT(*) AS n FROM produtos').get().n;
if (Number(produtoCount) === 0) {
  const seedPath = path.join(__dirname, 'produtos.json');
  const produtos = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
  const insert = db.prepare(
    'INSERT INTO produtos (id, nome, categoria, preco_centavos, estoque, ativo) VALUES (?, ?, ?, ?, ?, ?)'
  );
  db.exec('BEGIN');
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

function hashSenha(senha) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(senha, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function conferirSenha(senha, armazenada) {
  const partes = String(armazenada).split('$');
  if (partes.length !== 3 || partes[0] !== 'scrypt') return false;
  const [, salt, hashHex] = partes;
  const esperado = Buffer.from(hashHex, 'hex');
  const atual = crypto.scryptSync(senha, salt, esperado.length);
  return esperado.length === atual.length && crypto.timingSafeEqual(esperado, atual);
}

function criarToken(usuarioId) {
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

// Conta da equipe
if (ADMIN_EMAIL && ADMIN_SENHA) {
  const email = String(ADMIN_EMAIL).trim().toLowerCase();
  const existente = db.prepare('SELECT id FROM usuarios WHERE email = ?').get(email);
  if (!existente) {
    db.prepare(
      'INSERT INTO usuarios (nome, email, senha_hash, papel) VALUES (?, ?, ?, ?)'
    ).run('Equipe', email, hashSenha(String(ADMIN_SENHA)), 'equipe');
  }
}

function sendJson(res, status, body) {
  const texto = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(texto),
  });
  res.end(texto);
}

function erro(res, status, mensagem) {
  sendJson(res, status, { erro: mensagem });
}

function lerJson(req) {
  return new Promise((resolve, reject) => {
    let dados = '';
    req.setEncoding('utf8');
    req.on('data', (parte) => {
      dados += parte;
      if (dados.length > 1_000_000) {
        reject(new Error('corpo grande demais'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!dados.trim()) return resolve({});
      try {
        const valor = JSON.parse(dados);
        if (valor === null || typeof valor !== 'object' || Array.isArray(valor)) {
          return reject(new Error('corpo inválido'));
        }
        resolve(valor);
      } catch {
        reject(new Error('corpo inválido'));
      }
    });
    req.on('error', reject);
  });
}

function autenticar(req) {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  const partes = header.trim().split(/\s+/);
  if (partes.length !== 2 || partes[0].toLowerCase() !== 'bearer') return null;
  const token = partes[1];
  const row = db
    .prepare(
      `SELECT u.id, u.nome, u.email, u.papel
       FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id
       WHERE s.token = ?`
    )
    .get(token);
  return row || null;
}

function pedidoParaJson(pedidoId) {
  const p = db.prepare('SELECT * FROM pedidos WHERE id = ?').get(pedidoId);
  if (!p) return null;
  const cliente = db.prepare('SELECT id, nome FROM usuarios WHERE id = ?').get(p.cliente_id);
  const itens = db
    .prepare(
      'SELECT produto_id, nome, quantidade, preco_centavos FROM pedido_itens WHERE pedido_id = ? ORDER BY id'
    )
    .all(pedidoId)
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
    cliente: { id: cliente.id, nome: cliente.nome },
    itens,
  };
}

function emailValido(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function senhaValida(senha) {
  return typeof senha === 'string' && /^[A-Za-z0-9]{8,}$/.test(senha);
}

function emTransacao(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const resultado = fn();
    db.exec('COMMIT');
    return resultado;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {}
    throw err;
  }
}

async function tratar(req, res) {
  const url = new URL(req.url, 'http://localhost');
  let pathname = url.pathname;
  if (pathname.length > 1 && pathname.endsWith('/')) {
    pathname = pathname.slice(0, -1);
  }
  const metodo = req.method;

  if (metodo === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,PATCH,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    });
    return res.end();
  }

  // Cadastro
  if (metodo === 'POST' && pathname === '/api/cadastro') {
    const body = await lerJson(req);
    const { nome, email, senha } = body;

    if (
      typeof nome !== 'string' ||
      !nome.trim() ||
      typeof email !== 'string' ||
      !email.trim() ||
      typeof senha !== 'string' ||
      !senha
    ) {
      return erro(res, 400, 'Preencha nome, e-mail e senha.');
    }
    const emailNorm = email.trim().toLowerCase();
    if (!emailValido(emailNorm)) {
      return erro(res, 400, 'E-mail inválido.');
    }
    if (!senhaValida(senha)) {
      return erro(res, 400, 'A senha precisa ter pelo menos 8 letras ou números.');
    }
    const existente = db.prepare('SELECT id FROM usuarios WHERE email = ?').get(emailNorm);
    if (existente) {
      return erro(res, 409, 'Este e-mail já está cadastrado.');
    }
    let usuarioId;
    try {
      const r = db
        .prepare(
          'INSERT INTO usuarios (nome, email, senha_hash, papel) VALUES (?, ?, ?, ?)'
        )
        .run(nome.trim(), emailNorm, hashSenha(senha), 'cliente');
      usuarioId = Number(r.lastInsertRowid);
    } catch (err) {
      if (String(err.message || '').includes('UNIQUE')) {
        return erro(res, 409, 'Este e-mail já está cadastrado.');
      }
      throw err;
    }
    const usuario = db.prepare('SELECT id, nome, email, papel FROM usuarios WHERE id = ?').get(usuarioId);
    const token = criarToken(usuarioId);
    return sendJson(res, 201, { token, usuario: usuarioPublico(usuario) });
  }

  // Login
  if (metodo === 'POST' && pathname === '/api/login') {
    const body = await lerJson(req);
    const { email, senha } = body;
    if (typeof email !== 'string' || !email.trim() || typeof senha !== 'string' || !senha) {
      return erro(res, 400, 'Informe e-mail e senha.');
    }
    const emailNorm = email.trim().toLowerCase();
    const usuario = db.prepare('SELECT * FROM usuarios WHERE email = ?').get(emailNorm);
    if (!usuario || !conferirSenha(senha, usuario.senha_hash)) {
      return erro(res, 401, 'E-mail ou senha incorretos.');
    }
    const token = criarToken(usuario.id);
    return sendJson(res, 200, { token, usuario: usuarioPublico(usuario) });
  }

  // Produtos (público)
  if (metodo === 'GET' && pathname === '/api/produtos') {
    const produtos = db
      .prepare(
        'SELECT id, nome, categoria, preco_centavos, estoque FROM produtos WHERE ativo = 1 ORDER BY id'
      )
      .all()
      .map((p) => ({
        id: p.id,
        nome: p.nome,
        categoria: p.categoria,
        precoCentavos: p.preco_centavos,
        estoque: p.estoque,
      }));
    return sendJson(res, 200, produtos);
  }

  // Pedidos
  if (pathname === '/api/pedidos' || pathname.startsWith('/api/pedidos/')) {
    const usuario = autenticar(req);
    if (!usuario) {
      return erro(res, 401, 'Faça login para continuar.');
    }

    if (metodo === 'POST' && pathname === '/api/pedidos') {
      const body = await lerJson(req);
      const { itens, observacao } = body;
      let chave = null;
      if (body.chave !== undefined && body.chave !== null && body.chave !== '') {
        if (typeof body.chave !== 'string') {
          return erro(res, 400, 'Chave inválida.');
        }
        chave = body.chave;
      }
      if (observacao !== undefined && observacao !== null && typeof observacao !== 'string') {
        return erro(res, 400, 'Observação inválida.');
      }

      // Idempotência: mesma chave do mesmo cliente devolve o pedido existente
      if (chave) {
        const existente = db
          .prepare('SELECT id FROM pedidos WHERE cliente_id = ? AND chave = ?')
          .get(usuario.id, chave);
        if (existente) {
          return sendJson(res, 200, pedidoParaJson(existente.id));
        }
      }

      if (!Array.isArray(itens) || itens.length === 0) {
        return erro(res, 400, 'O pedido precisa ter pelo menos um item.');
      }

      const agregados = new Map();
      for (const item of itens) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          return erro(res, 400, 'Item inválido.');
        }
        const produtoId = item.produtoId;
        const quantidade = item.quantidade;
        if (!Number.isInteger(produtoId)) {
          return erro(res, 400, 'Produto inválido.');
        }
        if (!Number.isInteger(quantidade) || quantidade < 1) {
          return erro(res, 400, 'Quantidade inválida.');
        }
        agregados.set(produtoId, (agregados.get(produtoId) || 0) + quantidade);
      }

      let resultado;
      try {
        resultado = emTransacao(() => {
          // Recheca a chave dentro da transação (corrida entre requisições)
          if (chave) {
            const existente = db
              .prepare('SELECT id FROM pedidos WHERE cliente_id = ? AND chave = ?')
              .get(usuario.id, chave);
            if (existente) {
              return { status: 200, pedidoId: existente.id };
            }
          }

          // Busca produtos e valida existência/ativo/estoque
          const produtos = new Map();
          for (const [produtoId, quantidadeTotal] of agregados) {
            const produto = db
              .prepare('SELECT * FROM produtos WHERE id = ?')
              .get(produtoId);
            if (!produto || !produto.ativo) {
              return { erro: { status: 400, mensagem: 'Produto não encontrado.' } };
            }
            if (produto.estoque < quantidadeTotal) {
              return {
                erro: {
                  status: 409,
                  mensagem: `Estoque insuficiente para ${produto.nome}.`,
                },
              };
            }
            produtos.set(produtoId, produto);
          }

          const itensPedido = [];
          let totalCentavos = 0;
          for (const item of itens) {
            const produto = produtos.get(item.produtoId);
            itensPedido.push({
              produtoId: produto.id,
              nome: produto.nome,
              quantidade: item.quantidade,
              precoCentavos: produto.preco_centavos,
            });
            totalCentavos += produto.preco_centavos * item.quantidade;
          }

          // Baixa de estoque condicional (nunca vende mais do que existe)
          for (const [produtoId, quantidadeTotal] of agregados) {
            const r = db
              .prepare(
                'UPDATE produtos SET estoque = estoque - ? WHERE id = ? AND estoque >= ?'
              )
              .run(quantidadeTotal, produtoId, quantidadeTotal);
            if (Number(r.changes) !== 1) {
              throw Object.assign(new Error('ESTOQUE'), { estoqueConflito: true });
            }
          }

          const criadoEm = new Date().toISOString();
          const r = db
            .prepare(
              `INSERT INTO pedidos (cliente_id, situacao, total_centavos, observacao, criado_em, chave)
               VALUES (?, 'recebido', ?, ?, ?, ?)`
            )
            .run(
              usuario.id,
              totalCentavos,
              observacao === undefined || observacao === null ? null : observacao,
              criadoEm,
              chave
            );
          const pedidoId = Number(r.lastInsertRowid);
          const insertItem = db.prepare(
            `INSERT INTO pedido_itens (pedido_id, produto_id, nome, quantidade, preco_centavos)
             VALUES (?, ?, ?, ?, ?)`
          );
          for (const i of itensPedido) {
            insertItem.run(
              pedidoId,
              i.produtoId,
              i.nome,
              i.quantidade,
              i.precoCentavos
            );
          }
          return { status: 201, pedidoId };
        });
      } catch (err) {
        if (err && err.estoqueConflito) {
          return erro(res, 409, 'Estoque insuficiente.');
        }
        if (err && String(err.message || '').includes('UNIQUE') && chave) {
          const existente = db
            .prepare('SELECT id FROM pedidos WHERE cliente_id = ? AND chave = ?')
            .get(usuario.id, chave);
          if (existente) {
            return sendJson(res, 200, pedidoParaJson(existente.id));
          }
        }
        throw err;
      }

      if (resultado.erro) {
        return erro(res, resultado.erro.status, resultado.erro.mensagem);
      }
      return sendJson(res, resultado.status, pedidoParaJson(resultado.pedidoId));
    }

    if (metodo === 'GET' && pathname === '/api/pedidos') {
      let linhas;
      if (usuario.papel === 'equipe') {
        linhas = db
          .prepare('SELECT id FROM pedidos ORDER BY criado_em DESC, id DESC')
          .all();
      } else {
        linhas = db
          .prepare(
            'SELECT id FROM pedidos WHERE cliente_id = ? ORDER BY criado_em DESC, id DESC'
          )
          .all(usuario.id);
      }
      const pedidos = linhas.map((l) => pedidoParaJson(l.id));
      return sendJson(res, 200, pedidos);
    }

    const match = pathname.match(/^\/api\/pedidos\/(\d+)$/);
    if (match) {
      const pedidoId = Number(match[1]);

      if (metodo === 'GET') {
        const p = db.prepare('SELECT id, cliente_id FROM pedidos WHERE id = ?').get(pedidoId);
        if (!p) return erro(res, 404, 'Pedido não encontrado.');
        if (usuario.papel !== 'equipe' && p.cliente_id !== usuario.id) {
          return erro(res, 404, 'Pedido não encontrado.');
        }
        return sendJson(res, 200, pedidoParaJson(pedidoId));
      }

      if (metodo === 'PATCH') {
        if (usuario.papel !== 'equipe') {
          return erro(res, 403, 'Apenas a equipe pode alterar a situação do pedido.');
        }
        const body = await lerJson(req);
        const { situacao } = body;
        if (typeof situacao !== 'string' || !SITUACOES.includes(situacao)) {
          return erro(res, 400, 'Situação inválida.');
        }

        let resultado;
        try {
          resultado = emTransacao(() => {
            const p = db.prepare('SELECT * FROM pedidos WHERE id = ?').get(pedidoId);
            if (!p) {
              return { erro: { status: 404, mensagem: 'Pedido não encontrado.' } };
            }
            const permitidas = TRANSICOES[p.situacao] || [];
            if (!permitidas.includes(situacao)) {
              return {
                erro: {
                  status: 409,
                  mensagem: 'Mudança de situação não permitida.',
                },
              };
            }
            db.prepare('UPDATE pedidos SET situacao = ? WHERE id = ?').run(
              situacao,
              pedidoId
            );
            if (situacao === 'cancelado') {
              const itens = db
                .prepare(
                  'SELECT produto_id, quantidade FROM pedido_itens WHERE pedido_id = ?'
                )
                .all(pedidoId);
              const devolver = db.prepare(
                'UPDATE produtos SET estoque = estoque + ? WHERE id = ?'
              );
              for (const i of itens) {
                devolver.run(i.quantidade, i.produto_id);
              }
            }
            return { ok: true };
          });
        } catch (err) {
          throw err;
        }
        if (resultado.erro) {
          return erro(res, resultado.erro.status, resultado.erro.mensagem);
        }
        return sendJson(res, 200, pedidoParaJson(pedidoId));
      }
    }
  }

  return erro(res, 404, 'Rota não encontrada.');
}

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  tratar(req, res).catch((err) => {
    if (res.headersSent) {
      res.end();
      return;
    }
    if (err && (err.message === 'corpo inválido' || err.message === 'corpo grande demais')) {
      return erro(res, 400, 'Dados inválidos.');
    }
    console.error(err);
    return erro(res, 500, 'Erro interno do servidor.');
  });
});

server.listen(PORT, () => {
  console.log(`API da Forno Marejá ouvindo na porta ${PORT}`);
});
