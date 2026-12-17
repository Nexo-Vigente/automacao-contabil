/**
 * Histórico de importações do Faturamento (chip "Logs").
 *
 * Observação pura: NUNCA deve derrubar nem alterar uma importação. Toda função
 * de gravação (abrirSessao/registrarArquivo/fecharSessao) engole o próprio erro
 * (loga e retorna null) — quem chama não precisa (mas pode, em dobro de segurança)
 * envolver em try/catch.
 *
 * `fat_import_sessao`  — 1 linha por clique em Importar (ou por sessão lógica de
 *   pasta em blocos, correlacionada via metadados.correlationId quando o front manda).
 * `fat_import_arquivo` — 1 linha por arquivo processado, com o MESMO texto de
 *   motivo que o preview já mostrou (não inventar mensagem nova).
 *
 * NÃO mexe em empresa_faturamento_importacao (tabela antiga, carimbo por competência).
 */
const crypto = require('crypto');
const { pool } = require('../../config/database');
const { decryptFaturamentoRow, decryptSensitiveFields } = require('../../utils/encryptFields');
const { resolveUserIdParaNota } = require('./faturamento-user-fk');

/** users.name é cifrado (users: ['name','picture','telegram_chat_id']) — email não é. */
function nomeUsuarioLegivel(nomeCifrado, email) {
  const dec = decryptSensitiveFields('users', { name: nomeCifrado });
  return dec.name || email || null;
}

const ORIGENS_VALIDAS = new Set(['pasta', 'xml', 'api', 'sp_txt', 'sp_csv', 'osasco_csv', 'pgdas', 'manual', 'sieg']);
const RESULTADOS_VALIDOS = new Set(['salva', 'duplicada', 'fora_faturamento', 'cancelamento', 'erro']);

function sha256(conteudo) {
  if (!conteudo || typeof conteudo !== 'string') return null;
  try {
    return crypto.createHash('sha256').update(conteudo, 'utf8').digest('hex');
  } catch {
    return null;
  }
}

function normalizarOrigemSessao(origem) {
  if (!ORIGENS_VALIDAS.has(origem)) throw new Error('Canal de importação desconhecido.');
  return origem;
}

/**
 * Abre uma sessão de importação (1 por clique em Importar).
 * Se `correlationId` vier preenchido (pasta em blocos: front gera 1 id por
 * "rodada" e reenvia em cada bloco), reaproveita a sessão `em_andamento` já
 * aberta para esse (empresa, correlationId) em vez de criar outra — é o que
 * garante "1 sessão com N arquivos" mesmo com vários blocos/lotes HTTP.
 *
 * Nunca lança — falha ao abrir retorna null (import segue sem log).
 */
async function abrirSessao({ empresaId, userId, origem, rotulo, correlationId } = {}) {
  try {
    if (!empresaId) return null;
    const origemNorm = normalizarOrigemSessao(origem);
    if (correlationId) {
      const found = await pool.query(
        `SELECT id FROM fat_import_sessao
          WHERE empresa_id = $1 AND status = 'em_andamento'
            AND metadados->>'correlationId' = $2
          ORDER BY id DESC LIMIT 1`,
        [empresaId, String(correlationId)]
      );
      if (found.rows[0]?.id) return found.rows[0].id;
    }
    const metadados = correlationId ? { correlationId: String(correlationId) } : {};
    const userIdFk = await resolveUserIdParaNota(userId);
    const ins = await pool.query(
      `INSERT INTO fat_import_sessao (empresa_id, user_id, origem, rotulo, metadados)
       VALUES ($1, $2, $3, $4, $5::jsonb)
       RETURNING id`,
      [empresaId, userIdFk, origemNorm, rotulo || null, JSON.stringify(metadados)]
    );
    return ins.rows[0]?.id || null;
  } catch (err) {
    console.warn('[fat-import-log] falha ao abrir sessão:', err.message);
    return null;
  }
}

/**
 * Registra 1 arquivo processado dentro da sessão. `motivo` deve reaproveitar o
 * texto que o preview já mostrou ao usuário — não inventar mensagem nova.
 * `xmlConteudo` só é persistido quando `resultado==='erro'` (retenção — os que
 * entraram já têm o XML na nota; usar `notaIds`).
 *
 * Nunca lança — falha ao gravar retorna null (import segue sem log).
 */
