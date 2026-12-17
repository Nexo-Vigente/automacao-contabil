/**
 * Proveniencia documental das notas que chegaram ao Faturamento.
 *
 * `empresa_faturamento_notas.origem` descreve o MODELO do documento
 * (NFS-e/NF-e/NFC-e/SAT), nao necessariamente o canal pelo qual ele entrou.
 * O resolvedor compartilhado prioriza proveniência gravada junto do documento,
 * seguido pelo log legado e pelas origens de ingestão inequívocas.
 * Nao inferir XML/SIEG/TXT pelo modelo fiscal.
 */

const { CANAIS, canalDaOrigem, resolverCanal } = require('../../financeiro/faturamento-proveniencia');
const FONTES_NOTA = Object.freeze([...CANAIS, 'nao_identificada', 'todas']);
const FONTES_SET = new Set(FONTES_NOTA);

function normalizarFonteNota(fonte) {
  const valor = String(fonte || 'todas').trim().toLowerCase();
  if (!FONTES_SET.has(valor)) {
    const err = new Error(`Fonte inválida. Use ${FONTES_NOTA.join(', ')}.`);
    err.status = 400;
    throw err;
  }
  return valor;
}

function fonteDoLog(origem) {
  return canalDaOrigem(origem);
}

function somenteDigitos(valor) {
  return String(valor || '').replace(/\D/g, '');
}

