/**
 * Persistência do resultado da BrasilAPI (CNPJ) no tenant.
 * Só grava consultas OK — falha de rede/API não fica no banco (próximo PDF tenta de novo).
 */
function digitosCnpj(cnpj) {
  return String(cnpj || '').replace(/\D/g, '').slice(0, 14);
}

function entryFromRow(row) {
  if (!row) return null;
  const codigo = row.codigo_natureza_juridica != null
    ? Number(row.codigo_natureza_juridica)
    : null;
  return {
    codigo: Number.isFinite(codigo) && codigo > 0 ? codigo : null,
    ok: row.ok !== false,
    regimeResolved: true,
    fromDb: true,
    opcaoSimples: row.opcao_pelo_simples == null ? null : !!row.opcao_pelo_simples,
    opcaoMei: row.opcao_pelo_mei == null ? null : !!row.opcao_pelo_mei,
    regimeRaw: row.regime_tributario ?? null,
  };
}

/**
 * @param {import('pg').Pool} pool
 * @param {string} cnpj14
 * @returns {Promise<object|null>}
 */
async function ler(pool, cnpj14) {
  if (!pool) return null;
  const dig = digitosCnpj(cnpj14);
  if (dig.length !== 14) return null;
  try {
    const r = await pool.query(
      `SELECT cnpj, codigo_natureza_juridica, opcao_pelo_simples, opcao_pelo_mei,
              regime_tributario, ok
         FROM cnpj_consulta_cache
        WHERE cnpj = $1`,
      [dig],
    );
    return entryFromRow(r.rows[0]);
  } catch (err) {
    if (err?.code === '42P01') return null; // tabela ainda não criada
    console.warn('[cnpj-consulta-cache] ler falhou', dig, err?.message || err);
    return null;
  }
}

/**
 * @param {import('pg').Pool} pool
 * @param {string} cnpj14
 * @param {object} entry — resultado de obterNaturezaCnpj
 */
async function gravar(pool, cnpj14, entry) {
  if (!pool || !entry || entry.ok === false) return;
  const dig = digitosCnpj(cnpj14);
  if (dig.length !== 14) return;
  try {
    await pool.query(
      `INSERT INTO cnpj_consulta_cache (
         cnpj, codigo_natureza_juridica, opcao_pelo_simples, opcao_pelo_mei,
         regime_tributario, ok, fonte, consultado_em
       ) VALUES ($1, $2, $3, $4, $5::jsonb, TRUE, 'brasilapi', NOW())
       ON CONFLICT (cnpj) DO UPDATE SET
         codigo_natureza_juridica = EXCLUDED.codigo_natureza_juridica,
         opcao_pelo_simples = EXCLUDED.opcao_pelo_simples,
         opcao_pelo_mei = EXCLUDED.opcao_pelo_mei,
         regime_tributario = EXCLUDED.regime_tributario,
         ok = TRUE,
         fonte = EXCLUDED.fonte,
         consultado_em = NOW()`,
      [
        dig,
        entry.codigo,
        entry.opcaoSimples,
        entry.opcaoMei,
        JSON.stringify(entry.regimeRaw === undefined ? null : entry.regimeRaw),
      ],
    );
  } catch (err) {
    if (err?.code === '42P01') return;
    console.warn('[cnpj-consulta-cache] gravar falhou', dig, err?.message || err);
  }
}

module.exports = { ler, gravar, digitosCnpj, entryFromRow };
