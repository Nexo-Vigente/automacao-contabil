'use strict';

/**
 * Lote SIEG executado inteiramente no servidor.
 *
 * Antes a fila "uma empresa depois da outra" rodava na página: com a aba em
 * segundo plano ou fechada ninguém iniciava a próxima empresa, e um reinício do
 * backend deixava a empresa "Interrompida" até alguém abrir a tela.
 *
 * Agora:
 * - o lote fica em `sieg_lote` (banco do escritório);
 * - um executor no backend processa a fila em ordem usando o mesmo job da
 *   importação unitária (`iniciarImportacao`);
 * - Parar é um pedido gravado no lote; o executor aborta o job em curso e
 *   encerra a fila;
 * - no boot, `retomarLotesPendentes` reabre cada lote ativo de cada escritório,
 *   reinicia a empresa que o reinício derrubou (até 3 tentativas) e continua;
 * - a tela só lê `obterLote` e mostra o que está acontecendo.
 *
 * Multi-tenant: todo trabalho do executor roda dentro de `runWithTenantContext`
 * do escritório dono do lote e usa o banco desse contexto (`dbTenant`), nunca o tenant padrão.
 */
const { getCentralPool, getTenantPool, getReferenciaPool } = require('../../config/database');
const { runWithTenantContext, getTenantContext, getActiveTenantPool } = require('../../nucleo/tenant/tenant-context');
const siegImport = require('./sieg-import.service');
const siegConfig = require('./sieg-config.service');
const empresasService = require('../../services/empresas.service');
const logger = require('../../utils/logger');

const POLL_MS = 2000;
const PERSISTIR_MS = 15000;
const MAX_TENTATIVAS = 3;
const MAX_EMPRESAS = 500;
const MAX_LINHAS_BASE = 400;
const ESTADOS_ATIVOS = ['rodando', 'parando'];

/** Executores vivos neste processo: `<tenant>:<loteId>`. */
const executando = new Set();

/**
 * Banco do escritório do contexto atual. Sem contexto, falha: o executor nunca
 * pode cair no tenant padrão (S-07) e gravar o lote no escritório errado.
 */
function dbTenant() {
  const db = getActiveTenantPool();
  if (!db) throw new Error('SIEG_LOTE_SEM_CONTEXTO_DE_TENANT');
  return db;
}

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

function erroHttp(status, mensagem) {
  const erro = new Error(mensagem);
  erro.status = status;
  return erro;
}

function chaveTenant() {
  const ctx = getTenantContext();
  return String(ctx?.tenant?.slug || process.env.DEV_TENANT || 'tenant-local');
}

function nomeEmpresa(empresa) {
  const nome = String(empresa?.nome_fantasia || empresa?.razao_social || '').trim();
  return nome || `Empresa #${empresa?.id}`;
}

function validarPedido(pedido = {}) {
  const inicio = String(pedido.inicio || '').slice(0, 10);
  const fim = String(pedido.fim || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(inicio) || !/^\d{4}-\d{2}-\d{2}$/.test(fim)) {
    throw erroHttp(400, 'Informe o período (início e fim) no formato AAAA-MM-DD.');
  }
  if (inicio > fim) throw erroHttp(400, 'A data inicial é depois da data final.');
  const tipos = Array.isArray(pedido.tipos)
    ? [...new Set(pedido.tipos.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 5))]
    : [];
  const sentidos = Array.isArray(pedido.sentidos)
    ? [...new Set(pedido.sentidos.filter((s) => s === 'saida' || s === 'entrada'))]
    : [];
  if (!tipos.length) throw erroHttp(400, 'Escolha ao menos um tipo de documento.');
  if (!sentidos.length) throw erroHttp(400, 'Escolha emitidas, recebidas ou ambas.');
  return { inicio, fim, tipos, sentidos, eventos: pedido.eventos !== false };
}

