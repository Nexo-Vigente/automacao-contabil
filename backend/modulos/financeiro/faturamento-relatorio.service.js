/**
 * Relatório de faturamento — PDF no padrão visual da Reforma (HTML + Puppeteer).
 * Só receita (sem impostos). Marca do escritório via Config.
 */
const empresasService = require('../../services/empresas.service');
const apuracaoLpService = require('../serpro/apuracao-lp.service');
const {
  CPS_VARIANT_3D,
  CPS_VARIANT_CI,
  normalizeCpsVariant,
} = require('../cps/cps.service');
const docPdf = require('../cps/escritorio-documento-pdf.service');
const { formatarCrc } = require('../cps/escritorio-branding.service');
const { nomeArquivoFaturamento } = require('../../utils/nomeArquivoFiscal');

const MESES_NOME = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];
const MESES_CURTO = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

/** Mesma regra do Financeiro: draft.cpsVariant no cps_snapshot da empresa. */
function resolverCpsVariantEmpresa(empresa) {
  const snap = empresa?.cps_snapshot;
  if (!snap || typeof snap !== 'object') return CPS_VARIANT_3D;
  const draft = snap.draft;
  return draft?.cpsVariant === CPS_VARIANT_CI ? CPS_VARIANT_CI : CPS_VARIANT_3D;
}

async function buildTemaFaturamento(variant, tenantSlug) {
  const { resolverContadorEscritorio } = require('../cps/contador-escritorio.service');
  const theme = await docPdf.getPdfTheme(tenantSlug);
  const contador = await resolverContadorEscritorio(tenantSlug);
  const v = normalizeCpsVariant(variant);
  return {
    variant: v,
    variantLabel: theme.nome,
    marca: theme.marca,
    subtitulo: theme.subtitulo,
    headerTitulo: `${theme.marca} — ${theme.subtitulo}`,
    author: theme.nome,
    logoPath: theme.logo_path || null,
    contador,
    corBarra: theme.surface || theme.navy,
    corAccent: theme.titleSafe || theme.title || theme.navy,
    corHighlight: theme.highlightSafe || theme.gold,
    corGold: theme.gold,
    corLine: theme.plot || theme.gold || theme.navy,
    corTableBand: theme.surface || theme.navy,
    corCardBg: '#f4f6f9',
    corCardBorder: '#d8dee8',
  };
}

function isTodos(v) {
  return !v || v === 'todos' || v === 'all';
}

function labelPeriodo(ano, mes) {
  if (isTodos(ano) && isTodos(mes)) return 'Todo o histórico';
  if (!isTodos(ano) && isTodos(mes)) return `Ano ${ano}`;
  if (isTodos(ano) && !isTodos(mes)) return `${MESES_NOME[Number(mes) - 1] || mes} (todos os anos)`;
  return `${MESES_NOME[Number(mes) - 1] || mes}/${ano}`;
}

