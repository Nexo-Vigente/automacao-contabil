'use strict';

/**
 * Simulação da 3.001 — Simples normal × híbrido, ano a ano.
 *
 * O QUE ESTE ARQUIVO É, E O QUE ELE NÃO É
 *
 * Ele monta os **caminhos** que o C2 desenha, a partir das fontes da V3. A aritmética da
 * transição — repartição do DAS, alíquota de referência, cronograma CBS/IBS, sobra que
 * fica no DAS — continua em `reforma-simulacao.service`, que é infraestrutura
 * compartilhada: não classifica nada (zero menção a CNAE, NCM, NBS ou catálogo) e lê os
 * mesmos dois arquivos de parâmetro que a V3 já lê direto (`parametros_motor.json` e a
 * tabela do Simples). Duplicar 640 linhas de aritmética criaria duas verdades sobre o
 * mesmo cronograma legal; a regra de isolamento veda `documento-v2/`, os `*-leve-v2` e os
 * catálogos tributários legados, e nenhum deles é este serviço.
 *
 * O QUE MUDA EM RELAÇÃO À 2.001
 *
 * A 2.001 lia fator colado à linha e podia reclassificar pelo card cadastral. Na V3,
 * cada `segmentosMotor[]` é projeção direta de uma parcela resolvida item a item.
 * Este módulo recebe valor, fator, estado, artigo e cenários já decididos pelo Motor V3.
 *
 * DECISÃO (23/08/2026): **como está na 2.001** — o fator sai mesmo quando o
 * enquadramento está em dúvida, com o selo de dúvida acompanhando. É a doutrina
 * ("informar é o objetivo, validar é do contador"), a mesma que o C0E já
 * segue. Essa política pertence ao Motor V3 e chega no segmento com `cravado: false`;
 * a simulação não promove o cenário nem procura outro fator no cadastro.
 *
 * Centavos: a camada fiscal soma em centavos inteiros; o serviço de simulação trabalha em
 * reais. A conversão acontece uma vez, na fronteira, e está isolada em `reais()`.
 */

const reformaSim = require('../reforma-simulacao.service');

const MERCADORIA = new Set(['I', 'II']);
const SERVICO = new Set(['III', 'IV', 'V']);

/** Centavos inteiros → reais. Fronteira única entre a camada fiscal e a aritmética. */
function reais(centavos) {
  return Math.round(Number(centavos) || 0) / 100;
}

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

/** Rateio de centavos pelo maior resto: cada parte é inteira e a soma fecha no total. */
function repartirCentavos(total, pesos) {
  const alvo = Number(total);
  if (!Number.isSafeInteger(alvo) || alvo < 0) throw new Error('DOCUMENTO_V3_C2_TOTAL_INVALIDO');
  const lista = pesos.map((peso, indice) => ({ indice, peso: Math.max(0, Number(peso) || 0) }));
  const somaPesos = lista.reduce((s, item) => s + item.peso, 0);
  if (!(somaPesos > 0)) throw new Error('DOCUMENTO_V3_C2_PESOS_AUSENTES');
  const partes = lista.map((item) => {
    const exato = (alvo * item.peso) / somaPesos;
    const base = Math.floor(exato);
    return { ...item, base, resto: exato - base };
  });
  let falta = alvo - partes.reduce((s, item) => s + item.base, 0);
  partes.sort((a, b) => b.resto - a.resto || a.indice - b.indice);
  for (let i = 0; i < falta; i += 1) partes[i].base += 1;
  return partes.sort((a, b) => a.indice - b.indice).map((item) => item.base);
}

function normAnexo(a) {
  return reformaSim.normalizarAnexo(a) || String(a || '').toUpperCase();
}

function familiaAnexo(anexo) {
  const A = normAnexo(anexo);
  if (MERCADORIA.has(A)) return 'mercadoria';
  if (SERVICO.has(A)) return 'serviço';
  return 'outro';
}

/** O rótulo que aparece ao lado de cada fatia — o mesmo texto da 2.001. */
function rotuloFator(fatorAliquota, perfilNome) {
  const f = Number(fatorAliquota);
  if (!Number.isFinite(f) || f >= 1) {
    return perfilNome ? `sem redutor · ${perfilNome}` : 'sem redutor (alíquota cheia)';
  }
  if (f <= 0) return 'alíquota zero';
  const pct = Math.round((1 - f) * 100);
  return perfilNome ? `redutor −${pct}% · ${perfilNome}` : `redutor −${pct}%`;
}

/* ── o elo emissão → fator ─────────────────────────────────────────────── */

/**
 * Grupos de receita por fator, dentro de uma família.
 *
 * Cada linha da emissão traz segmentos produzidos pelas parcelas do Motor V3. Linha
 * sem segmento nunca busca fator em CNAE/card; permanece na fatia conservadora sem
 * vínculo, com ressalva explícita.
 */