/** Linhas de log vindas da tela (correção): só texto de exibição, tamanho limitado. */
function sanitizarLinhasBase(linhas) {
  if (!Array.isArray(linhas)) return [];
  const campos = ['chave', 'tipo', 'rotulo', 'texto', 'resultado', 'nota', 'estado'];
  return linhas.slice(-MAX_LINHAS_BASE).map((linha) => {
    const limpa = {};
    for (const campo of campos) {
      if (linha?.[campo] != null) limpa[campo] = String(linha[campo]).slice(0, 500);
    }
    if (Number.isFinite(Number(linha?.t))) limpa.t = Number(linha.t);
    if (linha?.periodo?.inicio && linha?.periodo?.fim) {
      limpa.periodo = { inicio: String(linha.periodo.inicio).slice(0, 10), fim: String(linha.periodo.fim).slice(0, 10) };
    }
    if (Array.isArray(linha?.badges)) limpa.badges = linha.badges.slice(0, 6).map((b) => String(b).slice(0, 40));
    return limpa;
  }).filter((linha) => linha.texto || linha.rotulo);
}

function resultadoVazio() {
  return {
    status: 'aguardando', baixadas: null, entraram: null, jaExistiam: null, erros: null,
    tempoMs: null, iniciadoEm: null, concluidoEm: null, erroMsg: '', linhas: [], prefixo: [],
    jobId: null, jobEstado: null, resumo: null, salvamento: null, tentativas: 0,
  };
}

function linhaAviso(texto, chave) {
  return { t: Date.now(), tipo: 'aviso', rotulo: 'Lote', texto, chave };
}

/** Resultado de uma empresa a partir do job em memória (vivo ou final). */
function resultadoDoJob(base, job) {
  const resumo = job.resumo && typeof job.resumo === 'object' ? job.resumo : null;
  const r = resumo || job;
  const salvos = Number(r.salvos ?? job.salvos ?? 0) || 0;
  const falhas = Number(job.falhas ?? r.falhas ?? 0) || 0;
  const terminou = job.estado && job.estado !== 'rodando';
  let status = 'baixando';
  let erroMsg = '';
  if (terminou) {
    if (job.estado === 'abortado') {
      status = 'pausada';
      erroMsg = 'Parado pelo usuário';
    } else if (job.estado === 'erro' || (falhas > 0 && !(salvos > 0))) {
      status = 'erro';
      erroMsg = job.etapa || (Array.isArray(r.erros) && r.erros[0]?.erro) || 'Falha na importação SIEG';
    } else {
      status = 'ok';
    }
  }
  const agora = Date.now();
  const linhasJob = Array.isArray(job.linhas) ? job.linhas : [];
  return {
    ...base,
    status,
    baixadas: Number(job.baixados ?? r.baixados ?? 0) || 0,
    entraram: salvos,
    jaExistiam: Number(r.duplicadas ?? job.duplicadas ?? 0) || 0,
    erros: falhas,
    tempoMs: base.iniciadoEm ? agora - base.iniciadoEm : null,
    concluidoEm: terminou ? agora : null,
    erroMsg,
    linhas: [...(base.prefixo || []), ...linhasJob],
    jobId: job.jobId || base.jobId,
    jobEstado: job.estado,
    etapa: job.etapa || null,
    salvamento: terminou ? null : (job.salvamento || null),
    resumo: resumo
      ? { ...resumo, divergencias: resumo.divergencias || job.divergencias || [] }
      : (Array.isArray(job.divergencias) ? { divergencias: job.divergencias } : base.resumo),
  };
}

function jobEmMemoria(jobId) {
  if (!jobId) return null;
  try {
    return siegImport.obterProgresso(jobId);
  } catch {
    return null;
  }
}

async function carregar(db, loteId) {
  const { rows } = await db.query('SELECT * FROM sieg_lote WHERE id = $1', [loteId]);
  return rows[0] || null;
}

async function gravarResultado(db, loteId, empresaId, resultado, extras = {}) {
  const sets = ['resultados = jsonb_set(resultados, ARRAY[$2::text], $3::jsonb, true)', 'atualizado_em = now()'];
  const params = [loteId, String(empresaId), JSON.stringify(resultado)];
  for (const [coluna, valor] of Object.entries(extras)) {
    params.push(valor);
    sets.push(`${coluna} = $${params.length}`);
  }
  await db.query(`UPDATE sieg_lote SET ${sets.join(', ')} WHERE id = $1`, params);
}

