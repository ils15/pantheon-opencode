import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPassword, verifyPassword } from './passwords.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.join(__dirname, '..');

export function normalizeEmail(email) {
  return String(email).trim().toLowerCase();
}

export function openDatabase({ dbFile, adminEmail, adminSenha }) {
  const isMemory = dbFile === ':memory:';
  if (!isMemory) {
    fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  }

  const db = new DatabaseSync(dbFile);
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA foreign_keys = ON;');
  if (!isMemory) {
    db.exec('PRAGMA journal_mode = WAL;');
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS usuarios (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nome TEXT NOT NULL,
      email TEXT NOT NULL,
      email_normalizado TEXT NOT NULL UNIQUE,
      senha_hash TEXT NOT NULL,
      papel TEXT NOT NULL DEFAULT 'cliente' CHECK (papel IN ('cliente', 'equipe')),
      criado_em TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessoes (
      token TEXT PRIMARY KEY,
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      criado_em TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sessoes_usuario_id ON sessoes(usuario_id);

    CREATE TABLE IF NOT EXISTS produtos (
      id INTEGER PRIMARY KEY,
      nome TEXT NOT NULL,
      categoria TEXT NOT NULL,
      preco_centavos INTEGER NOT NULL CHECK (preco_centavos >= 0),
      estoque INTEGER NOT NULL CHECK (estoque >= 0),
      ativo INTEGER NOT NULL DEFAULT 1 CHECK (ativo IN (0, 1))
    );

    CREATE TABLE IF NOT EXISTS pedidos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cliente_id INTEGER NOT NULL REFERENCES usuarios(id),
      situacao TEXT NOT NULL DEFAULT 'recebido'
        CHECK (situacao IN ('recebido', 'preparando', 'pronto', 'entregue', 'cancelado')),
      total_centavos INTEGER NOT NULL CHECK (total_centavos >= 0),
      observacao TEXT,
      chave TEXT,
      criado_em TEXT NOT NULL,
      UNIQUE (cliente_id, chave)
    );
    CREATE INDEX IF NOT EXISTS idx_pedidos_cliente_id ON pedidos(cliente_id);

    CREATE TABLE IF NOT EXISTS pedido_itens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pedido_id INTEGER NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
      produto_id INTEGER NOT NULL REFERENCES produtos(id),
      nome TEXT NOT NULL,
      quantidade INTEGER NOT NULL CHECK (quantidade > 0),
      preco_centavos INTEGER NOT NULL CHECK (preco_centavos >= 0)
    );
    CREATE INDEX IF NOT EXISTS idx_pedido_itens_pedido_id ON pedido_itens(pedido_id);
  `);

  seedProductsIfEmpty(db);
  ensureAdminUser(db, adminEmail, adminSenha);

  return db;
}

function seedProductsIfEmpty(db) {
  const row = db.prepare('SELECT COUNT(*) AS total FROM produtos').get();
  if (Number(row.total) > 0) return;

  const productsPath = path.join(ROOT_DIR, 'produtos.json');
  const products = JSON.parse(fs.readFileSync(productsPath, 'utf8'));
  if (!Array.isArray(products) || products.length === 0) return;

  const insert = db.prepare(`
    INSERT INTO produtos (id, nome, categoria, preco_centavos, estoque, ativo)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  db.exec('BEGIN IMMEDIATE');
  try {
    for (const product of products) {
      insert.run(
        product.id,
        product.nome,
        product.categoria,
        product.precoCentavos,
        product.estoque,
        product.ativo ? 1 : 0,
      );
    }
    db.exec('COMMIT');
  } catch (error) {
    safeRollback(db);
    throw error;
  }
}

function ensureAdminUser(db, adminEmail, adminSenha) {
  if (typeof adminEmail !== 'string' || typeof adminSenha !== 'string') return;
  const email = adminEmail.trim();
  if (!email || !adminSenha) return;
  const normalized = normalizeEmail(email);

  const existing = db
    .prepare('SELECT id, papel, senha_hash FROM usuarios WHERE email_normalizado = ?')
    .get(normalized);

  if (existing) {
    const credencialConfere = verifyPassword(adminSenha, existing.senha_hash);
    if (existing.papel !== 'equipe' || !credencialConfere) {
      // Garante que só quem sabe ADMIN_SENHA tenha papel de equipe, e invalida
      // sessões antigas que poderiam ter sido abertas quando a conta era cliente.
      const novoHash = hashPassword(adminSenha);
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare("UPDATE usuarios SET papel = 'equipe', senha_hash = ? WHERE id = ?")
          .run(novoHash, existing.id);
        db.prepare('DELETE FROM sessoes WHERE usuario_id = ?').run(existing.id);
        db.exec('COMMIT');
      } catch (error) {
        safeRollback(db);
        throw error;
      }
    }
    return;
  }

  db.prepare(`
    INSERT INTO usuarios (nome, email, email_normalizado, senha_hash, papel, criado_em)
    VALUES (?, ?, ?, ?, 'equipe', ?)
  `).run('Equipe', email, normalized, hashPassword(adminSenha), new Date().toISOString());
}

export function safeRollback(db) {
  try {
    db.exec('ROLLBACK');
  } catch {
    // Nenhuma transação ativa.
  }
}