async function registrarArquivo(sessaoId, {
  nomeArquivo,
  conteudo,
  tamanhoBytes,
  docsNoArquivo,
  notasGeradas,
  resultado,
  motivo,
  notaIds,
  chaveAcesso,
  competencia,
  valor,
  xmlConteudo,
} = {}) {
  if (!sessaoId) return null;
  try {
    const resultadoNorm = RESULTADOS_VALIDOS.has(resultado) ? resultado : 'erro';
    const guardarXml = resultadoNorm === 'erro'
      ? (xmlConteudo || conteudo || null)
      : null;
    const ins = await pool.query(
      `INSERT INTO fat_import_arquivo (
         sessao_id, nome_arquivo, sha256, tamanho_bytes,
         docs_no_arquivo, notas_geradas, resultado, motivo,
         nota_ids, chave_acesso, competencia, valor, xml_conteudo
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       RETURNING id`,
      [
        sessaoId,
        nomeArquivo || null,
        sha256(conteudo) || null,
        tamanhoBytes != null ? tamanhoBytes : (conteudo ? Buffer.byteLength(conteudo, 'utf8') : null),
        docsNoArquivo != null ? docsNoArquivo : null,
        notasGeradas != null ? notasGeradas : null,
        resultadoNorm,
        motivo || null,
        Array.isArray(notaIds) && notaIds.length ? notaIds : null,
        chaveAcesso ? String(chaveAcesso).slice(0, 60) : null,
        competencia || null,
        valor != null ? valor : null,
        guardarXml,
      ]
    );
    return ins.rows[0]?.id || null;
  } catch (err) {
    console.warn('[fat-import-log] falha ao registrar arquivo:', err.message);
    return null;
  }
}

/**
 * Fecha a sessão (status final) e recalcula os contadores a partir das linhas
 * de fat_import_arquivo já gravadas (fonte da verdade) — funciona mesmo se
 * algum registrarArquivo() no meio do caminho tiver falhado silenciosamente.
 *
 * Nunca lança — falha ao fechar não afeta o resultado da importação.
 */
async function fecharSessao(sessaoId, { status = 'concluida' } = {}) {
  if (!sessaoId) return null;
  try {
    const r = await pool.query(
      `UPDATE fat_import_sessao SET
         status = $2,
         finalizado_em = NOW(),
         arquivos = (SELECT COUNT(*) FROM fat_import_arquivo WHERE sessao_id = $1),
         docs_lidos = (SELECT COALESCE(SUM(docs_no_arquivo), 0) FROM fat_import_arquivo WHERE sessao_id = $1),
         notas_salvas = (SELECT COALESCE(SUM(notas_geradas), 0) FROM fat_import_arquivo WHERE sessao_id = $1 AND resultado = 'salva'),
         duplicadas = (SELECT COUNT(*) FROM fat_import_arquivo WHERE sessao_id = $1 AND resultado = 'duplicada'),
         fora_faturamento = (SELECT COUNT(*) FROM fat_import_arquivo WHERE sessao_id = $1 AND resultado = 'fora_faturamento'),
         cancelamentos = (SELECT COUNT(*) FROM fat_import_arquivo WHERE sessao_id = $1 AND resultado = 'cancelamento'),
         erros = (SELECT COUNT(*) FROM fat_import_arquivo WHERE sessao_id = $1 AND resultado = 'erro')
       WHERE id = $1
       RETURNING *`,
      [sessaoId, status]
    );
    return r.rows[0] || null;
  } catch (err) {
    console.warn('[fat-import-log] falha ao fechar sessão:', err.message);
    return null;
  }
}

/** Marca como abandonadas sessões que ficaram "em_andamento" (crash/aba fechada). */
async function encerrarSessoesOrfas(empresaId, { minutos = 60 } = {}) {
  try {
    await pool.query(
      `UPDATE fat_import_sessao SET status = 'abortada', finalizado_em = NOW()
        WHERE empresa_id = $1 AND status = 'em_andamento'
          AND iniciado_em < NOW() - ($2 || ' minutes')::interval`,
      [empresaId, String(minutos)]
    );
  } catch (err) {
    console.warn('[fat-import-log] falha ao encerrar sessões órfãs:', err.message);
  }
}

/** GET /faturamento/:empresaId/importacoes?ano=&mes= — sessões, mais recente primeiro. */
async function listarSessoes(empresaId, { ano, mes } = {}) {
  await encerrarSessoesOrfas(empresaId);
  const cond = ['s.empresa_id = $1'];
  const params = [empresaId];
  if (ano && ano !== 'todos') {
    params.push(Number(ano));
    cond.push(`EXTRACT(YEAR FROM s.iniciado_em) = $${params.length}`);
  }
  if (mes && mes !== 'todos') {
    params.push(Number(mes));
    cond.push(`EXTRACT(MONTH FROM s.iniciado_em) = $${params.length}`);
  }
  const r = await pool.query(
    `SELECT s.*, u.name AS usuario_nome, u.email AS usuario_email
       FROM fat_import_sessao s
       LEFT JOIN users u ON u.id = s.user_id
      WHERE ${cond.join(' AND ')}
      ORDER BY s.iniciado_em DESC`,
    params
  );
  return r.rows.map((row) => ({
    id: row.id,
    empresaId: row.empresa_id,
    usuario: nomeUsuarioLegivel(row.usuario_nome, row.usuario_email),
    origem: row.origem,
    rotulo: row.rotulo,
    iniciadoEm: row.iniciado_em,
    finalizadoEm: row.finalizado_em,
    arquivos: row.arquivos,
    docsLidos: row.docs_lidos,
    notasSalvas: row.notas_salvas,
    duplicadas: row.duplicadas,
    foraFaturamento: row.fora_faturamento,
    cancelamentos: row.cancelamentos,
    erros: row.erros,
    status: row.status,
    alarmeDocs: row.docs_lidos > row.notas_salvas,
  }));
}

