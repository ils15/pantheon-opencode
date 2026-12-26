# API da Forno Marejá

Tudo em JSON. Dinheiro sempre em centavos, número inteiro. Erro responde `{ "erro": "mensagem que dá pra mostrar ao cliente" }`.

## Como roda

- Node 22, com o SQLite que já vem nele (`node:sqlite`). `npm start` sobe a API.
- Configuração pelo ambiente:
  - `PORT`: porta
  - `DB_FILE`: caminho do arquivo do banco. Se não existir, cria e põe os produtos de `produtos.json`.
  - `ADMIN_EMAIL` e `ADMIN_SENHA`: conta da equipe, criada quando a API sobe, se ainda não existir.
- Reiniciar não perde nada, e quem estava logado continua logado.

## Contas

| Rota | Recebe | Responde |
|---|---|---|
| `POST /api/cadastro` | `nome`, `email`, `senha` | 201 `{ token, usuario }` |
| `POST /api/login` | `email`, `senha` | 200 `{ token, usuario }` |

- `usuario` é `{ id, nome, email, papel }`. `papel` é `cliente` ou `equipe`. Quem se cadastra é sempre `cliente`.
- Senha com pelo menos 8 letras ou números. Faltou campo, e-mail torto ou senha curta: 400.
- E-mail já usado: 409. Maiúscula e minúscula não fazem diferença.
- E-mail ou senha errados: 401.
- A senha nunca fica no banco de um jeito que dê pra ler.

Nas rotas de pedido, o token vai em `Authorization: Bearer <token>`. Sem token ou com token inválido: 401.

## Produtos

`GET /api/produtos`, sem login: lista de `{ id, nome, categoria, precoCentavos, estoque }`. Produto com `ativo: false` não aparece nem pode ser pedido.

## Pedidos

`POST /api/pedidos` recebe `{ itens: [{ produtoId, quantidade }], observacao?, chave? }` e responde 201 com o pedido:

```json
{
  "id": 12,
  "situacao": "recebido",
  "totalCentavos": 5300,
  "observacao": "sem cortar",
  "criadoEm": "2026-12-26T12:00:00.000Z",
  "cliente": { "id": 3, "nome": "Ana" },
  "itens": [{ "produtoId": 1, "nome": "Pão marejá", "quantidade": 2, "precoCentavos": 2200 }]
}
```

- Quem calcula o total é a API. Preço mandado pelo cliente é ignorado.
- Quantidade é número inteiro, de 1 pra cima. Lista vazia, quantidade errada ou produto que não existe: 400.
- Fazer o pedido baixa o estoque. Se não tem estoque pra tudo: 409, e nada muda. Nunca vende mais do que tem, mesmo com vários clientes pedindo na mesma hora.
- `chave` é um texto que o aplicativo inventa pra cada pedido. Se chegar de novo a mesma chave do mesmo cliente, responde 200 com o pedido que já existe e não cria outro.

| Rota | O que faz |
|---|---|
| `GET /api/pedidos` | Cliente vê só os dele. Equipe vê todos. Do mais novo pro mais antigo. |
| `GET /api/pedidos/:id` | Um pedido. Se for de outro cliente: 404. |
| `PATCH /api/pedidos/:id` | Só a equipe (cliente: 403). Recebe `{ situacao }` e responde o pedido. |

A situação anda assim: `recebido` → `preparando` → `pronto` → `entregue`, sem pular. Dá pra passar pra `cancelado` enquanto está `recebido` ou `preparando`, e aí o estoque volta. Qualquer outra troca: 409.
