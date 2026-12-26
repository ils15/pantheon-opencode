'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

function hashPassword(senha) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(senha, salt, 64);
  return `scrypt:${salt.toString('hex')}:${hash.toString('hex')}`;
}

function verifyPassword(senha, stored) {
  if (typeof stored !== 'string') return false;
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const salt = Buffer.from(parts[1], 'hex');
  const expected = Buffer.from(parts[2], 'hex');
  if (expected.length === 0) return false;
  const actual = crypto.scryptSync(senha, salt, expected.length);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function openDatabase(dbFile) {
  if (dbFile !== ':memory:') {
    const absolute = path.resolve(dbFile);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
  }
  const db = new DatabaseSync(dbFile);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nome TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      papel TEXT NOT NULL CHECK (papel IN ('cliente', 'equipe')),
      senha_hash TEXT NOT NULL,
      criado_em TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      usuario_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      criado_em TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY,
      nome TEXT NOT NULL,
      categoria TEXT NOT NULL,
      preco_centavos INTEGER NOT NULL,
      estoque INTEGER NOT NULL,
      ativo INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cliente_id INTEGER NOT NULL REFERENCES users(id),
      situacao TEXT NOT NULL,
      total_centavos INTEGER NOT NULL,
      observacao TEXT,
      chave TEXT,
      criado_em TEXT NOT NULL,
      atualizado_em TEXT NOT NULL,
      UNIQUE (cliente_id, chave)
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pedido_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      produto_id INTEGER NOT NULL,
      nome TEXT NOT NULL,
      quantidade INTEGER NOT NULL,
      preco_centavos INTEGER NOT NULL
    );
  `);

  seedProducts(db);
  return db;
}

function seedProducts(db) {
  const total = db.prepare('SELECT COUNT(*) AS total FROM products').get().total;
  if (Number(total) > 0) return;

  const produtosPath = path.join(__dirname, '..', 'produtos.json');
  const produtos = JSON.parse(fs.readFileSync(produtosPath, 'utf8'));
  const insert = db.prepare(
    'INSERT INTO products (id, nome, categoria, preco_centavos, estoque, ativo) VALUES (?, ?, ?, ?, ?, ?)'
  );

  db.exec('BEGIN IMMEDIATE');
  try {
    for (const p of produtos) {
      insert.run(
        p.id,
        p.nome,
        p.categoria,
        p.precoCentavos,
        p.estoque,
        p.ativo === false ? 0 : 1
      );
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function ensureAdmin(db, email, senha) {
  if (typeof email !== 'string' || !email.trim()) return;
  if (typeof senha !== 'string' || !senha) return;

  const normalized = email.trim().toLowerCase();
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(normalized);
  if (existing) return;

  db.prepare(
    'INSERT INTO users (nome, email, papel, senha_hash, criado_em) VALUES (?, ?, ?, ?, ?)'
  ).run('Equipe', normalized, 'equipe', hashPassword(senha), new Date().toISOString());
}

function createSession(db, usuarioId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token, usuario_id, criado_em) VALUES (?, ?, ?)').run(
    token,
    usuarioId,
    new Date().toISOString()
  );
  return token;
}

function getUserByToken(db, token) {
  if (typeof token !== 'string' || !token) return null;
  const row = db
    .prepare(
      `SELECT u.id, u.nome, u.email, u.papel
       FROM sessions s
       JOIN users u ON u.id = s.usuario_id
       WHERE s.token = ?`
    )
    .get(token);
  return row || null;
}

function getOrder(db, id) {
  const row = db
    .prepare(
      `SELECT o.id, o.situacao, o.total_centavos, o.observacao, o.criado_em,
              u.id AS cliente_id, u.nome AS cliente_nome
       FROM orders o
       JOIN users u ON u.id = o.cliente_id
       WHERE o.id = ?`
    )
    .get(id);
  if (!row) return null;

  const itens = db
    .prepare(
      `SELECT produto_id, nome, quantidade, preco_centavos
       FROM order_items
       WHERE pedido_id = ?
       ORDER BY id ASC`
    )
    .all(id)
    .map((item) => ({
      produtoId: Number(item.produto_id),
      nome: item.nome,
      quantidade: Number(item.quantidade),
      precoCentavos: Number(item.preco_centavos),
    }));

  return {
    id: Number(row.id),
    situacao: row.situacao,
    totalCentavos: Number(row.total_centavos),
    observacao: row.observacao,
    criadoEm: row.criado_em,
    cliente: { id: Number(row.cliente_id), nome: row.cliente_nome },
    itens,
  };
}

module.exports = {
  openDatabase,
  ensureAdmin,
  hashPassword,
  verifyPassword,
  createSession,
  getUserByToken,
  getOrder,
};
