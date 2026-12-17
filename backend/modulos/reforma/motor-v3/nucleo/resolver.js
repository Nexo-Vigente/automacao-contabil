/**
 * O orquestrador. Única API de decisão do motor.
 *
 * A unidade de decisão é a que a auditoria declarou:
 * `principios.unidade_decisao = "item_operacao_documentada"` — um item de um
 * documento, nunca a empresa inteira, nunca o CNAE solto.
 *
 * Sequência:
 *   1. triar     — índices devolvem candidatos (âncora propõe, nunca confirma)
 *   2. excluir   — carve-out escopado; exclusão de um artigo não toca os outros
 *   3. avaliar   — todas as exigências de cada sobrevivente, sem short-circuit
 *   4. precedir  — ordena pelas camadas da ordem_avaliacao
 *   5. concluir  — dobra em estado e monta a parcela pelo contrato
 *
 * Cada passo escreve no `trace`. É por isso que se pode perguntar, de qualquer
 * resultado: qual artigo, qual dispositivo, qual gate, qual arquivo.
 */
'use strict';

const { Candidato, Passo } = require('../contratos-internos');
const contrato = require('../contrato');
const estado = require('./estado');
const exclusao = require('./exclusao');
const precedencia = require('./precedencia');
const avaliar = require('./avaliar');
const politica = require('../politica');
const { camadaResidual } = require('../constituicao');
const indices = require('../fonte/indices');

/** Fator da camada residual — o "sem redutor". Vem de dado, não de constante. */
function fatorResidual(idx) {
  const r = idx.residuais?.[0];
  return r && r.fator != null ? Number(r.fator) : 1;
}

/**
 * O veredito que a auditoria deu para os códigos que trouxeram esta norma.
 *
 * `entra` → candidato aplicável · `duvida` → dúvida. A âncora nunca confirma
 * sozinha: quem confirma é a prova das exigências da operação.
 */
function statusDasAncoras(candidato) {
  const mapa = { entra: 'condicionado', duvida: 'duvida', excluido: 'excluido' };
  const estados = (candidato.ancoras || [])
    .map((a) => mapa[String(a.origem || '')])
    .filter(Boolean);
  if (!estados.length) return candidato.ancoras?.length ? 'condicionado' : 'confirmado';
  return estado.pior(estados);
}

/**
 * Tria todos os valores presentes no FactSet. A API do índice é unitária por
 * projeto; este agregador preserva todos os acertos e deduplica a norma sem perder
 * as âncoras que explicam quais códigos a alcançaram.
 */
function triarTodos(idx, vals) {
  const porNorma = new Map();
  const comFamilia = (consulta) => ({
    ...consulta, familia_operacao: vals.familiaOperacao || null,
  });
  const consultas = [
    ...(vals.ncm || []).map((ncm) => comFamilia({ ncm })),
    ...(vals.nbs || []).map((nbs) => comFamilia({ nbs })),
    ...(vals.cnae || []).map((cnae) => comFamilia({ cnae })),
    ...(vals.codigoServico || []).map((codigo_servico) => comFamilia({ codigo_servico })),
    ...(vals.itemLc116 || []).map((item_lc116) => comFamilia({ item_lc116 })),
    ...(vals.cClassTrib || []).map((cclasstrib) => comFamilia({ cclasstrib })),
  ];

  for (const consulta of consultas) {
    for (const hit of indices.triar(idx, consulta)) {
      if (!porNorma.has(hit.norma.id)) porNorma.set(hit.norma.id, { norma: hit.norma, ancoras: [] });
      const atual = porNorma.get(hit.norma.id);
      for (const a of hit.ancoras || []) {
        const chave = [a.tipo, a.valor, a.origem, a.inciso, a.precisao].join('|');
        if (!atual.ancoras.some((x) => [x.tipo, x.valor, x.origem, x.inciso, x.precisao].join('|') === chave)) {
          atual.ancoras.push(a);
        }
      }
    }
  }
  return [...porNorma.values()];
}

