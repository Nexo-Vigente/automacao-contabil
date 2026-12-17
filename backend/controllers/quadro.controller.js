/**
 * Controller: Quadro Kanban (quadros, cartões, mover).
 */
const quadroService = require('../services/quadro.service');
const cartaoComentariosService = require('../services/cartaoComentarios.service');
const logger = require('../utils/logger');

async function listarQuadro(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const quadros = await quadroService.listarQuadro(userId);
    return res.json(quadros);
  } catch (err) {
    console.error('[Quadro] Erro ao listar:', err.message);
    return res.status(500).json({ error: 'Erro ao carregar quadro.' });
  }
}

async function criarColuna(req, res) {
  console.log('[Quadro] criarColuna requisitado, body:', req.body);
  try {
    const userId = req.user?.id;
    if (!userId) {
      console.log('[Quadro] criarColuna: sem userId (não autenticado)');
      return res.status(401).json({ error: 'Não autenticado.' });
    }
    const { nome } = req.body || {};
    const coluna = await quadroService.criarColuna(userId, nome);
    logger.request(req, 'QUADRO_COLUNA_CRIAR', [
      `Coluna: "${nome}"`,
      `Coluna ID: ${coluna.id}`,
    ]);
    console.log('[Quadro] criarColuna OK, coluna ID:', coluna.id);
    return res.status(201).json(coluna);
  } catch (err) {
    console.error('[Quadro] criarColuna ERRO:', err.message);
    if (err.status === 400) return res.status(400).json({ error: err.message });
    logger.error('QUADRO_COLUNA_CRIAR', err.message, req);
    return res.status(500).json({ error: 'Erro ao criar coluna.' });
  }
}

async function atualizarColuna(req, res) {
  console.log('[Quadro] atualizarColuna requisitado, params:', req.params, 'body:', req.body);
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const colunaId = parseInt(req.params.id, 10);
    if (isNaN(colunaId)) return res.status(400).json({ error: 'ID inválido.' });
    const { nome } = req.body || {};
    const coluna = await quadroService.atualizarColuna(colunaId, userId, nome);
    logger.request(req, 'QUADRO_COLUNA_ATUALIZAR', [
      `Coluna ID: ${colunaId}`,
      `Novo nome: "${coluna.nome}"`,
    ]);
    console.log('[Quadro] atualizarColuna OK, nome:', coluna.nome);
    return res.json(coluna);
  } catch (err) {
    console.error('[Quadro] atualizarColuna ERRO:', err.message);
    if (err.status === 404) return res.status(404).json({ error: err.message });
    if (err.status === 400) return res.status(400).json({ error: err.message });
    logger.error('QUADRO_COLUNA_ATUALIZAR', err.message, req);
    return res.status(500).json({ error: 'Erro ao atualizar coluna.' });
  }
}

async function excluirColuna(req, res) {
  console.log('[Quadro] excluirColuna requisitado, params:', req.params);
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const colunaId = parseInt(req.params.id, 10);
    if (isNaN(colunaId)) return res.status(400).json({ error: 'ID inválido.' });
    const result = await quadroService.excluirColuna(colunaId, userId);
    logger.request(req, 'QUADRO_COLUNA_EXCLUIR', [
      `Coluna ID: ${colunaId}`,
      `Coluna: "${result?.nome ?? '—'}"`,
    ]);
    console.log('[Quadro] excluirColuna OK, coluna:', result?.nome);
    return res.json({ ok: true });
  } catch (err) {
    console.error('[Quadro] excluirColuna ERRO:', err.message);
    if (err.status === 404) return res.status(404).json({ error: err.message });
    if (err.status === 400) return res.status(400).json({ error: err.message });
    logger.error('QUADRO_COLUNA_EXCLUIR', err.message, req);
    return res.status(500).json({ error: 'Erro ao excluir coluna.' });
  }
}

async function reordenarCartoes(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const quadroId = parseInt(req.params.quadroId, 10);
    if (isNaN(quadroId)) return res.status(400).json({ error: 'ID inválido.' });
    const { cartao_ids, empresa_ids } = req.body || {};
    const ids = cartao_ids || empresa_ids || [];
    await quadroService.reordenarCartoes(quadroId, userId, ids);
    return res.json({ ok: true });
  } catch (err) {
    if (err.status === 404) return res.status(404).json({ error: err.message });
    console.error('[Quadro] Erro ao reordenar cartões:', err.message);
    return res.status(500).json({ error: 'Erro ao reordenar cartões.' });
  }
}