function textoChave(valor) {
  return String(valor || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Identidade economica conservadora. Chave de acesso prevalece. Sem ela, a
 * composicao so deduplica quando ha numero, contraparte, data e valor; se
 * faltar qualquer elemento, preserva o id da linha para nao fundir notas por
 * palpite.
 */
function chaveDocumentalNota(nota) {
  const chave = somenteDigitos(nota?.chave_acesso);
  if (chave.length >= 20) return `chave:${chave}`;

  const dados = nota?.dados_parseados || {};
  const sentido = String(nota?.sentido || '').toLowerCase();
  const numero = textoChave(nota?.numero_nfse);
  const contraparte = sentido === 'tomada'
    ? somenteDigitos(
      dados.cnpjPrestador || dados.cpfPrestador || nota?.prestador_documento,
    )
    : somenteDigitos(nota?.tomador_doc || dados.cnpjTomador || dados.cpfTomador);
  const data = String(nota?.data_emissao || nota?.data_competencia || '').slice(0, 10);
  const valorNumero = Number(nota?.valor_servico);
  const valor = Number.isFinite(valorNumero) ? Math.abs(valorNumero).toFixed(2) : '';
  if (!numero || !contraparte || !data || !valor) return `linha:${nota?.id}`;
  return `doc:${sentido}|${numero}|${contraparte}|${data}|${valor}`;
}

/** SQL base: anexa `_fonte_importacao` sem reclassificar o modelo fiscal. */
function sqlNotasComFonte({ periodoAno = false, periodoIntervalo = false } = {}) {
  const filtroPeriodo = periodoIntervalo
    ? 'n.competencia >= $2 AND n.competencia <= $3'
    : (periodoAno ? 'n.competencia LIKE $2' : 'n.competencia = $2');
  const sentidoParam = periodoIntervalo ? '$4' : '$3';
  return `
    WITH canais AS (
      SELECT DISTINCT ON (nota_id)
        nota_id,
        CASE
          WHEN s.origem = 'sieg' THEN 'sieg'
          WHEN s.origem = 'sp_txt' THEN 'txt'
          WHEN s.origem = 'sp_csv' THEN 'csv'
          WHEN s.origem = 'osasco_csv' THEN 'csv'
          WHEN s.origem IN ('api', 'manual', 'pgdas', 'csv', 'txt') THEN s.origem
          WHEN s.origem IN ('xml', 'pasta') THEN 'xml'
          ELSE 'nao_identificada'
        END AS fonte
      FROM fat_import_arquivo a
      JOIN fat_import_sessao s ON s.id = a.sessao_id
      CROSS JOIN LATERAL UNNEST(COALESCE(a.nota_ids, '{}'::integer[])) AS ids(nota_id)
      WHERE s.empresa_id = $1
        AND a.resultado IN ('salva', 'cancelamento')
      ORDER BY
        nota_id,
        CASE s.origem WHEN 'sieg' THEN 1 WHEN 'sp_txt' THEN 2 WHEN 'xml' THEN 3 WHEN 'pasta' THEN 4 ELSE 9 END,
        a.id
    )
    SELECT n.*, COALESCE(canal.fonte, 'nao_identificada') AS _fonte_importacao
    FROM empresa_faturamento_notas n
    LEFT JOIN canais canal ON canal.nota_id = n.id
    WHERE n.empresa_id = $1 AND ${filtroPeriodo}
      AND n.sentido = ${sentidoParam}
    ORDER BY n.data_emissao NULLS LAST, n.id`;
}

function filtrarFonte(notas, fonte) {
  const normalizada = normalizarFonteNota(fonte);
  if (normalizada === 'todas') return [...notas];
  return notas.filter((nota) => resolverCanal(nota) === normalizada);
}

/**
 * Escolhe uma unica linha por documento. Se alguma via ja esta no razao, ela
 * vira a canonica; assim clicar XML e depois SIEG nunca soma a mesma nota.
 * Duplicidade historica ja postada e apenas reportada — nao se apaga lote.
 */
function selecionarCanonicas(notasTodas, notasFonte, idsNoRazao = new Set()) {
  const grupos = new Map();
  for (const nota of notasTodas) {
    const chave = chaveDocumentalNota(nota);
    if (!grupos.has(chave)) grupos.set(chave, []);
    grupos.get(chave).push(nota);
  }

  const selecionadas = [];
  const duplicadas = [];
  const vistas = new Set();
  for (const nota of notasFonte) {
    const chave = chaveDocumentalNota(nota);
    if (vistas.has(chave)) continue;
    vistas.add(chave);
    const grupo = grupos.get(chave) || [nota];
    const jaPostadas = grupo.filter((item) => idsNoRazao.has(Number(item.id)));
    const candidatasDaFonte = grupo.filter((item) => (
      notasFonte.some((selecionada) => Number(selecionada.id) === Number(item.id))
    ));
    const canonica = (jaPostadas.length ? jaPostadas : candidatasDaFonte)
      .slice()
      .sort((a, b) => Number(a.id) - Number(b.id))[0];

    if (canonica && candidatasDaFonte.some((item) => Number(item.id) === Number(canonica.id))) {
      selecionadas.push(canonica);
    }
    for (const item of grupo) {
      if (Number(item.id) === Number(canonica.id)) continue;
      duplicadas.push({
        notaId: item.id,
        canonicaId: canonica.id,
        documento: item.numero_nfse || item.chave_acesso || null,
        fonte: item._fonte_importacao,
        jaNoRazao: idsNoRazao.has(Number(item.id)),
      });
    }
  }

  return { selecionadas, duplicadas };
}

function resumoPorFonte(notas, idsNoRazao = new Set()) {
  const vazio = () => ({ documentos: 0, valor: 0, lancados: 0, valorLancado: 0 });
  const resumo = { ...Object.fromEntries(CANAIS.map((canal) => [canal, vazio()])), naoIdentificada: vazio(), todas: vazio() };
  for (const nota of notas) {
    const canal = resolverCanal(nota);
    const fonte = canal === 'nao_identificada'
      ? 'naoIdentificada'
      : canal;
    const valor = Number(nota.valor_servico || 0);
    if (resumo[fonte]) {
      resumo[fonte].documentos += 1;
      resumo[fonte].valor = Math.round((resumo[fonte].valor + valor) * 100) / 100;
      if (idsNoRazao.has(Number(nota.id))) {
        resumo[fonte].lancados += 1;
        resumo[fonte].valorLancado = Math.round((resumo[fonte].valorLancado + valor) * 100) / 100;
      }
    }
    resumo.todas.documentos += 1;
    resumo.todas.valor = Math.round((resumo.todas.valor + valor) * 100) / 100;
    if (idsNoRazao.has(Number(nota.id))) {
      resumo.todas.lancados += 1;
      resumo.todas.valorLancado = Math.round((resumo.todas.valorLancado + valor) * 100) / 100;
    }
  }
  return resumo;
}

module.exports = {
  FONTES_NOTA,
  normalizarFonteNota,
  fonteDoLog,
  chaveDocumentalNota,
  sqlNotasComFonte,
  filtrarFonte,
  selecionarCanonicas,
  resumoPorFonte,
};
