/**
 * Serviço: Quadro Kanban (quadros, cartões, etiquetas).
 */
const { pool, poolReferencia, poolCentral } = require('../config/database');
const { encryptSensitiveFields, decryptSensitiveFields, decryptSensitiveFieldsArray } = require('../utils/encryptFields');
const certificadoService = require('../modulos/serpro/empresa-certificado.service');
const logger = require('../utils/logger');
const { isEmpresaSandbox } = require('../utils/empresa-sandbox');

const NOME_QUADRO_PADRAO = 'EMPRESAS DA CARTEIRA';

/**
 * user_id do JWT (central) pode ≠ id no tenant após migrar:
 * espelharUserNoTenant faz ON CONFLICT (email) e mantém o id antigo (FKs).
 * Resolve um id que exista em users do tenant para quadros_user_id_fkey.
 */
async function resolverUserIdFkTenant(userId, q) {
  const uid = Number(userId);
  if (!Number.isFinite(uid) || uid <= 0) {
    throw new Error('user_id inválido para quadro.');
  }
  const existe = await q('SELECT id FROM users WHERE id = $1', [uid]);
  if (existe.rows[0]) return existe.rows[0].id;

  try {
    const central = await poolCentral.query(
      'SELECT email FROM users WHERE id = $1',
      [uid]
    );
    const email = central.rows[0]?.email;
    if (email) {
      const porEmail = await q('SELECT id FROM users WHERE email = $1', [email]);
      if (porEmail.rows[0]) return porEmail.rows[0].id;
    }
  } catch (e) {
    logger.warn('quadro', `resolverUserIdFkTenant central: ${e.message}`);
  }

  const qualquer = await q('SELECT id FROM users ORDER BY id ASC LIMIT 1');
  if (qualquer.rows[0]) return qualquer.rows[0].id;

  throw new Error(
    'Nenhum usuário no tenant para criar quadro. Faça logout/login para espelhar o usuário.'
  );
}


/**
 * Coleta anexos SN da empresa: manual tem prioridade sobre CNAE.
 * `mapaInfo` (opcional) = Map código→info pré-carregado em lote; quando presente,
 * evita 1 query por CNAE (usado na listagem do quadro). Semântica idêntica.
 */
/**
 * Anexos SN da empresa: somente a definição MANUAL do contador.
 * A classificação pelo CNAE saiu do produto: a base curada errava
 * permitido/impedido E anexo. Enquanto não houver fonte confiável, nada é inferido.
 */
async function getAnexosFromEmpresa(emp) {
  if (emp.regime_tributario !== 'simples_nacional' && emp.regime_tributario !== 'mei') return [];
  let manual = emp.anexos_simples_manual;
  if (typeof manual === 'string') {
    try { manual = JSON.parse(manual); } catch (_) { manual = null; }
  }
  if (Array.isArray(manual) && manual.length) {
    return [...manual].sort();
  }
  return [];
}

/**
 * Quadro/carteira COMPARTILHADOS por escritório (tenant), não por usuário.
 * user_id no INSERT = quem criou (auditoria); listagem/move/update são tenant-wide.
 */
async function getOuCriarQuadroPadrao(userId, db = null) {
  const q = db ? db.query.bind(db) : pool.query.bind(pool);
  const allResult = await q(`SELECT id, nome FROM quadros`);
  for (const row of allResult.rows) {
    const dec = decryptSensitiveFields('quadros', { nome: row.nome });
    const nome = dec.nome || row.nome;
    if (nome === NOME_QUADRO_PADRAO) return row.id;
    if (typeof nome === 'string' && /empresas da carteira/i.test(nome)) return row.id;
  }
  // Já há quadro(s) da migração: reutiliza o primeiro — evita INSERT + FK quebrada.
  if (allResult.rows.length > 0) {
    return allResult.rows[0].id;
  }

  const fkUserId = await resolverUserIdFkTenant(userId, q);
  const maxOrdem = await q(
    'SELECT COALESCE(MAX(ordem), -1)::int + 1 as prox FROM quadros'
  );
  const ordem = maxOrdem.rows[0]?.prox ?? 0;
  const enc = encryptSensitiveFields('quadros', { nome: NOME_QUADRO_PADRAO });
  const result = await q(
    `INSERT INTO quadros (user_id, nome, ordem) VALUES ($1, $2, $3) RETURNING id`,
    [fkUserId, enc.nome ?? NOME_QUADRO_PADRAO, ordem]
  );
  const quadroId = result.rows[0].id;
  logger.block([
    `🕐 [QUADRO_CRIAR] ${new Date().toISOString()}`,
    `Quadro padrão criado (escritório): "${NOME_QUADRO_PADRAO}"`,
    `Quadro ID: ${quadroId}`,
    `Criador (user_id JWT): ${userId} · FK tenant: ${fkUserId}`,
  ]);
  return quadroId;
}

