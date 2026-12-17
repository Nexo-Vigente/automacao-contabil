/**
 * Serviço: sócios da empresa com dados e-Social (pró-labore).
 */
const { pool } = require('../config/database');
const {
  encryptSensitiveFields,
  decryptSocioRows,
} = require('../utils/encryptFields');

const ESOCIAL_DEFAULT = {
  ativo: false,
  pro_labore_mensal: null,
  data_inicio: null,
  nis: '',
  cbo: '',
  categoria: '722',
};

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

function parseDate(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    return v.toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  return null;
}

function parseMoney(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const s = String(v).trim().replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function rowToEsocial(row) {
  if (!row) return { ...ESOCIAL_DEFAULT };
  return {
    ativo: !!row.ativo_esocial,
    pro_labore_mensal: row.pro_labore_mensal != null ? Number(row.pro_labore_mensal) : null,
    data_inicio: parseDate(row.data_inicio_esocial),
    nis: row.nis || '',
    cbo: row.cbo || '',
    categoria: row.categoria_esocial || '722',
  };
}

function socioFromQsaItem(s, ordem) {
  const es = s?.esocial || {};
  const cpf = onlyDigits(s?.cnpj_cpf_do_socio || s?.cpf).slice(0, 11);
  return {
    ordem,
    nome: String(s?.nome_socio || s?.nome || '').trim(),
    cpf: cpf || null,
    qualificacao: String(s?.qualificacao_socio || '').trim() || null,
    data_entrada: parseDate(s?.data_entrada_sociedade),
    pais: String(s?.pais || 'BRASIL').trim() || 'BRASIL',
    ativo_esocial: !!(es.ativo ?? es.ativo_esocial),
    pro_labore_mensal: parseMoney(es.pro_labore_mensal),
    data_inicio_esocial: parseDate(es.data_inicio ?? es.data_inicio_esocial),
    nis: onlyDigits(es.nis).slice(0, 11) || null,
    cbo: onlyDigits(es.cbo).slice(0, 6) || null,
    categoria_esocial: String(es.categoria || es.categoria_esocial || '722').slice(0, 3),
  };
}

async function listarPorEmpresa(empresaId) {
  const result = await pool.query(
    `SELECT * FROM empresa_socios
     WHERE empresa_id = $1
     ORDER BY ordem ASC, id ASC`,
    [empresaId]
  );
  return decryptSocioRows(result.rows);
}

/**
 * Mescla dados e-Social salvos na tabela com o QSA da empresa.
 */
async function mesclarEsocialNoQsa(empresaId, qsa) {
  const socios = await listarPorEmpresa(empresaId);
  const qsaArr = Array.isArray(qsa) ? qsa : [];
  if (!qsaArr.length && socios.length) {
    return socios.map((row) => ({
      nome_socio: row.nome,
      qualificacao_socio: row.qualificacao || '',
      data_entrada_sociedade: parseDate(row.data_entrada) || '',
      cnpj_cpf_do_socio: row.cpf || '',
      pais: row.pais || 'BRASIL',
      esocial: rowToEsocial(row),
    }));
  }
  return qsaArr.map((s, i) => {
    const byOrdem = socios.find((r) => r.ordem === i);
    const cpf = onlyDigits(s.cnpj_cpf_do_socio || s.cpf);
    const byCpf = cpf.length === 11
      ? socios.find((r) => onlyDigits(r.cpf) === cpf)
      : null;
    const row = byOrdem || byCpf;
    const esocial = row
      ? rowToEsocial(row)
      : { ...ESOCIAL_DEFAULT, ...(s.esocial || {}) };
    return { ...s, esocial };
  });
}

function nomeChave(v) {
  return String(v || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** CPF do QSA: completo (11) ou o miolo de 6 dígitos que a Receita mostra (***123456**). */
function cpfConfere(cpfGravado, cpfQsa) {
  const g = onlyDigits(cpfGravado);
  const q = onlyDigits(cpfQsa);
  if (!g || !q) return false;
  if (q.length === 11) return g === q;
  if (q.length === 6) return g === q || (g.length === 11 && g.slice(3, 9) === q);
  return false;
}

/**
 * Sincroniza os sócios da empresa com o QSA sem apagar registros existentes.
 *
 * Antes era DELETE + INSERT: todo salvamento da Configuração (que manda a ficha inteira,
 * com o QSA) recriava os sócios só com as colunas antigas. Perdia dados_json (nascimento,
 * sexo, raça, endereço…), matrícula, cargo e rubrica, gravava o CPF mascarado da Receita
 * (6 dígitos) e, pelo ON DELETE, apagava o pró-labore mensal e soltava os recibos do eSocial.
 *
 * Agora:
 *  - casa cada item do QSA com o sócio existente (CPF completo → miolo do CPF → nome → posição);
 *  - atualiza só o que é do QSA (nome, qualificação, entrada, país, ordem). O CPF só troca
 *    quando o QSA traz o CPF completo; nunca troca um CPF completo por um mascarado;
 *  - NÃO toca nos campos do eSocial de quem já existe (a Configuração não os edita e
 *    mandaria um rascunho velho por cima do que foi salvo no eSocial);
 *  - insere quem é novo no QSA;
 *  - quem saiu do QSA: apaga só se não tem nada do eSocial; senão fica, com ativo_esocial = false.
 */
async function sincronizarDeQsa(empresaId, qsa) {
  const qsaArr = Array.isArray(qsa) ? qsa : [];
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const atuais = decryptSocioRows((await client.query(
      'SELECT * FROM empresa_socios WHERE empresa_id = $1 ORDER BY ordem ASC, id ASC FOR UPDATE',
      [empresaId]
    )).rows);

    const usados = new Set();
    const par = new Array(qsaArr.length).fill(null);
    const livre = (r) => !usados.has(r.id);
    // 1ª passada: identificação forte (CPF, depois nome).
    qsaArr.forEach((item, i) => {
      const cpf = item?.cnpj_cpf_do_socio || item?.cpf;
      const nome = nomeChave(item?.nome_socio || item?.nome);
      const row = atuais.find((r) => livre(r) && cpfConfere(r.cpf, cpf))
        || (nome ? atuais.find((r) => livre(r) && nomeChave(r.nome) === nome) : null);
      if (row) { par[i] = row; usados.add(row.id); }
    });
    // 2ª passada: mesma posição (ex.: nome corrigido à mão na Configuração).
    qsaArr.forEach((item, i) => {
      if (par[i]) return;
      const row = atuais.find((r) => livre(r) && r.ordem === i);
      if (row) { par[i] = row; usados.add(row.id); }
    });

    for (let i = 0; i < qsaArr.length; i++) {
      const s = socioFromQsaItem(qsaArr[i], i);
      const row = par[i];
      if (row) {
        const cpfAtual = onlyDigits(row.cpf);
        const cpfNovo = onlyDigits(s.cpf);
        const cpf = cpfNovo.length === 11 ? cpfNovo : (cpfAtual || cpfNovo || null);
        const enc = encryptSensitiveFields('empresa_socios', { nome: s.nome || row.nome, cpf });
        await client.query(
          `UPDATE empresa_socios SET
             ordem = $1, nome = $2, cpf = $3, qualificacao = COALESCE($4, qualificacao),
             data_entrada = COALESCE($5, data_entrada), pais = COALESCE($6, pais), atualizado_em = NOW()
           WHERE id = $7`,
          [i, enc.nome, enc.cpf, s.qualificacao, s.data_entrada, s.pais, row.id]
        );
        continue;
      }
      const enc = encryptSensitiveFields('empresa_socios', { nome: s.nome, cpf: s.cpf, nis: s.nis });
      await client.query(
        `INSERT INTO empresa_socios (
          empresa_id, ordem, nome, cpf, qualificacao, data_entrada, pais,
          ativo_esocial, pro_labore_mensal, data_inicio_esocial, nis, cbo, categoria_esocial
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          empresaId, s.ordem, enc.nome, enc.cpf, s.qualificacao, s.data_entrada, s.pais,
          s.ativo_esocial, s.pro_labore_mensal, s.data_inicio_esocial, enc.nis, s.cbo, s.categoria_esocial,
        ]
      );
    }

    for (const row of atuais.filter(livre)) {
      const dados = row.dados_json && typeof row.dados_json === 'object' ? row.dados_json : {};
      const vinculos = await client.query(
        `SELECT (SELECT COUNT(*) FROM empresa_prolabore_mensal WHERE socio_id = $1)
              + (SELECT COUNT(*) FROM esocial_eventos WHERE socio_id = $1) AS n`,
        [row.id]
      );
      const temEsocial = row.ativo_esocial || Object.keys(dados).length > 0 || Number(vinculos.rows[0]?.n) > 0;
      if (temEsocial) {
        await client.query(
          'UPDATE empresa_socios SET ativo_esocial = false, ordem = $2, atualizado_em = NOW() WHERE id = $1',
          [row.id, qsaArr.length + row.ordem]
        );
      } else {
        await client.query('DELETE FROM empresa_socios WHERE id = $1', [row.id]);
      }
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Remove bloco esocial antes de gravar QSA na tabela empresas (fonte canônica: empresa_socios).
 */
function qsaSemEsocial(qsa) {
  if (!Array.isArray(qsa)) return qsa;
  return qsa.map(({ esocial, ...rest }) => rest);
}

module.exports = {
  ESOCIAL_DEFAULT,
  listarPorEmpresa,
  mesclarEsocialNoQsa,
  sincronizarDeQsa,
  qsaSemEsocial,
  rowToEsocial,
  cpfConfere,
  nomeChave,
};
