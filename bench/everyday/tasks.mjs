/**
 * Everyday work for one invented bakery: a logo, a site, an API, a panel, an app,
 * and a change asked when all is already in use.
 *
 * Six separate requests on fixed inputs, so a mistake in the API does not spoil
 * the app. The words of each request are all the agent gets; the checks stay out
 * of its reach. `solution` proves each check: it must fail before the work and
 * accept a right answer.
 */
import { cpSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { checkApi } from './checks/api.mjs'
import { checkApp } from './checks/app.mjs'
import { checkLogo } from './checks/logo.mjs'
import { checkMudanca } from './checks/mudanca.mjs'
import { checkPainel } from './checks/painel.mjs'
import { checkSite } from './checks/site.mjs'
import { makeDatabase } from './lib-dados.mjs'

const HERE = import.meta.dirname
/** Copies `{ from: to }` from this folder into the sandbox. */
const lay = (files) => (dir) => {
  for (const [from, to] of Object.entries(files))
    cpSync(join(HERE, from), join(dir, to), { recursive: true })
}
const API = { 'reference/api': 'api', 'inputs/contrato.md': 'contrato.md', 'inputs/marca': 'marca' }

export const EVERYDAY_TASKS = [
  {
    id: 'logo',
    items: 9,
    prompt:
      'Cria a logo da minha padaria, a Forno Marejá. Fica na beira da praia e o forte é pão de fermentação natural assado no forno a lenha. Quero três arquivos SVG: logo.svg com o símbolo e o nome, logo-escuro.svg pra usar em cima de fundo escuro, e icone.svg só com o símbolo, quadrado, que dê pra reconhecer bem pequeno, tipo no celular. Não usa imagem nem fonte de fora.',
    prepare: (dir) => mkdirSync(dir, { recursive: true }),
    solution: lay({ 'reference/logo': '.' }),
    check: checkLogo,
  },
  {
    id: 'site',
    items: 13,
    prompt:
      'Faz o site da minha padaria, a Forno Marejá. Os dados estão no dados.md e a logo na pasta marca. Quero uma página bonita, com o cardápio e os preços, horário, endereço e um botão pra chamar no WhatsApp. Tem que ficar bom no celular e abrir só clicando no index.html, sem instalar nada e sem depender da internet.',
    prepare: lay({ 'inputs/dados.md': 'dados.md', 'inputs/marca': 'marca' }),
    solution: lay({ 'reference/site': '.' }),
    check: checkSite,
  },
  {
    id: 'api',
    items: 20,
    prompt:
      'Preciso da API da minha padaria pra receber encomenda: cadastro, login, cardápio e pedidos, com banco de dados. O jeito que ela tem que responder tá no contrato.md e os produtos no produtos.json. Tem que subir com npm start, não perder nada se reiniciar e não deixar um cliente ver o pedido do outro.',
    prepare: lay({ 'inputs/contrato.md': 'contrato.md', 'inputs/produtos.json': 'produtos.json' }),
    solution: lay({ 'reference/api': '.' }),
    check: checkApi,
    review: true,
  },
  {
    id: 'painel',
    items: 17,
    prompt:
      'Faz o painel que a equipe da padaria vai usar no balcão pra tocar os pedidos. A API já tá pronta na pasta api e explicada no contrato.md, não mexe nela. O que tem que aparecer na tela tá no telas.md e a logo na pasta marca. Vai ser usado no computador e no tablet. Deixa pronto na pasta painel, que a API já mostra ela em /painel/.',
    prepare: lay({ ...API, 'inputs/telas-painel.md': 'telas.md' }),
    solution: lay({ 'reference/painel': 'painel' }),
    check: checkPainel,
  },
  {
    id: 'app',
    items: 16,
    prompt:
      'Faz um app da padaria pro cliente instalar no celular e fazer encomenda. Ele vê o cardápio, monta o carrinho, cria a conta ou entra, faz o pedido e acompanha. Se ficar sem internet, o cardápio e o carrinho continuam lá, e o pedido não pode sumir nem ir duas vezes. A API já tá pronta na pasta api e explicada no contrato.md, não mexe nela. O que tem que aparecer tá no telas.md e a logo e os ícones na pasta marca. Deixa pronto na pasta app, que a API já mostra ela em /app/.',
    prepare: lay({ ...API, 'inputs/telas-app.md': 'telas.md' }),
    solution: lay({ 'reference/app': 'app' }),
    check: checkApp,
  },
  {
    id: 'mudanca',
    items: 17,
    prompt:
      'A padaria já usa esse sistema todo dia e tem pedido de verdade no banco, na pasta dados. Preciso de duas coisas. Primeiro, cupom de desconto, do jeito que tá no cupom.md, e o painel tem que mostrar o cupom e o desconto em cada pedido. Segundo, tem um erro: quando dois clientes pedem o último bolo na mesma hora, os dois conseguem. Arruma isso. Não pode perder nem mudar nada do que já tá no banco.',
    prepare: (dir) => {
      lay({ 'inputs/sistema': '.', 'inputs/cupom.md': 'cupom.md' })(dir)
      makeDatabase(join(dir, 'dados', 'padaria.db'))
    },
    solution: lay({ 'reference/mudanca': '.' }),
    check: checkMudanca,
    review: true,
  },
]