function formatCnpj(cnpj) {
  const d = String(cnpj || '').replace(/\D/g, '');
  if (d.length !== 14) return cnpj || '—';
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

function formatMoeda(v) {
  const n = Number(v) || 0;
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatPct(v) {
  if (v == null || Number.isNaN(v)) return '—';
  const n = Number(v);
  const s = n >= 0 ? '+' : '';
  return `${s}${n.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
}

function round2(v) {
  return Math.round((Number(v) || 0) * 100) / 100;
}

function labelCompetencia(p) {
  const yy = String(p.ano).slice(-2);
  return `${p.mesCurto}/${yy}`;
}

function indicesLabelsEixo(n) {
  if (n <= 0) return [];
  if (n <= 12) return Array.from({ length: n }, (_, i) => i);
  const maxLabels = n <= 24 ? 12 : 10;
  const step = Math.max(1, Math.ceil(n / maxLabels));
  const idxs = [];
  for (let i = 0; i < n; i += step) idxs.push(i);
  if (idxs[idxs.length - 1] !== n - 1) idxs.push(n - 1);
  return idxs;
}

function montarEndereco(empresa) {
  const parts = [
    [empresa.tipo_logradouro, empresa.logradouro, empresa.numero].filter(Boolean).join(' '),
    empresa.bairro,
    [empresa.municipio, empresa.uf].filter(Boolean).join('/'),
    empresa.cep ? `CEP ${empresa.cep}` : null,
  ].filter(Boolean);
  return parts.join(' — ') || '—';
}

function normalizarRegime(regime) {
  const r = String(regime || '').toLowerCase().trim();
  if (r.includes('mei')) return 'mei';
  if (r.includes('simples')) return 'simples_nacional';
  if (r.includes('presumido')) return 'lucro_presumido';
  return 'outro';
}

function labelRegime(regime) {
  const key = normalizarRegime(regime);
  if (key === 'mei') return 'MEI';
  if (key === 'simples_nacional') return 'Simples Nacional';
  if (key === 'lucro_presumido') return 'Lucro Presumido';
  return regime || '—';
}

function linhaFromFaturamento(item, impostos) {
  return {
    competencia: item.competencia,
    ano: item.ano,
    mes: item.mes,
    mesNome: MESES_NOME[item.mes - 1],
    mesCurto: MESES_CURTO[item.mes - 1] || String(item.mes),
    servicos: round2(item.receita),
    servicosNfse: round2(item.servicosNfse != null ? item.servicosNfse : item.receita),
    comercio: round2(item.comercio || 0),
    qtdNotas: item.qtdNotas,
    impostos: round2(impostos),
  };
}

function pontosComAcumulado(linhas) {
  let acumulado = 0;
  return linhas.map((l) => {
    acumulado = round2(acumulado + l.servicos);
    return { ...l, acumulado, label: labelCompetencia(l) };
  });
}

function buildResumoAnual(linhas) {
  const map = {};
  for (const l of linhas) {
    if (!map[l.ano]) {
      map[l.ano] = { ano: l.ano, servicos: 0, impostos: 0, meses: 0 };
    }
    map[l.ano].servicos += l.servicos;
    map[l.ano].impostos += l.impostos;
    map[l.ano].meses += 1;
  }
  const anos = Object.keys(map).map(Number).sort((a, b) => a - b);
  return anos.map((ano, idx) => {
    const cur = map[ano];
    const prev = idx > 0 ? map[anos[idx - 1]] : null;
    let crescimento = null;
    if (prev && prev.servicos > 0) {
      crescimento = round2(((cur.servicos - prev.servicos) / prev.servicos) * 100);
    }
    return {
      ano,
      servicos: round2(cur.servicos),
      impostos: round2(cur.impostos),
      meses: cur.meses,
      crescimento,
    };
  });
}

function agruparLinhasPorAno(linhas, resumoAnual) {
  const resumoMap = Object.fromEntries(resumoAnual.map((r) => [r.ano, r]));
  const grupos = [];
  let atual = null;
  for (const linha of linhas) {
    if (!atual || atual.ano !== linha.ano) {
      atual = { ano: linha.ano, linhas: [], resumo: resumoMap[linha.ano] };
      grupos.push(atual);
    }
    atual.linhas.push(linha);
  }
  return grupos;
}

async function montarDados(
  userId,
  empresaId,
  ano = 'todos',
  mes = 'todos',
  tenantSlug = null,
  { competenciaMaxima = null, comBranding = true } = {}
) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;

  const regimeKey = normalizarRegime(empresa.regime_tributario);
  const competenciasBase = await apuracaoLpService.competenciasComFaturamento(empresaId, ano, mes);
  const competencias = competenciaMaxima
    ? competenciasBase.filter((item) => String(item.competencia) <= String(competenciaMaxima))
    : competenciasBase;

  // Segregação Anexo I/II por competência (quando o cadastro tem os dois)
  const anexosCad = (() => {
    const lista = empresa.anexos_simples_efetivos?.length
      ? empresa.anexos_simples_efetivos
      : empresa.anexos_simples_manual;
    if (!Array.isArray(lista)) return [];
    return [...new Set(lista.map((a) => String(a).replace(/[^IVX]/gi, '').toUpperCase())
      .filter((a) => ['I', 'II', 'III', 'IV', 'V'].includes(a)))];
  })();
  const multiAnexo = anexosCad.includes('I') && anexosCad.includes('II');

  const faturamentoService = require('./faturamento.service');
  const painel = competencias.length
    ? await faturamentoService.listarMes(userId, empresaId, ano, mes, { competenciaMaxima })
    : null;

  let porCompAnexo = Object.create(null);
  let porCompTipo = Object.create(null);
  for (const n of painel?.notas || []) {
    if (n.situacao === 'cancelada') continue;
    const c = String(n.competencia);
    if (!porCompAnexo[c]) porCompAnexo[c] = { I: 0, II: 0, outros: 0 };
    porCompAnexo[c].I = round2(porCompAnexo[c].I + (Number(n.porAnexo?.I) || 0));
    porCompAnexo[c].II = round2(porCompAnexo[c].II + (Number(n.porAnexo?.II) || 0));
    porCompAnexo[c].outros = round2(porCompAnexo[c].outros + (Number(n.porAnexo?.outros) || 0));

    if (!porCompTipo[c]) porCompTipo[c] = { servicosNfse: 0, comercio: 0 };
    // valorReceita (CFOP não-receita / parcial) — NÃO valorServico do documento
    const v = Number(n.valorReceita != null ? n.valorReceita : n.valorServico) || 0;
    if (n.familia === 'comercio') porCompTipo[c].comercio = round2(porCompTipo[c].comercio + v);
    else porCompTipo[c].servicosNfse = round2(porCompTipo[c].servicosNfse + v);
  }

  const linhas = competencias.map((item) => {
    const tipo = porCompTipo[item.competencia] || {};
    const base = linhaFromFaturamento({
      ...item,
      servicosNfse: tipo.servicosNfse != null ? tipo.servicosNfse : item.receita,
      comercio: tipo.comercio || 0,
    }, 0);
    // Total da linha = serviço + comércio (fonte das notas); fallback receita agregada
    if (tipo.servicosNfse != null || tipo.comercio) {
      base.servicos = round2((tipo.servicosNfse || 0) + (tipo.comercio || 0));
    }
    const split = porCompAnexo[item.competencia];
    if (split) {
      base.anexoI = split.I;
      base.anexoII = split.II;
      base.anexoOutros = split.outros;
    }
    return base;
  });

  const resumoAnual = buildResumoAnual(linhas);
  const gruposAno = agruparLinhasPorAno(linhas, resumoAnual);

  const totalServicos = round2(linhas.reduce((s, l) => s + l.servicos, 0));
  const totalServicosNfse = round2(linhas.reduce((s, l) => s + (Number(l.servicosNfse) || 0), 0));
  const totalComercio = round2(linhas.reduce((s, l) => s + (Number(l.comercio) || 0), 0));
  const totalImpostos = round2(linhas.reduce((s, l) => s + l.impostos, 0));
  const totalNotas = linhas.reduce((s, l) => s + l.qtdNotas, 0);
  const mediaMensal = linhas.length > 0 ? round2(totalServicos / linhas.length) : 0;
  const totalAnexoI = round2(linhas.reduce((s, l) => s + (Number(l.anexoI) || 0), 0));
  const totalAnexoII = round2(linhas.reduce((s, l) => s + (Number(l.anexoII) || 0), 0));
  const temSplitTipo = totalComercio > 0 || totalServicosNfse > 0;

  const ultimoAno = resumoAnual[resumoAnual.length - 1];
  const penultimoAno = resumoAnual.length > 1 ? resumoAnual[resumoAnual.length - 2] : null;

  const periodoInicio = linhas[0]
    ? `01/${String(linhas[0].mes).padStart(2, '0')}/${linhas[0].ano}`
    : null;
  const ultima = linhas[linhas.length - 1];
  const periodoFim = ultima
    ? `${new Date(ultima.ano, ultima.mes, 0).getDate()}/${String(ultima.mes).padStart(2, '0')}/${ultima.ano}`
    : null;

  // Marca do escritório (logo/cores/contador) é exigência do PDF assinado, não da tela:
  // o painel analítico pede comBranding:false para abrir mesmo sem marca cadastrada.
  const branding = comBranding
    ? await buildTemaFaturamento(resolverCpsVariantEmpresa(empresa), tenantSlug)
    : null;
  return {
    empresa: {
      id: empresa.id,
      razaoSocial: empresa.razao_social,
      cnpjFmt: formatCnpj(empresa.cnpj),
      endereco: montarEndereco(empresa),
      municipio: empresa.municipio || '',
      uf: empresa.uf || '',
    },
    branding,
    regime: regimeKey,
    regimeLabel: labelRegime(empresa.regime_tributario),
    colunaImpostos: '',
    subtituloRegime: labelRegime(empresa.regime_tributario),
    filtro: { periodoLabel: labelPeriodo(ano, mes) },
    periodo: {
      texto: periodoInicio && periodoFim ? `${periodoInicio} a ${periodoFim}` : labelPeriodo(ano, mes),
    },
    kpis: {
      receitaBruta: totalServicos,
      receitaServicos: totalServicosNfse,
      receitaComercio: totalComercio,
      totalImpostos,
      notasAtivas: totalNotas,
      competencias: linhas.length,
      mediaMensal,
      crescimentoUltimoAno: ultimoAno?.crescimento ?? null,
      ultimoAno: ultimoAno?.ano ?? null,
      receitaUltimoAno: ultimoAno?.servicos ?? 0,
      receitaAnoAnterior: penultimoAno?.servicos ?? null,
      totalAnexoI,
      totalAnexoII,
    },
    temSplitTipo,
    multiAnexo,
    anexosCadastro: anexosCad,
    linhas,
    gruposAno,
    resumoAnual,
    pontos: pontosComAcumulado(linhas),
    emitidoEm: new Date().toISOString(),
    tenantSlug,
  };
}

// ---------- HTML (padrão Reforma) ----------
const esc = docPdf.esc;
const fBRL = (n) => formatMoeda(n);

function emitidoLabel(iso) {
  try {
    return new Date(iso).toLocaleDateString('pt-BR');
  } catch (_) {
    return '—';
  }
}

function tabelaHtml(dados) {
  const multi = !!dados.multiAnexo;
  const splitTipo = !!dados.temSplitTipo;
  const rows = [];
  let zebra = false;
  for (const grupo of dados.gruposAno || []) {
    for (const linha of grupo.linhas) {
      zebra = !zebra;
      rows.push(`<tr class="${zebra ? 'zebra' : ''}">
        <td>${esc(linha.mesNome)}</td>
        <td>${linha.ano}</td>
        ${multi ? `<td class="r">${fBRL(linha.anexoI || 0)}</td><td class="r">${fBRL(linha.anexoII || 0)}</td>` : ''}
        ${splitTipo ? `<td class="r">${fBRL(linha.servicosNfse || 0)}</td><td class="r">${fBRL(linha.comercio || 0)}</td>` : ''}
        <td class="r">${fBRL(linha.servicos)}</td>
      </tr>`);
    }
    const r = grupo.resumo;
    const cresc = r?.crescimento != null
      ? ` <span style="opacity:.85;font-weight:600">(${formatPct(r.crescimento)} vs ${r.ano - 1})</span>`
      : '';
    const anoLinhas = grupo.linhas || [];
    const sumI = round2(anoLinhas.reduce((s, l) => s + (Number(l.anexoI) || 0), 0));
    const sumII = round2(anoLinhas.reduce((s, l) => s + (Number(l.anexoII) || 0), 0));
    const sumSvc = round2(anoLinhas.reduce((s, l) => s + (Number(l.servicosNfse) || 0), 0));
    const sumCom = round2(anoLinhas.reduce((s, l) => s + (Number(l.comercio) || 0), 0));
    rows.push(`<tr class="band">
      <td>Total ${r?.ano || ''}${cresc}</td>
      <td>${r?.ano || ''}</td>
      ${multi ? `<td class="r">${fBRL(sumI)}</td><td class="r">${fBRL(sumII)}</td>` : ''}
      ${splitTipo ? `<td class="r">${fBRL(sumSvc)}</td><td class="r">${fBRL(sumCom)}</td>` : ''}
      <td class="r">${fBRL(r?.servicos)}</td>
    </tr>`);
  }
  if ((dados.linhas || []).length) {
    rows.push(`<tr class="band">
      <td>Totais gerais</td>
      <td>—</td>
      ${multi ? `<td class="r">${fBRL(dados.kpis.totalAnexoI)}</td><td class="r">${fBRL(dados.kpis.totalAnexoII)}</td>` : ''}
      ${splitTipo ? `<td class="r">${fBRL(dados.kpis.receitaServicos)}</td><td class="r">${fBRL(dados.kpis.receitaComercio)}</td>` : ''}
      <td class="r">${fBRL(dados.kpis.receitaBruta)}</td>
    </tr>`);
  }
  if (!rows.length) {
    return `<p class="txt">Nenhuma competência com faturamento no período selecionado.</p>`;
  }
  const thTipo = splitTipo
    ? '<th class="r">Serviços</th><th class="r">Comércio</th>'
    : '';
  return `<div class="satable-wrap"><table class="satable satable--fat">
    <thead><tr><th>Mês</th><th>Ano</th>${multi ? '<th class="r">Anexo I</th><th class="r">Anexo II</th>' : ''}${thTipo}<th class="r">Total R$</th></tr></thead>
    <tbody>${rows.join('')}</tbody>
  </table></div>`;
}

function crescHtml(resumoAnual) {
  if (!resumoAnual?.length) return '';
  const cards = resumoAnual.map((r) => {
    const cls = r.crescimento > 0 ? 'up' : r.crescimento < 0 ? 'down' : '';
    const pct = r.crescimento != null ? formatPct(r.crescimento) : 'Base';
    return `<div class="c">
      <div class="y">${r.ano}</div>
      <div class="p ${cls}">${esc(pct)}</div>
      <div class="v">${fBRL(r.servicos)}</div>
    </div>`;
  }).join('');
  return `<div class="sec"><div class="sec-h"><div class="bar"></div><h2>Crescimento por ano</h2></div>
    <p class="txt" style="margin-bottom:6px">Receita do ano versus o ano anterior — visão rápida da trajetória.</p>
    <div class="fat-cresc">${cards}</div></div>`;
}

/** Gráfico de barras (faturamento mensal). */
function barChartSvg(pontos, navy, gold) {
  const data = pontos || [];
  if (data.length < 1) return '';
  const W = 720; const H = 200; const padL = 36; const padR = 16; const padT = 18; const padB = 28;
  const plotW = W - padL - padR; const plotH = H - padT - padB; const baseY = padT + plotH;
  const maxVal = Math.max(...data.map((d) => d.servicos), 1);
  const n = data.length;
  const slot = plotW / n;
  const barW = Math.min(22, slot * 0.55);
  const showIdx = new Set(indicesLabelsEixo(n));
  let bars = ''; let labels = ''; let grid = '';
  for (let g = 1; g <= 4; g++) {
    const yy = baseY - (plotH * g) / 4;
    grid += `<line x1="${padL}" y1="${yy.toFixed(1)}" x2="${(padL + plotW).toFixed(1)}" y2="${yy.toFixed(1)}" stroke="#eef0f3"/>`;
  }
  data.forEach((d, i) => {
    const barH = Math.max(3, (d.servicos / maxVal) * (plotH - 8));
    const x = padL + i * slot + (slot - barW) / 2;
    const y = baseY - barH;
    bars += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="3" fill="${gold || navy}"/>`;
    if (showIdx.has(i)) {
      labels += `<text x="${(x + barW / 2).toFixed(1)}" y="${(baseY + 14).toFixed(1)}" font-size="7.5" fill="#5a6473" text-anchor="middle">${esc(d.label)}</text>`;
    }
  });
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg">
    ${grid}<line x1="${padL}" y1="${baseY}" x2="${padL + plotW}" y2="${baseY}" stroke="#cbd5e1" stroke-width="1"/>
    ${bars}${labels}
  </svg>`;
}

/** Gráfico de linha (receita acumulada) — cor = plot da marca (nunca navy claro). */
function lineChartSvg(pontos, plotColor) {
  const data = pontos || [];
  if (data.length < 1) return '';
  const stroke = plotColor || '#15223f';
  const W = 720; const H = 200; const padL = 36; const padR = 16; const padT = 18; const padB = 28;
  const plotW = W - padL - padR; const plotH = H - padT - padB; const baseY = padT + plotH;
  const maxVal = Math.max(...data.map((d) => d.acumulado), 1);
  const n = data.length;
  const slot = n === 1 ? 0 : plotW / (n - 1);
  const showIdx = new Set(indicesLabelsEixo(n));
  let grid = ''; let labels = '';
  for (let g = 1; g <= 4; g++) {
    const yy = baseY - (plotH * g) / 4;
    grid += `<line x1="${padL}" y1="${yy.toFixed(1)}" x2="${(padL + plotW).toFixed(1)}" y2="${yy.toFixed(1)}" stroke="#eef0f3"/>`;
  }
  const coords = data.map((d, i) => {
    const x = n === 1 ? padL + plotW / 2 : padL + i * slot;
    const y = baseY - Math.max(4, (d.acumulado / maxVal) * (plotH - 10));
    return { x, y, d, i };
  });
  const poly = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  let dots = '';
  coords.forEach((c) => {
    dots += `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="3" fill="${stroke}" stroke="#fff" stroke-width="1.5"/>`;
    if (showIdx.has(c.i)) {
      labels += `<text x="${c.x.toFixed(1)}" y="${(baseY + 14).toFixed(1)}" font-size="7.5" fill="#5a6473" text-anchor="middle">${esc(c.d.label)}</text>`;
    }
  });
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg">
    ${grid}<line x1="${padL}" y1="${baseY}" x2="${padL + plotW}" y2="${baseY}" stroke="#cbd5e1" stroke-width="1"/>
    <polyline points="${poly}" fill="none" stroke="${stroke}" stroke-width="2.2"/>
    ${dots}${labels}
  </svg>`;
}