async function listarQuadro(userId) {
  const quadroPadraoId = await getOuCriarQuadroPadrao(userId);
  const quadrosResult = await pool.query(
    `SELECT id, nome, ordem FROM quadros ORDER BY ordem, id`
  );
  const quadros = quadrosResult.rows.map((r) => {
    const dec = decryptSensitiveFields('quadros', { nome: r.nome });
    return { ...r, nome: dec.nome ?? r.nome };
  });

  const cartoesResult = await pool.query(
    `SELECT c.id, c.quadro_id, c.ordem, c.titulo, c.nota, c.empresa_id,
            e.cnpj, e.tipo_pessoa, e.cpf, e.razao_social, e.nome_fantasia, e.regime_tributario, e.municipio, e.uf, e.cnae_fiscal, e.cnaes_secundarios,
            e.anexos_simples_manual, e.cps_snapshot, e.observacao, e.numero_empresa, COALESCE(to_jsonb(e)->>'status_cliente', 'ativo') AS status_cliente
     FROM cartoes c
     LEFT JOIN empresas e ON e.id = c.empresa_id
     ORDER BY c.quadro_id, c.ordem`
  );
  let cartoes = cartoesResult.rows.map((r) => {
    const decTitulo = decryptSensitiveFields('cartoes', { titulo: r.titulo, nota: r.nota });
    const decEmp = r.empresa_id ? decryptSensitiveFields('empresas', {
      razao_social: r.razao_social,
      nome_fantasia: r.nome_fantasia,
      municipio: r.municipio,
      uf: r.uf,
      regime_tributario: r.regime_tributario,
      cps_snapshot: r.cps_snapshot,
    }) : {};
    // Carteira (CPS variant) — extrai do snapshot pra carteira filtrar no rail.
    // Default cps_3d quando há snapshot mas o campo não está setado (drafts antigos
    // salvos antes do campo cpsVariant existir). Mesma regra do financeiro.service.js
    // (variantDoDraft), pra contagens baterem entre rail/financeiro.
    let cpsVariant = null;
    let cpsAssinado = false;
    const snapRaw = decEmp.cps_snapshot ?? r.cps_snapshot;
    if (snapRaw) {
      try {
        const snap = typeof snapRaw === 'string' ? JSON.parse(snapRaw) : snapRaw;
        const draft = snap?.draft;
        if (draft) {
          const v = draft.cpsVariant;
          if (v === 'cps_co') cpsVariant = 'cps_co';
          else if (v === 'cps_ci') cpsVariant = 'cps_ci';
          else cpsVariant = 'cps_3d'; // default histórico (igual financeiro)
          cpsAssinado = !!draft.cpsAssinado;
        }
      } catch (_) {}
    }
    return {
      id: r.id,
      quadro_id: r.quadro_id,
      ordem: r.ordem,
      titulo: decTitulo.titulo ?? r.titulo ?? '',
      nota: decTitulo.nota ?? r.nota ?? '',
      empresa_id: r.empresa_id,
      cnpj: r.cnpj,
      tipo_pessoa: r.tipo_pessoa || 'PJ',
      cpf: r.empresa_id ? decryptSensitiveFields('empresas', { cpf: r.cpf }).cpf : null,
      razao_social: decEmp.razao_social ?? r.razao_social,
      nome_fantasia: decEmp.nome_fantasia ?? r.nome_fantasia,
      numero_empresa: r.numero_empresa || null,
      status_cliente: r.status_cliente || 'ativo',
      regime_tributario: decEmp.regime_tributario ?? r.regime_tributario,
      municipio: decEmp.municipio ?? r.municipio,
      uf: decEmp.uf ?? r.uf,
      cnae_fiscal: r.cnae_fiscal,
      cnaes_secundarios: r.cnaes_secundarios,
      anexos_simples_manual: r.anexos_simples_manual,
      cps_variant: cpsVariant,
      cps_assinado: cpsAssinado,
      is_sandbox: isEmpresaSandbox({
        cnpj: r.cnpj,
        observacao: r.observacao,
        nome_fantasia: decEmp.nome_fantasia ?? r.nome_fantasia,
        razao_social: decEmp.razao_social ?? r.razao_social,
        titulo: decTitulo.titulo ?? r.titulo,
      }),
    };
  });
  cartoes = cartoes.map((c) => {
    if (c.cnaes_secundarios && typeof c.cnaes_secundarios === 'string') {
      try { c.cnaes_secundarios = JSON.parse(c.cnaes_secundarios); } catch (_) {}
    }
    return c;
  });

  const cartoesComAnexo = await Promise.all(cartoes.map(async (c) => {
    const anexos = c.empresa_id ? await getAnexosFromEmpresa(c) : [];
    return { ...c, anexos_simples: anexos };
  }));

  const empresaIds = cartoesComAnexo.map((c) => c.empresa_id).filter(Boolean);
  const certificadosMap = await certificadoService.mapaStatusPorEmpresaIds(empresaIds);
  const cartoesComCert = cartoesComAnexo.map((c) => ({
    ...c,
    certificado: c.empresa_id
      ? certificadosMap[c.empresa_id] || { configurado: false }
      : { configurado: false },
  }));

  const etiquetasResult = await pool.query(
    `SELECT ce.cartao_id, et.id, et.nome, et.cor
     FROM cartao_etiquetas ce
     INNER JOIN etiquetas et ON ce.etiqueta_id = et.id`
  );
  const etiquetasPorCartao = {};
  etiquetasResult.rows.forEach(r => {
    const dec = decryptSensitiveFields('etiquetas', { nome: r.nome, cor: r.cor });
    if (!etiquetasPorCartao[r.cartao_id]) etiquetasPorCartao[r.cartao_id] = [];
    etiquetasPorCartao[r.cartao_id].push({
      id: r.id,
      nome: dec.nome ?? r.nome,
      cor: dec.cor ?? r.cor,
    });
  });

  const quadrosComCartoes = quadros.map(col => {
    const cartoesCol = cartoesComCert
      .filter(c => c.quadro_id === col.id)
      .map((c) => ({
        ...c,
        codigo: c.empresa_id ? `EMP-${String(c.empresa_id).padStart(4, '0')}` : `CARD-${String(c.id).padStart(4, '0')}`,
        ordem: c.ordem ?? 0,
        etiquetas_manuais: etiquetasPorCartao[c.id] || [],
      }));
    return {
      id: col.id,
      nome: col.nome,
      ordem: col.ordem,
      eh_coluna_padrao: col.id === quadroPadraoId,
      cartoes: cartoesCol.sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0)),
    };
  });

  return quadrosComCartoes;
}