async function finalizar(db, loteId, status, mensagem = null) {
  await db.query(
    `UPDATE sieg_lote SET status = $2, mensagem = COALESCE($3, mensagem), job_id = NULL,
            concluido_em = now(), atualizado_em = now()
      WHERE id = $1 AND status IN ('rodando', 'parando')`,
    [loteId, status, mensagem],
  );
}

/** Executa uma empresa da fila até o job terminar. Devolve o resultado final. */
async function executarItem(db, lote, item) {
  const empresaId = String(item.empresaId);
  const anterior = lote.resultados?.[empresaId] || resultadoVazio();
  const pedido = item.pedido || lote.pedido;
  const prefixo = [...(item.linhasBase || []), ...(anterior.avisosReinicio || [])];
  const { jobId } = siegImport.iniciarImportacao(lote.usuario_id, Number(empresaId), pedido);
  let resultado = {
    ...resultadoVazio(),
    resumo: item.linhasBase ? anterior.resumo : null,
    tentativas: anterior.tentativas || 0,
    avisosReinicio: anterior.avisosReinicio || [],
    prefixo,
    linhas: prefixo,
    status: 'baixando',
    iniciadoEm: anterior.status === 'baixando' && anterior.iniciadoEm ? anterior.iniciadoEm : Date.now(),
    jobId,
    jobEstado: 'rodando',
  };
  await gravarResultado(db, lote.id, empresaId, resultado, { job_id: jobId });

  let ultimaGravacao = Date.now();
  let pararPedido = false;
  for (;;) {
    await sleep(POLL_MS);
    const job = jobEmMemoria(jobId);
    if (!job) {
      // Não deveria acontecer no mesmo processo (TTL de 30 min após o fim).
      return { ...resultado, status: 'interrompida', erroMsg: 'Job perdido no servidor', jobEstado: 'interrompido' };
    }
    resultado = resultadoDoJob(resultado, job);
    if (job.estado !== 'rodando') return resultado;
    if (!pararPedido) {
      const { rows } = await db.query('SELECT parar_solicitado FROM sieg_lote WHERE id = $1', [lote.id]);
      if (rows[0]?.parar_solicitado) {
        pararPedido = true;
        try { siegImport.abortarJob(jobId); } catch { /* job já terminou */ }
      }
    }
    if (Date.now() - ultimaGravacao >= PERSISTIR_MS) {
      await gravarResultado(db, lote.id, empresaId, resultado);
      ultimaGravacao = Date.now();
    }
  }
}

/**
 * Prepara um lote ativo encontrado no boot: a empresa que estava "baixando"
 * perdeu o job com o reinício. Recomeça a mesma empresa (até 3 tentativas).
 */
async function recuperarDepoisDeReinicio(db, lote) {
  const item = lote.fila[lote.idx];
  if (!item) return;
  const empresaId = String(item.empresaId);
  const r = lote.resultados?.[empresaId];
  if (!r || r.status !== 'baixando') return;
  if (jobEmMemoria(r.jobId)) return;
  const hora = new Date().toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
  if (lote.status === 'parando') {
    await gravarResultado(db, lote.id, empresaId, {
      ...r, status: 'pausada', jobEstado: 'abortado', erroMsg: 'Parado (o servidor reiniciou durante a parada)',
      concluidoEm: Date.now(), salvamento: null,
    }, { job_id: null });
    return;
  }
  const tentativas = (Number(r.tentativas) || 0) + 1;
  if (tentativas >= MAX_TENTATIVAS) {
    const texto = `O servidor reiniciou ${tentativas} vezes durante esta empresa. Ela foi marcada como interrompida e o lote seguiu para a próxima.`;
    await gravarResultado(db, lote.id, empresaId, {
      ...r, status: 'interrompida', jobEstado: 'interrompido', erroMsg: texto, tentativas,
      concluidoEm: Date.now(), salvamento: null,
      linhas: [...(r.linhas || []), linhaAviso(texto, `__reinicio_${tentativas}`)],
    }, { job_id: null, idx: lote.idx + 1 });
    return;
  }
  const aviso = linhaAviso(
    `O servidor reiniciou às ${hora} durante esta empresa. A importação dela recomeçou sozinha (tentativa ${tentativas + 1}); notas que já tinham entrado aparecem como "já existiam".`,
    `__reinicio_${tentativas}`,
  );
  await gravarResultado(db, lote.id, empresaId, {
    ...r, tentativas, avisosReinicio: [...(r.avisosReinicio || []), aviso],
  }, { job_id: null });
}