function gruposPorFator({ emissao, familia }) {
  const tipoAlvo = familia === 'mercadoria' ? 'mercadoria' : 'servico';
  const porFator = new Map();
  let semReferenciaCentavos = 0;
  let totalCentavos = 0;
  const descricoesSemReferencia = new Map();

  function somarDescricoes(grupo, descricoes, peso) {
    if (!grupo.descricoes) grupo.descricoes = new Map();
    for (const valor of descricoes || []) {
      const descricao = String(valor || '').replace(/\s+/g, ' ').trim();
      if (!descricao) continue;
      grupo.descricoes.set(descricao, (grupo.descricoes.get(descricao) || 0) + Math.abs(peso));
    }
  }

  function somarCodigoFiscal(grupo, linha, valor, descricoes) {
    const codigo = String(linha?.codigo || '').trim();
    if (!codigo) return;
    if (!grupo.codigosFiscais) grupo.codigosFiscais = new Map();
    const fonte = String(linha?.fonte || 'Código fiscal');
    const chave = `${fonte}:${codigo}`;
    const atual = grupo.codigosFiscais.get(chave) || {
      codigo,
      fonte,
      descricaoOficial: linha?.descricaoCodigoOficial || null,
      receitaCentavos: 0,
      descricoes: new Map(),
    };
    atual.receitaCentavos += Number(valor) || 0;
    for (const texto of descricoes || []) {
      const descricao = String(texto || '').replace(/\s+/g, ' ').trim();
      if (descricao) atual.descricoes.set(descricao,
        (atual.descricoes.get(descricao) || 0) + Math.abs(Number(valor) || 0));
    }
    grupo.codigosFiscais.set(chave, atual);
  }

  const linhas = emissao?.linhas?.length ? emissao.linhas : (emissao?.porTipo || []);
  for (const linha of linhas) {
    if (linha.tipo !== tipoAlvo) continue;
    const centavos = Number(linha.valorCentavos) || 0;
    if (centavos === 0) continue;
    totalCentavos += centavos;

    /* A segregacao juridica nasce no item fiscal. Quando a ponte trouxe os
       segmentos resolvidos, eles prevalecem sobre qualquer aproximacao por CNAE. */
    const segmentos = (linha.segmentosMotor || []).filter((segmento) =>
      Number(segmento.valorCentavos) !== 0);
    if (segmentos.length) {
      let segmentado = 0;
      for (const segmento of segmentos) {
        const valorSegmento = Number(segmento.valorCentavos);
        segmentado += valorSegmento;
        if (segmento.fator == null) {
          semReferenciaCentavos += valorSegmento;
          for (const valor of segmento.descricoes?.length ? segmento.descricoes : linha.descricoes || []) {
            const descricao = String(valor || '').replace(/\s+/g, ' ').trim();
            if (descricao) descricoesSemReferencia.set(descricao,
              (descricoesSemReferencia.get(descricao) || 0) + Math.abs(valorSegmento));
          }
          continue;
        }
        const fator = Number(segmento.fator);
        const origens = [...(segmento.origens || [])].map(String).sort();
        const chave = `${fator}|${segmento.artigo || 'sem_artigo'}|${segmento.camada || 'sem_camada'}|${segmento.efeito?.tipo || 'sem_efeito'}|${origens.join(',') || 'sem_origem'}|motor`;
        const grupo = porFator.get(chave) || {
          fatorAliquota: fator, perfilNome: segmento.rotulo || `Tratamento fiscal ${segmento.artigo || ''}`.trim(),
          perfilId: segmento.artigo || null, status: segmento.estado,
          artigo: segmento.artigo || null, camada: segmento.camada || null,
          artigoEnquadramento: segmento.artigoEnquadramento || null,
          artigoEfeito: segmento.artigoEfeito || null,
          efeito: segmento.efeito || null,
          temRedutor: fator < 1, receitaCentavos: 0, cnaes: new Set(),
          competencias: new Set(),
          origens: new Set(),
          descricoes: new Map(),
          codigosFiscais: new Map(),
          condicoesJuridicas: segmento.condicoesJuridicas || [],
          cenarioCondicional: !!segmento.cenarioCondicional,
          fatorComCondicao: segmento.fatorComCondicao,
          fatorSemCondicao: segmento.fatorSemCondicao,
          modoCondicao: segmento.modoCondicao || null,
        };
        grupo.receitaCentavos += Number(segmento.valorCentavos);
        somarDescricoes(grupo, segmento.descricoes?.length ? segmento.descricoes : linha.descricoes,
          Number(segmento.valorCentavos));
        somarCodigoFiscal(grupo, linha, Number(segmento.valorCentavos),
          segmento.descricoes?.length ? segmento.descricoes : linha.descricoes);
        for (const competencia of segmento.competencias || []) grupo.competencias.add(String(competencia));
        for (const origem of origens) grupo.origens.add(origem);
        if (segmento.estado === 'duvida' || segmento.estado === 'condicionado') grupo.status = segmento.estado;
        porFator.set(chave, grupo);
      }
      const residual = centavos - segmentado;
      if (residual !== 0) {
        const chave = '1|sem_resolucao_item';
        const grupo = porFator.get(chave) || {
          fatorAliquota: 1, perfilNome: 'Sem tratamento específico identificado',
          perfilId: null, status: 'residual', temRedutor: false,
          receitaCentavos: 0, cnaes: new Set(),
          descricoes: new Map(),
          codigosFiscais: new Map(),
        };
        grupo.receitaCentavos += residual;
        somarDescricoes(grupo, linha.descricoes, residual);
        somarCodigoFiscal(grupo, linha, residual, linha.descricoes);
        porFator.set(chave, grupo);
      }
      continue;
    }

    semReferenciaCentavos += centavos;
    for (const valor of linha.descricoes || []) {
      const descricao = String(valor || '').replace(/\s+/g, ' ').trim();
      if (descricao) descricoesSemReferencia.set(descricao,
        (descricoesSemReferencia.get(descricao) || 0) + Math.abs(centavos));
    }
  }

  if (semReferenciaCentavos > 0) {
    porFator.set('1|sem_referencia', {
      fatorAliquota: 1,
      perfilNome: 'Sem vínculo auditado',
      perfilId: null,
      status: 'duvida',
      temRedutor: false,
      receitaCentavos: semReferenciaCentavos,
      cnaes: new Set(),
      descricoes: descricoesSemReferencia,
    });
  }

  const distribuidoCentavos = [...porFator.values()].reduce((s, g) => s + g.receitaCentavos, 0);
  const grupos = [...porFator.values()]
    .map((g) => Object.freeze({
      fatorAliquota: g.fatorAliquota,
      perfilNome: g.perfilNome,
      perfilId: g.perfilId,
      artigo: g.artigo || null,
      artigoEnquadramento: g.artigoEnquadramento || null,
      artigoEfeito: g.artigoEfeito || null,
      efeito: g.efeito || null,
      camada: g.camada || null,
      competencias: Object.freeze([...(g.competencias || [])].sort()),
      origens: Object.freeze([...(g.origens || [])].sort()),
      condicoesJuridicas: Object.freeze([...(g.condicoesJuridicas || [])]),
      cenarioCondicional: !!g.cenarioCondicional,
      fatorComCondicao: g.fatorComCondicao ?? null,
      fatorSemCondicao: g.fatorSemCondicao ?? null,
      modoCondicao: g.modoCondicao || null,
      status: g.status,
      temRedutor: g.temRedutor,
      receita: reais(g.receitaCentavos),
      receitaCentavos: g.receitaCentavos,
      /* Toda a receita está distribuída: vinculada no fator auditado ou conservadora
         na alíquota cheia. As fatias precisam fechar em 100%. */
      pctEmissao: distribuidoCentavos > 0
        ? round2((g.receitaCentavos / distribuidoCentavos) * 100) : null,
      cnaes: Object.freeze([...g.cnaes]),
      codigosFiscais: Object.freeze([...(g.codigosFiscais || new Map()).values()]
        .sort((a, b) => b.receitaCentavos - a.receitaCentavos || a.codigo.localeCompare(b.codigo))
        .map((item) => Object.freeze({
          codigo: item.codigo,
          fonte: item.fonte,
          descricaoOficial: item.descricaoOficial || null,
          receita: reais(item.receitaCentavos),
          receitaCentavos: item.receitaCentavos,
          pctFatia: g.receitaCentavos > 0
            ? round2((item.receitaCentavos / g.receitaCentavos) * 100) : null,
          descricoes: Object.freeze([...item.descricoes.entries()]
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
            .slice(0, 5).map(([descricao]) => descricao)),
        }))),
      itensPrincipais: Object.freeze([...(g.descricoes || new Map()).entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 5).map(([descricao]) => descricao)),
      rotulo: rotuloFator(g.fatorAliquota, g.perfilNome),
    }))
    .sort((a, b) => b.receitaCentavos - a.receitaCentavos);

  return Object.freeze({
    grupos: Object.freeze(grupos),
    semReferenciaCentavos,
    totalCentavos,
    classificadoCentavos: distribuidoCentavos,
  });
}

