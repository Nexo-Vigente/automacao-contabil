/**
 * Importa o TEXTO das leis (data/base_legal/federal/*.txt) → legal_documents.conteudo_texto.
 *
 * Contexto: `popular-base-juridica.js` insere só metadados (conteudo_texto = NULL), então o
 * painel de Leis do Consultor fica vazio (filtro tem_texto). Aqui ligamos cada .txt à lei pelo
 * nome do arquivo (TIPO_NUMERO_ANO.txt, ex.: LC_123_2006.txt → tipo LC, numero 123, ano 2006).
 *
 * Uso: node scripts/popular-texto-leis.js          (simulação)
 *      node scripts/popular-texto-leis.js --apply   (aplica)
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const path = require('path');
const { poolReferencia: pool } = require('../config/database');

const APLICAR = process.argv.includes('--apply');
const DIR = path.join(__dirname, '..', 'data', 'base_legal', 'federal');

async function run() {
  if (!fs.existsSync(DIR)) {
    console.error(`❌ Pasta ausente: ${DIR}`);
    process.exit(1);
  }

  const arquivos = fs.readdirSync(DIR).filter((f) => f.endsWith('.txt'));
  console.log(`\n=== Importar texto de leis — ${APLICAR ? 'APLICANDO' : 'SIMULAÇÃO'} (${arquivos.length} arquivos) ===\n`);

  let ok = 0;
  let semMatch = 0;

  for (const arq of arquivos) {
    const m = arq.match(/^(EC|LC|LCP|LEI)_(\d+)_(\d{4})\.txt$/i);
    if (!m) {
      console.log(`? ${arq} — nome fora do padrão`);
      semMatch += 1;
      continue;
    }
    const tipo = m[1].toUpperCase();
    const numeroDigitos = m[2];
    const ano = Number(m[3]);
    const texto = fs.readFileSync(path.join(DIR, arq), 'utf8').trim();

    const alvo = await pool.query(
      `SELECT id, titulo FROM legal_documents
        WHERE tipo = $1 AND replace(numero, '.', '') = $2 AND ano = $3 LIMIT 1`,
      [tipo, numeroDigitos, ano]
    );
    if (alvo.rows.length === 0) {
      console.log(`✗ ${arq} — sem lei correspondente`);
      semMatch += 1;
      continue;
    }

    const { id, titulo } = alvo.rows[0];
    console.log(`✓ ${arq} → #${id} ${titulo.slice(0, 42)} (${(texto.length / 1024).toFixed(0)} KB)`);
    if (APLICAR) {
      await pool.query(
        `UPDATE legal_documents SET conteudo_texto = $1, caminho_arquivo = $2, updated_at = NOW() WHERE id = $3`,
        [texto, `data/base_legal/federal/${arq}`, id]
      );
    }
    ok += 1;
  }

  if (APLICAR) {
    const r = await pool.query(
      `SELECT COUNT(*)::int AS n FROM legal_documents
       WHERE categoria = 'FEDERAL' AND conteudo_texto IS NOT NULL AND length(trim(conteudo_texto)) > 0`
    );
    console.log(`\nResumo: ${ok} casados, ${semMatch} sem match. FEDERAL com texto: ${r.rows[0].n}`);
  } else {
    console.log(`\nResumo: ${ok} casados, ${semMatch} sem match. (simulação — rode com --apply)`);
  }
  console.log('');
  await pool.end();
}

run()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error('ERRO:', e.message);
    process.exit(1);
  });