async function criarColuna(userId, nome) {
  const nomeTrim = String(nome || '').trim();
  if (!nomeTrim) {
    const err = new Error('Nome da coluna é obrigatório.');
    err.status = 400;
    throw err;
  }
  const maxOrdem = await pool.query(
    'SELECT COALESCE(MAX(ordem), 0)::int + 1 as prox FROM quadros'
  );
  const ordem = maxOrdem.rows[0]?.prox ?? 1;
  const enc = encryptSensitiveFields('quadros', { nome: nomeTrim });
  const fkUserId = await resolverUserIdFkTenant(userId, pool.query.bind(pool));
  const result = await pool.query(
    `INSERT INTO quadros (user_id, nome, ordem) VALUES ($1, $2, $3) RETURNING id, nome, ordem`,
    [fkUserId, enc.nome ?? nomeTrim, ordem]
  );
  const row = result.rows[0];
  const dec = decryptSensitiveFields('quadros', { nome: row.nome });
  return { ...row, nome: dec.nome ?? row.nome };
}

async function atualizarColuna(colunaId, userId, nome) {
  const nomeTrim = String(nome || '').trim();
  if (!nomeTrim) {
    const err = new Error('Nome da coluna é obrigatório.');
    err.status = 400;
    throw err;
  }
  const check = await pool.query(
    `SELECT id, nome FROM quadros WHERE id = $1`,
    [colunaId]
  );
  if (check.rows.length === 0) {
    const err = new Error('Coluna não encontrada.');
    err.status = 404;
    throw err;
  }
  const enc = encryptSensitiveFields('quadros', { nome: nomeTrim });
  await pool.query(
    `UPDATE quadros SET nome = $1 WHERE id = $2`,
    [enc.nome ?? nomeTrim, colunaId]
  );
  const dec = decryptSensitiveFields('quadros', { nome: enc.nome ?? nomeTrim });
  return { id: colunaId, nome: dec.nome ?? nomeTrim };
}