/** O fator que representa uma família quando ela entra como uma fatia só. */
function fatorDaFamilia(resumoGrupos) {
  const grupos = resumoGrupos.grupos;
  if (!grupos.length) {
    return { fatorAliquota: 1, perfilNome: null, status: 'sem_redutor', temRedutor: false };
  }
  /* Mais de um fator e a família entra por uma fatia só: vence o de maior receita, e o
     bloco marca que houve mix — não se inventa uma média de fatores. */
  const top = grupos[0];
  return {
    fatorAliquota: top.fatorAliquota,
    perfilNome: top.perfilNome,
    artigo: top.artigo || null,
    camada: top.camada || null,
    competencias: top.competencias || [],
    origens: top.origens || [],
    condicoesJuridicas: top.condicoesJuridicas || [],
    cenarioCondicional: !!top.cenarioCondicional,
    fatorComCondicao: top.fatorComCondicao ?? null,
    fatorSemCondicao: top.fatorSemCondicao ?? null,
    modoCondicao: top.modoCondicao || null,
    itensPrincipais: top.itensPrincipais || [],
    codigosFiscais: top.codigosFiscais || [],
    status: top.status,
    temRedutor: top.temRedutor,
  };
}

/* ── os fatos do mês ───────────────────────────────────────────────────── */

/**
 * O que a empresa "é" nesta competência, na leitura da V3.
 * Espelha `simulacao-fatos-v2.extrairFatos`, lendo as fontes novas.
 */