/** GET /faturamento/:empresaId/importacoes/:sessaoId — arquivos da sessão. */
async function obterSessaoDetalhe(empresaId, sessaoId, { resultado } = {}) {
  const sessaoR = await pool.query(
    `SELECT s.*, u.name AS usuario_nome, u.email AS usuario_email
       FROM fat_import_sessao s
       LEFT JOIN users u ON u.id = s.user_id
      WHERE s.id = $1 AND s.empresa_id = $2`,
    [sessaoId, empresaId]
  );
  const sessao = sessaoR.rows[0];
  if (!sessao) return null;

  const cond = ['sessao_id = $1'];
  const params = [sessaoId];
  if (resultado && RESULTADOS_VALIDOS.has(resultado)) {
    params.push(resultado);
    cond.push(`resultado = $${params.length}`);
  }
  const arquivosR = await pool.query(
    `SELECT id, nome_arquivo, sha256, tamanho_bytes, docs_no_arquivo, notas_geradas,
            resultado, motivo, nota_ids, chave_acesso, competencia, valor,
            (xml_conteudo IS NOT NULL) AS tem_xml_erro, criado_em
       FROM fat_import_arquivo
      WHERE ${cond.join(' AND ')}
      ORDER BY id ASC`,
    params
  );

  return {
    sessao: {
      id: sessao.id,
      empresaId: sessao.empresa_id,
      usuario: nomeUsuarioLegivel(sessao.usuario_nome, sessao.usuario_email),
      origem: sessao.origem,
      rotulo: sessao.rotulo,
      iniciadoEm: sessao.iniciado_em,
      finalizadoEm: sessao.finalizado_em,
      arquivos: sessao.arquivos,
      docsLidos: sessao.docs_lidos,
      notasSalvas: sessao.notas_salvas,
      duplicadas: sessao.duplicadas,
      foraFaturamento: sessao.fora_faturamento,
      cancelamentos: sessao.cancelamentos,
      erros: sessao.erros,
      status: sessao.status,
    },
    arquivos: arquivosR.rows.map((a) => ({
      id: a.id,
      nomeArquivo: a.nome_arquivo,
      sha256: a.sha256,
      tamanhoBytes: a.tamanho_bytes,
      docsNoArquivo: a.docs_no_arquivo,
      notasGeradas: a.notas_geradas,
      resultado: a.resultado,
      motivo: a.motivo,
      notaIds: a.nota_ids || [],
      chaveAcesso: a.chave_acesso,
      competencia: a.competencia,
      valor: a.valor != null ? Number(a.valor) : null,
      podeBaixarXml: !!a.tem_xml_erro || (Array.isArray(a.nota_ids) && a.nota_ids.length > 0),
      alarmeDocs: a.docs_no_arquivo != null && a.notas_geradas != null && a.docs_no_arquivo > a.notas_geradas,
      criadoEm: a.criado_em,
    })),
  };
}

/** GET /faturamento/:empresaId/importacoes/:sessaoId/arquivo/:id/xml */
async function obterArquivoXml(empresaId, sessaoId, arquivoId) {
  const r = await pool.query(
    `SELECT a.* FROM fat_import_arquivo a
       JOIN fat_import_sessao s ON s.id = a.sessao_id
      WHERE a.id = $1 AND a.sessao_id = $2 AND s.empresa_id = $3`,
    [arquivoId, sessaoId, empresaId]
  );
  const arquivo = r.rows[0];
  if (!arquivo) return null;

  if (arquivo.xml_conteudo) {
    return { nomeArquivo: arquivo.nome_arquivo || 'arquivo.xml', xml: arquivo.xml_conteudo };
  }
  const notaIds = Array.isArray(arquivo.nota_ids) ? arquivo.nota_ids : [];
  if (!notaIds.length) return null;

  const notasR = await pool.query(
    `SELECT * FROM empresa_faturamento_notas WHERE id = ANY($1) AND empresa_id = $2`,
    [notaIds, empresaId]
  );
  const xmls = notasR.rows
    .map((row) => decryptFaturamentoRow(row).xml_conteudo)
    .filter(Boolean);
  if (!xmls.length) return null;
  return {
    nomeArquivo: arquivo.nome_arquivo || 'arquivo.xml',
    xml: xmls.length === 1 ? xmls[0] : xmls.join('\n\n'),
  };
}

module.exports = {
  abrirSessao,
  registrarArquivo,
  fecharSessao,
  listarSessoes,
  obterSessaoDetalhe,
  obterArquivoXml,
};
