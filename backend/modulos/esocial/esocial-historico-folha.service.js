/**
 * Histórico de folha baixado do eSocial — somente leitura, grátis (webservice do eSocial).
 *
 * Pela EMPRESA, mês a mês (a busca por sócio gastava ~14 acessos por sócio
 * em janelas de recepção e não mostrava nada até terminar):
 *   1. Para cada competência, consulta os Ids do S-5011 (totalizador das contribuições, gerado
 *      no fechamento S-1299) pela consulta "Empregador" (MOD §7.7.13, perApur AAAA-MM).
 *      1 acesso = 1 mês resolvido: "tem fechamento" ou "sem fechamento" (406).
 *   2. Baixa os S-5011 encontrados, até 50 por acesso (MOD §7.8.12). O último acesso do dia
 *      fica reservado ao download quando há Ids esperando.
 *   3. Lê do S-5011 a base de INSS por categoria: sócios (721/722) × demais trabalhadores.
 *
 * Regras do eSocial (MOD §7.7.7 / §7.8.7): proibido do dia 1 ao 7; 10 acessos por dia por
 * empresa (consulta + download somados); uma solicitação por vez. Quando o limite do dia
 * acaba, o progresso fica salvo e o usuário continua no dia seguinte.
 */
const { pool } = require('../../config/database');
const { encryptSensitiveFields } = require('../../utils/encryptFields');
const empresasService = require('../../services/empresas.service');
const empresaCertificado = require('../serpro/empresa-certificado.service');
const {
  isSandbox,
  bloqueioConsultaIdentificadores,
  consultarIdentificadoresEmpregador,
  solicitarDownloadEventosPorId,
  erroRespostaDownload,
} = require('./esocial-transmissao.service');

const LIMITE_DIARIO = 10;
const LOCK_MINUTOS = 20;
// O eSocial devolveu 308 numa segunda chamada feita em menos de um segundo. Pausa entre acessos
// e 1 nova tentativa para os códigos que o MOD v1.16 §7.7.17 manda "tentar mais tarde".
const PAUSA_ENTRE_ACESSOS_MS = 3000;
const PAUSA_RETENTATIVA_MS = 20000;
const CODIGOS_TEMPORARIOS = new Set([301, 307, 308, 309, 310]);
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

const TIPO_POR_RAIZ = {
  evtRemun: 'S-1200',
  evtPgtos: 'S-1210',
  evtBasesTrab: 'S-5001',
  evtIrrfBenef: 'S-5002',
  evtExclusao: 'S-3000',
  evtTSVInicio: 'S-2300',
  evtTSVAltContr: 'S-2306',
  evtTSVTermino: 'S-2399',
};

function onlyDigits(v) { return String(v || '').replace(/\D/g, ''); }
function num(v) { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0; }
function round2(n) { return Math.round(n * 100) / 100; }
function tag(xml, nome) { const m = String(xml || '').match(new RegExp(`<${nome}>([^<]*)</${nome}>`)); return m ? m[1].trim() : null; }

/** Data/hora de Brasília no formato do eSocial (AAAA-MM-DDTHH:mm:ss). */
function dhBrasilia(d) {
  const f = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).format(d);
  return f.replace(' ', 'T');
}
function diaBrasilia(d = new Date()) { return dhBrasilia(d).slice(0, 10); }
/** Interpreta "AAAA-MM-DDTHH:mm:ss[.fff]" como horário de Brasília (UTC−3). */
function parseDhBrasilia(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/);
  if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] + 3, +m[5], +m[6]));
}

function normalizarCompetencia(v) {
  const m = String(v || '').match(/^(\d{4})-?(\d{2})$/);
  if (!m || +m[2] < 1 || +m[2] > 12) return null;
  return `${m[1]}-${m[2]}`;
}