function extrairFatos({ situacaoAtual, composicaoDas, emissao, enquadramentoLegal } = {}) {
  const items = (composicaoDas?.items || []).filter((it) => (Number(it.dasCentavos) || 0) > 0);
  const guias = (Array.isArray(composicaoDas?.guias) ? composicaoDas.guias : [])
    .filter((guia) => Array.isArray(guia?.parcelas) && guia.parcelas.length);

  const itemsMerc = items.filter((it) => MERCADORIA.has(normAnexo(it.anexo)));
  const itemsServ = items.filter((it) => SERVICO.has(normAnexo(it.anexo)));
  const anexosServico = [...new Set(itemsServ.map((it) => normAnexo(it.anexo)))];

  const servico = gruposPorFator({ emissao, familia: 'serviço' });
  const mercadoria = gruposPorFator({ emissao, familia: 'mercadoria' });

  const temMercadoria = itemsMerc.length > 0;
  const temServico = itemsServ.length > 0;

  return Object.freeze({
    items: Object.freeze(items),
    itemsMerc: Object.freeze(itemsMerc),
    itemsServ: Object.freeze(itemsServ),
    guias: Object.freeze(guias),
    temMercadoria,
    temServico,
    /* Guia mista: comércio e serviço na mesma competência, ou a composição já tendo
       montado mais de um total de guia. */
    temGuiaMista: (temMercadoria && temServico) || guias.length > 1,
    anexosServico: Object.freeze(anexosServico),
    multiAnexoServico: anexosServico.length >= 2
      || itemsServ.some((it) => it.cenario)
      || !!situacaoAtual?.multiCenario,
    /* Só há multi-cenário de guia quando B2 entregou guias completas. O sinal
       genérico de `situacaoAtual` também cobre III × V e deve continuar no Caso 4. */
    multiCenarioGuia: guias.length > 1,
    servico,
    mercadoria,
    mixFatorServico: servico.grupos.length >= 2,
    mixFatorComercio: mercadoria.grupos.length >= 2,
    nFatoresEmissao: new Set([
      ...servico.grupos.map((g) => String(g.fatorAliquota)),
      ...mercadoria.grupos.map((g) => String(g.fatorAliquota)),
    ]).size,
    competencia: situacaoAtual?.competencia || null,
    rbt12: reais(situacaoAtual?.faturamento12mCentavos),
    faturamentoMes: reais(situacaoAtual?.faturamentoMesCentavos),
    aliquotaEfetiva: situacaoAtual?.aliquotaEfetiva ?? null,
    dasMes: reais(situacaoAtual?.dasMesCentavos),
    semReferenciaCentavos: servico.semReferenciaCentavos + mercadoria.semReferenciaCentavos,
  });
}

/** Perfil derivado dos fatos — rótulo interno, não manda na tela. */
function perfilDeFatos(fatos) {
  if (!fatos.items.length) return 'vazio';
  if (fatos.temGuiaMista || fatos.multiCenarioGuia) {
    return fatos.mixFatorServico || fatos.mixFatorComercio ? 'guia_mix' : 'guia';
  }
  if (fatos.mixFatorServico || fatos.mixFatorComercio) return 'mix_fator';
  if (fatos.multiAnexoServico) return 'cenarios_anexo';
  return 'unico';
}

/** Caso 1–4 — rótulo para checklist e log, derivado do perfil. */
function casoDePerfil(perfil) {
  if (perfil === 'guia' || perfil === 'guia_mix') return 2;
  if (perfil === 'mix_fator') return 3;
  if (perfil === 'cenarios_anexo') return 4;
  if (perfil === 'unico') return 1;
  return null;
}


/* ── a montagem dos caminhos ───────────────────────────────────────────── */

/** Alíquota efetiva de uma fatia — DAS sobre a receita dela. */
function aliqEfetiva(dasMes, receitaMes) {
  const r = Number(receitaMes) || 0;
  const d = Number(dasMes) || 0;
  return r > 0 ? round2((d / r) * 100) : 0;
}

function reparticaoDaComposicao(item) {
  const valores = item?.valores || {};
  const total = Number(item?.dasCentavos) || 0;
  if (!(total > 0)) return null;
  const totalValores = ['irpj', 'csll', 'cofins', 'pis', 'cpp', 'icms', 'iss', 'ipi']
    .reduce((soma, chave) => soma + (Number(valores[chave]) || 0), 0);
  if (totalValores !== total) return null;
  const pct = (centavos) => (Number(centavos) || 0) / total * 100;
  return Object.freeze({
    pis_cofins: pct((Number(valores.pis) || 0) + (Number(valores.cofins) || 0)),
    icms: pct(valores.icms),
    iss: pct(valores.iss),
    ipi: pct(valores.ipi),
    fica: pct((Number(valores.irpj) || 0) + (Number(valores.csll) || 0)
      + (Number(valores.cpp) || 0)),
  });
}

/**
 * Um átomo: uma fatia de DAS simulada ano a ano.
 *
 * `percInsumosCreditaveis`, `percCredita` e `percB2B` vão zerados de propósito, como na
 * 2.001: o C4 aplica uma fonte única de crédito, vinda das notas tomadas. Manter
 * heurística setorial aqui somaria o benefício duas vezes.
 */