/** Estado jurídico depois de avaliar a operação, sem confundir triagem com prova. */
function estadoDoCandidato(candidato, porExigencia) {
  // Evidência que refuta a vigência/operação sempre exclui a norma, inclusive
  // quando a âncora cadastral foi registrada como dúvida para abrir simulação.
  if (porExigencia === 'excluido') return 'excluido';
  const base = statusDasAncoras(candidato);
  if (base === 'duvida' || base === 'excluido') return base;
  if (porExigencia) return porExigencia;
  const veredictos = candidato.veredictos || [];
  if (veredictos.length && veredictos.every((v) => v.veredicto === 'provado')) {
    return 'confirmado';
  }
  // Norma específica alcançada apenas por código continua aplicável e simulável,
  // mas não vira fato confirmado. Norma sem âncora é a residual declarada.
  return candidato.ancoras?.length ? 'condicionado' : 'confirmado';
}

function avaliarCandidato(candidato, factSet, trace) {
  const { veredictos, estado: porExigencia } = avaliar.avaliarTodas(
    candidato.norma.exigencias,
    factSet
  );
  candidato.veredictos = veredictos;
  const statusBase = statusDasAncoras(candidato);
  candidato.estado = estadoDoCandidato(candidato, porExigencia);
  trace.push(Passo({
    etapa: 'estado', acao: 'veredito_da_auditoria', alvo: candidato.norma.id,
    detalhe: `triagem indica "${statusBase}"`
      + (veredictos.length ? ` · ${veredictos.length} exigência(s) avaliada(s)` : '')
      + ` · conclusão ${candidato.estado}`,
    fonte: candidato.norma.origem,
  }));
  return candidato;
}

/** Valores por tipo, para a exclusão testar contra o que a operação tem. */
function valoresDaOperacao(factSet) {
  const pega = (tipo) => factSet.obter(tipo).map((f) => f.valor).filter((v) => v != null);
  const ncm = pega('ncm');
  const nbs = pega('nbs');
  const codigoServico = pega('codigo_servico');
  const itemLc116 = pega('item_lc116');
  const cClassTrib = pega('cclasstrib');
  const cnaeNota = pega('cnae_nota');
  const cnaeOperacao = pega('cnae_operacao_identificado');
  const identificacaoAplicada = pega('identificacao_operacional_aplicada').includes(true);
  const familiaOperacao = pega('familia_operacao_documental')[0] || null;
  return {
    ncm, nbs, familiaOperacao,
    /* CNAE permanece como tese cadastral concorrente. Código/NBS pode trazer
       hipótese mais específica; a precedência decide e o empate vira cenário. */
    cnae: cnaeOperacao.length
      ? cnaeOperacao
      : identificacaoAplicada ? cnaeNota : [...cnaeNota, ...pega('cnae_estabelecimento')],
    /* Depois da camada operacional, código/item continuam no FactSet e no trace,
       mas não voltam a selecionar artigo jurídico de forma independente. */
    codigoServico: identificacaoAplicada ? [] : codigoServico,
    itemLc116: identificacaoAplicada ? [] : itemLc116,
    cClassTrib,
  };
}

/**
 * Resolve um item.
 *
 * @param {object} p
 * @param {object} p.idx        índices construídos por `fonte/indices.construir`
 * @param {object} p.factSet    fatos coletados da operação
 * @param {number} p.valor      valor do item
 * @param {string} p.politicaId 'conservador' (padrão) | 'informativo'
 */