/** Laço do lote. Roda no contexto do escritório dono do lote. */
async function executarLote(loteId) {
  const chave = `${chaveTenant()}:${loteId}`;
  if (executando.has(chave)) return;
  const db = dbTenant();
  executando.add(chave);
  try {
    for (;;) {
      const lote = await carregar(db, loteId);
      if (!lote || !ESTADOS_ATIVOS.includes(lote.status)) return;
      if (lote.parar_solicitado || lote.status === 'parando') {
        await finalizar(db, loteId, 'parado', 'Lote parado pelo usuário.');
        return;
      }
      const item = lote.fila[lote.idx];
      if (!item) {
        const algumErro = Object.values(lote.resultados || {})
          .some((r) => r?.status === 'erro' || r?.status === 'interrompida');
        await finalizar(db, loteId, 'concluido', algumErro ? 'Lote finalizado com erro.' : 'Lote concluído.');
        return;
      }
      const final = await executarItem(db, lote, item);
      // Avança sempre; se foi Parar, o topo do laço encerra o lote.
      await gravarResultado(db, loteId, item.empresaId, final, { job_id: null, idx: lote.idx + 1 });
    }
  } catch (err) {
    logger.warn('sieg-lote', `lote ${loteId}: ${err.message}`);
    try { await finalizar(db, loteId, 'erro', `O lote parou por uma falha no servidor: ${err.message}`); } catch { /* banco indisponível */ }
  } finally {
    executando.delete(chave);
  }
}

/** Dispara o executor sem prender a requisição, preservando o contexto do escritório. */
function dispararExecutor(loteId, ctx = getTenantContext()) {
  setImmediate(() => {
    const rodar = () => executarLote(loteId);
    (ctx ? runWithTenantContext(ctx, rodar) : rodar()).catch(() => {});
  });
}