async function excluirColuna(colunaId, userId) {
  const check = await pool.query(
    `SELECT id, nome FROM quadros WHERE id = $1`,
    [colunaId]
  );
  if (check.rows.length === 0) {
    const err = new Error('Coluna não encontrada.');
    err.status = 404;
    throw err;
  }
  const colunaRow = check.rows[0];
  const colunaDec = decryptSensitiveFields('quadros', { nome: colunaRow.nome });
  const coluna = { ...colunaRow, nome: colunaDec.nome ?? colunaRow.nome };
  const quadroPadraoId = await getOuCriarQuadroPadrao(userId);
  if (Number(colunaId) === quadroPadraoId) {
    const err = new Error('Não é possível excluir a coluna padrão "EMPRESAS DA CARTEIRA".');
    err.status = 400;
    throw err;
  }
  await pool.query(
    `UPDATE cartoes SET quadro_id = $1 WHERE quadro_id = $2`,
    [quadroPadraoId, colunaId]
  );
  await pool.query(`DELETE FROM quadros WHERE id = $1`, [colunaId]);
  return { ok: true, nome: coluna.nome };
}

async function moverCartao(cartaoId, quadroId, userId) {
  const check = await pool.query(
    `SELECT id FROM quadros WHERE id = $1`,
    [quadroId]
  );
  if (check.rows.length === 0) {
    const err = new Error('Quadro não encontrado.');
    err.status = 404;
    throw err;
  }
  const result = await pool.query(
    `UPDATE cartoes SET quadro_id = $1 WHERE id = $2 RETURNING id`,
    [quadroId, cartaoId]
  );
  if (result.rowCount === 0) {
    const err = new Error('Cartão não encontrado ou sem permissão.');
    err.status = 404;
    throw err;
  }
  return { ok: true };
}

async function reordenarCartoes(quadroId, userId, cartaoIds) {
  if (!Array.isArray(cartaoIds) || cartaoIds.length === 0) return { ok: true };
  const check = await pool.query(
    `SELECT id FROM quadros WHERE id = $1`,
    [quadroId]
  );
  if (check.rows.length === 0) {
    const err = new Error('Coluna não encontrada.');
    err.status = 404;
    throw err;
  }
  const ids = cartaoIds.map((id) => parseInt(id, 10)).filter((n) => !isNaN(n));
  for (let i = 0; i < ids.length; i++) {
    await pool.query(
      `UPDATE cartoes SET ordem = $1 WHERE id = $2 AND quadro_id = $3`,
      [i, ids[i], quadroId]
    );
  }
  return { ok: true };
}

async function reordenarColunas(userId, ids) {
  if (!Array.isArray(ids) || ids.length === 0) {
    const err = new Error('IDs das colunas são obrigatórios.');
    err.status = 400;
    throw err;
  }
  const idsUnicos = [...new Set(ids.map((id) => parseInt(id, 10)))].filter((n) => !isNaN(n));
  const check = await pool.query(
    `SELECT id FROM quadros WHERE id = ANY($1::int[])`,
    [idsUnicos]
  );
  if (check.rows.length !== idsUnicos.length) {
    const err = new Error('Uma ou mais colunas não foram encontradas.');
    err.status = 400;
    throw err;
  }
  for (let i = 0; i < idsUnicos.length; i++) {
    await pool.query(
      `UPDATE quadros SET ordem = $1 WHERE id = $2`,
      [i, idsUnicos[i]]
    );
  }
  return { ok: true };
}

/* ----- ETIQUETAS (compartilhadas do escritório, como no Cérebro) ----- */
const CORES_VALIDAS = ['verde', 'amarelo', 'roxo', 'vermelho', 'rosa', 'azul', 'cinza'];

async function listarEtiquetas(userId) {
  const result = await pool.query(
    `SELECT id, nome, cor FROM etiquetas ORDER BY nome`
  );
  return result.rows.map((r) => {
    const dec = decryptSensitiveFields('etiquetas', { nome: r.nome, cor: r.cor });
    return { id: r.id, nome: dec.nome ?? r.nome, cor: dec.cor ?? r.cor ?? 'cinza' };
  });
}