function resolverItem({
  idx, factSet, valor, politicaId = politica.PADRAO, unidade = null,
  identificacaoOperacional = null,
}) {
  const trace = [];
  const vals = valoresDaOperacao(factSet);

  // 1. triagem — âncoras propõem
  const brutos = triarTodos(idx, vals);
  trace.push(Passo({
    etapa: 'triagem', acao: 'buscar_candidatos',
    detalhe: `${brutos.length} candidato(s) na família=${vals.familiaOperacao || 'cadastro'} por ncm=[${vals.ncm.join(',') || '—'}] nbs=[${vals.nbs.join(',') || '—'}] cnae=[${vals.cnae.join(',') || '—'}] codigo_servico=[${vals.codigoServico.join(',') || '—'}] item_lc116=[${vals.itemLc116.join(',') || '—'}] cClassTrib=[${vals.cClassTrib.join(',') || '—'}]`,
  }));

  let candidatos = brutos.map((b) => Candidato({ norma: b.norma, ancoras: b.ancoras }));

  // Sem nenhum candidato: cai na norma residual — que é DADO, não `else`.
  if (!candidatos.length) {
    const residual = idx.residuais?.[0];
    if (!residual) {
      return {
        parcela: contrato.parcela({
          unidade,
          identificacaoOperacional,
          valor, estado: 'pendente',
          norma: {}, tratamento: { fatorNorma: null },
          justificativa: { exigencias: [], ancoras: [], derrotados: [] },
        }),
        trace, pedidosDeProva: [],
      };
    }
    candidatos = [Candidato({ norma: residual, ancoras: [] })];
    trace.push(Passo({
      etapa: 'triagem', acao: 'cair_no_residual',
      alvo: residual.id, detalhe: 'nenhum tratamento específico alcançou a operação',
      fonte: residual.origem,
    }));
  }

  // 2. exclusão escopada
  const { vivos, descartados } = exclusao.aplicar(candidatos, vals, trace);
  if (!vivos.length) {
    const residual = idx.residuais?.[0];
    if (residual) vivos.push(Candidato({ norma: residual, ancoras: [] }));
  }

  // 3. A base auditada seleciona a hipótese; a evidência da operação confirma.
  // Condição ausente não bloqueia a simulação, mas impede `cravado: true`.
  for (const c of vivos) {
    avaliarCandidato(c, factSet, trace);
  }

  // Candidato refutado sai da disputa: a lei disse que não se aplica.
  const elegiveis = vivos.filter((c) => c.estado !== 'excluido');
  const refutados = vivos.filter((c) => c.estado === 'excluido');
  for (const c of refutados) {
    trace.push(Passo({
      etapa: 'exigencias', acao: 'descartar_por_refutacao',
      alvo: c.norma.id, detalhe: 'exigência refutada pela evidência', fonte: c.norma.origem,
    }));
  }

  let disputa = elegiveis;
  if (!disputa.length) {
    const residual = idx.residuais?.[0];
    if (residual) {
      const fallback = avaliarCandidato(Candidato({ norma: residual, ancoras: [] }), factSet, trace);
      disputa = [fallback];
      trace.push(Passo({
        etapa: 'exigencias', acao: 'cair_no_residual_por_refutacao', alvo: residual.id,
        detalhe: 'todos os tratamentos específicos foram refutados; aplica-se a regra geral auditada',
        fonte: residual.origem,
      }));
    } else disputa = vivos;
  }

  // 4. precedência
  const { vencedor, derrotados, empateReal, empatados } = precedencia.resolver(disputa, trace);

  if (empateReal) {
    const alternativas = empatados.map((c) => ({
      artigo: c.norma.artigo,
      artigoEnquadramento: c.norma.artigoEnquadramento,
      artigoEfeito: c.norma.artigoEfeito,
      efeito: c.norma.efeito,
      dispositivo: c.veredictos?.find((v) => v.fonte?.dispositivo)?.fonte?.dispositivo || null,
      anexo: c.norma.anexo,
      item: c.norma.item,
      camada: c.norma.camada,
      fator: c.norma.fator,
      rotulo: c.norma.rotulo,
      estado: c.estado || 'duvida',
    }));
    const exigencias = empatados.flatMap((c) => c.veredictos || []);
    const ancoras = empatados.flatMap((c) => c.ancoras || []);
    const referencia = empatados[0];
    const parcela = contrato.parcela({
      unidade,
      identificacaoOperacional,
      valor,
      estado: 'duvida',
      norma: {
        artigo: null, artigoEnquadramento: null, artigoEfeito: null,
        dispositivo: null, anexo: null, item: null,
        camada: referencia.norma.camada, vigencia: null,
      },
      tratamento: {
        fatorNorma: null, fator: null, cravado: false,
        rotulo: 'Cenários legais concorrentes', creditoAdquirente: null,
        segregacaoObrigatoria: empatados.some((c) => c.norma.segregacao?.obrigatoria),
      },
      justificativa: {
        exigencias,
        ancoras,
        orientacoes: empatados.flatMap((c) => c.norma.orientacoes || []),
        teses: empatados.flatMap((c) => c.norma.teses || []),
        derrotados: derrotados.map((d) => ({
          artigo: d.norma.artigo, id: d.norma.id, camada: d.norma.camada, motivo: d.motivo,
        })),
      },
      fatorResidual: fatorResidual(idx),
      cenariosAlternativos: alternativas,
    });
    return {
      parcela, trace,
      pedidosDeProva: avaliar.pedidosDeProva(exigencias),
      ressalvaPolitica: 'fatores concorrentes: nenhum fator foi eleito; comparar cenários',
      unidade,
    };
  }

  // 5. conclusão — o estado só rebaixa
  let st = vencedor.estado || 'pendente';

  // Fonte que lista o mesmo código como entrando e excluído no mesmo artigo:
  // o benefício não se perde, mas o estado registra a contradição.
  if (vencedor.contradicoes?.length) st = estado.rebaixar(st, 'duvida');

  const efetivo = politica.fatorEfetivo(
    { estado: st, fatorNorma: vencedor.norma.fator, fatorResidual: fatorResidual(idx) },
    politicaId
  );

  const parcela = contrato.parcela({
    unidade,
    identificacaoOperacional,
    valor,
    estado: st,
    norma: {
      artigo: vencedor.norma.artigo,
      artigoEnquadramento: vencedor.norma.artigoEnquadramento,
      artigoEfeito: vencedor.norma.artigoEfeito,
      dispositivo: vencedor.veredictos?.find((v) => v.fonte?.dispositivo)?.fonte?.dispositivo || null,
      anexo: vencedor.norma.anexo,
      item: vencedor.norma.item,
      camada: vencedor.norma.camada,
      vigencia: vencedor.norma.vigencia,
    },
    tratamento: {
      fatorNorma: vencedor.norma.fator,
      efeito: vencedor.norma.efeito,
      // O número que vai para a conta vem da política: `entra` e `duvida` SIMULAM
      // com o fator da norma; `cravado` diz se é fato ou cenário.
      fator: efetivo.fator,
      cravado: efetivo.cravado,
      rotulo: vencedor.norma.rotulo,
      creditoAdquirente: vencedor.norma.creditoAdquirente,
      segregacaoObrigatoria: !!vencedor.norma.segregacao?.obrigatoria,
    },
    justificativa: {
      exigencias: vencedor.veredictos || [],
      ancoras: vencedor.ancoras || [],
      orientacoes: vencedor.norma.orientacoes || [],
      teses: vencedor.norma.teses || [],
      derrotados: derrotados.map((d) => ({
        artigo: d.norma.artigo, id: d.norma.id, camada: d.norma.camada, motivo: d.motivo,
      })).concat(refutados.map((d) => ({
        artigo: d.norma.artigo, id: d.norma.id, camada: d.norma.camada,
        motivo: 'exigência refutada pela evidência',
      }))).concat(descartados.map((d) => ({
        artigo: d.norma.artigo, id: d.norma.id, camada: d.norma.camada,
        motivo: d.descartadoPor?.motivo || 'excluído',
      }))),
    },
    fatorResidual: fatorResidual(idx),
  });

  return {
    parcela,
    trace,
    pedidosDeProva: avaliar.pedidosDeProva(vencedor.veredictos || []),
    ressalvaPolitica: efetivo.ressalva,
    unidade,
  };
}

/** Resolve um documento inteiro: uma parcela por item, com o pior estado no topo. */
function resolverDocumento({ idx, itens, politicaId = politica.PADRAO, documento = null, estudo = null }) {
  const parcelas = [];
  const trace = [];
  const provas = [];

  for (const it of itens || []) {
    const r = resolverItem({
      idx, factSet: it.factSet, valor: it.valor, politicaId,
      unidade: {
        notaId: documento?.id || null,
        itemId: it.id || null,
        familia: documento?.familia || null,
      },
      identificacaoOperacional: it.identificacaoOperacional || null,
    });
    parcelas.push(r.parcela);
    trace.push(...r.trace);
    provas.push(...r.pedidosDeProva);
  }

  return {
    resolucao: contrato.resolucao({
      unidade: documento,
      parcelas,
      provasPendentes: provas,
      versaoBase: idx.versao || null,
      estudo,
    }),
    trace,
  };
}

module.exports = {
  resolverItem, resolverDocumento, fatorResidual, valoresDaOperacao,
  triarTodos, statusDasAncoras, estadoDoCandidato, avaliarCandidato,
};