async function reordenarColunas(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const { ids } = req.body || {};
    await quadroService.reordenarColunas(userId, ids);
    return res.json({ ok: true });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    console.error('[Quadro] Erro ao reordenar:', err.message);
    return res.status(500).json({ error: 'Erro ao reordenar colunas.' });
  }
}

async function moverCartao(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const { cartao_id, empresa_id, quadro_id } = req.body || {};
    const cartaoId = cartao_id || empresa_id;
    if (!cartaoId || !quadro_id) {
      return res.status(400).json({ error: 'cartao_id (ou empresa_id) e quadro_id são obrigatórios.' });
    }
    await quadroService.moverCartao(Number(cartaoId), Number(quadro_id), userId);
    return res.json({ ok: true });
  } catch (err) {
    if (err.status === 404) return res.status(404).json({ error: err.message });
    console.error('[Quadro] Erro ao mover:', err.message);
    return res.status(500).json({ error: 'Erro ao mover cartão.' });
  }
}

async function listarEtiquetas(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const list = await quadroService.listarEtiquetas(userId);
    return res.json(list);
  } catch (err) {
    console.error('[Quadro] Erro ao listar etiquetas:', err.message);
    return res.status(500).json({ error: 'Erro ao carregar etiquetas.' });
  }
}

async function criarEtiqueta(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const { nome, cor } = req.body || {};
    const et = await quadroService.criarEtiqueta(userId, { nome, cor });
    return res.status(201).json(et);
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    console.error('[Quadro] Erro ao criar etiqueta:', err.message);
    return res.status(500).json({ error: 'Erro ao criar etiqueta.' });
  }
}

async function atualizarEtiqueta(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ error: 'ID inválido.' });
    const { nome, cor } = req.body || {};
    const et = await quadroService.atualizarEtiqueta(id, userId, { nome, cor });
    return res.json(et);
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    if (err.status === 404) return res.status(404).json({ error: err.message });
    console.error('[Quadro] Erro ao atualizar etiqueta:', err.message);
    return res.status(500).json({ error: 'Erro ao atualizar etiqueta.' });
  }
}

async function excluirEtiqueta(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ error: 'ID inválido.' });
    await quadroService.excluirEtiqueta(id, userId);
    return res.json({ ok: true });
  } catch (err) {
    if (err.status === 404) return res.status(404).json({ error: err.message });
    console.error('[Quadro] Erro ao excluir etiqueta:', err.message);
    return res.status(500).json({ error: 'Erro ao excluir etiqueta.' });
  }
}

async function excluirCartao(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const cartaoId = parseInt(req.params.cartaoId, 10);
    if (isNaN(cartaoId)) return res.status(400).json({ error: 'ID inválido.' });
    await quadroService.excluirCartao(cartaoId, userId);
    return res.json({ ok: true });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    if (err.status === 404) return res.status(404).json({ error: err.message });
    return res.status(500).json({ error: 'Erro ao excluir cartão.' });
  }
}

async function criarCartaoVazio(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const { titulo, quadro_id } = req.body || {};
    const cartao = await quadroService.criarCartaoVazio(userId, { titulo, quadro_id });
    return res.status(201).json(cartao);
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    console.error('[Quadro] Erro ao criar cartão vazio:', err.message);
    return res.status(500).json({ error: 'Erro ao criar cartão.' });
  }
}

async function adicionarEtiquetaCartao(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const cartaoId = parseInt(req.params.cartaoId, 10);
    const etiquetaId = parseInt(req.params.etiquetaId, 10);
    if (isNaN(cartaoId) || isNaN(etiquetaId)) return res.status(400).json({ error: 'IDs inválidos.' });
    await quadroService.adicionarEtiquetaCartao(cartaoId, etiquetaId, userId);
    return res.json({ ok: true });
  } catch (err) {
    if (err.status === 404) return res.status(404).json({ error: err.message });
    console.error('[Quadro] Erro ao adicionar etiqueta:', err.message);
    return res.status(500).json({ error: 'Erro ao adicionar etiqueta.' });
  }
}