function simularAtomo({ anexo, receitaMes, dasMes, fator, rbt12, competencia, cenario,
  pctEmissao, porRedutor, reparticaoDas }) {
  const an = normAnexo(anexo);
  const aliq = aliqEfetiva(dasMes, receitaMes);
  const sim = reformaSim.simular({
    anexo: an,
    receitaBruta12m: rbt12,
    aliquotaEfetivaDAS: aliq,
    dasMesReferencia: dasMes,
    receitaMesReferencia: receitaMes,
    fatorAliquota: fator.fatorAliquota,
    creditoAdquirente: true,
    hibridoCompetitivo: true,
    percInsumosCreditaveis: 0,
    percCredita: 0,
    percB2B: 0,
    reparticaoDas,
  });

  return {
    tipo: porRedutor ? 'fatia_redutor' : (cenario ? 'cenario_anexo' : 'fatia'),
    anexo: an,
    anexosLabel: an,
    familia: familiaAnexo(an),
    cenario: !!cenario,
    guiaTotal: false,
    porRedutor: !!porRedutor,
    mixRedutores: false,
    receitaMes: round2(receitaMes),
    dasMes: round2(dasMes),
    aliquotaEfetiva: aliq,
    fatorAliquota: fator.fatorAliquota,
    temRedutor: !!fator.temRedutor || Number(fator.fatorAliquota) < 1,
    perfilNome: fator.perfilNome || null,
    perfilId: fator.perfilId || null,
    artigo: fator.artigo || null,
    camada: fator.camada || null,
    competencias: fator.competencias || [],
    origens: fator.origens || [],
    condicoesJuridicas: fator.condicoesJuridicas || [],
    cenarioCondicional: !!fator.cenarioCondicional,
    fatorComCondicao: fator.fatorComCondicao ?? null,
    fatorSemCondicao: fator.fatorSemCondicao ?? null,
    modoCondicao: fator.modoCondicao || null,
    itensPrincipais: fator.itensPrincipais || [],
    codigosFiscais: fator.codigosFiscais || [],
    /* O selo de dúvida viaja com a fatia: é ele que diz ao leitor que o número é
       cenário, não veredito (decisão registrada). */
    status: fator.status || null,
    duvida: fator.status === 'duvida',
    pctEmissao: pctEmissao != null ? pctEmissao : null,
    rotuloFator: rotuloFator(fator.fatorAliquota, fator.perfilNome),
    mesLabel: competencia || null,
    anos: sim?.anos || [],
    _peso: receitaMes > 0 ? receitaMes : (dasMes > 0 ? dasMes : 1),
  };
}

/** Um átomo vira uma linha do bloco aglutinado. */
function parteDeAtomo(a) {
  return Object.freeze({
    anexo: a.anexo,
    familia: a.familia,
    receitaMes: a.receitaMes,
    dasMes: a.dasMes,
    fatorAliquota: a.fatorAliquota,
    temRedutor: !!a.temRedutor,
    perfilNome: a.perfilNome || null,
    artigo: a.artigo || null,
    camada: a.camada || null,
    competencias: a.competencias || [],
    origens: a.origens || [],
    condicoesJuridicas: a.condicoesJuridicas || [],
    cenarioCondicional: !!a.cenarioCondicional,
    fatorComCondicao: a.fatorComCondicao ?? null,
    fatorSemCondicao: a.fatorSemCondicao ?? null,
    modoCondicao: a.modoCondicao || null,
    itensPrincipais: a.itensPrincipais || [],
    codigosFiscais: a.codigosFiscais || [],
    pctEmissao: a.pctEmissao,
    cenario: !!a.cenario,
    duvida: !!a.duvida,
    rotuloFator: a.rotuloFator,
  });
}

/**
 * Um item da composição vira um ou mais átomos.
 *
 * Quando a família tem mix de fator, o item se reparte pela % da emissão de cada fator —
 * é o Caso 3. Sem mix, é um átomo só, com o fator que representa a família.
 */
function expandirItem(item, fatos) {
  const anexo = normAnexo(item.anexo);
  const receita = reais(item.receitaCentavos);
  const das = reais(item.dasCentavos);
  const familia = familiaAnexo(anexo);
  const resumo = familia === 'mercadoria' ? fatos.mercadoria : fatos.servico;
  const mix = familia === 'mercadoria' ? fatos.mixFatorComercio : fatos.mixFatorServico;
  const reparticaoDas = reparticaoDaComposicao(item);

  if (mix && resumo.grupos.length >= 2) {
    const pesos = resumo.grupos.map((grupo) => grupo.receitaCentavos);
    const receitaPartes = repartirCentavos(item.receitaCentavos, pesos);
    const dasPartes = repartirCentavos(item.dasCentavos, pesos);
    return resumo.grupos.map((grupo, indice) => {
      return simularAtomo({
        anexo,
        receitaMes: reais(receitaPartes[indice]),
        dasMes: reais(dasPartes[indice]),
        fator: grupo,
        rbt12: fatos.rbt12,
        competencia: fatos.competencia,
        cenario: !!item.cenario,
        pctEmissao: grupo.pctEmissao,
        porRedutor: true,
        reparticaoDas,
      });
    });
  }

  return [simularAtomo({
    anexo,
    receitaMes: receita,
    dasMes: das,
    fator: fatorDaFamilia(resumo),
    rbt12: fatos.rbt12,
    competencia: fatos.competencia,
    cenario: !!item.cenario,
    pctEmissao: null,
    porRedutor: false,
    reparticaoDas,
  })];
}

/** Caso 1 — um caminho só. */
function montarUnico(fatos) {
  const atomos = expandirItem(fatos.items[0], fatos);
  const a = atomos[0];
  return {
    packsFatias: atomos,
    caminhos: [{
      id: a.anexo,
      tipo: 'unico',
      label: a.anexo,
      atomos,
      pack: { ...a, partes: atomos.map(parteDeAtomo) },
    }],
  };
}

/** Caso 3 — mix de fator dentro da mesma família: as fatias somam num total do mês. */
function montarMixFator(fatos) {
  const atomos = fatos.items.flatMap((item) => expandirItem(item, fatos));
  const anexos = [...new Set(atomos.map((a) => a.anexo))];
  const total = agregarAtomos(atomos, {
    id: anexos.join('+'),
    tipo: 'mix',
    anexosLabel: anexos.join(' + '),
    mixRedutores: true,
    guiaTotal: false,
    cenario: false,
  });
  return { packsFatias: atomos, caminhos: [total] };
}

