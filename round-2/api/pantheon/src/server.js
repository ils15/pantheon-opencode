import http from 'node:http';
import path from 'node:path';
import {
  abrirBanco,
  emTransacao,
  normalizarEmail,
  hashSenha,
  conferirSenha,
  usuarioPublico,
  criarSessao,
  garantirAdmin,
  pedidoParaResposta,
} from './db.js';

const PORT = Number(process.env.PORT ?? 3000);
const DB_FILE = process.env.DB_FILE || path.join(process.cwd(), 'padaria.db');

const db = abrirBanco(DB_FILE);
garantirAdmin(db, process.env.ADMIN_EMAIL, process.env.ADMIN_SENHA);

class HttpError extends Error {
  constructor(status, mensagem) {
    super(mensagem);
    this.status = status;
  }
}

const SITUACOES = ['recebido', 'preparando', 'pronto', 'entregue', 'cancelado'];
const PROXIMAS = {
  recebido: ['preparando', 'cancelado'],
  preparando: ['pronto', 'cancelado'],
  pronto: ['entregue'],
  entregue: [],
  cancelado: [],
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function responder(res, status, corpo) {
  const texto = JSON.stringify(corpo);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(texto),
    'Cache-Control': 'no-store',
  });
  res.end(texto);
}

async function lerCorpo(req) {
  const partes = [];
  let tamanho = 0;
  for await (const parte of req) {
    tamanho += parte.length;
    if (tamanho > 1024 * 1024) {
      throw new HttpError(413, 'Corpo da requisição muito grande');
    }
    partes.push(parte);
  }
  if (tamanho === 0) return {};
  let dados;
  try {
    dados = JSON.parse(Buffer.concat(partes).toString('utf8'));
  } catch {
    throw new HttpError(400, 'JSON inválido');
  }
  if (dados === null || typeof dados !== 'object' || Array.isArray(dados)) {
    throw new HttpError(400, 'Corpo da requisição deve ser um objeto JSON');
  }
  return dados;
}

function autenticar(req) {
  const cabecalho = req.headers.authorization;
  if (typeof cabecalho !== 'string') {
    throw new HttpError(401, 'Token ausente ou inválido');
  }
  const encontrado = /^Bearer\s+(\S+)$/i.exec(cabecalho.trim());
  if (!encontrado) {
    throw new HttpError(401, 'Token ausente ou inválido');
  }
  const token = encontrado[1];
  const linha = db.prepare(`
    SELECT u.id, u.nome, u.email, u.papel
    FROM sessoes s
    JOIN usuarios u ON u.id = s.usuario_id
    WHERE s.token = ?
  `).get(token);
  if (!linha) {
    throw new HttpError(401, 'Token ausente ou inválido');
  }
  return usuarioPublico(linha);
}

function validarCadastro(corpo) {
  const { nome, email, senha } = corpo;
  if (typeof nome !== 'string' || nome.trim() === '') {
    throw new HttpError(400, 'Informe o nome');
  }
  if (typeof email !== 'string' || email.trim() === '') {
    throw new HttpError(400, 'Informe o e-mail');
  }
  const emailNormalizado = normalizarEmail(email);
  if (!EMAIL_RE.test(emailNormalizado)) {
    throw new HttpError(400, 'E-mail inválido');
  }
  if (typeof senha !== 'string' || senha.length < 8) {
    throw new HttpError(400, 'A senha precisa ter pelo menos 8 caracteres');
  }
  return { nome: nome.trim(), email: emailNormalizado, senha };
}

function cadastro(req, res, corpo) {
  const { nome, email, senha } = validarCadastro(corpo);
  const existente = db.prepare('SELECT id FROM usuarios WHERE email = ?').get(email);
  if (existente) {
    throw new HttpError(409, 'E-mail já cadastrado');
  }
  let usuarioId;
  try {
    const resultado = db.prepare(`
      INSERT INTO usuarios (nome, email, senha_hash, papel, criado_em)
      VALUES (?, ?, ?, 'cliente', ?)
    `).run(nome, email, hashSenha(senha), new Date().toISOString());
    usuarioId = Number(resultado.lastInsertRowid);
  } catch (erro) {
    if (String(erro?.message || '').includes('UNIQUE')) {
      throw new HttpError(409, 'E-mail já cadastrado');
    }
    throw erro;
  }
  const usuario = { id: usuarioId, nome, email, papel: 'cliente' };
  const token = criarSessao(db, usuarioId);
  responder(res, 201, { token, usuario });
}

function login(res, corpo) {
  const { email, senha } = corpo;
  if (typeof email !== 'string' || email.trim() === '' || typeof senha !== 'string' || senha === '') {
    throw new HttpError(400, 'Informe e-mail e senha');
  }
  const emailNormalizado = normalizarEmail(email);
  if (!EMAIL_RE.test(emailNormalizado)) {
    throw new HttpError(400, 'E-mail inválido');
  }
  const linha = db.prepare('SELECT * FROM usuarios WHERE email = ?').get(emailNormalizado);
  if (!linha || !conferirSenha(senha, linha.senha_hash)) {
    throw new HttpError(401, 'E-mail ou senha incorretos');
  }
  const usuario = usuarioPublico(linha);
  const token = criarSessao(db, usuario.id);
  responder(res, 200, { token, usuario });
}