async function iniciarLote(userId, { empresaIds, pedido } = {}) {
  const pedidoValido = validarPedido(pedido);
  const ids = [...new Set((Array.isArray(empresaIds) ? empresaIds : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (!ids.length) throw erroHttp(400, 'Selecione ao menos uma empresa para iniciar o lote.');
  if (ids.length > MAX_EMPRESAS) throw erroHttp(400, `No máximo ${MAX_EMPRESAS} empresas por lote.`);
  if (!(await siegConfig.getApiKey())) {
    throw erroHttp(412, 'Integração SIEG não configurada neste escritório. Cadastre a API Key em Configurações → Integrações.');
  }
  const nomes = {};
  for (const id of ids) {
    const empresa = await empresasService.buscarPorId(id, userId);
    if (!empresa) throw erroHttp(404, `Empresa #${id} não encontrada neste escritório.`);
    nomes[String(id)] = nomeEmpresa(empresa);
  }
  const resultados = Object.fromEntries(ids.map((id) => [String(id), resultadoVazio()]));
  let lote;
  try {
    const { rows } = await dbTenant().query(
      `INSERT INTO sieg_lote (usuario_id, pedido, fila, nomes, resultados)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [userId, JSON.stringify(pedidoValido), JSON.stringify(ids.map((id) => ({ empresaId: id }))),
        JSON.stringify(nomes), JSON.stringify(resultados)],
    );
    lote = rows[0];
  } catch (err) {
    if (err.code === '23505') throw erroHttp(409, 'Já existe um lote SIEG em andamento neste escritório. Acompanhe ou pare o lote atual antes de iniciar outro.');
    throw err;
  }
  dispararExecutor(lote.id);
  return obterLote(lote.id);
}

/** Reabre um lote parado/concluído para reimportar o que faltou de uma empresa. */
async function corrigirEmpresa(userId, loteId, { empresaId, pedido, linhasBase } = {}) {
  const pedidoValido = validarPedido(pedido);
  const id = Number(empresaId);
  const lote = await carregar(dbTenant(), loteId);
  if (!lote) throw erroHttp(404, 'Lote não encontrado.');
  if (ESTADOS_ATIVOS.includes(lote.status)) throw erroHttp(409, 'Espere o lote parar ou terminar para reimportar o que faltou.');
  if (!lote.resultados?.[String(id)]) throw erroHttp(404, 'Esta empresa não faz parte do lote.');
  if (!(await empresasService.buscarPorId(id, userId))) throw erroHttp(404, 'Empresa não encontrada.');
  const fila = [...lote.fila, { empresaId: id, pedido: pedidoValido, linhasBase: sanitizarLinhasBase(linhasBase) }];
  const anterior = lote.resultados[String(id)];
  try {
    await dbTenant().query(
      `UPDATE sieg_lote
          SET status = 'rodando', parar_solicitado = false, fila = $2, idx = $3, mensagem = NULL,
              concluido_em = NULL, atualizado_em = now(),
              resultados = jsonb_set(resultados, ARRAY[$4::text], $5::jsonb, true)
        WHERE id = $1`,
      [loteId, JSON.stringify(fila), fila.length - 1, String(id),
        JSON.stringify({ ...anterior, status: 'aguardando', tentativas: 0, avisosReinicio: [] })],
    );
  } catch (err) {
    if (err.code === '23505') throw erroHttp(409, 'Já existe um lote SIEG em andamento neste escritório.');
    throw err;
  }
  dispararExecutor(loteId);
  return obterLote(loteId);
}

async function pararLote(loteId) {
  const { rows } = await dbTenant().query(
    `UPDATE sieg_lote SET parar_solicitado = true, status = 'parando', atualizado_em = now()
      WHERE id = $1 AND status IN ('rodando', 'parando') RETURNING job_id`,
    [loteId],
  );
  if (!rows.length) {
    const lote = await carregar(dbTenant(), loteId);
    if (!lote) throw erroHttp(404, 'Lote não encontrado.');
    return obterLote(loteId);
  }
  if (rows[0].job_id) {
    try { siegImport.abortarJob(rows[0].job_id); } catch { /* job já terminou */ }
  }
  // Sem executor vivo (ex.: reinício no meio): encerra direto.
  if (!executando.has(`${chaveTenant()}:${loteId}`)) dispararExecutor(loteId);
  return obterLote(loteId);
}

/** Estado que a tela mostra. Linhas de log só da empresa em curso e das pedidas. */
function publicar(lote, { detalhe = [] } = {}) {
  const ativo = ESTADOS_ATIVOS.includes(lote.status);
  const atual = ativo ? lote.fila[lote.idx] : null;
  const atualId = atual ? String(atual.empresaId) : null;
  const pedirLinhas = new Set([...(detalhe || []).map(String), ...(atualId ? [atualId] : [])]);
  const resultados = {};
  for (const [id, r] of Object.entries(lote.resultados || {})) {
    let saida = r;
    if (ativo && id === atualId && r.status === 'baixando') {
      const job = jobEmMemoria(r.jobId || lote.job_id);
      if (job) saida = resultadoDoJob(r, job);
      else if (r.iniciadoEm) saida = { ...r, tempoMs: Date.now() - r.iniciadoEm };
    }
    const { prefixo, avisosReinicio, ...visivel } = saida;
    resultados[id] = {
      ...visivel,
      linhas: pedirLinhas.has(id) ? (visivel.linhas || []) : [],
      temLinhas: Array.isArray(visivel.linhas) && visivel.linhas.length > 0,
    };
  }
  const empresasUnicas = [...new Set(lote.fila.map((item) => String(item.empresaId)))];
  return {
    id: Number(lote.id),
    status: lote.status,
    pedido: lote.pedido,
    filaIds: empresasUnicas,
    nomes: lote.nomes || {},
    idx: lote.idx,
    empresaAtualId: atualId,
    pararSolicitado: !!lote.parar_solicitado,
    mensagem: lote.mensagem,
    iniciadoEm: new Date(lote.iniciado_em).getTime(),
    concluidoEm: lote.concluido_em ? new Date(lote.concluido_em).getTime() : null,
    agora: Date.now(),
    resultados,
  };
}

async function obterLote(loteId, opts = {}) {
  const lote = await carregar(dbTenant(), loteId);
  if (!lote) throw erroHttp(404, 'Lote não encontrado.');
  return publicar(lote, opts);
}

/** O lote ativo do escritório ou, sem ativo, o mais recente. */
async function obterLoteAtual(opts = {}) {
  const { rows } = await dbTenant().query(
    `SELECT * FROM sieg_lote
      ORDER BY (status IN ('rodando', 'parando')) DESC, id DESC LIMIT 1`,
  );
  return rows[0] ? publicar(rows[0], opts) : null;
}

async function listarHistorico({ limite = 20 } = {}) {
  const { rows } = await dbTenant().query(
    `SELECT id, status, pedido, fila, nomes, iniciado_em, concluido_em,
            (SELECT jsonb_object_agg(k, jsonb_build_object('status', v->>'status'))
               FROM jsonb_each(resultados) AS e(k, v)) AS status_por_empresa
       FROM sieg_lote ORDER BY id DESC LIMIT $1`,
    [Math.min(Math.max(Number(limite) || 20, 1), 100)],
  );
  return rows.map((row) => ({
    id: Number(row.id),
    status: row.status,
    pedido: row.pedido,
    total: new Set(row.fila.map((item) => String(item.empresaId))).size,
    iniciadoEm: new Date(row.iniciado_em).getTime(),
    concluidoEm: row.concluido_em ? new Date(row.concluido_em).getTime() : null,
    resultados: row.status_por_empresa || {},
  }));
}

async function excluirDoHistorico(loteId) {
  const { rowCount } = await dbTenant().query(
    "DELETE FROM sieg_lote WHERE id = $1 AND status NOT IN ('rodando', 'parando')",
    [loteId],
  );
  if (!rowCount) throw erroHttp(409, 'Só é possível remover lotes que já terminaram.');
  return { ok: true };
}

/**
 * Boot: reabre os lotes ativos de todos os escritórios ativos.
 * Cada escritório roda no próprio contexto — nada atravessa tenants.
 */
async function retomarLotesPendentes() {
  const central = getCentralPool();
  let escritorios = [];
  try {
    const { rows } = await central.query(
      "SELECT id, slug, nome, database_name FROM escritorios WHERE status = 'ativo' AND database_name IS NOT NULL",
    );
    escritorios = rows;
  } catch (err) {
    logger.warn('sieg-lote', `retomada: não listei escritórios (${err.message})`);
    return { retomados: 0 };
  }
  let retomados = 0;
  for (const escritorio of escritorios) {
    const tenantPool = getTenantPool(escritorio.database_name);
    const ctx = {
      tenantPool,
      tenant: escritorio,
      db: { central, referencia: getReferenciaPool(), tenant: tenantPool },
    };
    try {
      await runWithTenantContext(ctx, async () => {
        const { rows } = await dbTenant().query(
          "SELECT * FROM sieg_lote WHERE status IN ('rodando', 'parando') ORDER BY id",
        );
        for (const lote of rows) {
          await recuperarDepoisDeReinicio(dbTenant(), lote);
          dispararExecutor(lote.id, ctx);
          retomados += 1;
          console.log(`[sieg-lote] [${escritorio.slug}] lote ${lote.id} retomado após reinício`);
        }
      });
    } catch (err) {
      // 42P01: escritório sem a tabela (migration ainda não aplicada) — nada a retomar.
      if (err.code !== '42P01') {
        logger.warn('sieg-lote', `[${escritorio.slug}] retomada falhou: ${err.message}`);
      }
    }
  }
  return { retomados };
}

module.exports = {
  iniciarLote, pararLote, corrigirEmpresa, obterLote, obterLoteAtual, listarHistorico,
  excluirDoHistorico, retomarLotesPendentes, executarLote,
  _internos: { resultadoDoJob, validarPedido, sanitizarLinhasBase, recuperarDepoisDeReinicio, executando },
};