/** Caso 2 — comércio e serviço na mesma guia: mercadoria + um caminho de serviço. */
function montarGuias(fatos) {
  /* A composição B2 já representa cada alternativa como uma guia completa.
     Nunca volte a juntar `items`: essa lista é apenas o índice das parcelas de
     todos os cenários e pode conter a mesma receita comercial em I e II. */
  const guias = fatos.guias.length
    ? fatos.guias
    : [{ anexosLabel: fatos.items.map((item) => normAnexo(item.anexo)).join('+'),
      parcelas: fatos.items }];
  const caminhos = guias.map((guia) => {
    const juntos = guia.parcelas.flatMap((item) => expandirItem(item, fatos));
    const anexos = [...new Set(juntos.map((a) => a.anexo))];
    const caminho = agregarAtomos(juntos, {
      id: anexos.join('+'),
      tipo: 'guia',
      anexosLabel: anexos.join(' + '),
      mixRedutores: fatos.mixFatorServico || fatos.mixFatorComercio,
      guiaTotal: true,
      /* I × II e III × IV × V são alternativas de guia. Elas podem repetir a
         base em caminhos distintos, mas jamais coexistir somadas no mesmo caminho. */
      cenario: guias.length > 1 || guia.parcelas.some((item) => item.cenario),
    });
    const esperado = Number(fatos.faturamentoMes) || 0;
    if (Math.round(caminho.pack.receitaMes * 100) !== Math.round(esperado * 100)) {
      throw new Error(`DOCUMENTO_V3_C2_CAMINHO_NAO_CONSERVA: ${caminho.id} `
        + `${caminho.pack.receitaMes} != ${esperado}`);
    }
    return caminho;
  });

  return { packsFatias: caminhos.flatMap((caminho) => caminho.atomos), caminhos };
}

/** Caso 4 — só serviço, mais de um anexo possível: um card por caminho, sem somar. */
function montarCenariosAnexo(fatos) {
  const packsFatias = [];
  const caminhos = fatos.items.map((item) => {
    const atomos = expandirItem(item, fatos);
    packsFatias.push(...atomos);
    const a = atomos[0];
    return {
      id: a.anexo,
      tipo: 'cenario',
      label: a.anexo,
      atomos,
      pack: { ...a, cenario: true, partes: atomos.map(parteDeAtomo) },
    };
  });
  return { packsFatias, caminhos };
}

/**
 * Soma átomos num caminho só.
 *
 * A alíquota do agregado é a **efetiva do mix** — DAS somado sobre receita somada —, não
 * a média dos fatores: somar percentuais de bases diferentes daria um número que não
 * existe. Os anos somam linha a linha, ano a ano.
 */
function agregarAtomos(atomos, meta) {
  const receitaMes = round2(atomos.reduce((s, a) => s + a.receitaMes, 0));
  const dasMes = round2(atomos.reduce((s, a) => s + a.dasMes, 0));
  const anos = somarAnos(
    atomos.map((a) => a.anos),
    atomos.map((a) => a._peso),
  );
  const fatores = [...new Set(atomos.map((a) => a.fatorAliquota))];

  return {
    id: meta.id,
    tipo: meta.tipo,
    label: meta.anexosLabel,
    atomos,
    pack: {
      tipo: meta.tipo,
      anexo: atomos[0]?.anexo || null,
      anexosLabel: meta.anexosLabel,
      familia: 'mista',
      cenario: !!meta.cenario,
      guiaTotal: !!meta.guiaTotal,
      porRedutor: false,
      mixRedutores: !!meta.mixRedutores && fatores.length > 1,
      receitaMes,
      dasMes,
      aliquotaEfetiva: aliqEfetiva(dasMes, receitaMes),
      fatorAliquota: fatores.length === 1 ? fatores[0] : null,
      temRedutor: atomos.some((a) => a.temRedutor),
      duvida: atomos.some((a) => a.duvida),
      perfilNome: null,
      pctEmissao: null,
      rotuloFator: fatores.length === 1
        ? atomos[0].rotuloFator
        : 'mix de fatores (aglutinado)',
      mesLabel: atomos[0]?.mesLabel || null,
      anos,
      partes: atomos.map(parteDeAtomo),
    },
  };
}

