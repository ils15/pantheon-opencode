import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

export function abrirBanco(dbFile) {
  if (dbFile !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(dbFile)), { recursive: true });
  }
  const db = new DatabaseSync(dbFile);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');
  if (dbFile !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA synchronous = NORMAL');
  }
  criarEsquema(db);
  semearProdutos(db);
  return db;
}

function criarEsquema(db) {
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
      criado_em TEXT NOT NULL,
      atualizado_em TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_pedidos_chave
      ON pedidos(cliente_id, chave) WHERE chave IS NOT NULL;

    CREATE INDEX IF NOT EXISTS idx_pedidos_cliente
      ON pedidos(cliente_id, id DESC);

    CREATE TABLE IF NOT EXISTS pedido_itens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pedido_id INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
      produto_id INTEGER NOT NULL,
      nome TEXT NOT NULL,
      quantidade INTEGER NOT NULL,
      preco_centavos INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_pedido_itens_pedido
      ON pedido_itens(pedido_id);
  `);
}

function semearProdutos(db) {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM produtos').get();
  if (Number(n) > 0) return;

  const arquivo = path.join(ROOT, 'produtos.json');
  const produtos = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  const inserir = db.prepare(`
    INSERT OR IGNORE INTO produtos (id, nome, categoria, preco_centavos, estoque, ativo)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  db.exec('BEGIN IMMEDIATE');
  try {
    for (const p of produtos) {
      inserir.run(
        p.id,
        p.nome,
        p.categoria,
        p.precoCentavos,
        p.estoque,
        p.ativo === false ? 0 : 1,
      );
    }
    db.exec('COMMIT');
  } catch (erro) {
    db.exec('ROLLBACK');
    throw erro;
  }
}

export function emTransacao(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const resultado = fn();
    db.exec('COMMIT');
    return resultado;
  } catch (erro) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // transação já encerrada
    }
    throw erro;
  }
}

export function normalizarEmail(email) {
  return String(email).trim().toLowerCase();
}

export function hashSenha(senha) {
  const sal = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(senha, sal, 64).toString('hex');
  return `scrypt:${sal}:${hash}`;
}

export function conferirSenha(senha, armazenado) {
  try {
    const [algoritmo, sal, hashHex] = String(armazenado).split(':');
    if (algoritmo !== 'scrypt' || !sal || !hashHex) return false;
    const esperado = Buffer.from(hashHex, 'hex');
    const obtido = crypto.scryptSync(senha, sal, esperado.length);
    return esperado.length === obtido.length && crypto.timingSafeEqual(esperado, obtido);
  } catch {
    return false;
  }
}

export function usuarioPublico(linha) {
  return {
    id: Number(linha.id),
    nome: linha.nome,
    email: linha.email,
    papel: linha.papel,
  };
}

export function criarSessao(db, usuarioId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessoes (token, usuario_id, criado_em) VALUES (?, ?, ?)')
    .run(token, usuarioId, new Date().toISOString());
  return token;
}

export function garantirAdmin(db, email, senha) {
  if (!email || !senha) return;
  const emailNormalizado = normalizarEmail(email);
  const existente = db.prepare('SELECT id FROM usuarios WHERE email = ?').get(emailNormalizado);
  if (existente) return;
  db.prepare(`
    INSERT INTO usuarios (nome, email, senha_hash, papel, criado_em)
    VALUES (?, ?, ?, 'equipe', ?)
  `).run('Equipe', emailNormalizado, hashSenha(String(senha)), new Date().toISOString());
}

export function pedidoParaResposta(db, pedidoId) {
  const pedido = db.prepare(`
    SELECT p.id, p.situacao, p.total_centavos, p.observacao, p.criado_em,
           u.id AS cliente_id, u.nome AS cliente_nome
    FROM pedidos p
    JOIN usuarios u ON u.id = p.cliente_id
    WHERE p.id = ?
  `).get(pedidoId);
  if (!pedido) return null;

  const itens = db.prepare(`
    SELECT produto_id, nome, quantidade, preco_centavos
    FROM pedido_itens
    WHERE pedido_id = ?
    ORDER BY id ASC
  `).all(pedidoId);

  return {
    id: Number(pedido.id),
    situacao: pedido.situacao,
    totalCentavos: Number(pedido.total_centavos),
    observacao: pedido.observacao ?? null,
    criadoEm: pedido.criado_em,
    cliente: {
      id: Number(pedido.cliente_id),
      nome: pedido.cliente_nome,
    },
    itens: itens.map((item) => ({
      produtoId: Number(item.produto_id),
      nome: item.nome,
      quantidade: Number(item.quantidade),
      precoCentavos: Number(item.preco_centavos),
    })),
  };
}
