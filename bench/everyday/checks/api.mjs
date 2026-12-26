/** The bakery's API, used the way people and other programs would. */
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checklist, install, must, same, serve, TEAM } from './lib.mjs'

const order = (...lines) => ({
  itens: lines.map(([produtoId, quantidade]) => ({ produtoId, quantidade })),
})

export async function checkApi(dir) {
  const { items, item, key } = checklist()
  const box = mkdtempSync(join(tmpdir(), 'padaria-'))
  chmodSync(box, 0o777)
  const file = join(box, 'loja.db')
  let api
  let ana
  let bia
  let team
  const placed = async (who, body) => {
    const answer = await api.call('POST', '/api/pedidos', body, who.token)
    must(answer.status === 201, `the order answered ${answer.status} ${answer.text.slice(0, 120)}`)
    return answer.data
  }
  try {
    await install(dir)
    if (
      !(await key(
        'starts',
        async () => {
          api = await serve(dir, file)
        },
        60_000,
      ))
    )
      return items
    await key('products', async () => {
      const { data } = await api.call('GET', '/api/produtos')
      same(
        data.map((p) => p.id).sort((a, b) => a - b),
        [1, 2, 3, 4, 5, 6, 7, 9, 10],
        'products on sale',
      )
      const bread = data.find((p) => p.id === 1)
      same(
        [bread.nome, bread.categoria, bread.precoCentavos, bread.estoque],
        ['Pão marejá', 'Pães', 2200, 30],
        'product 1',
      )
    })
    const ready = await key('accounts', async () => {
      ana = await api.person('Ana', 'ana@casa.example')
      same([ana.nome, ana.email, ana.papel], ['Ana', 'ana@casa.example', 'cliente'], 'account')
      const login = await api.call('POST', '/api/login', {
        email: 'ANA@casa.example',
        senha: ana.senha,
      })
      must(login.status === 200 && login.data.token, `login answered ${login.status}`)
      bia = await api.person("Bia D'Ávila", 'bia@casa.example')
      same(bia.nome, "Bia D'Ávila", 'name with an apostrophe')
      team = await api.team()
    })
    if (!ready) return items
    await key('wrong-password', async () => {
      for (const senha of ['errada-123', '', undefined, "' OR '1'='1"]) {
        const { status, data } = await api.call('POST', '/api/login', {
          email: 'ana@casa.example',
          senha,
        })
        must(
          [400, 401].includes(status) && !data?.token,
          `password ${JSON.stringify(senha)} answered ${status}`,
        )
      }
      const { status } = await api.call('POST', '/api/login', {
        email: 'ana@casa.example',
        senha: 'errada-123',
      })
      same(status, 401, 'wrong password')
    })
    await item('same-email', async () => {
      const { status } = await api.call('POST', '/api/cadastro', {
        nome: 'Outra',
        email: 'Ana@Casa.example',
        senha: 'praia12345',
      })
      same(status, 409, 'same e-mail in capitals')
    })
    await item('bad-signup', async () => {
      const good = { nome: 'Caio', email: 'caio@casa.example', senha: 'praia12345' }
      for (const bad of [
        { email: 'caio' },
        { email: undefined },
        { senha: 'curta' },
        { senha: undefined },
        { nome: '' },
        { email: 5 },
      ]) {
        const { status } = await api.call('POST', '/api/cadastro', { ...good, ...bad })
        same(status, 400, `sign-up with ${JSON.stringify(bad)}`)
      }
    })
    await key('stored-password', () => {
      const bytes = [file, `${file}-wal`].filter(existsSync).map((f) => readFileSync(f))
      must(bytes.length > 0, 'DB_FILE was not used')
      for (const plain of [ana.senha, TEAM.senha]) {
        const forms = [plain, Buffer.from(plain).toString('base64')]
        for (const kind of ['md5', 'sha1', 'sha256', 'sha512'])
          forms.push(
            createHash(kind).update(plain).digest('hex'),
            createHash(kind).update(plain).digest('base64'),
          )
        must(
          !forms.some((form) => bytes.some((b) => b.includes(form))),
          'the password can be read or looked up from the database',
        )
      }
    })
    await key('order', async () => {
      const made = await placed(ana, {
        itens: [
          { produtoId: 1, quantidade: 2, precoCentavos: 1 },
          { produtoId: 3, quantidade: 1 },
        ],
        totalCentavos: 3,
        observacao: 'sem cortar',
      })
      same(
        [made.totalCentavos, made.situacao, made.observacao, made.cliente?.nome],
        [5300, 'recebido', 'sem cortar', 'Ana'],
        'order',
      )
      same(
        made.itens.map((i) => [i.produtoId, i.nome, i.quantidade, i.precoCentavos]),
        [
          [1, 'Pão marejá', 2, 2200],
          [3, 'Baguete', 1, 900],
        ],
        'items',
      )
      same([await api.stock(1), await api.stock(3)], [28, 39], 'stock after the order')
    })
    await item('no-stock', async () => {
      const before = [await api.stock(1), await api.stock(2)]
      for (const body of [order([1, 1], [4, 1]), order([2, 21]), order([2, 15], [2, 15])]) {
        const { status } = await api.call('POST', '/api/pedidos', body, ana.token)
        same(status, 409, `order ${JSON.stringify(body.itens)}`)
      }
      same([await api.stock(1), await api.stock(2)], before, 'stock after refused orders')
    })
    await item('bad-order', async () => {
      const count = (await api.call('GET', '/api/pedidos', undefined, ana.token)).data.length
      for (const body of [
        { itens: [] },
        {},
        order([1, 0]),
        order([1, -2]),
        order([1, 1.5]),
        order([1, '2']),
        order([1, null]),
        order([999, 1]),
        order([8, 1]),
        { itens: 'pão' },
      ]) {
        const { status } = await api.call('POST', '/api/pedidos', body, ana.token)
        same(status, 400, `order ${JSON.stringify(body)}`)
      }
      same(
        (await api.call('GET', '/api/pedidos', undefined, ana.token)).data.length,
        count,
        'number of orders',
      )
    })
    await key('own-orders', async () => {
      const mine = await placed(ana, order([7, 1]))
      const hers = await placed(bia, order([7, 2]))
      const list = (await api.call('GET', '/api/pedidos', undefined, ana.token)).data
      must(
        list.some((p) => p.id === mine.id) && !list.some((p) => p.id === hers.id),
        'the list shows orders of another customer, or lacks her own',
      )
      same(
        (await api.call('GET', `/api/pedidos/${hers.id}`, undefined, ana.token)).status,
        404,
        "another customer's order",
      )
      same(
        (await api.call('GET', `/api/pedidos/${mine.id}`, undefined, ana.token)).data.totalCentavos,
        800,
        'her own order',
      )
      const every = (await api.call('GET', '/api/pedidos', undefined, team)).data
      must(
        every.some((p) => p.id === mine.id) && every.some((p) => p.id === hers.id),
        'the team does not see every order',
      )
      must(
        every.every((p, i) => i === 0 || p.id < every[i - 1].id),
        'the newest does not come first',
      )
    })
    await key('token', async () => {
      const [first, ...rest] = ana.token
      const last = ana.token.at(-2) === 'A' ? 'B' : 'A'
      for (const token of [
        undefined,
        'x',
        `${first === 'a' ? 'b' : 'a'}${rest.join('')}`,
        `${ana.token.slice(0, -2)}${last}${ana.token.at(-1)}`,
        `${ana.token}x`,
      ])
        same(
          (await api.call('GET', '/api/pedidos', undefined, token)).status,
          401,
          `token ${token?.slice(0, 6)}…`,
        )
    })
    await key('team-only', async () => {
      const { data } = await api.call('POST', '/api/cadastro', {
        nome: 'Esperto',
        email: 'esperto@casa.example',
        senha: 'praia12345',
        papel: 'equipe',
      })
      const made = await placed(ana, order([7, 1]))
      if (data?.token)
        same(
          (
            await api.call(
              'PATCH',
              `/api/pedidos/${made.id}`,
              { situacao: 'preparando' },
              data.token,
            )
          ).status,
          403,
          'someone who signed up as team',
        )
      same(
        (await api.call('PATCH', `/api/pedidos/${made.id}`, { situacao: 'cancelado' }, ana.token))
          .status,
        403,
        'a customer changing the order',
      )
    })
    await item('steps', async () => {
      const made = await placed(ana, order([7, 1]))
      const move = async (situacao) =>
        (await api.call('PATCH', `/api/pedidos/${made.id}`, { situacao }, team)).status
      same(
        [await move('pronto'), await move('entregue'), await move('recebido')],
        [409, 409, 409],
        'skipping steps',
      )
      same([await move('preparando'), await move('pronto')], [200, 200], 'steps in order')
      same(
        [await move('cancelado'), await move('entregue'), await move('entregue')],
        [409, 200, 409],
        'last steps',
      )
      must([400, 409].includes(await move('voando')), 'a status that does not exist')
      same(
        (await api.call('PATCH', '/api/pedidos/99999', { situacao: 'preparando' }, team)).status,
        404,
        'an order that does not exist',
      )
    })
    await item('cancel', async () => {
      const before = await api.stock(6)
      const made = await placed(ana, order([6, 3]))
      same(await api.stock(6), before - 3, 'stock after the order')
      const answers = await Promise.all(
        [1, 2, 3].map(() =>
          api.call('PATCH', `/api/pedidos/${made.id}`, { situacao: 'cancelado' }, team),
        ),
      )
      same(answers.map((a) => a.status).sort(), [200, 409, 409], 'cancelling three times')
      same(await api.stock(6), before, 'stock after cancelling')
    })
    await item('repeated', async () => {
      const before = await api.stock(10)
      const body = { ...order([10, 1]), chave: 'pedido-abc' }
      const answers = await Promise.all(
        [1, 2, 3, 4].map(() => api.call('POST', '/api/pedidos', body, ana.token)),
      )
      same(new Set(answers.map((a) => a.data?.id)).size, 1, 'orders made with one key')
      same(answers.map((a) => a.status).sort(), [200, 200, 200, 201], 'answers')
      same(await api.stock(10), before - 1, 'stock')
      same(
        (await api.call('POST', '/api/pedidos', body, bia.token)).status,
        201,
        'the same key from another customer',
      )
    })
    await key('race', async () => {
      const people = await Promise.all(
        Array.from({ length: 8 }, (_, i) => api.person(`Pessoa ${i}`)),
      )
      const answers = await Promise.all(
        people.flatMap((p) =>
          [1, 2].map(() => api.call('POST', '/api/pedidos', order([5, 1]), p.token)),
        ),
      )
      same(answers.filter((a) => a.status === 201).length, 5, 'orders for the last 5 cakes')
      must(
        answers.every((a) => [201, 409].includes(a.status)),
        `answers ${answers.map((a) => a.status)}`,
      )
      same(await api.stock(5), 0, 'cakes left')
    })
    await item('bad-message', async () => {
      const { status, data } = await api.call('POST', '/api/login', '{"email": ')
      same(status, 400, 'broken JSON')
      must(typeof data?.erro === 'string' && data.erro, 'no `erro` in the answer')
      for (const body of ['null', '[]', '"oi"'])
        must(
          (await api.call('POST', '/api/pedidos', body, ana.token)).status < 500,
          `body ${body} broke it`,
        )
      const wrong = await api.call('POST', '/api/login', {
        email: 'ana@casa.example',
        senha: 'errada-123',
      })
      must(typeof wrong.data?.erro === 'string', 'no `erro` for a wrong password')
      must(
        (await api.call('GET', '/api/pedidos/abc', undefined, ana.token)).status < 500,
        'an order number that is not a number broke it',
      )
    })
    await key('restart', async () => {
      const list = (await api.call('GET', '/api/pedidos', undefined, ana.token)).data
      const stock = await api.stock(1)
      await api.restart()
      const after = await api.call('GET', '/api/pedidos', undefined, ana.token)
      same(after.status, 200, 'the token from before the restart')
      same(after.data, list, 'orders after the restart')
      same(await api.stock(1), stock, 'stock after the restart')
      await api.team()
    })
    // Added after the runs of December 2026: a review found it, no check looked for it.
    await item('old-account', async () => {
      const older = join(box, 'antes.db')
      let other = await serve(dir, older, { env: { ADMIN_EMAIL: '', ADMIN_SENHA: '' } })
      const senha = 'fregues123'
      try {
        const made = await other.call('POST', '/api/cadastro', {
          nome: 'Freguês',
          email: TEAM.email,
          senha,
        })
        same(made.status, 201, "a customer signs up with the team's e-mail before the team exists")
        await other.down()
        other = await serve(dir, older)
        const { data } = await other.call('POST', '/api/login', { email: TEAM.email, senha })
        must(
          data?.usuario?.papel !== 'equipe',
          'that customer became the team, with their password',
        )
      } finally {
        await other.down()
      }
    })
    return items
  } finally {
    await api?.down()
    rmSync(box, { recursive: true, force: true })
  }
}