/** Soma as séries anuais linha a linha; ano ausente numa série não vira zero na outra. */
function somarAnos(series, pesos = []) {
  const anosTodos = [...new Set(series.flatMap((anos) => (anos || []).map((a) => a.ano)))]
    .sort((a, b) => a - b);
  const camposTaxa = [
    'cbsRatePct',
    'ibsRatePct',
    'ibsCbsRatePct',
    'dasSobraRatePct',
    'dasSobraRendaRatePct',
    'dasSobraIcmsIssRatePct',
    'dasSobraIpiRatePct',
  ];

  return anosTodos.map((ano) => {
    const linhas = series.map((anos, indice) => ({
      linha: (anos || []).find((a) => a.ano === ano),
      peso: Number(pesos[indice]) > 0 ? Number(pesos[indice]) : 1,
    })).filter((item) => item.linha);
    const primeira = linhas[0]?.linha || { ano };
    const todasDisponiveis = linhas.length > 0 && linhas.every((item) => item.linha.hibridoDisponivel);
    const agregado = {
      ...primeira,
      custoNormal: round2(linhas.reduce((s, item) => s + (Number(item.linha.custoNormal) || 0), 0)),
      hibridoDisponivel: todasDisponiveis,
      custoHibridoAbsorve: todasDisponiveis
        ? round2(linhas.reduce((s, item) => s + (Number(item.linha.custoHibridoAbsorve) || 0), 0))
        : null,
      custoHibridoRepassa: todasDisponiveis
        ? round2(linhas.reduce((s, item) => s + (Number(item.linha.custoHibridoRepassa) || 0), 0))
        : null,
    };

    /* Paridade com `simulacao-mesclar-v2`: no aglutinado, as alíquotas são a taxa
       efetiva do mix, ponderada pela receita de cada fatia. Apagar os campos quando
       os anexos divergiam removia justamente a sobra IRPJ/CSLL/CPP da apresentação. */
    for (const campo of camposTaxa) {
      const validas = linhas.filter((item) => item.linha[campo] != null);
      const somaPesos = validas.reduce((s, item) => s + item.peso, 0);
      agregado[campo] = somaPesos > 0
        ? round2(validas.reduce((s, item) => s + item.peso * Number(item.linha[campo]), 0) / somaPesos)
        : null;
    }
    agregado.dasSobraIcmsIssLabel = reformaSim.fundirLabelIcmsIss(
      linhas.map((item) => item.linha.dasSobraIcmsIssLabel).filter(Boolean),
    );
    agregado.aliqHibridoEfetivaMix = linhas.length > 1;
    return agregado;
  });
}

/**
 * A simulação da competência. Devolve o mesmo contrato que o bloco C2 consome na 2.001:
 * `{ caso, caminhos[], packsFatias[], multiCenario, temGuiaMista, gruposFator }`.
 */
