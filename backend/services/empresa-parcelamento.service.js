/**
 * Parcelamentos tributários por empresa — cadastro na Configuração + regra da auditoria.
 */
const { pool } = require('../config/database');

const TIPOS_PARCELAMENTO = {
  das_sn: 'Parcelamento DAS (Simples Nacional)',
  das_mei: 'Parcelamento DAS (MEI)',
  refis: 'REFIS',
  pert: 'PERT / PERTSN',
  parc_lp: 'Parcelamento LP (PIS/COFINS/IRPJ)',
  outro: 'Outro parcelamento',
};

const TIPOS_VALIDOS = new Set(Object.keys(TIPOS_PARCELAMENTO));

function parseDate(v) {
  if (v == null || v === '') return null;
  const s = String(v).trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  return null;
}

/** Normaliza DATE do PostgreSQL (objeto Date), ISO ou BR para YYYY-MM-DD. */
function toIsoDate(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    const y = v.getUTCFullYear();
    const m = String(v.getUTCMonth() + 1).padStart(2, '0');
    const d = String(v.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const parsed = parseDate(v);
  if (parsed) return parsed;
  return null;
}

function formatBrDate(v) {
  const iso = toIsoDate(v);
  if (!iso) return '—';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function parseMoney(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const s = String(v).trim().replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function competenciaParaData(competencia) {
  if (!competencia || String(competencia).length !== 6) return null;
  const y = Number(competencia.slice(0, 4));
  const m = Number(competencia.slice(4, 6));
  if (!y || m < 1 || m > 12) return null;
  return { ano: y, mes: m, inicio: `${y}-${String(m).padStart(2, '0')}-01` };
}

function vigenteNaCompetencia(row, competencia) {
  if (!row?.ativo) return false;
  const comp = competenciaParaData(competencia);
  if (!comp) return false;

  const ultimoDia = new Date(comp.ano, comp.mes, 0).getDate();
  const fimMes = `${comp.ano}-${String(comp.mes).padStart(2, '0')}-${String(ultimoDia).padStart(2, '0')}`;
  const ini = toIsoDate(row.data_inicio);
  const fim = toIsoDate(row.data_fim);

  if (ini && ini > fimMes) return false;
  if (fim && fim < comp.inicio) return false;
  return true;
}

function rowToApi(row) {
  if (!row) return null;
  return {
    id: row.id,
    ordem: row.ordem,
    tipo: row.tipo,
    tipoLabel: TIPOS_PARCELAMENTO[row.tipo] || row.tipo,
    descricao: row.descricao || '',
    valor_parcela: row.valor_parcela != null ? Number(row.valor_parcela) : null,
    data_inicio: toIsoDate(row.data_inicio) || '',
    data_fim: toIsoDate(row.data_fim) || '',
    ativo: !!row.ativo,
  };
}

function parcelamentoFromPayload(p, ordem) {
  const tipo = TIPOS_VALIDOS.has(String(p?.tipo || '').trim())
    ? String(p.tipo).trim()
    : 'das_sn';
  const dataInicio = parseDate(p?.data_inicio);
  if (!dataInicio) {
    const err = new Error(`Parcelamento ${ordem + 1}: informe a data de início.`);
    err.status = 400;
    throw err;
  }
  return {
    ordem,
    tipo,
    descricao: String(p?.descricao || '').trim() || null,
    valor_parcela: parseMoney(p?.valor_parcela),
    data_inicio: dataInicio,
    data_fim: parseDate(p?.data_fim),
    ativo: !!(p?.ativo ?? p?.ativo_parcelamento ?? true),
  };
}

function tipoEntregaParcelamento(parcelamentoId) {
  return `parc_${Number(parcelamentoId)}`;
}

function parseTipoParcelamento(tipo) {
  const m = String(tipo || '').match(/^parc_(\d+)$/i);
  return m ? Number(m[1]) : null;
}

function labelParcelamento(row) {
  const base = TIPOS_PARCELAMENTO[row.tipo] || 'Parcelamento';
  const extra = row.descricao ? ` — ${row.descricao}` : '';
  return `Parcelamento — ${base}${extra}`;
}

async function listarPorEmpresa(empresaId) {
  const result = await pool.query(
    `SELECT * FROM empresa_parcelamento
     WHERE empresa_id = $1
     ORDER BY ordem ASC, id ASC`,
    [empresaId]
  );
  return result.rows.map(rowToApi);
}

async function buscarPorId(empresaId, parcelamentoId) {
  const result = await pool.query(
    `SELECT * FROM empresa_parcelamento
     WHERE empresa_id = $1 AND id = $2`,
    [empresaId, parcelamentoId]
  );
  return rowToApi(result.rows[0] || null);
}

async function listarAtivosNaCompetencia(empresaId, competencia) {
  const rows = await pool.query(
    `SELECT * FROM empresa_parcelamento
     WHERE empresa_id = $1 AND ativo = true
     ORDER BY ordem ASC, id ASC`,
    [empresaId]
  );
  return rows.rows.filter((r) => vigenteNaCompetencia(r, competencia)).map(rowToApi);
}

async function estadoParcelamento(empresaId, competencia) {
  const todos = await listarPorEmpresa(empresaId);
  const temCadastro = todos.some((p) => p.ativo);
  const result = await pool.query(
    `SELECT * FROM empresa_parcelamento WHERE empresa_id = $1 AND ativo = true ORDER BY ordem ASC, id ASC`,
    [empresaId]
  );
  const itens = result.rows.map((row) => ({
    ...rowToApi(row),
    vigente: vigenteNaCompetencia(row, competencia),
  }));
  const itensVigentes = itens.filter((i) => i.vigente);

  return {
    temCadastro,
    aplica: itensVigentes.length > 0,
    itens,
    itensVigentes,
  };
}

async function sincronizarParcelamentos(empresaId, lista) {
  const arr = Array.isArray(lista) ? lista : [];
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Preserva o id de quem já existe: a guia enviada na auditoria fica em `parc_<id>`;
    // apagar e recriar trocava o id e "sumia" com as guias já validadas.
    const existentes = await client.query(
      'SELECT id FROM empresa_parcelamento WHERE empresa_id = $1',
      [empresaId]
    );
    const idsExistentes = new Set(existentes.rows.map((r) => Number(r.id)));
    const mantidos = [];
    for (let i = 0; i < arr.length; i++) {
      const p = parcelamentoFromPayload(arr[i], i);
      const idPayload = Number(arr[i]?.id);
      const valores = [p.ordem, p.tipo, p.descricao, p.valor_parcela, p.data_inicio, p.data_fim, p.ativo];
      if (Number.isInteger(idPayload) && idsExistentes.has(idPayload) && !mantidos.includes(idPayload)) {
        await client.query(
          `UPDATE empresa_parcelamento
              SET ordem = $3, tipo = $4, descricao = $5, valor_parcela = $6,
                  data_inicio = $7, data_fim = $8, ativo = $9, atualizado_em = NOW()
            WHERE id = $1 AND empresa_id = $2`,
          [idPayload, empresaId, ...valores]
        );
        mantidos.push(idPayload);
      } else {
        const ins = await client.query(
          `INSERT INTO empresa_parcelamento
             (empresa_id, ordem, tipo, descricao, valor_parcela, data_inicio, data_fim, ativo, atualizado_em)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
           RETURNING id`,
          [empresaId, ...valores]
        );
        mantidos.push(Number(ins.rows[0].id));
      }
    }
    await client.query(
      'DELETE FROM empresa_parcelamento WHERE empresa_id = $1 AND NOT (id = ANY($2::int[]))',
      [empresaId, mantidos]
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  return listarPorEmpresa(empresaId);
}

module.exports = {
  TIPOS_PARCELAMENTO,
  TIPOS_VALIDOS,
  tipoEntregaParcelamento,
  parseTipoParcelamento,
  labelParcelamento,
  listarPorEmpresa,
  buscarPorId,
  listarAtivosNaCompetencia,
  estadoParcelamento,
  sincronizarParcelamentos,
  vigenteNaCompetencia,
  toIsoDate,
  formatBrDate,
};