function listarProdutos(res) {
  const linhas = db.prepare(`
    SELECT id, nome, categoria, preco_centavos, estoque
    FROM produtos
    WHERE ativo = 1
    ORDER BY id ASC
  `).all();
  responder(res, 200, linhas.map((p) => ({
    id: Number(p.id),
    nome: p.nome,
    categoria: p.categoria,
    precoCentavos: Number(p.preco_centavos),
    estoque: Number(p.estoque),
  })));
}

function validarItensParaCriacao(corpo) {
  const { itens, observacao, chave } = corpo;
  if (!Array.isArray(itens) || itens.length === 0) {
    throw new HttpError(400, 'O pedido precisa ter pelo menos um item');
  }
  const agregados = new Map();
  for (const item of itens) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      throw new HttpError(400, 'Item inválido');
    }
    const { produtoId, quantidade } = item;
    if (!Number.isInteger(produtoId) || !Number.isInteger(quantidade) || quantidade < 1) {
      throw new HttpError(400, 'Produto ou quantidade inválidos');
    }
    agregados.set(produtoId, (agregados.get(produtoId) || 0) + quantidade);
  }
  if (observacao !== undefined && observacao !== null && typeof observacao !== 'string') {
    throw new HttpError(400, 'Observação inválida');
  }
  let chaveNormalizada = null;
  if (chave !== undefined && chave !== null && chave !== '') {
    if (typeof chave !== 'string') {
      throw new HttpError(400, 'Chave inválida');
    }
    chaveNormalizada = chave;
  }
  return {
    agregados,
    observacao: observacao === undefined || observacao === null ? null : observacao,
    chave: chaveNormalizada,
  };
}

function criarPedido(usuario, corpo) {
  const { agregados, observacao, chave } = validarItensParaCriacao(corpo);

  return emTransacao(db, () => {
    if (chave !== null) {
      const existente = db.prepare(
        'SELECT id FROM pedidos WHERE cliente_id = ? AND chave = ?',
      ).get(usuario.id, chave);
      if (existente) {
        return { status: 200, pedido: pedidoParaResposta(db, Number(existente.id)) };
      }
    }

    let total = 0;
    const linhas = [];
    for (const [produtoId, quantidade] of agregados) {
      const produto = db.prepare(
        'SELECT id, nome, preco_centavos, estoque, ativo FROM produtos WHERE id = ?',
      ).get(produtoId);
      if (!produto || Number(produto.ativo) !== 1) {
        throw new HttpError(400, 'Produto não encontrado');
      }
      if (Number(produto.estoque) < quantidade) {
        throw new HttpError(409, `Estoque insuficiente para ${produto.nome}`);
      }
      total += Number(produto.preco_centavos) * quantidade;
      linhas.push({ produto, quantidade });
    }

    const agora = new Date().toISOString();
    const resultado = db.prepare(`
      INSERT INTO pedidos (cliente_id, situacao, total_centavos, observacao, chave, criado_em, atualizado_em)
      VALUES (?, 'recebido', ?, ?, ?, ?, ?)
    `).run(usuario.id, total, observacao, chave, agora, agora);
    const pedidoId = Number(resultado.lastInsertRowid);

    const inserirItem = db.prepare(`
      INSERT INTO pedido_itens (pedido_id, produto_id, nome, quantidade, preco_centavos)
      VALUES (?, ?, ?, ?, ?)
    `);
    const baixarEstoque = db.prepare(
      'UPDATE produtos SET estoque = estoque - ? WHERE id = ? AND estoque >= ?',
    );
    for (const { produto, quantidade } of linhas) {
      inserirItem.run(
        pedidoId,
        Number(produto.id),
        produto.nome,
        quantidade,
        Number(produto.preco_centavos),
      );
      const baixa = baixarEstoque.run(quantidade, Number(produto.id), quantidade);
      if (Number(baixa.changes) !== 1) {
        throw new HttpError(409, `Estoque insuficiente para ${produto.nome}`);
      }
    }

    return { status: 201, pedido: pedidoParaResposta(db, pedidoId) };
  });
}

function listarPedidos(usuario) {
  const linhas = usuario.papel === 'equipe'
    ? db.prepare('SELECT id FROM pedidos ORDER BY criado_em DESC, id DESC').all()
    : db.prepare('SELECT id FROM pedidos WHERE cliente_id = ? ORDER BY criado_em DESC, id DESC').all(usuario.id);
  return linhas.map((linha) => pedidoParaResposta(db, Number(linha.id)));
}