/** Lê um evento baixado: tipo, competência e valores de folha. */
function lerEventoFolha(xml) {
  const s = String(xml || '');
  const raiz = (s.match(/<(evt[A-Za-z0-9]+)\b[^>]*\bId="/) || [])[1] || null;
  const tipo = TIPO_POR_RAIZ[raiz] || raiz;
  const perApur = tag(s, 'perApur');
  const indApuracao = Number(tag(s, 'indApuracao') || 1);
  const out = {
    tipo,
    competencia: perApur && /^\d{4}-\d{2}$/.test(perApur) ? perApur : null,
    indApuracao,
    cpf: onlyDigits(tag(s, 'cpfTrab')),
    valorRemuneracao: null,
    baseInss: null,
    inssSegurado: null,
    reciboExcluido: null,
  };
  if (tipo === 'S-1200') {
    // Só o período de apuração (infoPerApur); diferenças de períodos anteriores ficam fora.
    let total = 0;
    const blocos = s.match(/<infoPerApur>[\s\S]*?<\/infoPerApur>/g) || [];
    for (const b of blocos) {
      for (const v of b.match(/<vrRubr>[^<]*<\/vrRubr>/g) || []) total += num(v.replace(/<\/?vrRubr>/g, ''));
    }
    out.valorRemuneracao = round2(total);
  } else if (tipo === 'S-5001') {
    let base = 0;
    let descontado = 0;
    const re = /<infoBaseCS>([\s\S]*?)<\/infoBaseCS>/g;
    let m;
    while ((m = re.exec(s)) !== null) {
      const ind13 = tag(m[1], 'ind13');
      const tp = Number(tag(m[1], 'tpValor'));
      const valor = num(tag(m[1], 'valor'));
      if (ind13 && ind13 !== '0') continue;
      if (tp === 11) base += valor;          // base de cálculo da CP normal
      if (tp === 21) descontado += valor;    // valor descontado do segurado
    }
    const vrDescSeg = s.match(/<vrDescSeg>([^<]*)<\/vrDescSeg>/g) || [];
    const somaDesc = vrDescSeg.reduce((acc, v) => acc + num(v.replace(/<\/?vrDescSeg>/g, '')), 0);
    out.baseInss = round2(base);
    out.inssSegurado = round2(somaDesc || descontado);
  } else if (tipo === 'S-3000') {
    out.reciboExcluido = tag(s, 'nrRecEvt');
  }
  return out;
}

// ─── Cota diária (compartilhada com a verificação do S-1000) ────────────────
async function acessosHoje(empresaId) {
  const r = await pool.query('SELECT acessos FROM esocial_download_cota WHERE empresa_id = $1 AND dia = $2', [empresaId, diaBrasilia()]);
  return Number(r.rows[0]?.acessos || 0);
}
async function registrarAcesso(empresaId) {
  await pool.query(
    `INSERT INTO esocial_download_cota (empresa_id, dia, acessos) VALUES ($1, $2, 1)
     ON CONFLICT (empresa_id, dia) DO UPDATE SET acessos = esocial_download_cota.acessos + 1`,
    [empresaId, diaBrasilia()]
  );
}
async function marcarLimiteEsgotado(empresaId) {
  await pool.query(
    `INSERT INTO esocial_download_cota (empresa_id, dia, acessos) VALUES ($1, $2, $3)
     ON CONFLICT (empresa_id, dia) DO UPDATE SET acessos = GREATEST(esocial_download_cota.acessos, $3)`,
    [empresaId, diaBrasilia(), LIMITE_DIARIO]
  );
}
async function travar(empresaId) {
  const dia = diaBrasilia();
  await pool.query(
    'INSERT INTO esocial_download_cota (empresa_id, dia, acessos) VALUES ($1, $2, 0) ON CONFLICT DO NOTHING',
    [empresaId, dia]
  );
  const r = await pool.query(
    `UPDATE esocial_download_cota SET em_execucao_desde = NOW()
     WHERE empresa_id = $1 AND dia = $2
       AND (em_execucao_desde IS NULL OR em_execucao_desde < NOW() - ($3 || ' minutes')::interval)
     RETURNING 1`,
    [empresaId, dia, String(LOCK_MINUTOS)]
  );
  return r.rowCount > 0;
}
async function destravar(empresaId) {
  await pool.query('UPDATE esocial_download_cota SET em_execucao_desde = NULL WHERE empresa_id = $1', [empresaId]);
}
async function emExecucao(empresaId) {
  const r = await pool.query(
    `SELECT 1 FROM esocial_download_cota WHERE empresa_id = $1
       AND em_execucao_desde > NOW() - ($2 || ' minutes')::interval LIMIT 1`,
    [empresaId, String(LOCK_MINUTOS)]
  );
  return r.rowCount > 0;
}

// ─── S-5011: totalizador das contribuições da empresa ───────────────
/** Categorias de sócio no eSocial: 721 (diretor/sócio com remuneração) e 722 (sem FGTS). */
const CATEG_SOCIO = new Set(['721', '722']);
const CAMPOS_BASE_CP = ['vrBcCp00', 'vrBcCp15', 'vrBcCp20', 'vrBcCp25', 'vrSuspBcCp00', 'vrSuspBcCp15', 'vrSuspBcCp20', 'vrSuspBcCp25'];

/**
 * Lê o S-5011 (evtCS): base de INSS por categoria, somada em sócios × demais trabalhadores,
 * e o INSS descontado dos segurados (infoCPSeg/vrDescCP).
 */
function lerS5011(xml) {
  const s = String(xml || '');
  const perApur = tag(s, 'perApur');
  const out = {
    tipo: /<evtCS\b/.test(s) ? 'S-5011' : null,
    competencia: perApur && /^\d{4}-\d{2}$/.test(perApur) ? perApur : null,
    indApuracao: Number(tag(s, 'indApuracao') || 1),
    baseSocios: 0,
    baseEmpregados: 0,
    baseTotal: 0,
    inssSegurados: 0,
  };
  const re = /<basesRemun>([\s\S]*?)<\/basesRemun>/g;
  let m;
  while ((m = re.exec(s)) !== null) {
    const codCateg = tag(m[1], 'codCateg');
    const bloco = (m[1].match(/<basesCp>([\s\S]*?)<\/basesCp>/) || [])[1] || '';
    const base = CAMPOS_BASE_CP.reduce((a, c) => a + num(tag(bloco, c)), 0);
    if (CATEG_SOCIO.has(String(codCateg))) out.baseSocios += base;
    else out.baseEmpregados += base;
  }
  for (const v of s.match(/<vrDescCP>[^<]*<\/vrDescCP>/g) || []) out.inssSegurados += num(v.replace(/<\/?vrDescCP>/g, ''));
  out.baseSocios = round2(out.baseSocios);
  out.baseEmpregados = round2(out.baseEmpregados);
  out.baseTotal = round2(out.baseSocios + out.baseEmpregados);
  out.inssSegurados = round2(out.inssSegurados);
  return out;
}

/** Competências AAAA-MM de ini a fim, inclusive. */
function listaCompetencias(ini, fim) {
  const out = [];
  let [a, m] = ini.split('-').map(Number);
  const [af, mf] = fim.split('-').map(Number);
  while (a < af || (a === af && m <= mf)) {
    out.push(`${a}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) { m = 1; a += 1; }
  }
  return out;
}

/** Competência mais recente que pode ter S-5011: o mês anterior ao atual (Brasília). */
function ultimaCompetenciaPossivel(agora = new Date()) {
  const [a, m] = diaBrasilia(agora).split('-').map(Number);
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, '0')}`;
}

/**
 * Escolhe a ação seguinte da fila. Regra de cota: o último acesso do dia é reservado ao
 * download quando há Ids encontrados e ainda não baixados (senão eles esperariam um dia).
 */
function proximaAcao({ meses, acessosRestantes }) {
  const aBaixar = meses.filter((x) => x.status === 'encontrado').flatMap((x) => x.ids_evento || []);
  const aConsultar = meses.filter((x) => x.status === 'pendente');
  if (acessosRestantes <= 0) return { tipo: 'limite' };
  if (aBaixar.length && (acessosRestantes === 1 || aBaixar.length >= 50 || !aConsultar.length)) {
    return { tipo: 'baixar', ids: aBaixar.slice(0, 50) };
  }
  if (aConsultar.length) return { tipo: 'consultar', competencia: aConsultar[0].competencia };
  return { tipo: 'fim' };
}

async function mesesDaEmpresa(empresaId) {
  return (await pool.query(
    'SELECT * FROM esocial_folha_empresa_mes WHERE empresa_id = $1 ORDER BY competencia', [empresaId]
  )).rows.map((r) => ({ ...r, ids_evento: Array.isArray(r.ids_evento) ? r.ids_evento : [] }));
}

async function atualizarMes(empresaId, competencia, campos) {
  const chaves = Object.keys(campos);
  const sets = chaves.map((k, i) => `${k} = $${i + 3}${k === 'ids_evento' ? '::jsonb' : ''}`);
  const vals = chaves.map((k) => (k === 'ids_evento' ? JSON.stringify(campos[k]) : campos[k]));
  await pool.query(
    `UPDATE esocial_folha_empresa_mes SET ${sets.join(', ')}, atualizado_em = NOW()
      WHERE empresa_id = $1 AND competencia = $2`,
    [empresaId, competencia, ...vals]
  );
}

async function gravarS5011(empresaId, arq, lido) {
  const enc = encryptSensitiveFields('esocial_historico_folha', { xml: arq.xml });
  await pool.query(
    `INSERT INTO esocial_historico_folha
       (empresa_id, socio_id, evento_id, tipo_evento, competencia, ind_apuracao,
        valor_remuneracao, base_inss, inss_segurado, nr_recibo, xml)
     VALUES ($1,NULL,$2,'S-5011',$3,$4,$5,$5,$6,$7,$8)
     ON CONFLICT (empresa_id, evento_id) DO NOTHING`,
    [empresaId, arq.id, lido.competencia, lido.indApuracao, lido.baseTotal, lido.inssSegurados, arq.nrRecibo, enc.xml]
  );
}

/** Consulta os Ids de S-5011 de uma competência. 406 = não há (competência não fechada). */
async function consultarIdsS5011(empresa, competencia, cred) {
  const r = await consultarIdentificadoresEmpregador({
    cnpj: empresa.cnpj, tpEvt: 'S-5011', perApur: competencia, credenciais: cred, ambiente: 'producao',
  });
  if (r.cdResposta === 406) return [];
  if (r.cdResposta !== 201 && r.cdResposta !== 203) throw erroRespostaDownload(r.cdResposta, r.descResposta);
  return r.eventos.map((e) => e.id).filter(Boolean);
}

async function executarFila(empresaId, userId) {
  if (!(await travar(empresaId))) return;
  try {
    const empresa = await empresasService.buscarPorId(empresaId, userId);
    const cred = await empresaCertificado.obterCredenciaisAtivas(empresaId, userId);
    if (!cred?.pfxBuffer) {
      for (const x of (await mesesDaEmpresa(empresaId)).filter((y) => y.status === 'pendente' || y.status === 'encontrado')) {
        await atualizarMes(empresaId, x.competencia, { mensagem: 'Empresa sem certificado A1 ativo. Cadastre o certificado e tente de novo.' });
      }
      return;
    }
    let retentou = false;
    for (;;) {
      const meses = await mesesDaEmpresa(empresaId);
      const acao = proximaAcao({ meses, acessosRestantes: LIMITE_DIARIO - await acessosHoje(empresaId) });
      if (acao.tipo === 'limite' || acao.tipo === 'fim') return;
      try {
        await esperar(PAUSA_ENTRE_ACESSOS_MS);
        await registrarAcesso(empresaId);
        if (acao.tipo === 'consultar') {
          const ids = await consultarIdsS5011(empresa, acao.competencia, cred);
          await atualizarMes(empresaId, acao.competencia, ids.length
            ? { status: 'encontrado', ids_evento: ids, mensagem: null, consultado_em: new Date() }
            : { status: 'sem_fechamento', ids_evento: [], mensagem: null, consultado_em: new Date() });
        } else {
          const ret = await solicitarDownloadEventosPorId({ cnpj: empresa.cnpj, ids: acao.ids, credenciais: cred });
          const lidos = new Map();
          for (const arq of ret.arquivos) {
            if (arq.cdResposta !== 201 || !arq.id || !arq.xml) continue;
            const lido = lerS5011(arq.xml);
            if (lido.tipo !== 'S-5011') continue;
            await gravarS5011(empresaId, arq, lido);
            lidos.set(arq.id, lido);
          }
          // Cada mês fica com o S-5011 mais recente (o Id carrega data/hora de geração).
          for (const x of meses.filter((y) => y.status === 'encontrado')) {
            const pedidos = x.ids_evento.filter((id) => acao.ids.includes(id));
            if (!pedidos.length) continue;
            const recebidos = pedidos.filter((id) => lidos.has(id)).sort().reverse();
            if (!recebidos.length) {
              await atualizarMes(empresaId, x.competencia, {
                status: 'erro', mensagem: 'O eSocial não devolveu o arquivo do S-5011 deste mês no download.',
              });
              continue;
            }
            const l = lidos.get(recebidos[0]);
            await atualizarMes(empresaId, x.competencia, {
              status: 'baixado', evento_id: recebidos[0], ids_evento: [], mensagem: null,
              base_total: l.baseTotal, base_socios: l.baseSocios, base_empregados: l.baseEmpregados,
              inss_segurados: l.inssSegurados,
            });
          }
        }
        retentou = false;
      } catch (e) {
        if (CODIGOS_TEMPORARIOS.has(e.cdResposta) && !retentou) {
          retentou = true; // falha temporária do eSocial: espera e tenta o mesmo passo 1 vez
          await esperar(PAUSA_RETENTATIVA_MS);
          continue;
        }
        if (e.codigo === 'ESOCIAL_LIMITE_DIARIO') { await marcarLimiteEsgotado(empresaId); return; }
        const msg = CODIGOS_TEMPORARIOS.has(e.cdResposta)
          ? `O eSocial falhou do lado dele (código ${e.cdResposta}) duas vezes seguidas. Nada se perdeu: clique em "Continuar consulta" mais tarde.`
          : e.codigo === 'ESOCIAL_CONSULTA_DIAS_1_A_7'
            ? `O eSocial não permite esta consulta do dia 1 ao 7. Continue a partir de ${bloqueioConsultaIdentificadores() || 'dia 8'}.`
            : String(e.message || 'Erro ao consultar o eSocial.').slice(0, 400);
        if (acao.tipo === 'consultar') {
          await atualizarMes(empresaId, acao.competencia, { status: 'erro', mensagem: msg });
        } else {
          for (const x of (await mesesDaEmpresa(empresaId)).filter((y) => y.status === 'encontrado' && y.ids_evento.some((id) => acao.ids.includes(id)))) {
            await atualizarMes(empresaId, x.competencia, { mensagem: msg });
          }
        }
        return;
      }
    }
  } finally {
    await destravar(empresaId);
  }
}

/**
 * Começa (ou continua) a consulta do histórico. Retorna na hora; a execução segue em segundo
 * plano dentro do contexto do escritório (AsyncLocalStorage da requisição).
 */
async function iniciarConsulta(empresaId, userId, { competenciaIni, competenciaFim, modoOperacao } = {}) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;
  const falha = (msg, status = 409) => { const err = new Error(msg); err.status = status; return err; };
  if (isSandbox(modoOperacao)) throw falha('O histórico de folha é uma consulta real ao eSocial e só funciona com o Ambiente em Produção (Configuração do escritório).');
  const liberaEm = bloqueioConsultaIdentificadores();
  if (liberaEm) throw falha(`O eSocial não permite esta consulta do dia 1 ao dia 7 de cada mês. Tente a partir de ${liberaEm}.`);
  if (await emExecucao(empresaId)) throw falha('A consulta desta empresa já está em andamento.');
  if (await acessosHoje(empresaId) >= LIMITE_DIARIO) throw falha('O limite de 10 acessos por dia do eSocial já foi usado hoje para esta empresa. Continue amanhã.', 429);

  const ini = normalizarCompetencia(competenciaIni);
  let fim = normalizarCompetencia(competenciaFim);
  if (!ini || !fim) throw falha('Informe o período (competência inicial e final).', 400);
  const teto = ultimaCompetenciaPossivel();
  if (fim > teto) fim = teto;
  if (ini > fim) throw falha('A competência inicial é depois da final (o mês atual ainda não tem fechamento).', 400);
  const comps = listaCompetencias(ini, fim);
  if (comps.length > 60) throw falha('Período máximo: 60 meses.', 400);

  for (const c of comps) {
    await pool.query(
      `INSERT INTO esocial_folha_empresa_mes (empresa_id, competencia) VALUES ($1, $2)
       ON CONFLICT (empresa_id, competencia) DO NOTHING`, [empresaId, c]
    );
  }
  // Mês com erro volta para a fila; o que já foi encontrado mantém os Ids para o download.
  await pool.query(
    `UPDATE esocial_folha_empresa_mes
        SET status = CASE WHEN jsonb_array_length(ids_evento) > 0 THEN 'encontrado' ELSE 'pendente' END,
            mensagem = NULL, atualizado_em = NOW()
      WHERE empresa_id = $1 AND competencia = ANY($2::text[]) AND status = 'erro'`,
    [empresaId, comps]
  );
  await pool.query('UPDATE esocial_folha_empresa_mes SET mensagem = NULL WHERE empresa_id = $1 AND status = $2', [empresaId, 'encontrado']);

  executarFila(empresaId, userId).catch((e) => console.error('[eSocial histórico folha]', e.message));
  return obterHistorico(empresaId, userId, { competenciaIni: ini, competenciaFim: fim });
}

/** Tabela mês a mês da empresa: S-5011 baixado + pró-labore enviado pela própria plataforma. */
async function obterHistorico(empresaId, userId, { competenciaIni, competenciaFim } = {}) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;
  const todos = await mesesDaEmpresa(empresaId);
  let ini = normalizarCompetencia(competenciaIni);
  let fim = normalizarCompetencia(competenciaFim);
  if (!ini || !fim) {
    ini = todos[0]?.competencia || null;
    fim = todos[todos.length - 1]?.competencia || null;
  }
  const porComp = new Map(todos.map((x) => [x.competencia, x]));

  const plataforma = (await pool.query(
    `SELECT ev.competencia, SUM(pm.valor) AS valor, SUM(pm.inss_socio) AS inss
       FROM esocial_eventos ev
       JOIN empresa_prolabore_mensal pm ON pm.socio_id = ev.socio_id AND pm.competencia = ev.competencia
      WHERE ev.empresa_id = $1 AND ev.socio_id IS NOT NULL AND ev.competencia IS NOT NULL
        AND ev.passo_id IN ('l1_transmitir','l1_consultar') AND ev.nr_recibo IS NOT NULL
        AND COALESCE(ev.modo_operacao, 'producao') = 'producao'
      GROUP BY ev.competencia`, [empresaId]
  )).rows;
  const platPorComp = new Map(plataforma.map((r) => [String(r.competencia).slice(0, 7), r]));

  const meses = ini && fim ? listaCompetencias(ini, fim).map((c) => {
    const x = porComp.get(c);
    const p = platPorComp.get(c);
    const n = (v) => (v != null ? Number(v) : null);
    return {
      competencia: c,
      status: x?.status || 'nao_consultado',
      mensagem: x?.mensagem || null,
      baseTotal: n(x?.base_total),
      baseSocios: n(x?.base_socios),
      baseEmpregados: n(x?.base_empregados),
      inssSegurados: n(x?.inss_segurados),
      plataforma: p ? { valor: n(p.valor), inss: n(p.inss) } : null,
    };
  }) : [];

  const contar = (st) => meses.filter((m) => m.status === st).length;
  return {
    empresaId,
    competenciaIni: ini,
    competenciaFim: fim,
    ultimaCompetenciaPossivel: ultimaCompetenciaPossivel(),
    emExecucao: await emExecucao(empresaId),
    acessosHoje: await acessosHoje(empresaId),
    limiteDiario: LIMITE_DIARIO,
    bloqueadoAte: bloqueioConsultaIdentificadores(),
    resumo: {
      total: meses.length,
      prontos: contar('baixado') + contar('sem_fechamento'),
      baixados: contar('baixado'),
      semFechamento: contar('sem_fechamento'),
      aBaixar: contar('encontrado'),
      naFila: contar('pendente'),
      erros: contar('erro'),
      naoConsultados: contar('nao_consultado'),
    },
    meses,
    totalBase: round2(meses.reduce((a, m) => a + (m.baseTotal || 0), 0)),
  };
}

module.exports = {
  iniciarConsulta,
  obterHistorico,
  registrarAcesso,
  acessosHoje,
  lerEventoFolha,
  lerS5011,
  listaCompetencias,
  ultimaCompetenciaPossivel,
  proximaAcao,
  dhBrasilia,
  parseDhBrasilia,
  LIMITE_DIARIO,
};
