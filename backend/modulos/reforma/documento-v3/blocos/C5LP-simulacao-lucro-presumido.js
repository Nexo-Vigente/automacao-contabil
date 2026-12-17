'use strict';

const { esc } = require('../tema-v3');
const { familiaRegime } = require('../situacao-atual-v3');

const META = Object.freeze({
  id: 'C5LP',
  titulo: 'Simulação do Lucro Presumido',
  descricao: 'Como está hoje e como fica na Reforma — um quadro por presunção',
  regimes: Object.freeze(['lucro_presumido', 'simples']),
});

const FASE_PUBLICA = Object.freeze({
  teste_informativo: 'teste',
  cbs_plena_ibs_teste: 'CBS plena',
  ibs_10_porcento_da_referencia: 'IBS 10%',
  ibs_20_porcento_da_referencia: 'IBS 20%',
  ibs_30_porcento_da_referencia: 'IBS 30%',
  ibs_40_porcento_da_referencia: 'IBS 40%',
  regime_pleno: 'pleno',
});

function brlCentavos(valor) {
  return `R$ ${(Number(valor || 0) / 100).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function percentualBp(valor) {
  const n = Number(valor || 0) / 100;
  return `${n.toLocaleString('pt-BR', {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  })}%`;
}

function fPct(valor) {
  if (valor == null || !Number.isFinite(Number(valor))) return '—';
  return `${Number(valor).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}%`;
}

function mensal(valorPeriodo, meses) {
  return Math.round(Number(valorPeriodo || 0) / Math.max(1, Number(meses) || 1));
}

function labelCompetencia(competencia) {
  const valor = String(competencia?.fim || competencia?.label || competencia || '');
  if (/^\d{6}$/.test(valor)) return `${valor.slice(4, 6)}/${valor.slice(0, 4)}`;
  return valor || '—';
}

function hipotesePorCategoria(classificacao, categoriaId) {
  for (const linha of classificacao?.linhas || []) {
    const encontrada = (linha.hipoteses || []).find((item) => item.categoriaId === categoriaId);
    if (encontrada) return encontrada;
  }
  return null;
}

/** Artigo público a partir dos fundamentos da hipótese (base auditada). */
function artigoDaHipotese(hipotese) {
  const fundos = hipotese?.fundamentos || [];
  const preferido = fundos.find((item) => /9249/.test(String(item.fonte || ''))
    && /art/i.test(String(item.dispositivo || '')))
    || fundos.find((item) => /art/i.test(String(item.dispositivo || '')));
  if (!preferido) return null;
  const dispositivo = String(preferido.dispositivo || '').replace(/\s+/g, ' ').trim();
  const match = dispositivo.match(/art\.?\s*(\d+)(.*)$/i);
  if (!match) return dispositivo.toUpperCase();
  const resto = String(match[2] || '')
    .replace(/^,\s*caput\b/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^,\s*/, '');
  return resto ? `ART. ${match[1]}, ${resto}` : `ART. ${match[1]}`;
}

function labelTipo(tipo) {
  if (tipo === 'mercadoria') return 'COMÉRCIO';
  if (tipo === 'servico') return 'SERVIÇO';
  if (tipo === 'indeterminado') return 'NÃO DETERMINADO';
  return String(tipo || 'RECEITA').toUpperCase();
}

/**
 * Receita líquida por família documental. Fatia zerada (ex.: serviço +X e −X)
 * não entra no header nem na composição.
 */
function fatiasLiquidas(classificacao) {
  const total = Number(classificacao?.resumo?.totalDocumentalCentavos) || 0;
  const mapa = new Map();
  for (const linha of classificacao?.linhas || []) {
    const tipo = linha.tipo || 'indeterminado';
    const grupo = mapa.get(tipo) || {
      tipo,
      valorCentavos: 0,
      linhas: [],
      hipoteses: [],
    };
    grupo.valorCentavos += Number(linha.valorCentavos) || 0;
    grupo.linhas.push(linha);
    mapa.set(tipo, grupo);
  }
  return [...mapa.values()]
    .filter((grupo) => grupo.valorCentavos !== 0)
    .map((grupo) => {
      const dominante = [...grupo.linhas].sort((a, b) =>
        Math.abs(b.valorCentavos) - Math.abs(a.valorCentavos))[0];
      const hipotese = (dominante?.hipoteses || []).find((item) =>
        item.papel === 'residual_documental' || item.modo === 'residual_de_familia')
        || dominante?.hipoteses?.[0]
        || null;
      return {
        ...grupo,
        hipotese,
        percentual: total > 0 ? (grupo.valorCentavos * 100) / total : null,
        codigo: dominante?.codigo || null,
        fonte: dominante?.fonte || 'Sem código fiscal',
        descricoes: dominante?.descricoes || [],
      };
    })
    .sort((a, b) => {
      const ordem = { mercadoria: 0, servico: 1, indeterminado: 2 };
      return (ordem[a.tipo] ?? 9) - (ordem[b.tipo] ?? 9);
    });
}

function hipotesesDoCenario(cenario, classificacao) {
  const fatias = fatiasLiquidas(classificacao);
  if (!fatias.length) return [];
  if (cenario?.id === 'cenario_padrao' || !cenario?.id) {
    return fatias.map((f) => f.hipotese).filter(Boolean);
  }
  if (String(cenario.id).startsWith('com_')) {
    const categoriaId = cenario.id === 'com_irpj_servicos_16_ate_120_mil'
      ? null
      : String(cenario.id).slice(4);
    if (categoriaId) {
      const alvo = hipotesePorCategoria(classificacao, categoriaId);
      if (alvo) return [alvo];
    }
  }
  const porEscolha = [...new Set((cenario.escolhas || [])
    .filter((item) => Number(item.receitaCentavos) !== 0)
    .map((item) => item.categoriaId)
    .filter(Boolean))]
    .map((id) => hipotesePorCategoria(classificacao, id))
    .filter(Boolean);
  return porEscolha.length ? porEscolha : fatias.map((f) => f.hipotese).filter(Boolean);
}

function tituloFamiliaArtigo(fatias, hipoteses) {
  const familias = fatias.map((f) => labelTipo(f.tipo));
  const familia = !familias.length ? 'RECEITA'
    : familias.length === 1 ? familias[0]
      : familias.join(' E ');
  const artigos = [...new Set(hipoteses.map(artigoDaHipotese).filter(Boolean))];
  if (artigos.length === 1) return `${familia} · ${artigos[0]}`;
  if (artigos.length > 1) {
    const artsCurto = [...new Set(artigos.map((a) => {
      const m = String(a).match(/ART\.\s*\d+/i);
      return m ? m[0].toUpperCase() : a;
    }))];
    if (artsCurto.length === 1) return `${familia} · ${artsCurto[0]}`;
    return `${familia} · ${artigos.join(' · ')}`;
  }
  return familia;
}

function tituloPresuncao(id, classificacao) {
  if (id === 'cenario_padrao') return null;
  if (id === 'com_irpj_servicos_16_ate_120_mil') return 'Hipótese de IRPJ 16%';
  if (String(id).startsWith('com_')) {
    const categoriaId = String(id).slice(4);
    const h = hipotesePorCategoria(classificacao, categoriaId);
    return `Com hipótese — ${h?.nome || rotuloFiscalPublico(categoriaId)}`;
  }
  return rotuloFiscalPublico(id);
}

function motivoPublico(hipoteses) {
  if (!hipoteses.length) return 'Presunção legal da receita';
  const partes = hipoteses.map((h) => {
    const art = artigoDaHipotese(h);
    const base = h.apresentacaoCliente?.titulo || h.nome || 'Presunção legal';
    return art ? `${base} · ${art}` : base;
  });
  return [...new Set(partes)].join(' · ');
}

function condicoesPublicas(hipoteses) {
  const textos = [];
  for (const h of hipoteses) {
    for (const condicao of h.condicoes || []) {
      const texto = String(condicao || '').trim();
      if (texto && !textos.includes(texto)) textos.push(texto);
    }
  }
  return textos.slice(0, 3);
}

function metaPack(classificacao, fatias) {
  const mes = labelCompetencia(classificacao?.competencia);
  const receita = Number(classificacao?.resumo?.totalDocumentalCentavos) || 0;
  const pct = fatias.length === 1 && fatias[0].percentual != null
    ? fPct(fatias[0].percentual)
    : '100,00%';
  return [esc(mes), brlCentavos(receita), `${pct} da emissão`].filter(Boolean).join(' · ');
}

function cabecalhoPack(cenario, classificacao, fatias, hipoteses) {
  const principal = tituloFamiliaArtigo(fatias, hipoteses);
  const extra = tituloPresuncao(cenario.id, classificacao);
  const titulo = extra
    ? `<span class="c2-pack__titulo-texto">${esc(extra)} · ${esc(principal)}</span>`
    : `<span class="c2-pack__titulo-texto">${esc(principal)}</span>`;
  return `<div class="c2-pack__head">
    <div class="comp-block__t c2-pack__t">
      <span class="c2-pack__titulo-principal">${titulo}</span>
      <span class="c2-pack__meta">${metaPack(classificacao, fatias)}</span>
    </div>
  </div>`;
}

function composicaoFiscalHtml(fatias, hipoteses) {
  if (!fatias.length) return '';
  const motivo = esc(motivoPublico(hipoteses));
  const condicoes = condicoesPublicas(hipoteses).map(esc);
  const linhas = fatias.map((fatia) => {
    const desc = (fatia.descricoes || []).slice(0, 3).map((d) => esc(d)).join(' · ') || '—';
    return `<tr>
      <td class="c2-fiscal__codigo">${esc(fatia.codigo || 'Não informado')}</td>
      <td class="c2-fiscal__valor">${brlCentavos(fatia.valorCentavos)}</td>
      <td class="c2-fiscal__pct">${fPct(fatia.percentual)}</td>
      <td class="c2-fiscal__notas">${desc}</td>
    </tr>`;
  }).join('');
  return `<div class="c2-fiscal">
    <div class="c2-fiscal__cabecalho">
      <div class="c2-fiscal__titulo">Composição fiscal desta fatia</div>
      <div class="c2-fiscal__motivo"><b>Motivo</b><span>${motivo}</span></div>
      ${condicoes.length
    ? `<div class="c2-fiscal__condicao"><b>Condição da hipótese</b><span>${condicoes.join(' · ')}</span></div>`
    : ''}
    </div>
    <div class="satable-wrap c2-fiscal__tabela-wrap"><table class="satable c2-fiscal__tabela c2-fiscal__tabela--sem-descricao">
      <thead><tr><th>Código / evidência</th><th>Receita</th><th>% da fatia</th><th>Descrições encontradas nas notas</th></tr></thead>
      <tbody>${linhas}</tbody>
    </table></div>
  </div>`;
}

function presuncoes(bases, campo) {
  const valores = [...new Set((bases || [])
    .filter((base) => Number(base.receitaCentavos) !== 0)
    .map((base) => base[campo])
    .filter(Number.isInteger))];
  return valores.length ? valores.map(percentualBp).join(' / ') : '—';
}

function origemTributo(tributo) {
  if (tributo?.origemEfetiva === 'notas_fiscais') return 'valor das notas';
  if (tributo?.origemEfetiva === 'preenchimento_manual') return 'valor manual';
  return 'não informado';
}

function ordemPresuncao(id) {
  if (id === 'cenario_padrao') return 0;
  if (id === 'com_irpj_servicos_16_ate_120_mil') return 20;
  if (id === 'com_todas_hipoteses_condicionadas') return 99;
  if (String(id).startsWith('com_')) return 10;
  return 50;
}

function cenariosHoje(calculo) {
  return (calculo?.situacaoAtual?.cenarios || [])
    .filter((item) => item.status === 'calculavel'
      && item.id !== 'com_todas_hipoteses_condicionadas')
    .sort((a, b) => ordemPresuncao(a.id) - ordemPresuncao(b.id) || a.id.localeCompare(b.id));
}

function linhaTributo(nome, baseAliquota, valorCentavos, ausente = false) {
  return `<tr>
    <td class="col-ano"><b>${esc(nome)}</b></td>
    <td class="cell-aliq-val"><span class="aliq">${esc(baseAliquota)}</span></td>
    <td class="cell-aliq-val"><span class="val">${ausente ? '—' : brlCentavos(valorCentavos)}</span></td>
  </tr>`;
}

function faixaApuracao(titulo, detalhe = '') {
  const extra = detalhe
    ? `<div class="c5lp-band__detalhe">${esc(detalhe)}</div>`
    : '';
  return `<tr class="c5lp-band"><td colspan="3"><div class="c5lp-band__tit">${esc(titulo)}</div>${extra}</td></tr>`;
}

function totalLinha(rotulo, valorCentavos) {
  return `<tr class="cur">
    <td class="col-ano"><b>Total</b></td>
    <td class="cell-aliq-val"><span class="aliq">${esc(rotulo)}</span></td>
    <td class="cell-aliq-val"><span class="val">${brlCentavos(valorCentavos)}</span></td>
  </tr>`;
}

function efetivoSobreReceitaBp(presuncaoBp, aliquotaBp) {
  if (!Number.isInteger(presuncaoBp) || !Number.isInteger(aliquotaBp)) return null;
  return Math.round((presuncaoBp * aliquotaBp) / 10000);
}

/** Ex.: presunção 8% × alíquota 15% = 1,20% — como se chega ao efetivo sobre a receita. */
function basePresuncaoComCalculo(bases, campoPresuncao, aliquotaBp) {
  const ativos = (bases || [])
    .filter((base) => Number(base.receitaCentavos) !== 0 && Number.isInteger(base[campoPresuncao]));
  const unicos = [...new Set(ativos.map((base) => base[campoPresuncao]))];
  const aliqTxt = percentualBp(aliquotaBp);
  if (!unicos.length || !Number.isInteger(aliquotaBp)) {
    const presTxt = unicos.length
      ? unicos.map(percentualBp).join(' / ')
      : presuncoes(bases, campoPresuncao);
    return `presunção ${presTxt} · alíquota ${aliqTxt}`;
  }
  if (unicos.length === 1) {
    const efetivo = efetivoSobreReceitaBp(unicos[0], aliquotaBp);
    return `presunção ${percentualBp(unicos[0])} × alíquota ${aliqTxt} = ${percentualBp(efetivo)}`;
  }
  const partes = unicos.map((pres) => {
    const efetivo = efetivoSobreReceitaBp(pres, aliquotaBp);
    return `${percentualBp(pres)} × ${aliqTxt} = ${percentualBp(efetivo)}`;
  });
  return `presunção · ${partes.join(' · ')}`;
}

function tabelaHoje(cenario, classificacao) {
  const calc = cenario.calculo || {};
  const t = calc.tributos || {};
  const meses = calc.mesesPeriodo || 3;
  const mesRef = labelCompetencia(classificacao?.competencia || calc.competencia);
  const rotuloMes = mesRef !== '—' ? mesRef : 'mês';

  // A calculadora ainda projeta 3 meses; nesta tela mostramos só o mês da análise.
  // IRPJ/CSLL = valor do mês (÷ 3), como se a empresa pagasse no mês.
  const irpjMes = mensal(t.irpj?.valorCentavos, meses);
  const adicionalMes = mensal(t.adicionalIrpj?.valorCentavos, meses);
  const csllMes = mensal(t.csll?.valorCentavos, meses);
  const totalIrpjCsllMes = irpjMes + adicionalMes + csllMes;

  const pisMes = mensal(t.pis?.valorCentavos, meses);
  const cofinsMes = mensal(t.cofins?.valorCentavos, meses);
  const demais = [
    { id: 'pis', nome: 'PIS', base: `receita · ${percentualBp(t.pis?.aliquotaBp)}`, valor: pisMes },
    { id: 'cofins', nome: 'COFINS', base: `receita · ${percentualBp(t.cofins?.aliquotaBp)}`, valor: cofinsMes },
  ];
  for (const id of ['iss', 'icms', 'ipi']) {
    const tributo = t[id];
    const ausente = !tributo || tributo.origemEfetiva === 'ausente';
    const taxa = id === 'iss' && tributo?.percentualBp != null
      ? ` · ${percentualBp(tributo.percentualBp)}` : '';
    demais.push({
      id,
      nome: id.toUpperCase(),
      base: `${origemTributo(tributo)}${taxa}`,
      valor: ausente ? null : mensal(tributo?.valorCentavos, meses),
      ausente,
    });
  }
  const totalDemais = demais.reduce((soma, item) =>
    soma + (item.ausente ? 0 : (Number(item.valor) || 0)), 0);
  const totalMes = totalDemais + totalIrpjCsllMes;

  const detalheMes = mesRef && mesRef !== '—'
    ? `Competência ${mesRef} — como está neste mês`
    : 'Competência da análise — como está neste mês';
  const detalheIrpj = `Sobre a receita de ${rotuloMes}, como se IRPJ e CSLL fossem pagos no mês (provisão mensal)`;
  const baseIrpj = basePresuncaoComCalculo(calc.bases, 'presuncaoIrpjBp', t.irpj?.aliquotaBp);
  const baseCsll = basePresuncaoComCalculo(calc.bases, 'presuncaoCsllBp', t.csll?.aliquotaBp);

  const linhas = [
    faixaApuracao('Tributos do mês', detalheMes),
    ...demais.map((item) => linhaTributo(item.nome, item.base, item.valor, item.ausente)),
    totalLinha(`PIS, COFINS, ISS, ICMS e IPI de ${rotuloMes}`, totalDemais),
    faixaApuracao('IRPJ e CSLL do mês', detalheIrpj),
    linhaTributo('IRPJ', baseIrpj, irpjMes),
    linhaTributo('Adicional IRPJ', `excedente da base · ${percentualBp(t.adicionalIrpj?.aliquotaBp)}`,
      adicionalMes),
    linhaTributo('CSLL', baseCsll, csllMes),
    totalLinha(`IRPJ e CSLL de ${rotuloMes}`, totalIrpjCsllMes),
    totalLinha(`carga total de ${rotuloMes}`, totalMes),
  ];

  return `<div class="satable-wrap"><table class="satable satable--sim">
    <thead><tr><th class="col-ano">Tributo</th><th>Base e alíquota</th><th>Valor</th></tr></thead>
    <tbody>${linhas.join('')}</tbody>
  </table></div>
  <div class="leg c5lp-leg">Tudo nesta tabela é do mês ${esc(rotuloMes)}. IRPJ e CSLL aparecem como provisão mensal; a apuração trimestral oficial fica para depois. A conta na linha é presunção × alíquota = % efetivo sobre a receita (ex.: serviço 32% × 15% = 4,80%).</div>`;
}

function packHoje(cenario, classificacao, temProximo) {
  const fatias = fatiasLiquidas(classificacao);
  const hipoteses = hipotesesDoCenario(cenario, classificacao);
  const classes = ['c2-pack', temProximo ? 'c2-pack--tem-proximo' : ''].filter(Boolean).join(' ');
  return `<div class="${classes}">
    ${cabecalhoPack(cenario, classificacao, fatias, hipoteses)}
    ${composicaoFiscalHtml(fatias, hipoteses)}
    ${tabelaHoje(cenario, classificacao)}
  </div>`;
}

function corpoHoje(ctx) {
  const lp = ctx.lucroPresumido;
  const cenarios = cenariosHoje(lp?.calculo);
  if (!cenarios.length) {
    return '<p class="txt muted">Sem base suficiente para calcular a situação atual no Lucro Presumido.</p>';
  }
  return cenarios.map((cenario, indice) =>
    packHoje(cenario, lp.classificacao, indice < cenarios.length - 1)).join('\n');
}

function fasePublica(fase) {
  const chave = String(fase || '').trim();
  return FASE_PUBLICA[chave] || rotuloFiscalPublico(chave);
}

function calcDoCenario(cenario) {
  return cenario?.calculo || cenario || {};
}

function receitaMesDe(cenarioLp, classificacao) {
  return Number(classificacao?.resumo?.totalDocumentalCentavos)
    || Number(calcDoCenario(cenarioLp).receitaMesCentavos)
    || 0;
}

function tributoPresente(tributo) {
  return Boolean(tributo && tributo.origemEfetiva !== 'ausente'
    && Number(tributo.valorCentavos) > 0);
}

function pecasMensais(cenarioLp) {
  const calc = calcDoCenario(cenarioLp);
  const t = calc.tributos || {};
  const meses = calc.mesesPeriodo || 3;
  const valor = (tributo) => (tributoPresente(tributo) ? mensal(tributo.valorCentavos, meses) : 0);
  return {
    meses,
    pis: valor(t.pis),
    cofins: valor(t.cofins),
    irpj: valor(t.irpj) + valor(t.adicionalIrpj),
    csll: valor(t.csll),
    iss: valor(t.iss),
    icms: valor(t.icms),
    ipi: valor(t.ipi),
    pisBp: Number.isInteger(t.pis?.aliquotaBp) ? t.pis.aliquotaBp : null,
    cofinsBp: Number.isInteger(t.cofins?.aliquotaBp) ? t.cofins.aliquotaBp : null,
    issBp: Number.isInteger(t.iss?.percentualBp) ? t.iss.percentualBp : null,
  };
}

function efetivoBp(valorCentavos, receitaCentavos) {
  if (!receitaCentavos || !valorCentavos) return null;
  return Math.round((valorCentavos * 10000) / receitaCentavos);
}

function fatorMedio(cenarioLc214) {
  const atomos = (cenarioLc214?.atomos || []).filter((atomo) => Number.isFinite(atomo.fator));
  const receita = atomos.reduce((soma, atomo) => soma + Number(atomo.valorMesCentavos || 0), 0);
  if (!receita) return null;
  return atomos.reduce((soma, atomo) => soma + (atomo.fator * atomo.valorMesCentavos), 0) / receita;
}

function percentualRedutor(fator) {
  if (!Number.isFinite(fator) || fator >= 1) return null;
  if (fator <= 0) return 100;
  return Math.round((1 - fator) * 100);
}

/** Igual ao C2: chave técnica fica no JSON; Tela/PDF só veem o rótulo humano. */
function rotuloFiscalPublico(valor) {
  const bruto = String(valor || '').trim();
  if (!bruto) return '';
  const chave = bruto.toLowerCase().replace(/[\s-]+/g, '_');
  const conhecidos = {
    sem_redutor: 'Sem redutor setorial',
    sem_redutor_atividade: 'Sem redutor setorial',
    tratamento_fiscal_sem_redutor_atividade: 'Sem redutor setorial',
    sem_tratamento_especifico_identificado: 'Sem tratamento específico identificado',
    sem_vinculo_auditado: 'Sem vínculo auditado',
  };
  if (conhecidos[chave]) return conhecidos[chave];
  if (/^tratamento_fiscal_\d+$/.test(chave)) {
    return `Tratamento do art. ${chave.match(/\d+$/)[0]}`;
  }
  return bruto.replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
}

function artigoNumerico(valor) {
  const bruto = String(valor || '').trim();
  return /^\d+$/.test(bruto) ? bruto : null;
}

function atomoExplicativoLc214(cenarioLc214) {
  const atomos = cenarioLc214?.atomos || [];
  const positivos = atomos.filter((item) => Number(item.valorMesCentavos) > 0);
  const comRedutor = positivos.filter((item) => Number.isFinite(item.fator) && item.fator < 1);
  return comRedutor.find((item) => artigoNumerico(item.artigo))
    || comRedutor[0]
    || positivos.find((item) => artigoNumerico(item.artigo))
    || positivos[0]
    || atomos[0]
    || null;
}

function sufixoArtigoLc214(atomo) {
  const artigo = artigoNumerico(atomo?.artigo);
  return artigo ? ` · ART. ${artigo}` : '';
}

function origensDoAtomo(atomo) {
  return new Set((atomo?.origens || []).map((item) => String(item).toLowerCase()));
}

function rotuloCamadaLc214(cenarioLc214) {
  const atomo = atomoExplicativoLc214(cenarioLc214);
  const art = sufixoArtigoLc214(atomo);
  const camada = String(atomo?.camada || '');
  const fator = Number(atomo?.fator);
  const origens = origensDoAtomo(atomo);
  if (camada === 'imunidade_ou_aliquota_zero' || fator === 0) return `alíquota zero${art}`;
  if (camada === 'regime_especifico_da_operacao') {
    return artigoNumerico(atomo?.artigo) === '273' ? `bares e restaurantes${art}` : `regime específico${art}`;
  }
  if (camada === 'reducao_por_item_servico_ou_destinatario'
    || (Number.isFinite(fator) && fator < 1 && fator > 0)) {
    if (origens.has('ncm')) return `por NCM/produto${art}`;
    if (origens.has('nbs')) return `por NBS${art}`;
    if (origens.has('codigo_servico') || origens.has('item_lc116')) return `por código de serviço${art}`;
    if (origens.has('cnae') || origens.has('cnae_nota') || origens.has('cnae_estabelecimento')) {
      return `pela atividade/CNAE${art}`;
    }
    return `sobre essa receita${art}`;
  }
  return 'sem redutor setorial';
}

function motivoLc214(cenarioLc214) {
  const atomo = atomoExplicativoLc214(cenarioLc214);
  const art = sufixoArtigoLc214(atomo);
  const camada = String(atomo?.camada || '');
  const fator = Number(atomo?.fator);
  const origens = origensDoAtomo(atomo);
  if (camada === 'regime_especifico_da_operacao') {
    return `Regime específico da operação sobre o IBS/CBS dessa receita${art}`;
  }
  if (camada === 'imunidade_ou_aliquota_zero' || fator === 0) {
    return `Alíquota zero de IBS/CBS nessa receita${art}`;
  }
  if (Number.isFinite(fator) && fator < 1) {
    if (origens.has('ncm')) return `Redutor sobre o IBS/CBS da receita com esse NCM/produto${art}`;
    if (origens.has('nbs')) return `Redutor sobre o IBS/CBS da receita com essa NBS${art}`;
    if (origens.has('codigo_servico') || origens.has('item_lc116')) {
      return `Redutor sobre o IBS/CBS da receita com esse código de serviço${art}`;
    }
    if (origens.has('cnae') || origens.has('cnae_nota') || origens.has('cnae_estabelecimento')) {
      return `Redutor sobre o IBS/CBS da receita enquadrada pela atividade/CNAE${art}`;
    }
    return `Redutor sobre o IBS/CBS dessa receita${art}`;
  }
  return 'Regra geral da LC 214 sobre IBS/CBS — sem redutor setorial';
}

function condicoesLc214(cenarioLc214) {
  const atomo = atomoExplicativoLc214(cenarioLc214);
  const fontes = [atomo, ...(cenarioLc214?.atomos || [])].filter(Boolean);
  const textos = [];
  for (const item of fontes) {
    for (const condicao of item.condicoesJuridicas || []) {
      const texto = rotuloFiscalPublico(condicao?.texto || condicao || '');
      if (texto && !textos.includes(texto) && !/_/.test(texto)) textos.push(texto);
    }
  }
  const fator = Number(atomo?.fator);
  if (!textos.length && Number.isFinite(fator) && fator < 1) {
    textos.push('Confirmar se a receita atende ao dispositivo. Sem confirmação, leia a coluna “Sem hipótese jurídica”.');
  }
  return textos.slice(0, 3);
}

function chaveParLc214(id) {
  return String(id || '').replace(/_com_condicao|_sem_condicao|_unico/g, '') || 'lc214';
}

function gruposPresuncaoReforma(calculo) {
  const combinacoes = (calculo?.combinacoes || []).filter((item) =>
    item.status === 'calculavel'
    && item.cenarioPresuncaoLp !== 'com_todas_hipoteses_condicionadas');
  const mapa = new Map();
  for (const item of combinacoes) {
    const chave = item.cenarioPresuncaoLp;
    if (!mapa.has(chave)) mapa.set(chave, []);
    mapa.get(chave).push(item);
  }
  return [...mapa.entries()]
    .sort((a, b) => ordemPresuncao(a[0]) - ordemPresuncao(b[0]) || a[0].localeCompare(b[0]))
    .map(([id, itens]) => ({ id, combinacoes: itens }));
}

function paresLc214(combinacoes, cenariosLc214) {
  const indice = new Map((cenariosLc214 || []).map((item) => [item.id, item]));
  const mapa = new Map();
  for (const combinacao of combinacoes) {
    const cenario = indice.get(combinacao.cenarioLc214);
    const chave = chaveParLc214(combinacao.cenarioLc214);
    if (!mapa.has(chave)) mapa.set(chave, { chave, com: null, sem: null, unico: null });
    const slot = mapa.get(chave);
    const modo = cenario?.modoCondicao;
    if (modo === 'com_condicao') slot.com = { combinacao, cenario };
    else if (modo === 'sem_condicao') slot.sem = { combinacao, cenario };
    else slot.unico = { combinacao, cenario };
  }
  return [...mapa.values()];
}

function cbsIbsMensal(ano, cenarioLc214, receitaMesCentavos) {
  if (!ano || ano.entraNoCusto === false) return null;
  if (cenarioLc214 && Number.isInteger(ano.debitoBrutoCentavos)) {
    return Math.round(Number(ano.debitoBrutoCentavos) / 12);
  }
  const cbs = Number(ano.aliquotasNominaisBp?.cbs) || 0;
  const ibs = Number(ano.aliquotasNominaisBp?.ibs) || 0;
  return Math.round((receitaMesCentavos * (cbs + ibs)) / 10000);
}

function aliqCbsIbsHtml(ano, cenarioLc214) {
  const fator = cenarioLc214 ? fatorMedio(cenarioLc214) : 1;
  if (!Number.isFinite(fator) || !ano?.aliquotasNominaisBp) return '';
  const cbs = Math.round(ano.aliquotasNominaisBp.cbs * fator);
  const ibs = Math.round(ano.aliquotasNominaisBp.ibs * fator);
  const tot = cbs + ibs;
  return `CBS ${percentualBp(cbs)} · IBS ${percentualBp(ibs)} <span class="aliq-tot">(=${percentualBp(tot)})</span>`;
}

function htmlSobraLp(ano, receitaMes) {
  const p = ano?.sobraTransicao?.valorMesCentavos;
  const irpjCsll = Number(p?.irpjCsll) || 0;
  const iss = Number(p?.iss) || 0;
  const icms = Number(p?.icms) || 0;
  const ipi = Number(p?.ipi) || 0;
  const total = Number(p?.total) || (irpjCsll + iss + icms + ipi);
  if (!total) return { html: '', valor: 0 };
  const partes = [];
  if (irpjCsll) partes.push(`IRPJ/CSLL ${percentualBp(efetivoBp(irpjCsll, receitaMes))}`);
  if (iss) partes.push(`ISS ${percentualBp(efetivoBp(iss, receitaMes))}`);
  if (icms) partes.push(`ICMS ${percentualBp(efetivoBp(icms, receitaMes))}`);
  if (ipi) partes.push(`IPI ${percentualBp(efetivoBp(ipi, receitaMes))}`);
  const tot = percentualBp(efetivoBp(total, receitaMes));
  const det = partes.length ? ` <span class="aliq-sobra-det">(${partes.join(' · ')})</span>` : '';
  return {
    html: `<span class="aliq-sobra"> + sobra ${tot}</span>${det}`,
    valor: total,
  };
}

function aliqHojeHtml(cenarioLp, receitaMes) {
  const calc = calcDoCenario(cenarioLp);
  const t = calc.tributos || {};
  const p = pecasMensais(cenarioLp);
  const partes = [];
  if (p.pis) partes.push(`PIS ${percentualBp(p.pisBp || efetivoBp(p.pis, receitaMes))}`);
  if (p.cofins) partes.push(`COFINS ${percentualBp(p.cofinsBp || efetivoBp(p.cofins, receitaMes))}`);
  if (p.irpj) partes.push(`IRPJ ${percentualBp(efetivoBp(p.irpj, receitaMes))}`);
  if (p.csll) partes.push(`CSLL ${percentualBp(efetivoBp(p.csll, receitaMes))}`);
  if (p.iss) partes.push(`ISS ${percentualBp(p.issBp || efetivoBp(p.iss, receitaMes))}`);
  if (p.icms) partes.push(`ICMS ${percentualBp(efetivoBp(p.icms, receitaMes))}`);
  if (p.ipi) partes.push(`IPI ${percentualBp(efetivoBp(p.ipi, receitaMes))}`);
  const total = p.pis + p.cofins + p.irpj + p.csll + p.iss + p.icms + p.ipi;
  const tot = total ? ` <span class="aliq-tot">(=${percentualBp(efetivoBp(total, receitaMes))})</span>` : '';
  return { html: `${partes.join(' · ')}${tot}`, valor: total, tributos: t };
}

function cellValorAliq(valorCentavos, aliqHtml) {
  if (valorCentavos == null) {
    return '<td class="cell-aliq-val"><span class="val">—</span></td>';
  }
  const aliq = aliqHtml ? `<span class="aliq">${aliqHtml}</span>` : '';
  return `<td class="cell-aliq-val">${aliq}<span class="val">${brlCentavos(valorCentavos)}</span></td>`;
}

function leituraCredito(ano, id) {
  return (ano?.cenariosCredito || []).find((item) => item.id === id) || null;
}

function htmlComparacaoCreditoLp(comCentavos, semCentavos) {
  if (comCentavos == null) return '—';
  if (semCentavos == null) return brlCentavos(comCentavos);
  let redTxt = ' (0%)';
  let clsCom = 'sim-cred--igual';
  let clsSem = 'sim-cred--igual';
  if (semCentavos > 0) {
    const red = Math.round(((semCentavos - comCentavos) * 10000) / semCentavos) / 100;
    if (red > 0.005) {
      redTxt = ` (−${fPct(red)})`;
      clsCom = 'sim-cred--menor';
      clsSem = 'sim-cred--maior';
    } else if (red < -0.005) {
      redTxt = ` (+${fPct(Math.abs(red))})`;
      clsCom = 'sim-cred--maior';
      clsSem = 'sim-cred--menor';
    }
  }
  return `<span class="sim-com-cred ${clsCom}"><span class="sim-cred-rotulo">com crédito</span> ${brlCentavos(comCentavos)}</span>`
    + ` <span class="sim-sep">|</span> `
    + `<span class="sim-sem-cred ${clsSem}"><span class="sim-cred-rotulo">sem crédito</span> ${brlCentavos(semCentavos)}${redTxt}</span>`;
}

function cbsIbsComCreditoMensal(ano, cenarioLc214, receitaMes) {
  const bruto = cbsIbsMensal(ano, cenarioLc214, receitaMes);
  if (bruto == null) return { bruto: null, liquido: null, temCredito: false };
  const provavel = leituraCredito(ano, 'provavel') || leituraCredito(ano, 'conservador');
  const sem = leituraCredito(ano, 'sem_credito');
  const temCredito = Number(provavel?.creditoDisponivelCentavos) > 0;
  if (!temCredito) return { bruto, liquido: bruto, temCredito: false };
  const liquido = Number.isInteger(provavel.valorLiquidoCentavos)
    ? Math.round(provavel.valorLiquidoCentavos / 12)
    : bruto;
  const brutoLido = Number.isInteger(sem?.valorLiquidoCentavos)
    ? Math.round(sem.valorLiquidoCentavos / 12)
    : bruto;
  return { bruto: brutoLido, liquido, temCredito: true };
}

function cbsIbsSintetizadoComCredito(anoCom, receitaMes) {
  if (anoCom?.entraNoCusto === false) return { bruto: null, liquido: null, temCredito: false };
  const bruto = Math.round((receitaMes * ((anoCom.aliquotasNominaisBp?.cbs || 0)
    + (anoCom.aliquotasNominaisBp?.ibs || 0))) / 10000);
  const provavel = leituraCredito(anoCom, 'provavel') || leituraCredito(anoCom, 'conservador');
  const disponivel = Number(provavel?.creditoDisponivelCentavos) || 0;
  const temCredito = disponivel > 0;
  if (!temCredito) return { bruto, liquido: bruto, temCredito: false };
  const liquidoAnual = Math.max(0, (bruto * 12) - Math.min(disponivel, bruto * 12));
  return { bruto, liquido: Math.round(liquidoAnual / 12), temCredito: true };
}

function cellReformaCredito(leitura, sobra, aliqHtml) {
  if (leitura.bruto == null) {
    return '<td class="cell-aliq-val"><span class="val">—</span></td>';
  }
  const aliq = aliqHtml ? `<span class="aliq">${aliqHtml}</span>` : '';
  if (!leitura.temCredito) {
    return `<td class="cell-aliq-val">${aliq}<span class="val">${brlCentavos(leitura.bruto + sobra.valor)}</span></td>`;
  }
  return `<td class="cell-aliq-val">${aliq}<span class="val">${htmlComparacaoCreditoLp(
    leitura.liquido + sobra.valor,
    leitura.bruto + sobra.valor,
  )}</span></td>`;
}

function anosDaCombinacao(combinacao) {
  return combinacao?.reformaConsumo || [];
}

function packComSem(par) {
  const com = par.com || par.unico || null;
  const sem = par.sem || null;
  return { com, sem };
}

function ehSimples(ctx) {
  return familiaRegime(ctx?.empresa) === 'simples';
}

function tabelaAnosReforma(par, cenarioLp, classificacao) {
  const { com, sem } = packComSem(par);
  const base = com || sem;
  const anos = anosDaCombinacao(base?.combinacao);
  const semPorAno = new Map(anosDaCombinacao(sem?.combinacao).map((linha) => [linha.ano, linha]));
  const receitaMes = receitaMesDe(cenarioLp, classificacao);
  const hoje = aliqHojeHtml(cenarioLp, receitaMes);
  let usaCredito = false;

  const rows = anos.map((anoCom) => {
    const anoSem = semPorAno.get(anoCom.ano) || anoCom;
    const cur = anoCom.ano === 2033 ? ' cur' : '';
    const cenarioCom = com?.cenario || null;
    const cenarioSem = sem?.cenario || null;
    const cbsCom = cbsIbsComCreditoMensal(anoCom, cenarioCom, receitaMes);
    const cbsSem = cenarioSem
      ? cbsIbsComCreditoMensal(anoSem, cenarioSem, receitaMes)
      : cbsIbsSintetizadoComCredito(anoCom, receitaMes);
    if (cbsCom.temCredito || cbsSem.temCredito) usaCredito = true;
    const sobraCom = htmlSobraLp(anoCom, receitaMes);
    const sobraSem = htmlSobraLp(anoSem, receitaMes);
    const aliqSem = aliqCbsIbsHtml(anoSem, cenarioSem || {
      atomos: [{ fator: 1, valorMesCentavos: receitaMes }],
    });
    return `<tr class="${cur}">
      <td class="col-ano"><b>${anoCom.ano}</b> <span class="fase">${esc(fasePublica(anoCom.fase))}</span></td>
      ${cellValorAliq(hoje.valor, hoje.html)}
      ${cellReformaCredito(cbsCom, sobraCom, aliqCbsIbsHtml(anoCom, cenarioCom) + sobraCom.html)}
      ${cellReformaCredito(cbsSem, sobraSem, aliqSem + sobraSem.html)}
    </tr>`;
  }).join('');

  const classes = ['satable', 'satable--sim', 'satable--sim-cond', usaCredito ? 'satable--sim-cond-credit' : '']
    .filter(Boolean).join(' ');
  return `<div class="satable-wrap"><table class="${classes}">
    <thead><tr>
      <th class="col-ano">Ano</th>
      <th>Lucro hoje</th>
      <th>Com hipótese jurídica</th>
      <th>Sem hipótese jurídica</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

function presuncaoLinha(cenarioLp) {
  const bases = calcDoCenario(cenarioLp).bases || [];
  const irpj = presuncoes(bases, 'presuncaoIrpjBp');
  const csll = presuncoes(bases, 'presuncaoCsllBp');
  return `Presunção IRPJ ${irpj} · CSLL ${csll}`;
}

function cardLpHtml(cenarioLp, classificacao, fatias, hipoteses) {
  const extra = tituloPresuncao(cenarioLp.id, classificacao);
  const titulo = extra
    ? `${extra} · ${tituloFamiliaArtigo(fatias, hipoteses)}`
    : tituloFamiliaArtigo(fatias, hipoteses);
  const motivo = esc(motivoPublico(hipoteses));
  const condicoes = condicoesPublicas(hipoteses);
  return `<div class="c5lp-card">
    <div class="c5lp-card__topo">
      <span class="c5lp-lab">Lucro Presumido</span>
      <div class="c2-pack__t">
        <span class="c2-pack__titulo-principal"><span class="c2-pack__titulo-texto">${esc(titulo)}</span></span>
        <span class="c2-pack__meta">${esc(presuncaoLinha(cenarioLp))}</span>
        <span class="c2-pack__meta">${metaPack(classificacao, fatias)}</span>
      </div>
    </div>
    <div class="c2-fiscal__motivo"><b>Motivo</b><span>${motivo}</span></div>
    ${condicoes.length
    ? `<div class="c2-fiscal__condicao"><b>Condição</b><span>${esc(condicoes.join(' · '))}</span></div>`
    : ''}
  </div>`;
}

function cardLc214Html(cenarioLc214, classificacao, fatias) {
  const fator = fatorMedio(cenarioLc214);
  const pct = percentualRedutor(fator);
  const badge = pct != null
    ? `<span class="c2-pack__redutor-badge">−${pct}%</span>`
    : '';
  const titulo = rotuloCamadaLc214(cenarioLc214);
  const condicoes = condicoesLc214(cenarioLc214);
  return `<div class="c5lp-card c5lp-card--reforma">
    <div class="c5lp-card__topo">
      <span class="c5lp-lab c5lp-lab--reforma">Reforma · LC 214</span>
      <div class="c2-pack__t">
        <span class="c2-pack__titulo-principal">${badge}<span class="c2-pack__titulo-texto">${esc(titulo)}</span></span>
        <span class="c2-pack__meta">${metaPack(classificacao, fatias)}</span>
      </div>
    </div>
    <div class="c2-fiscal__motivo"><b>Motivo</b><span>${esc(motivoLc214(cenarioLc214))}</span></div>
    ${condicoes.length
    ? `<div class="c2-fiscal__condicao"><b>Condição</b><span>${esc(condicoes.join(' · '))}</span></div>`
    : ''}
  </div>`;
}

function composicaoNotasHtml(fatias) {
  if (!fatias.length) return '';
  const linhas = fatias.map((fatia) => {
    const desc = (fatia.descricoes || []).slice(0, 3).map((d) => esc(d)).join(' · ') || '—';
    return `<tr>
      <td class="c2-fiscal__codigo">${esc(fatia.codigo || 'Não informado')}</td>
      <td class="c2-fiscal__notas">${desc}</td>
    </tr>`;
  }).join('');
  return `<div class="c2-fiscal">
    <div class="c2-fiscal__cabecalho">
      <div class="c2-fiscal__titulo">Composição fiscal desta fatia</div>
    </div>
    <div class="satable-wrap c2-fiscal__tabela-wrap"><table class="satable c2-fiscal__tabela c2-fiscal__tabela--notas">
      <thead><tr><th>Código / evidência</th><th>Descrições encontradas nas notas</th></tr></thead>
      <tbody>${linhas}</tbody>
    </table></div>
  </div>`;
}

function cenarioLpDe(grupoId, calculo) {
  return (calculo?.situacaoAtual?.cenarios || []).find((item) => item.id === grupoId) || null;
}

function packReforma({ cenarioLp, classificacao, par, temProximo }) {
  const fatias = fatiasLiquidas(classificacao);
  const hipoteses = hipotesesDoCenario(cenarioLp, classificacao);
  const { com, sem } = packComSem(par);
  const cenarioLc214 = (com || sem)?.cenario || null;
  const classes = ['c2-pack', temProximo ? 'c2-pack--tem-proximo' : ''].filter(Boolean).join(' ');
  return `<div class="${classes}">
    ${cardLpHtml(cenarioLp, classificacao, fatias, hipoteses)}
    ${cenarioLc214 ? cardLc214Html(cenarioLc214, classificacao, fatias) : ''}
    ${composicaoNotasHtml(fatias)}
    ${tabelaAnosReforma(par, cenarioLp, classificacao)}
    <div class="leg c5lp-leg">Valores <b>por mês</b>. <b>Lucro hoje</b> = PIS + COFINS + IRPJ + CSLL + ISS/ICMS/IPI quando existirem. Na Reforma, PIS/COFINS saem; entram CBS + IBS. A <b>sobra</b> permanece: IRPJ/CSLL sempre; ISS/ICMS na transição (100% até 2028, 90% a 60% até 2032, zero em 2033); IPI só se existir, sem fade automático. <b>Com crédito</b> = cenário provável das compras, só sobre CBS/IBS — verde é menor, vermelho é maior. 2026 é teste.</div>
  </div>`;
}

function corpoReforma(ctx) {
  const lp = ctx.lucroPresumido;
  const calculo = lp?.calculo;
  const grupos = gruposPresuncaoReforma(calculo);
  if (!grupos.length) {
    const temPendente = (calculo?.combinacoes || []).some((item) => item.status !== 'calculavel');
    if (temPendente) {
      return '<p class="txt muted">A Reforma permanece pendente porque existe receita sem fator definido pelo Motor LC 214.</p>';
    }
    return '<p class="txt muted">Sem base suficiente para projetar a Reforma no Lucro Presumido.</p>';
  }

  const packs = [];
  for (const grupo of grupos) {
    const cenarioLp = cenarioLpDe(grupo.id, calculo);
    if (!cenarioLp || cenarioLp.status !== 'calculavel') continue;
    const pares = paresLc214(grupo.combinacoes, calculo.cenariosLc214);
    pares.forEach((par, indice) => {
      packs.push(packReforma({
        cenarioLp,
        classificacao: lp.classificacao,
        par,
        temProximo: indice < pares.length - 1,
      }));
    });
  }

  if (!packs.length) {
    return '<p class="txt muted">A Reforma permanece pendente porque existe receita sem fator definido pelo Motor LC 214.</p>';
  }

  return `${packs.join('\n')}
    <div class="c2-observacao">
      <span class="c2-observacao__badge">Observação</span>
      <span class="c2-observacao__texto">As colunas <b>Com</b> / <b>Sem</b> hipótese jurídica são da LC 214 sobre IBS/CBS, não da presunção do Lucro Presumido. A sobra de ISS/ICMS/IPI é a mesma nas duas colunas.</span>
    </div>`;
}

function avisoSimples(ctx) {
  if (!ehSimples(ctx)) return '';
  return '<div class="c5lp-aviso">Se a empresa estivesse no Lucro Presumido. Não é o que ela paga hoje. Hoje ela é Simples.</div>';
}

function render(ctx = {}) {
  return `<div class="rt3-bloco bloco-C5LP" data-bloco="C5LP">
  <div class="sec">
    <div class="rt3-cap c2-cap">Como está hoje no Lucro Presumido</div>
    <hr class="rt3-cap-rule c2-cap-rule">
    ${avisoSimples(ctx)}
    ${corpoHoje(ctx)}
  </div>
  <div class="sec c5lp-sec-reforma">
    <div class="rt3-cap c2-cap">Como fica na Reforma</div>
    <hr class="rt3-cap-rule c2-cap-rule">
    ${corpoReforma(ctx)}
  </div>
</div>`;
}

function css() {
  return `.bloco-C5LP .c2-cap{margin:10px 0 8px;font-size:18px;line-height:1.2;text-align:center;font-weight:700;color:var(--title-safe,var(--ink,#1f2733));letter-spacing:.02em}
.bloco-C5LP .c2-cap-rule{border:0;height:0;border-top:1.5px solid var(--brand,var(--surface,var(--navy,#15223f)));margin:0 auto 14px;width:min(220px,55%)}
.bloco-C5LP .c5lp-sec-reforma{margin-top:22px}
.bloco-C5LP .c2-pack{margin-top:22px;padding:10px 11px 12px;border:1px solid #d8e0ea;border-left:3px solid var(--brand,#2f7db7);border-radius:7px;background:rgba(255,255,255,.42);text-align:left}
.bloco-C5LP .c2-pack:first-of-type{margin-top:8px}
.bloco-C5LP .c2-pack__head{margin:0 0 12px;padding:8px 10px;border:1px solid #dde3ea;border-radius:6px;background:#f7f9fb;text-align:center;break-after:avoid;page-break-after:avoid}
.bloco-C5LP .c2-pack__t{margin:0;font-size:11px;line-height:1.35;text-align:center;color:var(--title-safe,var(--ink,#1f2733));letter-spacing:.02em}
.bloco-C5LP .c2-pack__titulo-principal{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:4px 6px;font-weight:800}
.bloco-C5LP .c2-pack__meta{display:block;margin-top:3px;font-size:8.5px;font-weight:650;line-height:1.3;color:var(--muted,#5a6473);text-transform:none;letter-spacing:0}
.bloco-C5LP .c2-pack--tem-proximo{margin-bottom:18px}
.bloco-C5LP .c5lp-card{margin:0 0 10px;padding:8px 10px 10px;border:1px solid #dde3ea;border-radius:6px;background:#f7f9fb}
.bloco-C5LP .c5lp-card--reforma{background:#f4fbf7;border-color:#cfe6d8}
.bloco-C5LP .c5lp-card__topo{text-align:center;padding-bottom:7px}
.bloco-C5LP .c5lp-lab{display:inline-block;margin-bottom:5px;padding:1px 5px;border:1px solid #94a3b8;border-radius:3px;color:#3a4658;font-size:6.8px;font-weight:800;letter-spacing:.2px;text-transform:uppercase}
.bloco-C5LP .c5lp-lab--reforma{border-color:#8fcdb0;color:#1b6b3a;background:#d8f0e2}
.bloco-C5LP .c5lp-card .c2-fiscal__motivo,.bloco-C5LP .c5lp-card .c2-fiscal__condicao{margin-top:7px;padding-top:7px;border-top:1px solid #e1e6ec}
.bloco-C5LP .c5lp-band td{padding:5px 7px;background:#eef3f8;color:#3a4658;font-size:7.2px;font-weight:800;letter-spacing:.35px;text-transform:uppercase;border-top:1px solid #d5deea;border-bottom:1px solid #d5deea}
.bloco-C5LP .c5lp-band__tit{line-height:1.25}
.bloco-C5LP .c5lp-band__detalhe{margin-top:2px;font-size:6.6px;font-weight:650;letter-spacing:0;text-transform:none;color:#5a6473;line-height:1.35}
.bloco-C5LP .c5lp-leg{margin-top:6px;font-size:7px;line-height:1.35;color:var(--muted,#5a6473)}
.bloco-C5LP .c2-fiscal{margin:7px 0 10px;padding:8px 9px;border:1px solid #d8e0ea;border-radius:6px;background:#fff;break-inside:auto;page-break-inside:auto}
.bloco-C5LP .c2-fiscal__cabecalho{margin:0 0 7px;padding:0 0 7px;border-bottom:1px solid #e1e6ec;break-after:avoid;page-break-after:avoid}
.bloco-C5LP .c2-fiscal__tabela-wrap{overflow:visible}
.bloco-C5LP .c2-fiscal__titulo{margin:0 0 5px;font-size:8.5px;font-weight:800;letter-spacing:.2px;text-transform:uppercase;color:var(--ink,#1f2733)}
.bloco-C5LP .c2-fiscal__motivo,.bloco-C5LP .c2-fiscal__condicao{display:flex;align-items:flex-start;gap:5px;font-size:7px;line-height:1.35;color:var(--muted,#5a6473)}
.bloco-C5LP .c2-fiscal__motivo b,.bloco-C5LP .c2-fiscal__condicao b{flex:0 0 auto;color:var(--ink,#1f2733);font-size:6.8px;text-transform:uppercase;letter-spacing:.15px}
.bloco-C5LP .c2-fiscal__condicao{margin-top:3px;padding-top:3px;border-top:1px solid #eef1f4}
.bloco-C5LP .c2-fiscal__tabela{width:100%;border-collapse:collapse;table-layout:fixed;border:1px solid #cfd8e4}
.bloco-C5LP .c2-fiscal__tabela th{padding:4px 5px;border-right:1px solid rgba(255,255,255,.28);background:var(--brand,#2f7db7);color:#fff;font-size:6.8px;line-height:1.2;text-align:left}
.bloco-C5LP .c2-fiscal__tabela--sem-descricao th:nth-child(1){width:18%}.bloco-C5LP .c2-fiscal__tabela--sem-descricao th:nth-child(2){width:15%}.bloco-C5LP .c2-fiscal__tabela--sem-descricao th:nth-child(3){width:12%}.bloco-C5LP .c2-fiscal__tabela--sem-descricao th:nth-child(4){width:55%}
.bloco-C5LP .c2-fiscal__tabela--notas th:nth-child(1){width:28%}.bloco-C5LP .c2-fiscal__tabela--notas th:nth-child(2){width:72%}
.bloco-C5LP .c2-fiscal__tabela td{padding:4px 5px;border-right:1px solid #d8e0ea;border-bottom:1px solid #d8e0ea;font-size:7px;line-height:1.25;vertical-align:top;color:var(--ink,#1f2733);overflow-wrap:anywhere}
.bloco-C5LP .c2-fiscal__tabela tr:last-child td{border-bottom:0}.bloco-C5LP .c2-fiscal__tabela th:last-child,.bloco-C5LP .c2-fiscal__tabela td:last-child{border-right:0}
.bloco-C5LP .c2-fiscal__codigo{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:800;white-space:nowrap}
.bloco-C5LP .c2-fiscal__valor,.bloco-C5LP .c2-fiscal__pct{text-align:right;font-weight:750;white-space:nowrap;font-variant-numeric:tabular-nums}
.bloco-C5LP .c2-fiscal__notas{color:var(--muted,#5a6473)}
.bloco-C5LP .c2-observacao{display:flex;align-items:flex-start;gap:6px;margin:8px 0 0;padding:6px 8px;border:1px solid #dde3ea;border-radius:5px;background:#f8fafc;color:var(--muted,#5a6473);font-size:8px;line-height:1.35;text-align:left}
.bloco-C5LP .c2-observacao__badge{flex:0 0 auto;display:inline-block;padding:1px 5px;border:1px solid var(--brand,var(--surface,var(--navy,#15223f)));border-radius:3px;color:var(--brand,var(--surface,var(--navy,#15223f)));font-size:6.8px;font-weight:800;letter-spacing:.2px;line-height:1.25;text-transform:uppercase;white-space:nowrap}
.bloco-C5LP .c2-observacao__texto{min-width:0}
.bloco-C5LP .satable--sim{border-collapse:collapse;width:100%;border:1.5px solid #94a3b8}
.bloco-C5LP .satable--sim th,.bloco-C5LP .satable--sim td{padding:7px 7px;font-size:9px;vertical-align:middle;border-right:1.5px solid #94a3b8;border-bottom:1.5px solid #94a3b8}
.bloco-C5LP .satable--sim th:last-child,.bloco-C5LP .satable--sim td:last-child{border-right:none}
.bloco-C5LP .satable--sim thead th{border-bottom:1.5px solid #0f1a30;border-right:1px solid rgba(255,255,255,.28);letter-spacing:.2px}
.bloco-C5LP .satable--sim thead th:last-child{border-right:none}
.bloco-C5LP .satable--sim tbody tr:nth-child(even) td{background:#eef2f7}
.bloco-C5LP .satable--sim tbody tr.cur td{background:#fff6df}
.bloco-C5LP .satable--sim .col-ano{width:72px;max-width:78px;padding-left:7px;padding-right:5px;white-space:nowrap;background:#e2e8f0;border-right:1.5px solid #64748b}
.bloco-C5LP .satable--sim .col-ano .fase{display:block;color:#64748b;font-size:7px;font-weight:600;line-height:1.2;margin-top:1px}
.bloco-C5LP .satable--sim .cell-aliq-val{text-align:left;white-space:nowrap;line-height:1.25}
.bloco-C5LP .satable--sim .cell-aliq-val .aliq{color:#64748b;font-size:7.2px;font-weight:600;margin-right:5px;letter-spacing:-0.01em}
.bloco-C5LP .satable--sim .cell-aliq-val .aliq .aliq-tot{color:#475569}
.bloco-C5LP .satable--sim .cell-aliq-val .aliq .aliq-sobra{color:#1e293b;font-weight:700}
.bloco-C5LP .satable--sim .cell-aliq-val .aliq .aliq-sobra-det{color:#475569;font-weight:600}
.bloco-C5LP .satable--sim .cell-aliq-val .val{color:var(--title-safe,var(--ink));font-weight:800;font-size:9.4px;white-space:nowrap}
.bloco-C5LP .satable--sim-cond th,.bloco-C5LP .satable--sim-cond td{padding:6px 5px;font-size:8px}
.bloco-C5LP .satable--sim-cond .col-ano{width:52px;max-width:56px}
.bloco-C5LP .satable--sim-cond .cell-aliq-val{white-space:normal;line-height:1.28}
.bloco-C5LP .satable--sim-cond .cell-aliq-val .aliq{display:block;margin:0 0 2px;font-size:6.7px;white-space:normal}
.bloco-C5LP .satable--sim-cond .cell-aliq-val .val{display:block;font-size:8.7px}
.bloco-C5LP .satable--sim .cell-aliq-val .sim-sep{margin:0 4px;opacity:.55;font-weight:700}
.bloco-C5LP .satable--sim .cell-aliq-val .sim-com-cred,.bloco-C5LP .satable--sim .cell-aliq-val .sim-sem-cred{display:inline-flex;align-items:baseline;gap:3px;white-space:nowrap;font-weight:800;font-size:9.4px}
.bloco-C5LP .satable--sim .cell-aliq-val .sim-cred-rotulo{font-size:7px;font-weight:800;text-transform:uppercase;letter-spacing:.18px}
.bloco-C5LP .satable--sim .cell-aliq-val .sim-cred--menor,.bloco-C5LP .leg .sim-cred--menor{color:#15803d!important}
.bloco-C5LP .satable--sim .cell-aliq-val .sim-cred--maior,.bloco-C5LP .leg .sim-cred--maior{color:#b42318!important}
.bloco-C5LP .satable--sim .cell-aliq-val .sim-cred--igual{color:var(--title-safe,var(--ink,#1f2733))}
.bloco-C5LP .satable--sim-cond-credit th,.bloco-C5LP .satable--sim-cond-credit td{padding:6px 5px;font-size:7.7px}
.bloco-C5LP .satable--sim-cond-credit .col-ano{width:48px;max-width:52px}
.bloco-C5LP .satable--sim-cond-credit .cell-aliq-val{white-space:normal;line-height:1.2}
.bloco-C5LP .satable--sim-cond-credit .cell-aliq-val .aliq{display:block;margin:0 0 3px;font-size:6.2px;white-space:normal}
.bloco-C5LP .satable--sim-cond-credit .cell-aliq-val .val{display:block;white-space:normal}
.bloco-C5LP .satable--sim-cond-credit .cell-aliq-val .sim-com-cred,.bloco-C5LP .satable--sim-cond-credit .cell-aliq-val .sim-sem-cred{display:block;font-size:8px;line-height:1.25}
.bloco-C5LP .satable--sim-cond-credit .cell-aliq-val .sim-sep{display:none}
.bloco-C5LP .satable--sim-cond-credit .cell-aliq-val .sim-cred-rotulo{display:inline-block;min-width:48px;font-size:5.9px}
.bloco-C5LP .c5lp-aviso{margin:0 0 10px;padding:6px 8px;border:1px dashed #c5b06a;border-radius:5px;background:#fffbeb;color:#5a4a18;font-size:8px;line-height:1.35}`;
}

module.exports = {
  META, render, css,
  artigoDaHipotese, fatiasLiquidas, tituloFamiliaArtigo, motivoPublico,
};