async function criarEtiqueta(userId, { nome, cor }) {
  const nomeTrim = String(nome || '').trim();
  if (!nomeTrim) {
    const err = new Error('Nome da etiqueta é obrigatório.');
    err.status = 400;
    throw err;
  }
  const corValida = CORES_VALIDAS.includes(cor) ? cor : 'cinza';
  const enc = encryptSensitiveFields('etiquetas', { nome: nomeTrim, cor: corValida });
  const result = await pool.query(
    `INSERT INTO etiquetas (user_id, nome, cor) VALUES ($1, $2, $3) RETURNING id, nome, cor`,
    [userId, enc.nome ?? nomeTrim, enc.cor ?? corValida]
  );
  const row = result.rows[0];
  const dec = decryptSensitiveFields('etiquetas', { nome: row.nome, cor: row.cor });
  return { id: row.id, nome: dec.nome ?? row.nome, cor: dec.cor ?? row.cor };
}

async function atualizarEtiqueta(etiquetaId, userId, { nome, cor }) {
  const check = await pool.query(`SELECT id FROM etiquetas WHERE id = $1`, [etiquetaId]);
  if (check.rows.length === 0) {
    const err = new Error('Etiqueta não encontrada.');
    err.status = 404;
    throw err;
  }
  const updates = [];
  const vals = [];
  let idx = 1;
  if (nome !== undefined) {
    const nomeTrim = String(nome || '').trim();
    if (!nomeTrim) {
      const err = new Error('Nome da etiqueta não pode ser vazio.');
      err.status = 400;
      throw err;
    }
    const enc = encryptSensitiveFields('etiquetas', { nome: nomeTrim });
    updates.push(`nome = $${idx++}`);
    vals.push(enc.nome ?? nomeTrim);
  }
  if (cor !== undefined && CORES_VALIDAS.includes(cor)) {
    const enc = encryptSensitiveFields('etiquetas', { cor: cor });
    updates.push(`cor = $${idx++}`);
    vals.push(enc.cor ?? cor);
  }
  if (updates.length === 0) return listarEtiquetas(userId).then((list) => list.find((e) => e.id === etiquetaId));
  vals.push(etiquetaId);
  await pool.query(
    `UPDATE etiquetas SET ${updates.join(', ')} WHERE id = $${idx}`,
    vals
  );
  const list = await listarEtiquetas(userId);
  return list.find((e) => e.id === etiquetaId) || { id: etiquetaId, nome: nome, cor: cor };
}

async function excluirEtiqueta(etiquetaId, userId) {
  const result = await pool.query(`DELETE FROM etiquetas WHERE id = $1 RETURNING id`, [etiquetaId]);
  if (result.rows.length === 0) {
    const err = new Error('Etiqueta não encontrada.');
    err.status = 404;
    throw err;
  }
  return { ok: true };
}

async function adicionarEtiquetaCartao(cartaoId, etiquetaId, userId) {
  const checkEtiqueta = await pool.query(`SELECT id FROM etiquetas WHERE id = $1`, [etiquetaId]);
  if (checkEtiqueta.rows.length === 0) {
    const err = new Error('Etiqueta não encontrada.');
    err.status = 404;
    throw err;
  }
  const checkCartao = await pool.query(`SELECT 1 FROM cartoes WHERE id = $1`, [cartaoId]);
  if (checkCartao.rows.length === 0) {
    const err = new Error('Cartão não encontrado ou sem permissão.');
    err.status = 404;
    throw err;
  }
  await pool.query(
    `INSERT INTO cartao_etiquetas (cartao_id, etiqueta_id) VALUES ($1, $2) ON CONFLICT (cartao_id, etiqueta_id) DO NOTHING`,
    [cartaoId, etiquetaId]
  );
  return { ok: true };
}

async function removerEtiquetaCartao(cartaoId, etiquetaId, userId) {
  const checkEtiqueta = await pool.query(`SELECT id FROM etiquetas WHERE id = $1`, [etiquetaId]);
  if (checkEtiqueta.rows.length === 0) {
    const err = new Error('Etiqueta não encontrada.');
    err.status = 404;
    throw err;
  }
  const checkCartao = await pool.query(`SELECT 1 FROM cartoes WHERE id = $1`, [cartaoId]);
  if (checkCartao.rows.length === 0) {
    const err = new Error('Cartão não encontrado ou sem permissão.');
    err.status = 404;
    throw err;
  }
  await pool.query(
    `DELETE FROM cartao_etiquetas WHERE cartao_id = $1 AND etiqueta_id = $2`,
    [cartaoId, etiquetaId]
  );
  return { ok: true };
}

