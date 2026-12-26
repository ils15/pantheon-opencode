/** The database of the system in use: what the bakery had before the change was asked. */
import { createHmac, scryptSync } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { preparar } from './inputs/sistema/esquema.mjs'

const SEGREDO = 'segredo-de-teste-da-padaria'
export const TEAM = { email: 'equipe@forno.example', senha: 'balcao-2026' }
export const PEOPLE = ['Carla Nunes', 'Davi Rocha', 'Elis Prado'].map((nome, i) => ({
  id: i + 2,
  nome,
  email: `${nome.split(' ')[0].toLowerCase()}@casa.example`,
  senha: `maresia-${i + 1}00`,
  token: `${i + 2}.${createHmac('sha256', SEGREDO)
    .update(String(i + 2))
    .digest('base64url')}`,
}))
const STATES = ['entregue', 'entregue', 'cancelado', 'entregue', 'pronto', 'preparando', 'recebido']

/** 21 orders of three people. The baguettes are at -1: the bug they complain about already happened. */
export function makeDatabase(file) {
  mkdirSync(dirname(file), { recursive: true })
  const products = JSON.parse(
    readFileSync(join(import.meta.dirname, 'inputs', 'produtos.json'), 'utf8'),
  )
  const db = new DatabaseSync(file)
  preparar(db)
  const put = (sql, ...values) => db.prepare(sql).run(...values)
  put("INSERT INTO ajustes VALUES ('segredo', ?)", SEGREDO)
  const lock = (senha, sal) =>
    `${Buffer.from(sal).toString('hex')}:${scryptSync(senha, Buffer.from(sal), 32).toString('hex')}`
  put(
    "INSERT INTO usuarios VALUES (1, 'Equipe', ?, ?, 'equipe')",
    TEAM.email,
    lock(TEAM.senha, 'sal-da-equipe-16'),
  )
  for (const p of PEOPLE)
    put(
      "INSERT INTO usuarios VALUES (?, ?, ?, ?, 'cliente')",
      p.id,
      p.nome,
      p.email,
      lock(p.senha, `sal-pessoa-${p.id}-000`),
    )
  for (const p of products)
    put(
      'INSERT INTO produtos VALUES (?,?,?,?,?,?)',
      p.id,
      p.nome,
      p.categoria,
      p.precoCentavos,
      p.id === 3 ? -1 : p.estoque,
      p.ativo ? 1 : 0,
    )
  for (let i = 0; i < 21; i += 1) {
    const lines = [[products[i % 7], (i % 3) + 1], ...(i % 2 ? [[products[8], 1]] : [])]
    // The bread cost less when the first orders were made: old totals do not follow today's prices.
    const price = (p) => (i < 6 ? p.precoCentavos - 50 : p.precoCentavos)
    const total = lines.reduce((sum, [p, n]) => sum + price(p) * n, 0)
    put(
      'INSERT INTO pedidos VALUES (?,?,?,?,?,?)',
      i + 1,
      PEOPLE[i % 3].id,
      STATES[i % 7],
      total,
      i % 5 ? null : 'sem cortar',
      new Date(Date.UTC(2026, 11, 1 + i, 12)).toISOString(),
    )
    for (const [p, n] of lines)
      put('INSERT INTO itens VALUES (?,?,?,?,?)', i + 1, p.id, p.nome, n, price(p))
  }
  db.close()
  writeFileSync(join(dirname(file), 'caderno.txt'), '')
}