async function removerEtiquetaCartao(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const cartaoId = parseInt(req.params.cartaoId, 10);
    const etiquetaId = parseInt(req.params.etiquetaId, 10);
    if (isNaN(cartaoId) || isNaN(etiquetaId)) return res.status(400).json({ error: 'IDs inválidos.' });
    await quadroService.removerEtiquetaCartao(cartaoId, etiquetaId, userId);
    return res.json({ ok: true });
  } catch (err) {
    if (err.status === 404) return res.status(404).json({ error: err.message });
    console.error('[Quadro] Erro ao remover etiqueta:', err.message);
    return res.status(500).json({ error: 'Erro ao remover etiqueta.' });
  }
}

async function obterCartao(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const cartaoId = parseInt(req.params.cartaoId, 10);
    if (isNaN(cartaoId)) return res.status(400).json({ error: 'ID do cartão inválido.' });
    const cartao = await quadroService.obterCartao(cartaoId, userId);
    return res.json(cartao);
  } catch (err) {
    if (err.status === 404 || err.status === 400) return res.status(err.status).json({ error: err.message });
    return res.status(500).json({ error: 'Erro ao carregar cartão.' });
  }
}

async function atualizarCartaoLivre(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const cartaoId = parseInt(req.params.cartaoId, 10);
    if (isNaN(cartaoId)) return res.status(400).json({ error: 'ID do cartão inválido.' });
    const { titulo, nota } = req.body || {};
    const cartao = await quadroService.atualizarCartaoLivre(cartaoId, userId, { titulo, nota });
    return res.json(cartao);
  } catch (err) {
    if (err.status === 404 || err.status === 400) return res.status(err.status).json({ error: err.message });
    return res.status(500).json({ error: 'Erro ao salvar cartão.' });
  }
}

async function listarComentariosCartao(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const cartaoId = parseInt(req.params.cartaoId, 10);
    if (isNaN(cartaoId)) return res.status(400).json({ error: 'ID do cartão inválido.' });
    const lista = await cartaoComentariosService.listar(cartaoId, userId);
    return res.json(lista);
  } catch (err) {
    if (err.status === 404) return res.status(404).json({ error: err.message });
    return res.status(500).json({ error: 'Erro ao listar comentários.' });
  }
}

async function criarComentarioCartao(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const cartaoId = parseInt(req.params.cartaoId, 10);
    if (isNaN(cartaoId)) return res.status(400).json({ error: 'ID do cartão inválido.' });
    const { conteudo } = req.body || {};
    const comentario = await cartaoComentariosService.criar(cartaoId, userId, conteudo);
    return res.status(201).json(comentario);
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    if (err.status === 404) return res.status(404).json({ error: err.message });
    return res.status(500).json({ error: 'Erro ao criar comentário.' });
  }
}

async function editarComentarioCartao(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const cartaoId = parseInt(req.params.cartaoId, 10);
    const comentarioId = parseInt(req.params.comentarioId, 10);
    if (isNaN(cartaoId) || isNaN(comentarioId)) return res.status(400).json({ error: 'IDs inválidos.' });
    const { conteudo } = req.body || {};
    const comentario = await cartaoComentariosService.atuar(cartaoId, comentarioId, userId, conteudo);
    return res.json(comentario);
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    if (err.status === 404) return res.status(404).json({ error: err.message });
    return res.status(500).json({ error: 'Erro ao editar comentário.' });
  }
}

async function excluirComentarioCartao(req, res) {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
    const cartaoId = parseInt(req.params.cartaoId, 10);
    const comentarioId = parseInt(req.params.comentarioId, 10);
    if (isNaN(cartaoId) || isNaN(comentarioId)) return res.status(400).json({ error: 'IDs inválidos.' });
    await cartaoComentariosService.excluir(cartaoId, comentarioId, userId);
    return res.status(204).send();
  } catch (err) {
    if (err.status === 404) return res.status(404).json({ error: err.message });
    return res.status(500).json({ error: 'Erro ao excluir comentário.' });
  }
}

module.exports = {
  listarQuadro, criarColuna, atualizarColuna, excluirColuna, reordenarColunas, reordenarCartoes, moverCartao,
  excluirCartao,
  obterCartao,
  atualizarCartaoLivre,
  criarCartaoVazio,
  listarEtiquetas, criarEtiqueta, atualizarEtiqueta, excluirEtiqueta,
  adicionarEtiquetaCartao, removerEtiquetaCartao,
  listarComentariosCartao, criarComentarioCartao, editarComentarioCartao, excluirComentarioCartao
};