function montarSimulacaoV3({ situacaoAtual, composicaoDas, emissao, enquadramentoLegal,
  _cenarioMotor = null, _cenarioCondicional = null } = {}) {
  if (!situacaoAtual?.calculavel) {
    return Object.freeze({
      caso: null,
      motivo: situacaoAtual?.motivo || 'sem_das',
      motor: 'v3',
    });
  }

  if (!_cenarioCondicional) {
    const temCondicional = (emissao?.linhas || []).some((linha) =>
      (linha.segmentosMotor || []).some((segmento) => segmento.cenarioCondicional));
    if (temCondicional) {
      const modos = [
        { id: 'com-condicao', rotulo: 'Com a hipótese jurídica', campo: 'fatorComCondicao' },
        { id: 'sem-condicao', rotulo: 'Sem a hipótese jurídica', campo: 'fatorSemCondicao' },
      ];
      const variantes = modos.map((modo) => {
        const linhas = (emissao.linhas || []).map((linha) => ({
          ...linha,
          segmentosMotor: (linha.segmentosMotor || []).map((segmento) => {
            if (!segmento.cenarioCondicional) return segmento;
            return { ...segmento, fator: Number(segmento[modo.campo]), cravado: false,
              estado: 'duvida', modoCondicao: modo.id };
          }),
        }));
        return montarSimulacaoV3({ situacaoAtual, composicaoDas,
          emissao: { ...emissao, linhas }, enquadramentoLegal,
          _cenarioMotor, _cenarioCondicional: modo });
      }).filter((resultado) => resultado?.caminhos?.length);
      if (variantes.length) {
        const caminhos = variantes.flatMap((resultado, indice) => resultado.caminhos.map((caminho) => ({
          ...caminho,
          id: `${caminho.id}|condicao-${modos[indice].id}`,
          label: `${caminho.label} · ${modos[indice].rotulo}`,
          pack: { ...caminho.pack, cenario: true, duvida: true,
            cenarioCondicional: modos[indice] },
        })));
        const primeiro = variantes[0];
        return Object.freeze({ ...primeiro, caso: 4, perfil: 'cenarios_condicionais',
          multiCenario: true, caminhos: Object.freeze(caminhos),
          packsTotais: Object.freeze(caminhos.map((caminho) => caminho.pack)),
          packsFatias: Object.freeze(caminhos.flatMap((caminho) => caminho.atomos || [])),
          cenariosCondicionais: Object.freeze(modos) });
      }
    }
  }

  if (!_cenarioMotor) {
    const alternativas = [...new Map((emissao?.linhas || []).flatMap((linha) =>
      (linha.cenariosMotor || []).map((cenario) => [
        `${cenario.fator}|${cenario.artigo || ''}|${cenario.camada || ''}`,
        { fator: Number(cenario.fator), artigo: cenario.artigo || null,
          camada: cenario.camada || null,
          rotulo: cenario.rotulo || null, estado: cenario.estado || 'duvida' },
      ])).map((par) => par)).values()];
    if (alternativas.length) {
      const variantes = alternativas.map((alternativa) => {
        const linhas = (emissao.linhas || []).map((linha) => {
          const escolhido = (linha.cenariosMotor || []).find((cenario) =>
            Number(cenario.fator) === alternativa.fator
            && String(cenario.artigo || '') === String(alternativa.artigo || '')
            && String(cenario.camada || '') === String(alternativa.camada || ''));
          if (!escolhido) return linha;
          const definitivos = (linha.segmentosMotor || []).filter((segmento) => segmento.fator != null);
          return { ...linha, segmentosMotor: [...definitivos, {
            fator: alternativa.fator, fatorNorma: alternativa.fator,
            estado: alternativa.estado, cravado: false, artigo: alternativa.artigo,
            camada: alternativa.camada,
            rotulo: alternativa.rotulo, valorCentavos: escolhido.valorCentavos,
            competencias: escolhido.competencias || [],
            origens: escolhido.origens || [],
            descricoes: escolhido.descricoes || linha.descricoes || [],
          }], cenariosMotor: [] };
        });
        return montarSimulacaoV3({ situacaoAtual, composicaoDas,
          emissao: { ...emissao, linhas }, enquadramentoLegal, _cenarioMotor: alternativa,
          _cenarioCondicional });
      }).filter((resultado) => resultado?.caminhos?.length);
      if (variantes.length) {
        const caminhos = variantes.flatMap((resultado, indice) => resultado.caminhos.map((caminho) => ({
          ...caminho,
          id: `${caminho.id}|tese-${indice + 1}`,
          label: `${caminho.label} · ${alternativas[indice].rotulo || `art. ${alternativas[indice].artigo || 'tese'}`}`,
          pack: { ...caminho.pack, cenario: true, duvida: true,
            teseJuridica: alternativas[indice] },
        })));
        const primeiro = variantes[0];
        return Object.freeze({ ...primeiro, caso: 4, perfil: 'cenarios_juridicos',
          multiCenario: true, caminhos: Object.freeze(caminhos),
          packsTotais: Object.freeze(caminhos.map((caminho) => caminho.pack)),
          packsFatias: Object.freeze(caminhos.flatMap((caminho) => caminho.atomos || [])),
          cenariosJuridicos: Object.freeze(alternativas) });
      }
    }
  }

  const fatos = extrairFatos({ situacaoAtual, composicaoDas, emissao, enquadramentoLegal });
  const perfil = perfilDeFatos(fatos);
  if (perfil === 'vazio') {
    return Object.freeze({ caso: null, motivo: 'sem_das', motor: 'v3', perfil });
  }

  const montado = perfil === 'guia' || perfil === 'guia_mix' ? montarGuias(fatos)
    : perfil === 'mix_fator' ? montarMixFator(fatos)
      : perfil === 'cenarios_anexo' ? montarCenariosAnexo(fatos)
        : montarUnico(fatos);

  /* Invariante de fronteira: qualquer caminho exibido é uma alternativa completa
     para o mesmo mês. Ele pode repetir a base em outro cenário, mas isoladamente
     nunca pode somar I+II, III+V ou perder parte da receita. */
  const esperadoCentavos = Math.round((Number(fatos.faturamentoMes) || 0) * 100);
  for (const caminho of montado.caminhos) {
    const recebidoCentavos = Math.round((Number(caminho?.pack?.receitaMes) || 0) * 100);
    if (recebidoCentavos !== esperadoCentavos) {
      throw new Error(`DOCUMENTO_V3_C2_CAMINHO_NAO_CONSERVA: ${caminho.id} `
        + `${caminho?.pack?.receitaMes} != ${fatos.faturamentoMes}`);
    }
  }

  if (!montado.packsFatias.length) {
    return Object.freeze({ caso: null, motivo: 'sem_das', motor: 'v3', perfil });
  }

  const gruposFator = [
    ...(fatos.mixFatorServico ? fatos.servico.grupos.map((g) => ({ ...g, familia: 'serviço' })) : []),
    ...(fatos.mixFatorComercio ? fatos.mercadoria.grupos.map((g) => ({ ...g, familia: 'mercadoria' })) : []),
  ];

  return Object.freeze({
    motor: 'v3',
    perfil,
    caso: casoDePerfil(perfil),
    fatos: Object.freeze({
      temMercadoria: fatos.temMercadoria,
      temServico: fatos.temServico,
      temGuiaMista: fatos.temGuiaMista,
      multiAnexoServico: fatos.multiAnexoServico,
      multiCenarioGuia: fatos.multiCenarioGuia,
      mixFatorServico: fatos.mixFatorServico,
      mixFatorComercio: fatos.mixFatorComercio,
      nFatoresEmissao: fatos.nFatoresEmissao,
      anexosServico: fatos.anexosServico,
    }),
    multiCenario: fatos.multiCenarioGuia || fatos.multiAnexoServico,
    temGuiaMista: fatos.temGuiaMista,
    packsFatias: Object.freeze(montado.packsFatias),
    packsTotais: Object.freeze(montado.caminhos.map((c) => c.pack)),
    caminhos: Object.freeze(montado.caminhos),
    gruposFator: gruposFator.length ? Object.freeze(gruposFator) : undefined,
    fatorUnico: perfil === 'cenarios_anexo' || perfil === 'unico'
      ? Object.freeze({
        fatorAliquota: montado.caminhos[0]?.pack?.fatorAliquota ?? null,
        perfilNome: montado.caminhos[0]?.pack?.perfilNome || null,
        status: montado.caminhos[0]?.pack?.status || null,
      }) : null,
    /* Receita sem vínculo continua no estudo pela alíquota cheia (cenário conservador),
       mas permanece quantificada para a ressalva editorial. */
    receitaSemReferencia: reais(fatos.semReferenciaCentavos),
  });
}

module.exports = {
  montarSimulacaoV3,
  extrairFatos,
  perfilDeFatos,
  casoDePerfil,
  gruposPorFator,
  fatorDaFamilia,
  rotuloFator,
  familiaAnexo,
  normAnexo,
  reais,
  somarAnos,
  agregarAtomos,
  repartirCentavos,
};
