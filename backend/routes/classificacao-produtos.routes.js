/**
 * API Classificação de Produtos — upload → lote → revisão → export XLSX.
 * Montada em /api/classificacao-produtos
 */
const express = require('express');
const multer = require('multer');
const { pool } = require('../config/database');
const { parseBuffer, digitosNcm } = require('../servicos/classificacao/planilhaParse');
const { enrichItens, enrichOneByNcm, sugestaoCestDoItem } = require('../servicos/classificacao/motor');
const { descricaoCadeiaTec, buscarCodigosTecPorTexto } = require('../servicos/classificacao/ncmSugestao');
const { buscarCatalogoCbenef } = require('../servicos/classificacao/cbenefSp');
const { buscarCatalogoCest } = require('../servicos/classificacao/cestBase');
const { buildExportParaCliente } = require('../servicos/classificacao/exportParaCliente');
const { buildExportPlanilhaAtual } = require('../servicos/classificacao/exportPlanilhaAtual');
const { salvarArquivoOriginal } = require('../servicos/classificacao/loteArquivo');
const empresasService = require('../services/empresas.service');
const { runWithTenantContext } = require('../nucleo/tenant/tenant-context');
const { tenantDbFromReq } = require('../utils/resolveDb');

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

/** Multer chama next() no stream e perde o AsyncLocalStorage do tenant. */
function restaurarTenantAposMulter(req, res, next) {
  return runWithTenantContext(
    { tenantPool: req.db?.tenant, tenant: req.tenant, db: req.db },
    () => next()
  );
}

function itemToDb(loteId, idx, it) {
  return [
    loteId,
    idx,
    it.linhaOrigem || null,
    it.codigoItem || null,
    it.descricao || '',
    it.ncmBruto || '',
    it.ncm || '',
    it.ncmFmt || '',
    it.descricaoOficial || '',
    it.cstIcms || '',
    it.csosn || '',
    it.cstPis || '',
    it.cstCofins || '',
    it.cfop || '',
    it.cest || '',
    it.cBenef || '',
    it.cstReforma || '',
    it.cClassTrib || '',
    it.ibs || '',
    it.cbs || '',
    it.baseLegal || '',
    it.status || 'pendente',
    it.alerta || null,
    it.motivoVazio || null,
  ];
}

function rowFromDb(r) {
  return {
    id: r.id,
    indice: r.indice,
    linhaOrigem: r.linha_origem,
    codigoItem: r.codigo_item,
    descricao: r.descricao,
    ncmBruto: r.ncm_bruto,
    // `ncm` é CHAR(8): sem NCM o Postgres devolve 8 espaços, que em JS é
    // truthy e passa por "tem NCM". Corta aqui, na saída da API.
    ncm: (r.ncm || '').trim(),
    ncmFmt: r.ncm_fmt,
    descricaoOficial: r.descricao_oficial,
    cstIcms: r.cst_icms,
    csosn: r.csosn,
    cstPis: r.cst_pis,
    cstCofins: r.cst_cofins,
    cfop: r.cfop,
    cest: r.cest,
    cBenef: r.c_benef,
    cstReforma: r.cst_reforma,
    cClassTrib: r.c_class_trib,
    ibs: r.ibs,
    cbs: r.cbs,
    baseLegal: r.base_legal,
    status: r.status,
    alerta: r.alerta,
    motivoVazio: r.motivo_vazio || '',
    // Edições manuais — a tela mostra e o resync respeita.
    manual: r.manual || {},
    nota: r.nota || '',
  };
}

/**
 * Anexa a sugestão de CEST à linha que vai para a tela.
 *
 * A sugestão é calculada NA LEITURA e nunca é gravada: não existe coluna para
 * ela, então não há caminho pelo qual ela vire valor sozinha — nem em export,
 * nem em resync. Se a contadora aceitar, entra pelo PATCH normal e é gravada
 * como edição manual, como qualquer outra.
 */
function comSugestaoCest(row) {
  if (row.cest) return row;
  const sug = sugestaoCestDoItem(row.ncm, row.descricao, row.motivoVazio);
  if (!sug) return row;
  return {
    ...row,
    cestSugerido: sug.sugerido || '',
    cestSugeridoFmt: sug.sugeridoFmt || '',
    cestSugestaoScore: sug.sugerido ? sug.score : 0,
    cestSugestaoPor: sug.sugerido ? sug.por : [],
    cestSugestaoMotivo: sug.motivo,
    cestCandidatos: sug.candidatos,
  };
}

function comSugestoes(row) {
  // NCM: sem sugestão automática — a escolha fica no menu / base.
  // CEST: mantém sugestão confirmável (quando a lei exige descrição).
  // TEC: cadeia capítulo › … › folha, mesmo em lote já classificado.
  const withCest = comSugestaoCest(row);
  const cadeia = descricaoCadeiaTec(withCest.ncm);
  if (!cadeia) return withCest;
  return { ...withCest, descricaoOficial: cadeia };
}

