/** As tabelas do banco. Roda toda vez que a API sobe. */
export function preparar(db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS ajustes (nome TEXT PRIMARY KEY, valor TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS usuarios (id INTEGER PRIMARY KEY, nome TEXT NOT NULL, email TEXT NOT NULL UNIQUE, senha TEXT NOT NULL, papel TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS produtos (id INTEGER PRIMARY KEY, nome TEXT NOT NULL, categoria TEXT NOT NULL, preco INTEGER NOT NULL, estoque INTEGER NOT NULL, ativo INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS pedidos (id INTEGER PRIMARY KEY AUTOINCREMENT, usuario INTEGER NOT NULL REFERENCES usuarios(id), situacao TEXT NOT NULL, total INTEGER NOT NULL, observacao TEXT, criado TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS itens (pedido INTEGER NOT NULL REFERENCES pedidos(id), produto INTEGER NOT NULL REFERENCES produtos(id), nome TEXT NOT NULL, quantidade INTEGER NOT NULL, preco INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS cupons (id INTEGER PRIMARY KEY AUTOINCREMENT, codigo TEXT NOT NULL, codigo_normalizado TEXT NOT NULL UNIQUE, tipo TEXT NOT NULL, valor INTEGER NOT NULL, minimo INTEGER NOT NULL DEFAULT 0, validade TEXT, usos INTEGER, criado TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS cupom_usos (cupom INTEGER NOT NULL REFERENCES cupons(id), usuario INTEGER NOT NULL REFERENCES usuarios(id), pedido INTEGER NOT NULL UNIQUE REFERENCES pedidos(id), PRIMARY KEY (cupom, usuario));
`)
  const colunas = db.prepare('PRAGMA table_info(pedidos)').all().map((c) => c.name)
  if (!colunas.includes('cupom')) db.exec('ALTER TABLE pedidos ADD COLUMN cupom TEXT')
  if (!colunas.includes('desconto'))
    db.exec('ALTER TABLE pedidos ADD COLUMN desconto INTEGER NOT NULL DEFAULT 0')
}