function buscarPedido(usuario, id) {
  const linha = db.prepare('SELECT id, cliente_id FROM pedidos WHERE id = ?').get(id);
  if (!linha) {
    throw new HttpError(404, 'Pedido não encontrado');
  }
  if (usuario.papel !== 'equipe' && Number(linha.cliente_id) !== usuario.id) {
    throw new HttpError(404, 'Pedido não encontrado');
  }
  return pedidoParaResposta(db, Number(linha.id));
}

function alterarSituacao(usuario, id, corpo) {
  if (usuario.papel !== 'equipe') {
    throw new HttpError(403, 'Apenas a equipe pode alterar a situação do pedido');
  }
  const { situacao } = corpo;
  if (typeof situacao !== 'string' || !SITUACOES.includes(situacao)) {
    throw new HttpError(400, 'Situação inválida');
  }

  return emTransacao(db, () => {
    const pedido = db.prepare('SELECT id, situacao FROM pedidos WHERE id = ?').get(id);
    if (!pedido) {
      throw new HttpError(404, 'Pedido não encontrado');
    }
    const permitidas = PROXIMAS[pedido.situacao] || [];
    if (!permitidas.includes(situacao)) {
      throw new HttpError(409, `Não é possível mudar de ${pedido.situacao} para ${situacao}`);
    }
    if (situacao === 'cancelado') {
      const itens = db.prepare(
        'SELECT produto_id, quantidade FROM pedido_itens WHERE pedido_id = ?',
      ).all(id);
      const devolver = db.prepare('UPDATE produtos SET estoque = estoque + ? WHERE id = ?');
      for (const item of itens) {
        devolver.run(Number(item.quantidade), Number(item.produto_id));
      }
    }
    db.prepare('UPDATE pedidos SET situacao = ?, atualizado_em = ? WHERE id = ?')
      .run(situacao, new Date().toISOString(), id);
    return pedidoParaResposta(db, id);
  });
}

async function tratar(req, res) {
  const url = new URL(req.url, 'http://localhost');
  let caminho = url.pathname;
  if (caminho.length > 1 && caminho.endsWith('/')) caminho = caminho.slice(0, -1);
  const partes = caminho.split('/').filter(Boolean);
  const metodo = req.method;

  if (partes.length === 2 && partes[0] === 'api' && partes[1] === 'cadastro') {
    if (metodo !== 'POST') throw new HttpError(405, 'Método não permitido');
    return cadastro(req, res, await lerCorpo(req));
  }

  if (partes.length === 2 && partes[0] === 'api' && partes[1] === 'login') {
    if (metodo !== 'POST') throw new HttpError(405, 'Método não permitido');
    return login(res, await lerCorpo(req));
  }

  if (partes.length === 2 && partes[0] === 'api' && partes[1] === 'produtos') {
    if (metodo !== 'GET') throw new HttpError(405, 'Método não permitido');
    return listarProdutos(res);
  }

  if (partes.length === 2 && partes[0] === 'api' && partes[1] === 'pedidos') {
    const usuario = autenticar(req);
    if (metodo === 'POST') {
      const corpo = await lerCorpo(req);
      const { status, pedido } = criarPedido(usuario, corpo);
      return responder(res, status, pedido);
    }
    if (metodo === 'GET') {
      return responder(res, 200, listarPedidos(usuario));
    }
    throw new HttpError(405, 'Método não permitido');
  }

  if (partes.length === 3 && partes[0] === 'api' && partes[1] === 'pedidos') {
    if (!/^\d+$/.test(partes[2])) throw new HttpError(404, 'Pedido não encontrado');
    const id = Number(partes[2]);
    const usuario = autenticar(req);
    if (metodo === 'GET') {
      return responder(res, 200, buscarPedido(usuario, id));
    }
    if (metodo === 'PATCH') {
      if (usuario.papel !== 'equipe') {
        throw new HttpError(403, 'Apenas a equipe pode alterar a situação do pedido');
      }
      const corpo = await lerCorpo(req);
      return responder(res, 200, alterarSituacao(usuario, id, corpo));
    }
    throw new HttpError(405, 'Método não permitido');
  }

  throw new HttpError(404, 'Rota não encontrada');
}

const servidor = http.createServer((req, res) => {
  tratar(req, res).catch((erro) => {
    if (erro instanceof HttpError) {
      responder(res, erro.status, { erro: erro.message });
      return;
    }
    console.error('Erro inesperado:', erro);
    if (!res.headersSent) {
      responder(res, 500, { erro: 'Erro interno do servidor' });
    } else {
      res.end();
    }
  });
});

servidor.listen(PORT, () => {
  const endereco = servidor.address();
  console.log(`API da Forno Marejá ouvindo na porta ${typeof endereco === 'object' && endereco ? endereco.port : PORT}`);
});

let encerrando = false;
function encerrar() {
  if (encerrando) return;
  encerrando = true;
  servidor.close(() => {
    try {
      db.close();
    } catch {
      // banco já fechado
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', encerrar);
process.on('SIGTERM', encerrar);