function fmtNcm(ncm) {
  const d = String(ncm || '').replace(/\D/g, '');
  if (d.length !== 8) return '';
  return `${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6)}`;
}

function rawItemFromParse(it) {
  const ncm = it.ncm || '';
  return {
    ...it,
    ncm,
    ncmFmt: fmtNcm(ncm),
    descricaoOficial: '',
    cstIcms: '',
    csosn: '',
    cstPis: '',
    cstCofins: '',
    cfop: '',
    cest: '',
    cBenef: '',
    cstReforma: '',
    cClassTrib: '',
    ibs: '',
    cbs: '',
    baseLegal: '',
    status: ncm ? 'pendente' : 'sem_ncm',
    alerta: null,
    motivoVazio: ncm ? '' : 'sem_ncm',
  };
}

function empresaIdDoRequest(req) {
  const raw = req.query?.empresa_id ?? req.body?.empresa_id ?? req.query?.empresaId ?? req.body?.empresaId;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

async function perfilDaEmpresa(empresaId, userId, opts = {}) {
  if (!empresaId) return null;
  const empresa = await empresasService.buscarPorId(empresaId, userId, opts);
  if (!empresa) return null;
  return {
    empresa,
    perfil: {
      regime: empresa.regime_tributario || '',
      uf: String(empresa.uf || '').toUpperCase().slice(0, 2),
      cnae: empresa.cnae_fiscal != null ? String(empresa.cnae_fiscal) : '',
    },
  };
}

async function perfilDoLote(loteId, userId) {
  const lote = await pool.query(
    `SELECT id, empresa_id, nome_arquivo, titulo, total, meta_json, arquivo_path, user_id, criado_em
     FROM classificacao_lote WHERE id = $1`,
    [loteId]
  );
  if (!lote.rows[0]) return null;
  const row = lote.rows[0];
  let perfil = { regime: '', uf: '', cnae: '' };
  if (row.empresa_id) {
    const loaded = await perfilDaEmpresa(row.empresa_id, userId);
    if (loaded) perfil = loaded.perfil;
  }
  return { lote: row, perfil };
}

/** Colunas fiscais → chave em `manual` (snake_case do banco). */
const CAMPOS_MOTOR = {
  descricaoOficial: 'descricao_oficial',
  cstIcms: 'cst_icms',
  csosn: 'csosn',
  cstPis: 'cst_pis',
  cstCofins: 'cst_cofins',
  cfop: 'cfop',
  cest: 'cest',
  cBenef: 'c_benef',
  cstReforma: 'cst_reforma',
  cClassTrib: 'c_class_trib',
  ibs: 'ibs',
  cbs: 'cbs',
  baseLegal: 'base_legal',
  ncmBruto: 'ncm_bruto',
  ncm: 'ncm',
  ncmFmt: 'ncm_fmt',
  motivoVazio: 'motivo_vazio',
  alerta: 'alerta',
  status: 'status',
};

/**
 * Aplica resultado do motor respeitando `manual` (ressync).
 * Se `respeitarManual` for false, sobrescreve tudo (1ª classificação).
 */
function mesclarMotor(itemAtual, enriched, manual, respeitarManual) {
  const out = { ...itemAtual };
  for (const [chave, coluna] of Object.entries(CAMPOS_MOTOR)) {
    if (respeitarManual && manual && (manual[coluna] || manual[chave])) continue;
    // Contador já validou o NCM: não apaga status nem o código
    if (
      respeitarManual
      && (chave === 'status' || chave === 'ncm' || chave === 'ncmFmt' || chave === 'ncmBruto')
      && (manual?.ncm || manual?.ncmValidado)
    ) {
      continue;
    }
    if (enriched[chave] !== undefined) out[chave] = enriched[chave];
  }
  // Identidade do produto / NCM veio nunca sobrescreve.
  out.codigoItem = itemAtual.codigoItem;
  out.descricao = itemAtual.descricao;
  out.linhaOrigem = itemAtual.linhaOrigem;
  out.indice = itemAtual.indice;
  out.ncmBruto = itemAtual.ncmBruto;
  return out;
}

async function statsLote(loteId) {
  const r = await pool.query(
    `SELECT
       COUNT(*)::int AS total,
       COUNT(*) FILTER (WHERE status = 'classificado')::int AS classificados,
       COUNT(*) FILTER (WHERE status = 'pendente')::int AS pendentes,
       COUNT(*) FILTER (WHERE status = 'confirmado')::int AS confirmados,
       COUNT(*) FILTER (WHERE status = 'duvida')::int AS duvidas,
       COUNT(*) FILTER (WHERE status = 'ncm_invalido')::int AS invalidos,
       COUNT(*) FILTER (WHERE status = 'sem_ncm')::int AS "semNcm"
     FROM classificacao_item WHERE lote_id = $1`,
    [loteId]
  );
  const lote = await pool.query(
    `SELECT id, empresa_id, nome_arquivo, titulo, total, meta_json, user_id, criado_em
     FROM classificacao_lote WHERE id = $1`,
    [loteId]
  );
  if (!lote.rows[0]) return null;
  return {
    lote: mapLoteRow(lote.rows[0]),
    stats: r.rows[0],
  };
}

function mapLoteRow(r) {
  const titulo = r.titulo != null ? String(r.titulo).trim() : '';
  return {
    id: r.id,
    empresaId: r.empresa_id,
    nomeArquivo: r.nome_arquivo,
    titulo: titulo || null,
    nomeExibicao: titulo || r.nome_arquivo || `Planilha #${r.id}`,
    total: r.total,
    meta: r.meta_json || {},
    userId: r.user_id,
    criadoEm: r.criado_em,
  };
}

const INSERT_ITEM_SQL = `INSERT INTO classificacao_item (
  lote_id, indice, linha_origem, codigo_item, descricao, ncm_bruto, ncm, ncm_fmt,
  descricao_oficial, cst_icms, csosn, cst_pis, cst_cofins, cfop, cest, c_benef,
  cst_reforma, c_class_trib, ibs, cbs, base_legal, status, alerta, motivo_vazio
) VALUES`;

const UPDATE_ITEM_SQL = `UPDATE classificacao_item SET
  ncm_bruto=$3, ncm=$4, ncm_fmt=$5, descricao_oficial=$6,
  cst_icms=$7, csosn=$8, cst_pis=$9, cst_cofins=$10, cfop=$11, cest=$12,
  c_benef=$13, cst_reforma=$14, c_class_trib=$15, ibs=$16, cbs=$17,
  base_legal=$18, status=$19, alerta=$20, motivo_vazio=$21, atualizado_em=NOW()
 WHERE lote_id=$1 AND indice=$2`;

function updateItemParams(loteId, indice, it) {
  return [
    loteId,
    indice,
    it.ncmBruto,
    it.ncm || null,
    it.ncmFmt,
    it.descricaoOficial,
    it.cstIcms,
    it.csosn || '',
    it.cstPis,
    it.cstCofins,
    it.cfop,
    it.cest,
    it.cBenef,
    it.cstReforma,
    it.cClassTrib,
    it.ibs,
    it.cbs,
    it.baseLegal,
    it.status,
    it.alerta,
    it.motivoVazio || null,
  ];
}

/**
 * Classifica (ou ressincroniza) todos os itens do lote com o motor + perfil da empresa.
 * @param {boolean} respeitarManual — true no resync; false na 1ª classificação automática.
 */
async function classificarLote(loteId, userId, { respeitarManual } = { respeitarManual: false }) {
  const ctx = await perfilDoLote(loteId, userId);
  if (!ctx) return { error: 'Lote não encontrado', status: 404 };

  const cur = await pool.query(
    `SELECT * FROM classificacao_item WHERE lote_id = $1 ORDER BY indice`,
    [loteId]
  );
  if (!cur.rows.length) return { error: 'Lote sem itens', status: 404 };

  const base = cur.rows.map((r) => ({
    codigoItem: r.codigo_item,
    descricao: r.descricao,
    ncmBruto: r.ncm_bruto,
    ncm: (r.ncm || '').trim(),
    linhaOrigem: r.linha_origem,
    indice: r.indice,
  }));
  const enriched = await enrichItens(pool, base, ctx.perfil);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (let i = 0; i < enriched.length; i += 1) {
      const row = cur.rows[i];
      const atual = rowFromDb(row);
      const manual = row.manual || {};
      const it = mesclarMotor(atual, enriched[i], manual, respeitarManual);
      await client.query(UPDATE_ITEM_SQL, updateItemParams(loteId, it.indice, it));
    }
    await client.query(
      `UPDATE classificacao_lote
       SET meta_json = COALESCE(meta_json, '{}'::jsonb) || $2::jsonb
       WHERE id = $1`,
      [loteId, JSON.stringify({ classificado: true, resync: Boolean(respeitarManual) })]
    );
    await client.query('COMMIT');
  } catch (e) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {}
    throw e;
  } finally {
    client.release();
  }

  const stats = await statsLote(loteId);
  return { ok: true, ...stats };
}