function kpisHtml(dados) {
  const k = dados.kpis;
  const split = !!dados.temSplitTipo;
  const cresc = k.crescimentoUltimoAno != null
    ? `<div class="stat"><div class="k">Cresc. ${k.ultimoAno}</div><div class="v">${formatPct(k.crescimentoUltimoAno)}</div><div class="s">vs ano anterior</div></div>`
    : '';
  const cardsSplit = split
    ? `<div class="stat"><div class="k">Serviços</div><div class="v">${fBRL(k.receitaServicos || 0)}</div><div class="s">NFS-e emitidas</div></div>
       <div class="stat"><div class="k">Comércio</div><div class="v">${fBRL(k.receitaComercio || 0)}</div><div class="s">NF-e / NFC-e</div></div>`
    : '';
  const nCards = (split ? 6 : 4) + (cresc ? 1 : 0);
  const gridCls = nCards >= 5 ? 'stats stats-fat5' : 'stats stats-fat';
  return `<div class="${gridCls}">
    <div class="stat hero"><div class="k">Receita bruta (total)</div><div class="v">${fBRL(k.receitaBruta)}</div><div class="s">serviço + comércio</div></div>
    ${cardsSplit}
    <div class="stat"><div class="k">Média / mês</div><div class="v">${fBRL(k.mediaMensal)}</div><div class="s">${k.competencias} competência(s)</div></div>
    <div class="stat"><div class="k">Notas ativas</div><div class="v">${k.notasAtivas}</div><div class="s">documentos no período</div></div>
    <div class="stat"><div class="k">Competências</div><div class="v">${k.competencias}</div><div class="s">meses com movimento</div></div>
    ${cresc}
  </div>`;
}

