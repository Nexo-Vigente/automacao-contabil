/**
 * Re-cifra dados legados (PBKDF2) → v2 (HKDF) nas tabelas quentes das empresas.
 *
 * Percorre todos os escritórios ATIVOS (banco central) e, no banco de cada tenant,
 * re-cifra os campos sensíveis de `escritorio_responsavel` e `empresas`.
 *
 * SEGURO:
 *  - Só toca valor no formato LEGADO (pareceCifrado && !"v2:"). Texto puro e "v2" são pulados.
 *  - Antes de gravar, DECIFRA o legado e VERIFICA o round-trip do novo ciphertext.
 *    Se o decrypt do legado falhar (ex.: cifrado com outra chave), o valor é DEIXADO como está.
 *  - Transação por tenant (rollback em erro de infra).
 *
 * Uso:
 *   node scripts/seguranca/recifrar-hkdf.js            # DRY-RUN (padrão): só conta, não grava
 *   node scripts/seguranca/recifrar-hkdf.js --aplicar  # grava (dentro de transação)
 */
require('dotenv').config({ path: require('path').join(__dirname, '../../.env') });

const { getCentralPool, getTenantPool } = require('../../config/conexao');
const { encrypt, decrypt } = require('../../utils/encryption');
const { SENSITIVE_FIELDS, pareceCifrado } = require('../../utils/encryptFields');

const APLICAR = process.argv.includes('--aplicar');

// Colunas cifradas por tabela. escritorio_responsavel tem, além do mapa, os _enc/pfx
// decifrados manualmente em buildSerproConfigFromRow (o caminho quente por request).
const TABELAS = {
  escritorio_responsavel: [
    ...SENSITIVE_FIELDS.escritorio_responsavel,
    'serpro_consumer_key_enc',
    'serpro_consumer_secret_enc',
    'pfx_criptografado',
  ],
  empresas: SENSITIVE_FIELDS.empresas,
};

function ehLegado(val) {
  if (val == null || val === '') return false;
  const s = String(val);
  return pareceCifrado(s) && !s.startsWith('v2:');
}

/** Devolve o novo ciphertext (v2) ou lança se não for seguro re-cifrar. */
function recifra(val) {
  const s = String(val);
  const plain = decrypt(s);
  if (plain === s) throw new Error('decrypt do legado falhou (chave diferente?)');
  const novo = encrypt(plain);
  if (decrypt(novo) !== plain) throw new Error('round-trip do novo ciphertext falhou');
  return novo;
}

async function migrarTabela(pool, tabela, colunas, slug, stats) {
  let rows;
  try {
    rows = (await pool.query(`SELECT id, ${colunas.join(', ')} FROM ${tabela}`)).rows;
  } catch (e) {
    console.log(`    [${slug}] ${tabela}: pulada (${e.message.slice(0, 50)})`);
    return;
  }
  for (const row of rows) {
    const patch = {};
    for (const col of colunas) {
      if (!ehLegado(row[col])) continue;
      try {
        patch[col] = recifra(row[col]);
        stats.campos += 1;
      } catch (e) {
        stats.pulados += 1;
        console.log(`    ⚠️  [${slug}] ${tabela}#${row.id}.${col}: ${e.message}`);
      }
    }
    const keys = Object.keys(patch);
    if (!keys.length) continue;
    stats.linhas += 1;
    if (APLICAR) {
      await pool.query(
        `UPDATE ${tabela} SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`,
        [row.id, ...keys.map((k) => patch[k])]
      );
    }
  }
}

async function main() {
  console.log(APLICAR ? '=== APLICAR (grava) ===' : '=== DRY-RUN (padrão: não grava) ===');
  const central = getCentralPool();
  const { rows: escs } = await central.query(
    "SELECT id, slug, database_name FROM escritorios WHERE status='ativo' ORDER BY id"
  );
  const total = { campos: 0, linhas: 0, pulados: 0 };

  for (const e of escs) {
    if (!e.database_name) continue;
    const pool = getTenantPool(e.database_name);
    const stats = { campos: 0, linhas: 0, pulados: 0 };
    if (APLICAR) await pool.query('BEGIN');
    try {
      for (const [tabela, colunas] of Object.entries(TABELAS)) {
        await migrarTabela(pool, tabela, colunas, e.slug, stats);
      }
      if (APLICAR) await pool.query('COMMIT');
    } catch (err) {
      if (APLICAR) await pool.query('ROLLBACK').catch(() => {});
      console.error(`  [${e.slug}] ERRO → rollback: ${err.message}`);
      continue;
    }
    console.log(
      `  [${e.slug}] ${APLICAR ? 're-cifrados' : 'a re-cifrar'}: ${stats.campos} campos em ${stats.linhas} linhas` +
        (stats.pulados ? ` · ${stats.pulados} pulados` : '')
    );
    total.campos += stats.campos;
    total.linhas += stats.linhas;
    total.pulados += stats.pulados;
  }

  console.log(
    `\n=== TOTAL: ${total.campos} campos / ${total.linhas} linhas` +
      (total.pulados ? ` · ${total.pulados} pulados` : '') +
      (APLICAR ? ' (gravado)' : ' (dry-run — nada gravado)') +
      ' ==='
  );
  process.exit(0);
}

main().catch((e) => {
  console.error('ERRO:', e.message);
  process.exit(1);
});
