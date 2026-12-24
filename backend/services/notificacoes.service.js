/**
 * Notificações — digest de obrigações via Telegram (adaptado do Nexo Automação Contábil).
 * Multi-tenant: 1 bot por escritório, N chat_ids (usuários).
 */
const logger = require('../utils/logger');
const obrigacoesMes = require('../modulos/serpro/obrigacoes-mes.service');
const telegram = require('./telegram.service');
const telegramConfig = require('./telegram-config.service');
const { poolDoEscritorio } = require('../nucleo/ambiente/compartimento-simulado');
const { getCentralPool, getTenantPool } = require('../config/conexao');
const { runWithTenantContext } = require('../nucleo/tenant/tenant-context');
const { isEmpresaSandbox } = require('../utils/empresa-sandbox');

const MESES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];
const DIAS_SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const REGIME_LABEL = {
  simples_nacional: 'Simples',
  lucro_presumido: 'Lucro Presumido',
  lucro_real: 'Lucro Real',
  mei: 'MEI',
};
const LABEL_LONGO = {
  mit: 'MIT',
  dctfweb: 'DCTFWeb',
  efd: 'EFD-Contribuições',
  esocial: 'e-Social',
  iss: 'ISS',
  das: 'DAS',
  pgdas_recibo: 'PGDAS — Recibo',
  pgdas_declaracao: 'PGDAS — Declaração',
  das_guia: 'DAS (guia)',
  parcelamento: 'Parcelamento',
};