async function gerarHtml(dados) {
  const tenantSlug = dados.tenantSlug;
  const theme = await docPdf.getPdfTheme(tenantSlug);
  const plot = theme.plot || theme.gold || theme.navy || '#15223f';
  const head = await docPdf.headerPageHtml('ANÁLISE INDIVIDUAL', 'FATURAMENTO', tenantSlug);
  const emitido = emitidoLabel(dados.emitidoEm);
  const contador = dados.branding?.contador;
  if (!contador?.nome || !contador?.crc) {
    throw Object.assign(
      new Error('Contador ausente na marca — não é possível assinar o PDF. Cadastre em Config. escritório → Dados.'),
      { status: 422, code: 'CONTADOR_AUSENTE' },
    );
  }

  const page1 = `<div class="page">${head}
  <div class="body">
    <div class="title">O faturamento e <em>a sua empresa</em></div>
    <p class="lead fat-lead"><b>Relatório de receita por competência</b> — números reais das notas fiscais, prontos para apresentar ao cliente. Emitido em ${esc(emitido)} · ${esc(dados.filtro.periodoLabel)}.</p>

    <div class="sec"><div class="sec-h"><div class="bar"></div><h2>Sua empresa</h2></div>
      <div class="apres">
        <div><span>Razão social</span><b>${esc(dados.empresa.razaoSocial)}</b></div>
        <div><span>CNPJ</span><b>${esc(dados.empresa.cnpjFmt)}</b></div>
        <div><span>Regime</span><b>${esc(dados.regimeLabel)}</b></div>
        <div class="wide"><span>Endereço</span><b>${esc(dados.empresa.endereco)}</b></div>
        <div><span>Período</span><b>${esc(dados.periodo.texto)}</b></div>
        <div><span>Filtro</span><b>${esc(dados.filtro.periodoLabel)}</b></div>
      </div>
    </div>

    <div class="sec"><div class="sec-h"><div class="bar"></div><h2>Como você está hoje</h2></div>
      ${kpisHtml(dados)}
    </div>

    <div class="sec"><div class="sec-h"><div class="bar"></div><h2>Receita mês a mês</h2></div>
      ${tabelaHtml(dados)}
      <div class="leg">Valores pelas notas ativas (sem impostos).${dados.temSplitTipo ? ' Colunas <b>Serviços</b> (NFS-e) e <b>Comércio</b> (NF-e/NFC-e) + total.' : ''} Totais anuais destacados em azul.${dados.multiAnexo ? ' Colunas <b>Anexo I</b> e <b>Anexo II</b> pela natureza da operação (CFOP).' : ''}</div>
    </div>
  </div>${docPdf.footHtml('página 1 de 2', theme)}</div>`;

  const page2 = `<div class="page"><div class="slim"></div>
  <div class="body">
    <div class="sec" style="margin-top:8px"><div class="sec-h"><div class="bar"></div><h2>Análise visual</h2></div>
      <p class="txt">Acompanhe a curva de faturamento e a evolução acumulada no período — útil para conversa com o empresário.</p>
    </div>
    ${crescHtml(dados.resumoAnual)}
    <div class="sec"><div class="sec-h"><div class="bar"></div><h2>Faturamento mensal</h2></div>
      <div class="chartbox">
        <div class="chart-legend"><span class="lg lg-fat">Receita por competência</span></div>
        ${barChartSvg(dados.pontos, plot, plot)}
      </div>
    </div>
    <div class="sec"><div class="sec-h"><div class="bar"></div><h2>Receita acumulada</h2></div>
      <div class="chartbox">
        <div class="chart-legend"><span class="lg lg-fat">Evolução no período</span></div>
        ${lineChartSvg(dados.pontos, plot)}
      </div>
    </div>
    <div class="sigbox">
      <div class="k">Contador(a) responsável</div>
      <div class="n">${esc(contador.nome)}</div>
      <div class="crc">${esc(formatarCrc(contador.crc))}${contador.cpf ? ` · CPF ${esc(contador.cpf)}` : ''}</div>
    </div>
  </div>${docPdf.footHtml('página 2 de 2', theme)}</div>`;

  return docPdf.wrapDocumentHtml(page1 + page2, tenantSlug);
}

async function generatePdfBuffer(dados) {
  const html = await gerarHtml(dados);
  return docPdf.htmlToPdf(html);
}

async function gerarRelatorioPdf(
  userId,
  empresaId,
  ano = 'todos',
  mes = 'todos',
  { tenantSlug = null, competenciaMaxima = null } = {}
) {
  const dados = await montarDados(userId, empresaId, ano, mes, tenantSlug, { competenciaMaxima });
  if (!dados) return null;
  dados.comImpostos = false;
  const buffer = await generatePdfBuffer(dados);
  return {
    dados,
    buffer,
    nomeArquivo: nomeArquivoFaturamento(
      { razao_social: dados.empresa.razaoSocial },
      ano,
      mes,
    ),
  };
}

module.exports = {
  montarDados,
  gerarRelatorioPdf,
  gerarHtml,
  resolverCpsVariantEmpresa,
  buildTemaFaturamento,
};