function validarArquivo(req, res) {
  if (!req.file) {
    res.status(400).json({ error: 'Envie o arquivo (campo arquivo)' });
    return null;
  }
  const name = req.file.originalname || 'planilha.xlsx';
  if (!/\.(xlsx|xls|csv)$/i.test(name)) {
    res.status(400).json({ error: 'Formato inválido — use .xlsx, .xls ou .csv' });
    return null;
  }
  return name;
}

/**
 * GET /lotes?empresa_id= — lotes da empresa (mais recente primeiro).
 * Usado pra reabrir a planilha após F5 / sair da aba.
 */
router.get('/lotes', async (req, res) => {
  try {
    const empresaId = Number(req.query.empresa_id || 0);
    if (!empresaId) {
      return res.status(400).json({ error: 'empresa_id é obrigatório' });
    }
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 10));
    const { rows } = await pool.query(
      `SELECT id, empresa_id, nome_arquivo, titulo, total, meta_json, arquivo_path, criado_em
         FROM classificacao_lote
        WHERE empresa_id = $1
        ORDER BY id DESC
        LIMIT $2`,
      [empresaId, limit]
    );
    const mapped = rows.map(mapLoteRow);
    res.json({ rows: mapped, ultimo: mapped[0] || null });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * PATCH /:id/titulo — nome amigável da planilha (obrigatório antes da 1ª edição).
 * body: { titulo: string }
 */
router.patch('/:id/titulo', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const titulo = String(req.body?.titulo || '').trim().slice(0, 120);
    if (!titulo) {
      return res.status(400).json({ error: 'Informe um nome para a planilha' });
    }
    const r = await pool.query(
      `UPDATE classificacao_lote SET titulo = $2 WHERE id = $1
       RETURNING id, empresa_id, nome_arquivo, titulo, total, meta_json, user_id, criado_em`,
      [id, titulo]
    );
    if (!r.rows[0]) return res.status(404).json({ error: 'Lote não encontrado' });
    res.json({ lote: mapLoteRow(r.rows[0]) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * DELETE /:id — apaga planilha (lote + itens CASCADE).
 */
router.delete('/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const r = await pool.query(
      `DELETE FROM classificacao_lote WHERE id = $1
       RETURNING id, empresa_id, nome_arquivo, titulo`,
      [id]
    );
    if (!r.rows[0]) return res.status(404).json({ error: 'Lote não encontrado' });
    res.json({
      ok: true,
      id: r.rows[0].id,
      empresaId: r.rows[0].empresa_id,
      nomeArquivo: r.rows[0].nome_arquivo,
      titulo: r.rows[0].titulo,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /ncm-base?q=&limit=
 * Lista/busca NCM da base oficial (ncm_base) para o contador classificar à mão.
 * Texto: casa na cadeia TEC (capítulo›…›folha), não só no nome final da folha.
 */
router.get('/ncm-base', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const digits = q.replace(/\D/g, '');
    const soDigitos = digits.length >= 2 && digits.length === q.replace(/[.\s\-]/g, '').length;

    let result;
    if (soDigitos) {
      result = await pool.query(
        `SELECT codigo, ncm_fmt, descricao
           FROM ncm_base
          WHERE codigo LIKE $1
          ORDER BY codigo
          LIMIT $2`,
        [`${digits}%`, limit]
      );
    } else if (q.length >= 2) {
      // “arroz” deve achar 1006.30… (folha “Polido”), não só “Arroz quebrado”
      const codigosTec = buscarCodigosTecPorTexto(q, limit);
      if (codigosTec.length) {
        result = await pool.query(
          `SELECT codigo, ncm_fmt, descricao
             FROM ncm_base
            WHERE codigo = ANY($1::char(8)[])
            ORDER BY codigo
            LIMIT $2`,
          [codigosTec, limit]
        );
      } else {
        const like = `%${q}%`;
        result = await pool.query(
          `SELECT codigo, ncm_fmt, descricao
             FROM ncm_base
            WHERE descricao ILIKE $1 OR ncm_fmt ILIKE $1
            ORDER BY codigo
            LIMIT $2`,
          [like, limit]
        );
      }
    } else {
      result = await pool.query(
        `SELECT codigo, ncm_fmt, descricao
           FROM ncm_base
          ORDER BY codigo
          LIMIT $1`,
        [limit]
      );
    }

    res.json({
      q,
      total: result.rows.length,
      rows: result.rows.map((r) => {
        const codigo = String(r.codigo || '').trim();
        const cadeia = descricaoCadeiaTec(codigo);
        return {
          codigo,
          ncmFmt: r.ncm_fmt,
          descricao: cadeia || r.descricao || '',
        };
      }),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /cbenef-base?q=&limit= — catálogo SEFAZ-SP para escolher no menu.
 * Não altera o motor; só lista opções.
 */
router.get('/cbenef-base', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 40));
    const rows = buscarCatalogoCbenef(q, limit);
    res.json({ q, total: rows.length, rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /cest-base?q=&limit= — catálogo Convênio 142 para escolher no menu.
 * Não altera o motor; só lista opções.
 */
router.get('/cest-base', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 40));
    const rows = buscarCatalogoCest(q, limit);
    res.json({ q, total: rows.length, rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/** POST /preview — só lê a planilha (sem gravar). */
router.post('/preview', upload.single('arquivo'), restaurarTenantAposMulter, async (req, res) => {
  try {
    const name = validarArquivo(req, res);
    if (!name) return;

    const parsed = parseBuffer(req.file.buffer, name);
    if (!parsed.itens.length) {
      return res.status(400).json({ error: 'Nenhum produto encontrado na planilha' });
    }
    if (!parsed.meta.colNcm) {
      return res.status(400).json({
        error: 'Não achei coluna de NCM. Cabeçalhos detectados precisam incluir NCM / Classe Fiscal.',
        meta: parsed.meta,
      });
    }

    const rows = parsed.itens.map(rawItemFromParse);
    res.json({
      total: rows.length,
      meta: parsed.meta,
      rows: rows.slice(0, 200),
      truncado: rows.length > 200,
    });
  } catch (err) {
    console.error('[classificacao-produtos/preview]', err);
    res.status(500).json({ error: err.message || 'Falha no preview' });
  }
});

/** POST /upload — grava lote + itens crus (classificação é botão depois). Exige empresa_id. */
router.post('/upload', upload.single('arquivo'), restaurarTenantAposMulter, async (req, res) => {
  try {
    const empresaId = empresaIdDoRequest(req);
    if (!empresaId) {
      return res.status(400).json({ error: 'empresa_id é obrigatório (query ou body)' });
    }

    const loaded = await perfilDaEmpresa(empresaId, req.user?.id, tenantDbFromReq(req));
    if (!loaded) {
      return res.status(404).json({ error: 'Empresa não encontrada' });
    }

    const name = validarArquivo(req, res);
    if (!name) return;

    const parsed = parseBuffer(req.file.buffer, name);
    if (!parsed.itens.length) {
      return res.status(400).json({ error: 'Nenhum produto encontrado na planilha' });
    }
    if (!parsed.meta.colNcm) {
      return res.status(400).json({
        error: 'Não achei coluna de NCM. Cabeçalhos detectados precisam incluir NCM / Classe Fiscal.',
        meta: parsed.meta,
      });
    }

    const rows = parsed.itens.map(rawItemFromParse);
    const client = await pool.connect();
    let loteId;
    try {
      await client.query('BEGIN');
      const loteRes = await client.query(
        `INSERT INTO classificacao_lote (empresa_id, nome_arquivo, total, meta_json, user_id)
         VALUES ($1, $2, $3, $4::jsonb, $5)
         RETURNING id`,
        [
          empresaId,
          name,
          rows.length,
          JSON.stringify({
            ...parsed.meta,
            classificado: false,
            perfil: loaded.perfil,
          }),
          req.user?.id || null,
        ]
      );
      loteId = loteRes.rows[0].id;

      const relPath = salvarArquivoOriginal(loteId, req.file.buffer, name);
      await client.query(`UPDATE classificacao_lote SET arquivo_path = $2 WHERE id = $1`, [
        loteId,
        relPath,
      ]);

      const batchSize = 200;
      for (let i = 0; i < rows.length; i += batchSize) {
        const chunk = rows.slice(i, i + batchSize);
        const values = [];
        const params = [];
        let p = 1;
        chunk.forEach((it, j) => {
          const idx = i + j;
          const cols = itemToDb(loteId, idx, it);
          values.push(
            `($${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++},$${p++})`
          );
          params.push(...cols);
        });
        await client.query(`${INSERT_ITEM_SQL} ${values.join(',')}`, params);
      }
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }

    const stats = await statsLote(loteId);
    res.status(201).json({ id: loteId, empresaId, perfil: loaded.perfil, ...stats, meta: parsed.meta });
  } catch (err) {
    console.error('[classificacao-produtos/upload]', err);
    res.status(500).json({ error: err.message || 'Falha no upload' });
  }
});

/**
 * POST /:id/classificar-automatico
 * Preenche fiscal pelo motor + perfil da empresa (1ª passagem — sobrescreve).
 */
router.post('/:id/classificar-automatico', async (req, res) => {
  try {
    const id = Number(req.params.id);
    // Sempre respeita NCM/campos já editados ou confirmados pelo contador
    const result = await classificarLote(id, req.user?.id, { respeitarManual: true });
    if (result.error) return res.status(result.status || 400).json({ error: result.error });
    res.json(result);
  } catch (err) {
    console.error('[classificacao-produtos/classificar-automatico]', err);
    res.status(500).json({ error: err.message || 'Falha ao classificar' });
  }
});

/**
 * POST /:id/resync
 * Recruza com a Base / motor respeitando campos `manual`.
 */
router.post('/:id/resync', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const result = await classificarLote(id, req.user?.id, { respeitarManual: true });
    if (result.error) return res.status(result.status || 400).json({ error: result.error });
    res.json(result);
  } catch (err) {
    console.error('[classificacao-produtos/resync]', err);
    res.status(500).json({ error: err.message || 'Falha no resync' });
  }
});

/** GET /:id */
router.get('/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const data = await statsLote(id);
    if (!data) return res.status(404).json({ error: 'Lote não encontrado' });
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/** GET /:id/itens */
router.get('/:id/itens', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const status = String(req.query.status || '').trim();
    const offset = Math.max(0, Number(req.query.offset || 0));
    const limit = Math.min(5000, Math.max(1, Number(req.query.limit || 5000)));
    const params = [id];
    let where = 'lote_id = $1';
    if (status) {
      params.push(status);
      where += ` AND status = $${params.length}`;
    }
    params.push(limit, offset);
    const list = await pool.query(
      `SELECT * FROM classificacao_item
       WHERE ${where}
       ORDER BY CASE
                  WHEN regexp_replace(COALESCE(TRIM(ncm_bruto), ''), '[^0-9]', '', 'g') = '' THEN 0
                  ELSE 1
                END,
                regexp_replace(COALESCE(TRIM(ncm_bruto), ''), '[^0-9]', '', 'g') ASC,
                descricao ASC,
                indice ASC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    const data = await statsLote(id);
    res.json({ rows: list.rows.map(rowFromDb).map(comSugestoes), ...data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/** GET /:id/item/:indice */
router.get('/:id/item/:indice', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const indice = Number(req.params.indice);
    const r = await pool.query(
      `SELECT * FROM classificacao_item WHERE lote_id = $1 AND indice = $2`,
      [id, indice]
    );
    if (!r.rows[0]) return res.status(404).json({ error: 'Item não encontrado' });
    const data = await statsLote(id);
    res.json({ item: comSugestoes(rowFromDb(r.rows[0])), ...data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const CAMPOS_EDITAVEIS = {
  cstIcms: 'cst_icms',
  csosn: 'csosn',
  cstPis: 'cst_pis',
  cstCofins: 'cst_cofins',
  cfop: 'cfop',
  cest: 'cest',
  cBenef: 'c_benef',
  cstReforma: 'cst_reforma',
  cClassTrib: 'c_class_trib',
  ibs: 'ibs',
  cbs: 'cbs',
};

const STATUS_PERMITIDOS = ['pendente', 'confirmado', 'duvida', 'ncm_invalido', 'sem_ncm', 'classificado'];

/**
 * Mesma regra da UI (`chaveGrupoLinha`): só 8 dígitos válidos formam grupo;
 * vazio, incompleto ou 00000000 = “sem NCM”.
 * (Não usar digitosNcm do parse aqui — ele faz padStart e muda a chave.)
 */
function digitosChaveGrupo(raw) {
  return String(raw || '').replace(/\D/g, '').slice(0, 8);
}

function ehChaveSemNcm(raw) {
  const d = digitosChaveGrupo(raw);
  return !d || d.length !== 8 || d === '00000000';
}

/**
 * PATCH /:id/grupo/:ncm
 * body: { ncm?, status?, campos?, nota? }
 * :ncm = 8 dígitos do NCM veio, ou `sem` (bloco sem/ incompleto).
 */
router.patch('/:id/grupo/:ncm', async (req, res) => {
  const client = await pool.connect();
  try {
    const id = Number(req.params.id);
    const paramNcm = String(req.params.ncm || '');
    const semGrupo = paramNcm === 'sem' || ehChaveSemNcm(paramNcm);
    const ncmGrupo = semGrupo ? '' : digitosChaveGrupo(paramNcm);
    const { ncm: novoNcmRaw, status, campos, nota } = req.body || {};

    if (status && !STATUS_PERMITIDOS.includes(status)) {
      return res.status(400).json({ error: `status inválido: ${status}` });
    }

    const ctx = await perfilDoLote(id, req.user?.id);
    if (!ctx) return res.status(404).json({ error: 'Lote não encontrado' });

    // Digitos do NCM veio (sem ponto) — alinhado à UI
    const digitosBrutoSql = `regexp_replace(COALESCE(ncm_bruto, ''), '[^0-9]', '', 'g')`;
    const alvo = await client.query(
      semGrupo
        ? `SELECT * FROM classificacao_item
           WHERE lote_id = $1
             AND (
               length(${digitosBrutoSql}) < 8
               OR left(${digitosBrutoSql}, 8) = '00000000'
             )
           ORDER BY indice`
        : `SELECT * FROM classificacao_item
           WHERE lote_id = $1
             AND length(${digitosBrutoSql}) >= 8
             AND left(${digitosBrutoSql}, 8) = $2
           ORDER BY indice`,
      semGrupo ? [id] : [id, ncmGrupo]
    );
    if (!alvo.rows.length) {
      return res.status(404).json({
        error: semGrupo
          ? 'Nenhum produto no bloco sem NCM'
          : `Nenhum produto com NCM veio ${ncmGrupo}`,
      });
    }

    let enriquecido = null;
    let limparNcm = false;
    const temNcmNoBody = novoNcmRaw !== undefined && novoNcmRaw !== null;
    const novoNcm =
      temNcmNoBody && String(novoNcmRaw).trim() !== '' ? digitosNcm(novoNcmRaw) : '';
    if (temNcmNoBody && !novoNcm) {
      limparNcm = true;
    } else if (novoNcm) {
      enriquecido = await enrichOneByNcm(
        pool,
        novoNcm,
        {
          codigoItem: null,
          descricao: '',
          ncmBruto: String(novoNcmRaw),
          linhaOrigem: null,
        },
        ctx.perfil
      );
      if (enriquecido.status === 'ncm_invalido') {
        return res.status(400).json({ error: `NCM ${novoNcm} não existe na tabela oficial vigente` });
      }
    }

    await client.query('BEGIN');
    let alterados = 0;
    for (const linha of alvo.rows) {
      const item = rowFromDb(linha);
      const manual = { ...(linha.manual || {}) };

      if (enriquecido) {
        const ncmVeioOriginal = item.ncmBruto;
        const indiceOriginal = item.indice;
        Object.assign(item, enriquecido, {
          codigoItem: item.codigoItem,
          descricao: item.descricao,
          linhaOrigem: item.linhaOrigem,
          ncmBruto: ncmVeioOriginal,
          // enrichOneByNcm não traz indice — sem isso o UPDATE não acha a linha
          // e a API respondia 200 sem gravar ninguém.
          indice: indiceOriginal,
        });
        item.status = 'confirmado';
        item.alerta = null;
        manual.ncm = true;
        manual.ncmValidado = true;
      } else if (limparNcm) {
        const ncmVeioOriginal = item.ncmBruto;
        item.ncm = '';
        item.ncmFmt = '';
        item.descricaoOficial = '';
        item.ncmBruto = ncmVeioOriginal;
        item.status = 'sem_ncm';
        item.alerta = null;
        item.motivoVazio = 'sem_ncm';
        manual.ncm = true;
        delete manual.ncmValidado;
      }

      for (const [chave, coluna] of Object.entries(CAMPOS_EDITAVEIS)) {
        if (!campos || campos[chave] === undefined) continue;
        item[chave] = String(campos[chave] ?? '').trim();
        manual[coluna] = true;
      }

      if (status) {
        item.status = status;
        if (status === 'confirmado') {
          item.alerta = null;
          manual.ncmValidado = true;
        }
      }

      const upd = await client.query(
        `UPDATE classificacao_item SET
           ncm_bruto=$3, ncm=$4, ncm_fmt=$5, descricao_oficial=$6,
           cst_icms=$7, csosn=$8, cst_pis=$9, cst_cofins=$10, cfop=$11, cest=$12,
           c_benef=$13, cst_reforma=$14, c_class_trib=$15, ibs=$16, cbs=$17,
           base_legal=$18, status=$19, alerta=$20, motivo_vazio=$21, manual=$22,
           nota=COALESCE($23, nota), atualizado_em=NOW()
         WHERE lote_id=$1 AND indice=$2`,
        [
          id,
          item.indice,
          item.ncmBruto,
          item.ncm || null,
          item.ncmFmt,
          item.descricaoOficial,
          item.cstIcms,
          item.csosn || '',
          item.cstPis,
          item.cstCofins,
          item.cfop,
          item.cest,
          item.cBenef,
          item.cstReforma,
          item.cClassTrib,
          item.ibs,
          item.cbs,
          item.baseLegal,
          item.status,
          item.alerta,
          item.motivoVazio || null,
          JSON.stringify(manual),
          nota === undefined ? null : String(nota || '').slice(0, 500),
        ]
      );
      if (upd.rowCount) alterados += 1;
    }
    if (!alterados) {
      await client.query('ROLLBACK');
      return res.status(500).json({
        error: 'Nenhuma linha foi gravada no bloco — tente de novo ou edite o produto',
      });
    }
    await client.query('COMMIT');

    const data = await statsLote(id);
    res.json({ alterados, ncmAplicado: novoNcm || (limparNcm ? '' : ncmGrupo), ...data });
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {}
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

/** PATCH /:id/item/:indice  body: { status?, ncm?, campos? } */
router.patch('/:id/item/:indice', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const indice = Number(req.params.indice);
    const { status, ncm, campos } = req.body || {};

    const ctx = await perfilDoLote(id, req.user?.id);
    if (!ctx) return res.status(404).json({ error: 'Lote não encontrado' });

    const cur = await pool.query(
      `SELECT * FROM classificacao_item WHERE lote_id = $1 AND indice = $2`,
      [id, indice]
    );
    if (!cur.rows[0]) return res.status(404).json({ error: 'Item não encontrado' });
    let item = rowFromDb(cur.rows[0]);
    const manual = { ...(cur.rows[0].manual || {}) };

    if (ncm != null) {
      const rawNcm = String(ncm).trim();
      const ncmVeioOriginal = item.ncmBruto;

      if (!rawNcm) {
        // Desfazer: sem NCM, mantém o que veio na planilha
        item = {
          ...item,
          ncm: '',
          ncmFmt: '',
          descricaoOficial: '',
          ncmBruto: ncmVeioOriginal,
          status: 'sem_ncm',
          alerta: null,
          motivoVazio: 'sem_ncm',
        };
        manual.ncm = true;
        delete manual.ncmValidado;
      } else {
        const digits = digitosNcm(rawNcm);
        const enriched = await enrichOneByNcm(
          pool,
          digits,
          {
            codigoItem: item.codigoItem,
            descricao: item.descricao,
            ncmBruto: ncmVeioOriginal || String(ncm),
            linhaOrigem: item.linhaOrigem,
          },
          ctx.perfil
        );
        item = {
          ...item,
          ...enriched,
          indice: item.indice,
          id: item.id,
          ncmBruto: ncmVeioOriginal || item.ncmBruto,
          status: enriched.status === 'ncm_invalido' ? 'ncm_invalido' : 'confirmado',
        };
        manual.ncm = true;
        manual.ncmValidado = true;
      }
    }

    for (const [chave, coluna] of Object.entries(CAMPOS_EDITAVEIS)) {
      if (!campos || campos[chave] === undefined) continue;
      item[chave] = String(campos[chave] ?? '').trim();
      manual[coluna] = true;
      if (item.status === 'pendente') item.status = 'classificado';
    }

    if (status) {
      const allowed = ['pendente', 'confirmado', 'duvida', 'ncm_invalido', 'classificado', 'sem_ncm'];
      if (!allowed.includes(status)) {
        return res.status(400).json({ error: `status inválido: ${status}` });
      }
      item.status = status;
      if (status === 'confirmado') {
        item.alerta = null;
        manual.ncmValidado = true;
      }
      if (status === 'sem_ncm') {
        delete manual.ncmValidado;
      }
    }

    await pool.query(
      `UPDATE classificacao_item SET
        ncm_bruto = $3, ncm = $4, ncm_fmt = $5, descricao_oficial = $6,
        cst_icms = $7, csosn = $8, cst_pis = $9, cst_cofins = $10, cfop = $11, cest = $12,
        c_benef = $13, cst_reforma = $14, c_class_trib = $15, ibs = $16, cbs = $17,
        base_legal = $18, status = $19, alerta = $20, motivo_vazio = $21,
        manual = $22, atualizado_em = NOW()
       WHERE lote_id = $1 AND indice = $2`,
      [
        id,
        indice,
        item.ncmBruto,
        item.ncm,
        item.ncmFmt,
        item.descricaoOficial,
        item.cstIcms,
        item.csosn || '',
        item.cstPis,
        item.cstCofins,
        item.cfop,
        item.cest,
        item.cBenef,
        item.cstReforma,
        item.cClassTrib,
        item.ibs,
        item.cbs,
        item.baseLegal,
        item.status,
        item.alerta,
        item.motivoVazio || null,
        JSON.stringify(manual),
      ]
    );

    const data = await statsLote(id);
    res.json({ item: { ...item, manual }, ...data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/** GET /:id/export/cliente */
router.get('/:id/export/cliente', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const lote = await pool.query(
      `SELECT nome_arquivo, total, arquivo_path FROM classificacao_lote WHERE id = $1`,
      [id]
    );
    if (!lote.rows[0]) return res.status(404).json({ error: 'Lote não encontrado' });

    const list = await pool.query(
      `SELECT * FROM classificacao_item WHERE lote_id = $1 ORDER BY indice`,
      [id]
    );

    const { buffer, nomeSufixo } = await buildExportParaCliente({
      lote: lote.rows[0],
      rows: list.rows,
    });

    const safe = String(lote.rows[0].nome_arquivo || 'planilha')
      .replace(/\.[^.]+$/, '')
      .replace(/[^\w\-]+/g, '_')
      .slice(0, 80);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${safe}_${nomeSufixo}.xlsx"`
    );
    res.send(buffer);
  } catch (err) {
    console.error('[classificacao-produtos/export/cliente]', err);
    res.status(500).json({ error: err.message });
  }
});

/** GET /:id/export/atual */
router.get('/:id/export/atual', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const lote = await pool.query(
      `SELECT nome_arquivo, total FROM classificacao_lote WHERE id = $1`,
      [id]
    );
    if (!lote.rows[0]) return res.status(404).json({ error: 'Lote não encontrado' });

    const list = await pool.query(
      `SELECT * FROM classificacao_item
        WHERE lote_id = $1
        ORDER BY (ncm IS NULL OR ncm = '') DESC, ncm NULLS FIRST, descricao`,
      [id]
    );

    const buf = await buildExportPlanilhaAtual({ rows: list.rows });

    const safe = String(lote.rows[0].nome_arquivo || 'planilha')
      .replace(/\.[^.]+$/, '')
      .replace(/[^\w\-]+/g, '_')
      .slice(0, 80);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${safe}_planilha_atual.xlsx"`
    );
    res.send(buf);
  } catch (err) {
    console.error('[classificacao-produtos/export/atual]', err);
    res.status(500).json({ error: err.message });
  }
});

/** GET /:id/export — alias → planilha atual */
router.get('/:id/export', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const lote = await pool.query(
      `SELECT nome_arquivo, total FROM classificacao_lote WHERE id = $1`,
      [id]
    );
    if (!lote.rows[0]) return res.status(404).json({ error: 'Lote não encontrado' });

    const list = await pool.query(
      `SELECT * FROM classificacao_item
        WHERE lote_id = $1
        ORDER BY (ncm IS NULL OR ncm = '') DESC, ncm NULLS FIRST, descricao`,
      [id]
    );

    const buf = await buildExportPlanilhaAtual({ rows: list.rows });

    const safe = String(lote.rows[0].nome_arquivo || 'planilha')
      .replace(/\.[^.]+$/, '')
      .replace(/[^\w\-]+/g, '_')
      .slice(0, 80);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${safe}_planilha_atual.xlsx"`);
    res.send(buf);
  } catch (err) {
    console.error('[classificacao-produtos/export]', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