const ICON_EMPRESA = '🏢';
const ORDEM_OBRIG_POR_REGIME = {
  mei: ['das', 'parcelamento'],
  simples_nacional: [
    'pgdas_recibo',
    'pgdas_declaracao',
    'das_guia',
    'esocial',
    'parcelamento',
  ],
  lucro_presumido: ['mit', 'dctfweb', 'efd', 'esocial', 'iss', 'parcelamento'],
  lucro_real: ['mit', 'dctfweb', 'efd', 'esocial', 'iss', 'parcelamento'],
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function competenciaReferencia(base = new Date()) {
  const d = new Date(base);
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return { ano: d.getFullYear(), mes: d.getMonth() + 1 };
}

function dataLocalISO(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dia}`;
}

function nomeEmpresa(linha) {
  return (linha.nomeFantasia || linha.razaoSocial || linha.cnpj || 'Empresa').trim();
}

function escHtml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function obrigacoesFaltando(linha, { temParc = false, temEsocial = false } = {}) {
  const tipos = obrigacoesMes.tiposPendenciaCheck(linha.regimeNorm || linha.regime);
  const lista = tipos
    .map((t) => linha.obrigacoes[t])
    .filter((st) => st && st.aplica && !st.feito)
    .map((st) => st.label);
  if (temParc) {
    const parc = linha.obrigacoes?.parcelamento;
    if (parc?.aplica && !parc?.feito) {
      const lbl = LABEL_LONGO.parcelamento;
      if (!lista.includes(lbl)) lista.push(lbl);
    }
  }
  if (temEsocial) {
    const es = linha.obrigacoes?.esocial;
    if (es?.aplica && !es.feito) {
      const lbl = LABEL_LONGO.esocial;
      if (!lista.includes(lbl)) lista.push(lbl);
    }
  }
  return lista;
}

function formatLinhaChecklist(item) {
  if (item.semCadastro) {
    return `   ⚪ <i>${escHtml(item.label)} (${item.nota})</i>`;
  }
  return `   ${item.ok ? '✅' : '🔴'} ${escHtml(item.label)}`;
}

/** Checklist ✅/🔴 por obrigação; e-Social/parcelamento ⚪ se não cadastrados. */
function checklistObrigacoes(linha, { temParc = false, temEsocial = false } = {}) {
  const items = [];
  const regime = linha.regimeNorm || '';
  const tiposOrdem = ORDEM_OBRIG_POR_REGIME[regime] || linha.tiposAplicaveis || [];

  for (const tipo of tiposOrdem) {
    if (tipo === 'esocial') {
      if (temEsocial) {
        const st = linha.obrigacoes?.esocial;
        items.push({ ok: !!(st?.feito), label: LABEL_LONGO.esocial });
      } else {
        items.push({ semCadastro: true, label: LABEL_LONGO.esocial, nota: 'sem e-Social' });
      }
      continue;
    }
    if (tipo === 'parcelamento') {
      if (temParc) {
        const st = linha.obrigacoes?.parcelamento;
        items.push({
          ok: st?.aplica ? !!st.feito : true,
          label: LABEL_LONGO.parcelamento,
        });
      } else {
        items.push({ semCadastro: true, label: LABEL_LONGO.parcelamento, nota: 'sem parcelamento' });
      }
      continue;
    }
    const st = linha.obrigacoes?.[tipo];
    if (!st?.aplica) continue;
    items.push({
      ok: !!st.feito,
      label: LABEL_LONGO[tipo] || st.label || tipo,
    });
  }
  return items;
}

const SECOES_REGIME = [
  { key: 'mei', titulo: '📘 MEI' },
  { key: 'simples_nacional', titulo: '📗 Simples Nacional' },
  { key: 'lucro_presumido', titulo: '📙 Lucro Presumido' },
  { key: 'lucro_real', titulo: '📙 Lucro Real' },
];

function ehLucro(regimeNorm) {
  return regimeNorm === 'lucro_presumido' || regimeNorm === 'lucro_real';
}

function montarTexto(linhas, ano, mes, dataRef = new Date(), ctxCadastro = {}) {
  const comParcelamento = ctxCadastro.comParcelamento || new Set();
  const comEsocial = ctxCadastro.comEsocial || new Set();
  const competencia = `${MESES[mes - 1]}/${ano}`;
  const dd = String(dataRef.getDate()).padStart(2, '0');
  const mm = String(dataRef.getMonth() + 1).padStart(2, '0');
  const hh = String(dataRef.getHours()).padStart(2, '0');
  const mi = String(dataRef.getMinutes()).padStart(2, '0');
  const diaSemana = DIAS_SEMANA[dataRef.getDay()];
  const DIV = '━━━━━━━━━━━━━━';

  const pendentes = linhas.filter((l) => l.pendente);
  const emDiaLista = linhas.filter((l) => !l.pendente);
  const total = linhas.length;

  const out = [
    `📋 <b>Obrigações · competência ${competencia}</b>`,
    `<i>${dd}/${mm} (${diaSemana}) ${hh}:${mi} · ${total} empresa(s)</i>`,
  ];

  if (total === 0) {
    out.push('', 'Nenhuma empresa na carteira.');
    return { texto: out.join('\n'), resumo: { total: 0, pendentes: 0, emDia: 0 } };
  }

  out.push('', `✅ <b>${emDiaLista.length} em dia</b>    ⚠️ <b>${pendentes.length} pendente(s)</b>`);

  if (pendentes.length === 0) {
    out.push('', '🎉 <b>Tudo entregue nesta competência!</b>');
    return { texto: out.join('\n'), resumo: { total, pendentes: 0, emDia: emDiaLista.length } };
  }

  const detalhe = [];

  for (const secao of SECOES_REGIME) {
    const doRegime = pendentes.filter((l) => (l.regimeNorm || '') === secao.key);
    if (!doRegime.length) continue;

    out.push('', DIV, `<b>${secao.titulo}</b> · ${doRegime.length} pendente(s)`);

    for (const l of doRegime) {
      const temParc = comParcelamento.has(l.empresaId);
      const temEsocial = comEsocial.has(l.empresaId);
      const cadastro = { temParc, temEsocial };
      const faltam = obrigacoesFaltando(l, cadastro);
      detalhe.push({ empresa: nomeEmpresa(l), cnpj: l.cnpj, regime: secao.key, falta: faltam });

      out.push('');
      out.push(`${ICON_EMPRESA} <b>${escHtml(nomeEmpresa(l))}</b>`);

      const checklist = checklistObrigacoes(l, cadastro);
      if (ehLucro(secao.key) || secao.key === 'simples_nacional' || secao.key === 'mei') {
        for (const item of checklist) {
          out.push(formatLinhaChecklist(item));
        }
      } else {
        out.push(`   falta: <b>${faltam.length ? escHtml(faltam.join(', ')) : 'verificar'}</b>`);
      }
    }
  }

  const outros = pendentes.filter(
    (l) => !SECOES_REGIME.some((s) => s.key === (l.regimeNorm || ''))
  );
  if (outros.length) {
    out.push('', DIV, `<b>📋 Outros regimes</b> · ${outros.length} pendente(s)`);
    for (const l of outros) {
      const temParc = comParcelamento.has(l.empresaId);
      const temEsocial = comEsocial.has(l.empresaId);
      const faltam = obrigacoesFaltando(l, { temParc, temEsocial });
      out.push('');
      out.push(`${ICON_EMPRESA} <b>${escHtml(nomeEmpresa(l))}</b>`);
      out.push(`   <i>${escHtml(REGIME_LABEL[l.regimeNorm] || l.regime || '')}</i> — falta: <b>${escHtml(faltam.join(', ') || 'verificar')}</b>`);
      detalhe.push({ empresa: nomeEmpresa(l), cnpj: l.cnpj, falta: faltam });
    }
  }

  if (emDiaLista.length) {
    const porRegime = {};
    for (const l of emDiaLista) {
      const k = l.regimeNorm || 'outro';
      if (!porRegime[k]) porRegime[k] = [];
      porRegime[k].push(l);
    }
    out.push('', DIV, `✅ <b>Em dia</b> · ${emDiaLista.length}`);
    for (const secao of SECOES_REGIME) {
      const doRegime = porRegime[secao.key];
      if (!doRegime?.length) continue;
      out.push('');
      out.push(`<b>${secao.titulo}</b> · ${doRegime.length}`);
      for (const l of doRegime) {
        out.push(`   ✅ ${ICON_EMPRESA} ${escHtml(nomeEmpresa(l))}`);
      }
    }
    const outrosEmDia = emDiaLista.filter(
      (l) => !SECOES_REGIME.some((s) => s.key === (l.regimeNorm || ''))
    );
    if (outrosEmDia.length) {
      out.push('');
      out.push(`<b>📋 Outros regimes</b> · ${outrosEmDia.length}`);
      for (const l of outrosEmDia) {
        out.push(`   ✅ ${ICON_EMPRESA} ${escHtml(nomeEmpresa(l))}`);
      }
    }
  }

  return {
    texto: out.join('\n'),
    resumo: { total, pendentes: pendentes.length, emDia: emDiaLista.length, detalhe },
  };
}

async function userIdsEscritorio(centralPool, escritorioId) {
  const r = await centralPool.query(
    'SELECT id FROM users WHERE escritorio_id = $1 ORDER BY id',
    [escritorioId]
  );
  return r.rows.map((u) => u.id);
}

async function coletarLinhas(tenantPool, userIds, ano, mes) {
  const linhas = [];
  const vistos = new Set();
  for (const uid of userIds) {
    let res;
    try {
      res = await obrigacoesMes.listarMes(uid, ano, mes, {
        filtro: 'todos',
        dbPool: tenantPool,
      });
    } catch (err) {
      logger.warn('notificacoes', `listarMes falhou para user ${uid}: ${err.message}`);
      continue;
    }
    for (const l of res.linhas || []) {
      // O Hub oculta sandbox por padrão; o digest também não pode exibir MOCK SN/LP no Telegram.
      if (
        isEmpresaSandbox({
          cnpj: l.cnpj,
          nome_fantasia: l.nomeFantasia,
          razao_social: l.razaoSocial,
          observacao: l.observacao,
        })
      ) {
        continue;
      }
      const chave = l.cnpj || `${uid}:${l.empresaId}`;
      if (vistos.has(chave)) continue;
      vistos.add(chave);
      linhas.push(l);
    }
  }
  return linhas;
}

async function gerarDigest(ctx, { ano, mes } = {}) {
  const agora = new Date();
  const ref = (Number(ano) && Number(mes))
    ? { ano: Number(ano), mes: Number(mes) }
    : competenciaReferencia(agora);
  const userIds = await userIdsEscritorio(ctx.centralPool, ctx.escritorioId);
  const linhas = await coletarLinhas(ctx.tenantPool, userIds, ref.ano, ref.mes);
  const ids = linhas.map((l) => l.empresaId);
  const comParcelamento = await empresasComParcelamentoAtivo(ctx.tenantPool, ids);
  const comEsocial = await empresasComEsocialCadastrado(ctx.tenantPool, ids);
  return montarTexto(linhas, ref.ano, ref.mes, agora, { comParcelamento, comEsocial });
}

async function empresasComParcelamentoAtivo(tenantPool, empresaIds) {
  if (!empresaIds.length) return new Set();
  const r = await tenantPool.query(
    'SELECT DISTINCT empresa_id FROM empresa_parcelamento WHERE ativo = true AND empresa_id = ANY($1)',
    [empresaIds]
  );
  return new Set(r.rows.map((x) => x.empresa_id));
}

async function empresasComEsocialCadastrado(tenantPool, empresaIds) {
  if (!empresaIds.length) return new Set();
  const r = await tenantPool.query(
    `SELECT DISTINCT empresa_id FROM empresa_socios
     WHERE empresa_id = ANY($1)
       AND ativo_esocial = true
       AND COALESCE(pro_labore_mensal, 0) > 0`,
    [empresaIds]
  );
  return new Set(r.rows.map((x) => x.empresa_id));
}

function montarTextoEmpresa(linha, ano, mes, dataRef = new Date(), ctxCadastro = {}) {
  const comParcelamento = ctxCadastro.comParcelamento || new Set();
  const comEsocial = ctxCadastro.comEsocial || new Set();
  const temParc = comParcelamento.has(linha.empresaId);
  const temEsocial = comEsocial.has(linha.empresaId);
  const competencia = `${MESES[mes - 1]}/${ano}`;
  const dd = String(dataRef.getDate()).padStart(2, '0');
  const mm = String(dataRef.getMonth() + 1).padStart(2, '0');
  const hh = String(dataRef.getHours()).padStart(2, '0');
  const mi = String(dataRef.getMinutes()).padStart(2, '0');
  const regime = REGIME_LABEL[linha.regimeNorm] || linha.regime || '';

  const out = [
    `${ICON_EMPRESA} <b>${escHtml(nomeEmpresa(linha))}</b>`,
    `<i>${escHtml(regime)} · competência ${competencia} · ${dd}/${mm} ${hh}:${mi}</i>`,
    '━━━━━━━━━━━━━━',
  ];

  const checklist = checklistObrigacoes(linha, { temParc, temEsocial });
  let feitos = 0;
  let faltam = 0;
  for (const item of checklist) {
    if (item.semCadastro) {
      out.push(formatLinhaChecklist(item));
      continue;
    }
    if (item.ok) feitos += 1; else faltam += 1;
    out.push(formatLinhaChecklist(item));
  }

  out.push('');
  out.push(faltam === 0 ? '✅ <b>Tudo em dia</b>' : `⚠️ <b>${faltam} pendente(s)</b> · ${feitos} ok`);
  return { texto: out.join('\n'), feitos, faltam };
}

async function enviarParaDestinatarios({ token, destinatarios, texto }) {
  let enviados = 0;
  for (const dest of destinatarios) {
    const r = await telegram.enviarMensagem(texto, { token, chatId: dest.chatId });
    if (r.ok) enviados += 1;
    await sleep(300);
  }
  return enviados;
}

async function enviarDigestEscritorio(ctx) {
  const { texto, resumo } = await gerarDigest(ctx);
  const ref = competenciaReferencia();

  let telegramEnviados = 0;
  const destinatarios = await telegramConfig.listarDestinatarios(ctx.centralPool, ctx.escritorioId);
  if (ctx.token && destinatarios.length) {
    telegramEnviados = await enviarParaDestinatarios({
      token: ctx.token,
      destinatarios,
      texto,
    });
    if (telegramEnviados > 0) {
      logger.info && logger.info(
        'notificacoes',
        `[${ctx.slug}] Telegram → ${telegramEnviados} usuário(s) (${resumo.pendentes} pendência(s))`
      );
    }
  }

  const enviado = telegramEnviados > 0;
  return {
    enviado,
    resumo,
    enviados: telegramEnviados,
    motivo: !enviado
      ? (!ctx.token ? 'sem_token' : 'sem_destinatarios')
      : undefined,
  };
}

/**
 * Título/corpo para o app (notificação local) — espelha o Telegram (empresas + o que falta).
 * Texto multilinha: no iPhone/Android aparece maior ao expandir a notificação.
 * @param {{ pendentes?: number, emDia?: number, detalhe?: Array }} resumo
 * @param {{ ano: number, mes: number }} ref
 */
function montarNotificacaoApp(resumo, ref) {
  const competencia = `${MESES[(ref.mes || 1) - 1]}/${ref.ano}`;
  const pendentes = Number(resumo?.pendentes) || 0;
  const emDia = Number(resumo?.emDia) || 0;
  const title = pendentes > 0
    ? `Nexo Automação Contábil · ${pendentes} pendência(s) · ${competencia}`
    : `Nexo Automação Contábil · Tudo em dia · ${competencia}`;

  const linhas = [
    `✅ ${emDia} em dia · ⚠️ ${pendentes} pendente(s)`,
  ];

  const detalhe = Array.isArray(resumo?.detalhe) ? resumo.detalhe : [];
  if (pendentes === 0) {
    linhas.push('', '🎉 Tudo entregue nesta competência!');
  } else if (!detalhe.length) {
    linhas.push('', 'Abra o app → Empresas para ver o detalhe.');
  } else {
    const maxEmpresas = 15;
    for (const d of detalhe.slice(0, maxEmpresas)) {
      const nome = String(d.empresa || '').trim();
      if (!nome) continue;
      const falta = Array.isArray(d.falta)
        ? d.falta.filter(Boolean).join(', ')
        : String(d.falta || '').trim();
      linhas.push('');
      linhas.push(`🏢 ${nome}`);
      if (falta) linhas.push(`🔴 ${falta}`);
    }
    if (detalhe.length > maxEmpresas) {
      linhas.push('', `… +${detalhe.length - maxEmpresas} empresa(s) no app`);
    }
  }

  return {
    title: title.slice(0, 100),
    // iOS/Android aceitam corpo longo; na bandeja compacta corta, expandindo mostra o resto
    body: linhas.join('\n').slice(0, 3500),
    route: 'auditoria',
    competencia,
    pendentes,
  };
}

async function enviarPorEmpresaEscritorio(ctx) {
  const destinatarios = await telegramConfig.listarDestinatarios(ctx.centralPool, ctx.escritorioId);
  if (!destinatarios.length || !ctx.token) {
    return { enviado: false, motivo: 'nao_configurado' };
  }

  const agora = new Date();
  const ref = competenciaReferencia(agora);
  const userIds = await userIdsEscritorio(ctx.centralPool, ctx.escritorioId);
  const linhas = await coletarLinhas(ctx.tenantPool, userIds, ref.ano, ref.mes);
  const ids = linhas.map((l) => l.empresaId);
  const comParcelamento = await empresasComParcelamentoAtivo(ctx.tenantPool, ids);
  const comEsocial = await empresasComEsocialCadastrado(ctx.tenantPool, ids);
  const ctxCadastro = { comParcelamento, comEsocial };

  let totalEnviadas = 0;
  for (const l of linhas) {
    const { texto } = montarTextoEmpresa(l, ref.ano, ref.mes, agora, ctxCadastro);
    const n = await enviarParaDestinatarios({ token: ctx.token, destinatarios, texto });
    totalEnviadas += n;
    await sleep(400);
  }

  logger.info && logger.info('notificacoes', `[${ctx.slug}] por empresa: ${totalEnviadas} msg(s)`);
  return { enviado: totalEnviadas > 0, empresas: linhas.length, enviadas: totalEnviadas };
}

async function enviarTeste(centralPool, escritorioId, userId) {
  const cfg = await telegramConfig.obterTokenEscritorio(centralPool, escritorioId);
  if (!cfg?.token) {
    return { ok: false, motivo: 'token_nao_configurado' };
  }

  const userCfg = await telegramConfig.obterConfig(centralPool, escritorioId, userId);
  const chatId = userCfg.chatId || null;
  if (!chatId) {
    return { ok: false, motivo: 'chat_id_nao_configurado' };
  }

  const escRes = await centralPool.query(
    'SELECT id, database_name, slug, ambiente_tipo, serpro_ambiente FROM escritorios WHERE id = $1 LIMIT 1',
    [escritorioId]
  );
  const ctx = {
    centralPool,
    tenantPool: await poolDoEscritorio(escRes.rows[0], getTenantPool(escRes.rows[0].database_name)),
    escritorioId,
    slug: escRes.rows[0]?.slug,
  };

  let enviadas = 0;

  // 1) Obrigações (se o usuário optou)
  if (userCfg.notificacoesAtivo) {
    const { texto } = await gerarDigest(ctx);
    const r = await telegram.enviarMensagem(texto, { token: cfg.token, chatId });
    if (r?.ok !== false) enviadas += 1;
  }

  // 2) Notícias / Radar Contábil (se o usuário optou)
  if (userCfg.noticiasAtivo) {
    const noticiasSvc = require('./noticias.service');
    const textoNoticias = await noticiasSvc.montarAmostraNoticiasTeste();
    const r2 = await telegram.enviarMensagem(textoNoticias, {
      token: cfg.token,
      chatId,
      parseMode: 'HTML',
    });
    if (r2?.ok !== false) enviadas += 1;
  }

  if (!userCfg.notificacoesAtivo && !userCfg.noticiasAtivo) {
    // Nenhum opt-in: envia obrigações mesmo assim (comportamento antigo do botão)
    const { texto } = await gerarDigest(ctx);
    const r = await telegram.enviarMensagem(texto, { token: cfg.token, chatId });
    if (r?.ok !== false) enviadas += 1;
  }

  return { ok: enviadas > 0, enviadas };
}

async function dispararEscritorio(escritorio) {
  const centralPool = getCentralPool();
  const { rows: [tenant] } = await centralPool.query(
    "SELECT id, slug, database_name, serpro_ambiente, ambiente_tipo FROM escritorios WHERE id=$1 AND status='ativo'",
    [escritorio.id]
  );
  if (!tenant || tenant.database_name !== escritorio.databaseName) throw new Error('Escritório de notificação inválido.');
  const tenantPool = await poolDoEscritorio(tenant, getTenantPool(tenant.database_name));
  const ctx = {
    centralPool,
    tenantPool,
    escritorioId: escritorio.id,
    slug: escritorio.slug,
    token: escritorio.token || null,
  };
  if (!ctx.token) {
    const cfg = await telegramConfig.obterTokenEscritorio(centralPool, escritorio.id);
    ctx.token = cfg?.token || null;
  }
  const modo = (escritorio.digestMode || 'resumo').toLowerCase();
  // CRÍTICO (multi-tenant): o disparo automático roda FORA de uma requisição, então
  // o `pool` global cairia no tenant padrão (DEV_TENANT) e leria as empresas do
  // escritório ERRADO (vazamento entre clientes). Rodar dentro do contexto do tenant
  // deste escritório faz o `pool` global resolver o banco certo mesmo no código que
  // ainda usa `pool` (ex.: obrigacoes-mes.listarMes).
  return runWithTenantContext({ tenantPool, tenant }, () => {
    if (modo === 'por_empresa' && ctx.token) {
      return enviarPorEmpresaEscritorio(ctx);
    }
    return enviarDigestEscritorio(ctx);
  });
}

let _timerAgendador = null;
let _ultimoDisparoBr = null;

const TZ_BRASIL = process.env.TELEGRAM_TZ || 'America/Sao_Paulo';

function horasCronBrasilia() {
  const raw = process.env.DIGEST_CRON_HORAS
    || process.env.TELEGRAM_CRON_HORAS
    || '9,17';
  return raw
    .split(',')
    .map((s) => parseInt(s.trim(), 10))
    .filter((h) => Number.isFinite(h) && h >= 0 && h <= 23);
}

/** Hora/minuto/data no fuso de Brasília (independente do relógio do servidor). */
function agoraBrasilia(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ_BRASIL,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value || '0';
  return {
    dateKey: `${get('year')}-${get('month')}-${get('day')}`,
    hour: parseInt(get('hour'), 10),
    minute: parseInt(get('minute'), 10),
  };
}

async function dispararTodosEscritorios() {
  const centralPool = getCentralPool();
  const comTelegram = await telegramConfig.listarEscritoriosComRobo(centralPool);
  // Push mobile ainda não implementado (não existe módulo deviceTokens). Sem isto,
  // o agendado quebrava com "deviceTokens is not defined" e o digest do Telegram
  // NUNCA era enviado (só o botão de teste funcionava). Só Telegram por enquanto.
  const pushIds = [];
  const byId = new Map();
  for (const esc of comTelegram) {
    byId.set(esc.id, esc);
  }
  for (const id of pushIds) {
    if (byId.has(id)) continue;
    const r = await centralPool.query(
      `SELECT id, slug, database_name AS "databaseName",
              telegram_digest_mode AS "digestMode"
       FROM escritorios WHERE id = $1 AND status = 'ativo' LIMIT 1`,
      [id]
    );
    if (r.rows[0]) {
      byId.set(id, { ...r.rows[0], token: null });
    }
  }
  for (const esc of byId.values()) {
    await dispararEscritorio(esc).catch((err) => {
      logger.warn('notificacoes', `[${esc.slug}] falhou: ${err.message}`);
    });
  }
}

function tickAgendadorDiario() {
  const horas = horasCronBrasilia();
  const br = agoraBrasilia();
  if (br.minute !== 0) return;
  if (!horas.includes(br.hour)) return;

  const chave = `${br.dateKey}-${br.hour}`;
  if (_ultimoDisparoBr === chave) return;
  _ultimoDisparoBr = chave;

  dispararTodosEscritorios().catch((err) => {
    logger.warn('notificacoes', `agendador falhou: ${err.message}`);
  });
}

function iniciarAgendadorGlobal() {
  // Opt-in explícito: default DESLIGADO (paridade cerebro / nunca disparo global no boot).
  if (process.env.TELEGRAM_NOTIFY_ON_STARTUP !== 'true') {
    logger.info && logger.info('notificacoes', 'agendador Telegram desligado (defina TELEGRAM_NOTIFY_ON_STARTUP=true para ligar)');
    return { ativo: false, horasBr: [] };
  }

  const horasBr = horasCronBrasilia();
  if (_timerAgendador) clearInterval(_timerAgendador);

  tickAgendadorDiario();
  _timerAgendador = setInterval(tickAgendadorDiario, 60 * 1000);
  if (_timerAgendador.unref) _timerAgendador.unref();

  const horarios = horasBr.map((h) => `${String(h).padStart(2, '0')}:00`).join(' e ');
  logger.info && logger.info(
    'notificacoes',
    `agendador digest (Telegram+App): ${horarios} (${TZ_BRASIL}) — 2x/dia`
  );
  return { ativo: true, horasBr, tz: TZ_BRASIL };
}

function pararAgendador() {
  if (_timerAgendador) clearInterval(_timerAgendador);
  _timerAgendador = null;
}

module.exports = {
  gerarDigest,
  dispararTodosEscritorios, // disparo real de todos (agendado) — exposto p/ teste antecipado
  dispararEscritorio, // disparo de um escritório só
  enviarDigestEscritorio,
  enviarPorEmpresaEscritorio,
  enviarTeste,
  iniciarAgendadorGlobal,
  pararAgendador,
  montarTexto,
  montarTextoEmpresa,
  montarNotificacaoApp,
  competenciaReferencia,
};