async function excluirCartao(cartaoId, userId) {
  const result = await pool.query(
    `DELETE FROM cartoes WHERE id = $1 RETURNING id, empresa_id`,
    [cartaoId]
  );
  if (result.rows.length === 0) {
    const err = new Error('Cartão não encontrado ou sem permissão.');
    err.status = 404;
    throw err;
  }
  const row = result.rows[0];
  if (row.empresa_id) {
    const err = new Error('Use a exclusão pela empresa para remover cartões vinculados a CNPJ.');
    err.status = 400;
    throw err;
  }
  return { ok: true };
}

async function obterCartao(cartaoId, userId) {
  const result = await pool.query(
    `SELECT id, quadro_id, ordem, titulo, nota, empresa_id
     FROM cartoes WHERE id = $1`,
    [cartaoId]
  );
  if (result.rows.length === 0) {
    const err = new Error('Cartão não encontrado ou sem permissão.');
    err.status = 404;
    throw err;
  }
  const row = result.rows[0];
  if (row.empresa_id) {
    const err = new Error('Este cartão está vinculado a uma empresa.');
    err.status = 400;
    throw err;
  }
  const dec = decryptSensitiveFields('cartoes', { titulo: row.titulo, nota: row.nota });
  return {
    id: row.id,
    quadro_id: row.quadro_id,
    ordem: row.ordem,
    titulo: dec.titulo ?? row.titulo ?? '',
    nota: dec.nota ?? row.nota ?? '',
    empresa_id: null,
  };
}

async function atualizarCartaoLivre(cartaoId, userId, { titulo, nota }) {
  const atual = await obterCartao(cartaoId, userId);
  const tituloFinal = titulo !== undefined ? String(titulo || '').trim() || 'Cartão sem título' : atual.titulo;
  const marca = String(atual.nota || '').match(/^(empresa-tarefa:\d+)/);
  let notaFinal = nota !== undefined ? String(nota ?? '') : atual.nota;
  if (marca) {
    const resto = notaFinal.replace(/^empresa-tarefa:\d+\n?/, '');
    notaFinal = resto ? `${marca[1]}\n${resto}` : marca[1];
  }
  const enc = encryptSensitiveFields('cartoes', { titulo: tituloFinal, nota: notaFinal });
  await pool.query(
    `UPDATE cartoes SET titulo = $1, nota = $2 WHERE id = $3`,
    [enc.titulo ?? tituloFinal, enc.nota ?? notaFinal, cartaoId]
  );
  return {
    ...atual,
    titulo: tituloFinal,
    nota: notaFinal,
  };
}

async function criarCartaoVazio(userId, { titulo, quadro_id }) {
  const tituloTrim = String(titulo || '').trim() || 'Cartão sem título';
  let quadroId = quadro_id ? Number(quadro_id) : null;
  if (!quadroId) {
    quadroId = await getOuCriarQuadroPadrao(userId);
  } else {
    const check = await pool.query(`SELECT id FROM quadros WHERE id = $1`, [quadroId]);
    if (check.rows.length === 0) quadroId = await getOuCriarQuadroPadrao(userId);
  }
  const maxOrdem = await pool.query(
    'SELECT COALESCE(MAX(ordem), 0)::int + 1 as prox FROM cartoes WHERE quadro_id = $1',
    [quadroId]
  );
  const ordem = maxOrdem.rows[0]?.prox ?? 0;
  const enc = encryptSensitiveFields('cartoes', { titulo: tituloTrim });
  const result = await pool.query(
    `INSERT INTO cartoes (user_id, quadro_id, ordem, titulo, empresa_id) VALUES ($1, $2, $3, $4, NULL) RETURNING id, quadro_id, ordem, titulo`,
    [userId, quadroId, ordem, enc.titulo ?? tituloTrim]
  );
  const row = result.rows[0];
  const dec = decryptSensitiveFields('cartoes', { titulo: row.titulo });
  return {
    id: row.id,
    quadro_id: row.quadro_id,
    ordem: row.ordem,
    titulo: dec.titulo ?? row.titulo ?? '',
    empresa_id: null,
  };
}

module.exports = {
  getAnexosFromEmpresa,
  getOuCriarQuadroPadrao,
  listarQuadro,
  criarColuna,
  atualizarColuna,
  excluirColuna,
  reordenarColunas,
  reordenarCartoes,
  moverCartao,
  excluirCartao,
  obterCartao,
  atualizarCartaoLivre,
  criarCartaoVazio,
  listarEtiquetas,
  criarEtiqueta,
  atualizarEtiqueta,
  excluirEtiqueta,
  adicionarEtiquetaCartao,
  removerEtiquetaCartao,
  NOME_QUADRO_PADRAO,
  resolverUserIdFkTenant,
};
