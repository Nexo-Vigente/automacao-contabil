/**
 * **Único arquivo do motor que conhece os schemas da base.**
 *
 * Converte os JSONs heterogêneos (`serv_art_v1`, `ncm_art_v1`) em `Norma[]` — uma
 * forma só. Tudo a jusante enxerga apenas `Norma`, e por isso não precisa saber que
 * existem dois schemas, nem que um artigo pode ter vários tratamentos.
 *
 * A camada de precedência vem de `camadas.json` (dado), nunca de `if`. Tipo sem
 * mapeamento **quebra o carregamento** de propósito: é a trava que impede uma regra
 * nova de entrar silenciosamente com precedência errada.
 */
'use strict';

const {
  Norma, Ancora, Exclusao, Exigencia, VIGENCIA_PADRAO,
} = require('../contratos-internos');
const { rankDaCamada } = require('../constituicao');
const exigencias = require('./exigencias');
const TAXONOMIA = require('./camadas.json');

function digitos(v) { return String(v == null ? '' : v).replace(/\D/g, ''); }
function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function artigoDe(v) {
  const m = String(v == null ? '' : v).match(/\d+/);
  return m ? m[0] : null;
}

/** Tipo auditado → efeito jurídico; artigo nunca participa desta decisão. */
function efeitoDo({ tipo, fator, aliquota }) {
  const t = String(tipo || '').toLowerCase();
  if (t.startsWith('isencao')) return { tipoEfeito: 'isencao', metodoCalculo: 'fator', fator: 0 };
  if (t.includes('aliquota_zero')) return { tipoEfeito: 'aliquota_zero', metodoCalculo: 'fator', fator: 0 };
  if (fator != null) return {
    tipoEfeito: Number(fator) === 1 ? 'regra_geral' : Number(fator) === 0 ? 'aliquota_zero' : 'reducao',
    metodoCalculo: 'fator', fator: Number(fator),
  };
  if (aliquota != null) return {
    tipoEfeito: 'regime_proprio', metodoCalculo: 'aliquota_propria', fator: null,
  };
  return { tipoEfeito: 'regime_proprio', metodoCalculo: 'sem_calculo', fator: null };
}

function textosDe(valor) {
  if (valor == null) return [];
  if (typeof valor === 'string') return valor.trim() ? [valor.trim()] : [];
  if (Array.isArray(valor)) return valor.flatMap(textosDe);
  if (typeof valor === 'object') return Object.values(valor).flatMap(textosDe);
  return [];
}

function dataIso(v, campo) {
  const s = String(v || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`))) {
    throw new Error(`MOTOR_LC214_VIGENCIA_INVALIDA: ${campo}="${s}"`);
  }
  return s;
}

function competenciaDaData(v) {
  const [ano, mes] = String(v).split('-').map(Number);
  return ano * 100 + mes;
}

/**
 * Vigência em forma executável e independente de locale.
 *
 * A base atual não declara datas estruturadas por tratamento; por isso o único
 * intervalo admitido é o contrato geral já versionado do Motor V3. Texto livre
 * como "a partir de..." não é interpretado aqui: isso inventaria uma regra.
 */
function normalizarVigencia(vigencia = VIGENCIA_PADRAO) {
  const de = dataIso(vigencia?.de || VIGENCIA_PADRAO.de, 'de');
  const ate = dataIso(vigencia?.ate || VIGENCIA_PADRAO.ate, 'ate');
  if (de > ate) throw new Error(`MOTOR_LC214_VIGENCIA_INVERTIDA: ${de} > ${ate}`);
  return Object.freeze({
    de,
    ate,
    competencia_de: competenciaDaData(de),
    competencia_ate: competenciaDaData(ate),
    fonte: vigencia?.fonte || 'contratos-internos.VIGENCIA_PADRAO',
  });
}

function exigenciaDeVigencia(contexto, vigencia) {
  const escopo = [contexto.arquivo, contexto.artigo, contexto.dispositivo,
    contexto.anexo, contexto.item].filter((v) => v != null && v !== '').join('.');
  return Exigencia({
    id: `${escopo}.vigencia`,
    rotulo: `Competência entre ${vigencia.de} e ${vigencia.ate}`,
    fonte: contexto,
    natureza: 'condicao',
    proposicao: {
      fato: 'competencia',
      operador: 'entre',
      valor: [vigencia.competencia_de, vigencia.competencia_ate],
      normalizacao: 'competencia_yyyymm',
      categoria: 'vigencia',
    },
    forca_minima: 'prova',
    na_ausencia: 'condicionado',
    prova_que_resolve: { tipo: 'competencia_documento_fiscal' },
  });
}

function chaveAncora(a) {
  return [a.tipo, a.valor, a.papel, a.origem, a.inciso,
    ...(a.familiasOperacionais || [])].map((v) => String(v ?? '')).join('|');
}

function familiasDeclaradas(valor) {
  const bruto = valor?.familias ?? valor;
  if (bruto == null) return null;
  const lista = Array.isArray(bruto) ? bruto : [bruto];
  return [...new Set(lista.map((v) => String(v || '').trim()).filter(Boolean))];
}

/**
 * Escopo material vem da fonte auditada. A família do schema é apenas o default:
 * NCM nasce mercadoria e dossiê de serviço nasce serviço. Regime que atravessa
 * essa fronteira precisa declarar a exceção no próprio JSON.
 */
function escopoDaNorma(doc, tratamento, familiaPadrao) {
  const familias = familiasDeclaradas(tratamento?.escopo_operacional)
    || familiasDeclaradas(doc?.regra_tributaria?.escopo_operacional)
    || familiasDeclaradas(doc?.escopo_operacional)
    || [familiaPadrao];
  return { familias };
}

/** Um mesmo artigo pode ter incisos de famílias diferentes (art. 252). */
function familiasDaAncora(doc, tratamento, entrada, familiasNorma) {
  const porInciso = doc?.escopo_operacional?.por_inciso
    || doc?.regra_tributaria?.escopo_operacional?.por_inciso || {};
  return familiasDeclaradas(entrada?.row?.escopo_operacional)
    || familiasDeclaradas(porInciso?.[entrada?.inciso])
    || familiasDeclaradas(tratamento?.escopo_operacional)
    || familiasNorma;
}

/** Remove repetição material sem fundir incisos/status juridicamente distintos. */
function deduplicarAncoras(ancoras) {
  const vistas = new Set();
  return (ancoras || []).filter((a) => {
    const chave = chaveAncora(a);
    if (vistas.has(chave)) return false;
    vistas.add(chave);
    return true;
  });
}

function codigosLc116(v) {
  if (v == null) return [];
  const candidatos = Array.isArray(v) ? v : String(v).split(/[\/;,]|\s+e\s+/i);
  return [...new Set(candidatos.map(digitos).filter((d) => d.length >= 3 && d.length <= 4))];
}

const PREFIXOS = [...TAXONOMIA.por_prefixo].sort((a, b) => b.prefixo.length - a.prefixo.length);
const META = new Set(TAXONOMIA.meta_sem_tratamento?.tipos || []);

/**
 * `tipo` → camada. Prefixo mais longo vence. Sem mapeamento, lança.
 * É aqui que a regra "regra nova = JSON novo, nunca `if`" se sustenta.
 */
function camadaDoTipo(tipo, contexto = '') {
  const t = String(tipo || '').trim();
  if (!t) throw new Error(`MOTOR_LC214_TIPO_AUSENTE${contexto ? `: ${contexto}` : ''}`);
  const hit = PREFIXOS.find((p) => t.startsWith(p.prefixo));
  if (!hit) {
    throw new Error(
      `MOTOR_LC214_TIPO_SEM_CAMADA: "${t}"${contexto ? ` em ${contexto}` : ''} — `
      + 'acrescente o prefixo em fonte/camadas.json. Nunca resolva com um `if`.'
    );
  }
  rankDaCamada(hit.camada);   // valida contra a ordem_avaliacao da constituição
  return hit.camada;
}

/**
 * Governança/leitura do catálogo — não é tratamento tributário, não vira candidato.
 *
 * **`fator: null` NÃO entra aqui.** Vários regimes específicos reais não têm redutor
 * único (arts. de serviços financeiros, concursos, transporte, SAF, tratados): o
 * regime existe, tem base de cálculo própria, e a base declara isso em
 * `motivo_sem_fator`. Descartá-los faria a operação cair no residual e sair com
 * alíquota cheia — exatamente a classe de erro que este motor existe para impedir.
 * Eles viram norma com `fator: null` + exigência que força `condicionado`.
 */
function ehMeta(tipo) {
  return META.has(String(tipo || ''));
}

/**
 * Norma sem fator: o regime se aplica, mas o cálculo não é uma multiplicação.
 * Vira exigência `manual` para o motor nunca inventar número — e para o contador
 * ler o porquê, com a explicação que a própria auditoria escreveu.
 */
function exigenciaSemFator(rt, contexto) {
  const motivo = rt?.motivo_sem_fator
    || rt?.base_calculo
    || 'Regime específico com apuração própria — o tratamento não é um redutor de alíquota.';
  return exigencias.exigenciaDeTexto({
    id: `${contexto.artigo}.apuracao_propria`,
    texto: motivo,
    natureza: 'gate',
    contexto,
    ordem: 0,
  });
}


/**
 * Uma exclusão POR INCISO — não uma lista achatada do artigo inteiro.
 *
 * O art. 127 mostra por que isso importa: o CNAE 6911701 (advocacia) **entra** pelo
 * inciso II e é **excluído** no inciso XV, que trata de outra profissão. São hipóteses
 * distintas do mesmo artigo. Achatar as duas listas fazia a exclusão de um inciso
 * matar a entrada legítima do outro — o mesmo erro do 07108000, em outra escala.
 */
function exclusoesPorInciso(brutas, artigo) {
  const grupos = new Map();
  for (const e of brutas || []) {
    const chave = `${e.tipo}|${e.inciso || ''}`;
    if (!grupos.has(chave)) grupos.set(chave, { tipo: e.tipo, inciso: e.inciso || null, valores: [] });
    grupos.get(chave).valores.push(e.valor);
  }
  return [...grupos.values()]
    .filter((g) => g.valores.length)
    .map((g) => Exclusao({
      tipo: g.tipo,
      valores: [...new Set(g.valores)],
      escopo: { artigo, anexo: null, item: null, inciso: g.inciso },
      motivo: `consta como exclusão no art. ${artigo}`
        + (g.inciso ? ` · inciso ${g.inciso}` : ''),
    }));
}

// ── serviços ────────────────────────────────────────────────────────────────

/**
 * Percorre o `mapa_operacional` recolhendo CNAEs e NBS.
 * `entra` e `duvida` viram âncora (propõem); `excluido` vira exclusão escopada.
 */
function percorrerMapa(node, contexto, saida, vistos = new Set()) {
  if (!node || typeof node !== 'object' || vistos.has(node)) return;
  vistos.add(node);

  if (Array.isArray(node)) {
    node.forEach((n) => percorrerMapa(n, contexto, saida, vistos));
    return;
  }

  const ctx = {
    ...contexto,
    inciso: node.inciso || node.id || node.bloco || contexto.inciso || null,
  };

  // Alguns estudos são definidos pela operação e não possuem CNAE automático.
  // Quando a auditoria declara cClassTrib dentro do mapa, ele propõe a hipótese;
  // continua sendo evidência, nunca confirmação isolada.
  const cClassTrib = digitos(node.cClassTrib);
  if (cClassTrib) {
    saida.ancoras.push({
      tipo: 'cclasstrib', valor: cClassTrib, status: 'duvida',
      inciso: node.id || node.bloco || ctx.inciso, row: node,
    });
  }

  for (const status of ['entra', 'duvida', 'excluido']) {
    if (!Array.isArray(node[status])) continue;
    for (const row of node[status]) {
      const cnae = digitos(row?.cnae).slice(0, 7);
      const nbsList = [];
      const addNbs = (v) => {
        const d = digitos(typeof v === 'object' ? (v?.codigo || v?.nbs) : v);
        if (d.length >= 7) nbsList.push(d.length === 7 ? `${d}0` : d);
      };
      if (Array.isArray(row?.nbs)) row.nbs.forEach(addNbs);
      else if (row?.nbs) addNbs(row.nbs);
      if (row?.codigo_nbs) addNbs(row.codigo_nbs);

      const itensLc116 = codigosLc116(row?.item_lc116);
      const codigosServico = codigosLc116(row?.codigo_servico);
      const cClassTribLinha = digitos(row?.cClassTrib || row?.cclasstrib);

      const alvo = status === 'excluido' ? saida.exclusoes : saida.ancoras;
      const escopoLinha = row?.bloco || row?.inciso || ctx.inciso;
      if (cnae) alvo.push({ tipo: 'cnae', valor: cnae, status, inciso: escopoLinha, row });
      for (const nbs of new Set(nbsList)) {
        alvo.push({ tipo: 'nbs', valor: nbs, status, inciso: escopoLinha, row });
      }
      for (const itemLc116 of itensLc116) {
        alvo.push({ tipo: 'item_lc116', valor: itemLc116, status, inciso: escopoLinha, row });
      }
      for (const codigoServico of codigosServico) {
        alvo.push({ tipo: 'codigo_servico', valor: codigoServico, status, inciso: escopoLinha, row });
      }
      if (cClassTribLinha) {
        alvo.push({ tipo: 'cclasstrib', valor: cClassTribLinha, status, inciso: escopoLinha, row });
      }
    }
  }

  for (const [k, v] of Object.entries(node)) {
    if (['entra', 'duvida', 'excluido'].includes(k)) continue;
    if (v && typeof v === 'object') percorrerMapa(v, ctx, saida, vistos);
  }
}

/** Um artigo de serviço pode render várias normas (`regra_tributaria.tratamentos[]`). */
function tratamentosDe(rt) {
  if (Array.isArray(rt?.tratamentos) && rt.tratamentos.length) {
    return rt.tratamentos.map((t, i) => ({
      sufixo: `t${i}`,
      id: t.id || `t${i}`,
      origemEstrutural: 'tratamentos',
      tipo: t.tipo || rt.tipo,
      fator: num(t.fator) ?? num(rt.fator),
      rotulo: t.rotulo || rt.rotulo || null,
      artigoEfeito: artigoDe(t.artigo_efeito || t.artigo_percentual),
      bloco: t,
    }));
  }
  if (Array.isArray(rt?.blocos) && rt.blocos.length) {
    return rt.blocos.map((b, i) => ({
      sufixo: `b${i}`,
      id: b.id || `b${i}`,
      origemEstrutural: 'blocos',
      tipo: b.tipo || rt.tipo,
      fator: num(b.fator) ?? num(rt.fator),
      rotulo: b.rotulo || rt.rotulo || null,
      artigoEfeito: artigoDe(b.artigo_efeito || b.artigo_percentual),
      bloco: b,
    }));
  }
  return [{
    sufixo: 't0', id: 't0', origemEstrutural: 'raiz', tipo: rt?.tipo,
    fator: num(rt?.fator), rotulo: rt?.rotulo || null,
    artigoEfeito: artigoDe(rt?.artigo_efeito || rt?.artigo_percentual), bloco: rt || {},
  }];
}

function normasDeServico({ arquivo, doc }) {
  const artigo = String(doc.artigo).trim();
  const rt = doc.regra_tributaria || {};
  const out = [];

  const coleta = { ancoras: [], exclusoes: [] };
  percorrerMapa(doc.mapa_operacional, { inciso: null }, coleta);

  // Classificações expressas estruturadas no próprio dossiê (ex.: NBS literal
  // do art. 141). Não extrai código de texto legal; só consome item auditado.
  for (const anexo of doc.base_normativa?.anexos || []) {
    const tipo = String(anexo.tipo_classificacao || '').toLowerCase();
    for (const item of anexo.itens || []) {
      if (/vetado|excluido|sem_classificacao/.test(String(item.status || '').toLowerCase())) continue;
      const valor = digitos(item.codigo || item.nbs || item.ncm);
      if (!valor) continue;
      if (tipo === 'nbs' && valor.length >= 5) coleta.ancoras.push({
        tipo: 'nbs', valor: valor.length === 7 ? `${valor}0` : valor,
        status: 'entra', inciso: item.inciso || null, row: item,
      });
      if (tipo === 'ncm' && valor.length >= 4) coleta.ancoras.push({
        tipo: 'ncm', valor, status: 'entra', inciso: item.inciso || null, row: item,
      });
    }
  }

  // Alguns artigos declaram "Não criar mapa CNAE único" e organizam a operação em
  // `blocos_operacionais` — cada bloco com seu próprio `mapa_operacional` e sua
  // `cadeia_documental.nbs`. Ignorar esse campo custava 8 CNAEs de hotelaria e
  // parques (arts. 277, 284, 288), que saíam no residual com alíquota cheia.
  for (const [nomeBloco, bloco] of Object.entries(doc.blocos_operacionais || {})) {
    if (!bloco || typeof bloco !== 'object') continue;
    percorrerMapa(bloco.mapa_operacional || bloco, { inciso: nomeBloco }, coleta);
    for (const nbs of bloco.cadeia_documental?.nbs || []) {
      const dNbs = digitos(nbs);
      if (dNbs.length >= 7) {
        coleta.ancoras.push({
          tipo: 'nbs',
          valor: dNbs.length === 7 ? `${dNbs}0` : dNbs,
          status: 'entra',
          inciso: nomeBloco,
        });
      }
    }
  }

  for (const tr of tratamentosDe(rt)) {
    if (ehMeta(tr.tipo)) continue;   // governança/leitura não é tratamento

    const camada = camadaDoTipo(tr.tipo, `${arquivo} · art. ${artigo}`);
    const artigoEfeito = tr.artigoEfeito || artigo;
    const contexto = { artigo: artigoEfeito, arquivo, anexo: null, item: null };
    const operacional = doc.blocos_operacionais?.[tr.id] || {};
    const regraCompleta = { ...rt, ...tr.bloco, ...operacional };
    const efeito = efeitoDo({ tipo: tr.tipo, fator: tr.fator, aliquota: regraCompleta.aliquota });
    const escopoOperacional = escopoDaNorma(doc, regraCompleta, 'servico');
    const exigs = exigencias.compilar(regraCompleta, contexto);
    const vigencia = normalizarVigencia(
      tr.bloco?.vigencia || rt.vigencia || doc.metadata?.vigencia || VIGENCIA_PADRAO
    );
    exigs.push(exigenciaDeVigencia({ ...contexto, dispositivo: tr.sufixo }, vigencia));
    if (efeito.metodoCalculo !== 'fator') exigs.push(exigenciaSemFator(regraCompleta, contexto));

    /* Um artigo pode ter tratamentos mutuamente exclusivos (art. 252: 50% e
       70%). A linha auditada já carrega seu fator; não se pode copiar todas as
       âncoras para todas as normas do artigo, pois isso oferece locação para um
       CNAE de administração e vice-versa. Linhas sem fator continuam comuns. */
    const pertenceAoTratamento = (entrada) => {
      const blocoDaLinha = entrada?.row?.bloco || entrada?.row?.tratamento || null;
      const fatorDaLinha = num(entrada?.row?.fator);
      if (tr.origemEstrutural === 'blocos' && blocoDaLinha) {
        return String(blocoDaLinha) === String(tr.id);
      }
      if (fatorDaLinha != null) return efeito.fator == null || fatorDaLinha === efeito.fator;
      if (blocoDaLinha && !/^t\d+$/.test(String(tr.id))) {
        return String(blocoDaLinha) === String(tr.id);
      }
      // Em família multibloco, linha positiva sem vínculo não pode contaminar
      // todos os tratamentos. Exclusão sem bloco continua valendo para a família.
      if (tr.origemEstrutural === 'blocos') return entrada?.status === 'excluido';
      return true;
    };
    const ancorasDoTratamento = coleta.ancoras.filter(pertenceAoTratamento);
    const exclusoesDoTratamento = coleta.exclusoes.filter(pertenceAoTratamento);

    out.push(Norma({
      id: `${arquivo.replace(/\.json$/, '')}#${tr.sufixo}`,
      artigo: artigoEfeito,
      artigoEnquadramento: artigo,
      artigoEfeito,
      camada,
      tipo: tr.tipo,
      fator: efeito.fator,
      tipoEfeito: efeito.tipoEfeito,
      metodoCalculo: efeito.metodoCalculo,
      aliquotaPropria: regraCompleta.aliquota ?? null,
      baseCalculo: regraCompleta.base_calculo ?? null,
      efeitosCredito: regraCompleta.efeito_credito ?? regraCompleta.creditos ?? null,
      exclusoesBaseCalculo: regraCompleta.exclusoes_base_calculo || [],
      escopoOperacional,
      orientacoes: [
        ...textosDe(regraCompleta.regra_operacional),
        ...textosDe(regraCompleta.fronteira),
        ...textosDe(regraCompleta.fronteiras),
        ...textosDe(regraCompleta.nota_critica),
        ...textosDe(regraCompleta.observacao),
        ...textosDe(regraCompleta.alimentacao_bebidas),
      ],
      rotulo: tr.rotulo,
      exigencias: exigs,
      ancoras: deduplicarAncoras(ancorasDoTratamento.map((a) => Ancora({
        tipo: a.tipo,
        valor: a.valor,
        papel: 'propoe',
        precisao: String(a.valor).length,
        origem: a.status,
        inciso: a.inciso,
        familiasOperacionais: familiasDaAncora(
          doc, regraCompleta, a, escopoOperacional.familias
        ),
      }))),
      exclusoes: exclusoesPorInciso(exclusoesDoTratamento, artigoEfeito),
      creditoAdquirente: regraCompleta.credito_adquirente?.permitido ?? null,
      segregacao: regraCompleta.segregacao_documento_fiscal || null,
      vigencia,
      origem: { arquivo, caminho: tr.origemEstrutural === 'raiz'
        ? 'regra_tributaria'
        : `regra_tributaria.${tr.origemEstrutural}[${tr.sufixo.slice(1)}]` },
      teses: textosDe(doc.teses).slice(0, 12),
    }));
  }
  return out;
}

// ── mercadorias (NCM) ───────────────────────────────────────────────────────

function normasDeNcm({ arquivo, doc }) {
  // Arquivo de exclusão não vira norma — ver `aplicarExclusoesDeArtigo`.
  if (String(doc.tipo || '').toUpperCase() === 'EXCLUSAO') return [];
  const artigoDoc = String(doc.artigo).trim();
  const tipoDoc = doc.regra_tributaria?.tipo || doc.tipo;
  const anexos = Array.isArray(doc.anexos) ? doc.anexos : Object.values(doc.anexos || {});
  const out = [];

  for (const anexo of anexos) {
    for (const item of anexo.itens || []) {
      const fator = num(item.fator) ?? num(anexo.fator);
      const tipo = item.tipo || anexo.tipo || tipoDoc;
      if (ehMeta(tipo)) continue;

      const artigo = String(item.artigo_efeito || artigoDoc);
      const anexoId = anexo.anexo || null;
      const itemId = item.item ?? null;
      const camada = camadaDoTipo(tipo, `${arquivo} · anexo ${anexoId} item ${itemId}`);
      const contexto = { artigo, arquivo, anexo: anexoId, item: itemId };

      const positivos = new Set();
      for (const n of item.ncm_universo_expandidos || []) { const d = digitos(n); if (d) positivos.add(d); }
      for (const n of item.ncm_sh_lei || []) { const d = digitos(n); if (d) positivos.add(d); }
      const excluidos = (item.ncm_excluidos_lei || []).map(digitos).filter(Boolean);

      const exigs = [];
      const vigencia = normalizarVigencia(
        item.vigencia || anexo.vigencia || doc.regra_tributaria?.vigencia
          || doc.metadata?.vigencia || VIGENCIA_PADRAO
      );
      exigs.push(exigenciaDeVigencia(contexto, vigencia));
      // A condição curta do catálogo costuma trazer apenas o gate operacional
      // (MAPA, destinação, adquirente...). O recorte material do benefício vive
      // em `descricao` e pode conter a ressalva decisiva — por exemplo,
      // "exceto de animais domésticos". Publicar só `condicao` fazia o motor
      // apontar corretamente o artigo, mas explicava uma hipótese incompleta.
      const escopoItem = String(item.descricao || '').trim();
      const condicaoItem = String(item.condicao || '').trim();
      const escopoPublico = escopoItem
        ? `O produto deve corresponder ao item ${itemId ?? 'indicado'}${anexoId ? ` do Anexo ${anexoId}` : ''}: ${escopoItem}.`
        : '';
      const condicaoCompleta = [
        escopoPublico,
        condicaoItem,
      ].filter(Boolean).join(' ');
      const cond = exigencias.daCondicaoDeItem(condicaoCompleta, contexto, {
        texto_publico: escopoPublico || null,
      });
      if (cond) exigs.push(cond);
      if (fator == null) exigs.push(exigenciaSemFator(doc.regra_tributaria, contexto));

      out.push(Norma({
        id: `${arquivo.replace(/\.json$/, '')}#a${anexoId || 'x'}i${itemId ?? 'x'}`,
        artigo,
        anexo: anexoId,
        item: itemId,
        camada,
        tipo,
        fator,
        escopoOperacional: { familias: ['mercadoria'] },
        rotulo: item.redutor || anexo.redutor || null,
        exigencias: exigs,
        vigencia,
        // `entra`: estes NCM estão nas listas POSITIVAS do anexo
        // (`ncm_sh_lei` / `ncm_universo_expandidos`). É o veredito que a auditoria
        // deu ao transcrever o anexo da lei — não é inferência do motor.
        ancoras: [...positivos].map((v) => Ancora({
          tipo: 'ncm', valor: v, papel: 'propoe', precisao: v.length, origem: 'entra',
        })),
        // A exclusão nasce escopada ao próprio item. É o conserto do 07108000.
        exclusoes: excluidos.length
          ? [Exclusao({
            tipo: 'ncm',
            valores: excluidos,
            escopo: { artigo, anexo: anexoId, item: itemId },
            motivo: `consta em ncm_excluidos_lei do art. ${artigo}`
              + (anexoId ? ` · anexo ${anexoId}` : '') + (itemId != null ? ` · item ${itemId}` : ''),
          })]
          : [],
        origem: { arquivo, caminho: `anexos[${anexoId}].itens[${itemId}]` },
      }));
    }
  }
  return out;
}

/**
 * Arquivos `ncm_por_artigo` marcados `tipo: "EXCLUSAO"` não criam norma própria:
 * eles **excluem** de uma norma que já existe. Sem isto a exclusão ficaria órfã —
 * uma norma sem âncora nunca é triada, logo sua exclusão nunca seria aplicada.
 *
 * É o caso do art. 273: as bebidas alcoólicas não ganham tratamento próprio, elas
 * saem do regime de bares e restaurantes.
 */
function aplicarExclusoesDeArtigo(normas, ncms) {
  let aplicadas = 0;
  for (const { arquivo, doc } of ncms || []) {
    if (String(doc.tipo || '').toUpperCase() !== 'EXCLUSAO') continue;
    const artigo = String(doc.artigo || '').trim();
    const anexos = Array.isArray(doc.anexos) ? doc.anexos : Object.values(doc.anexos || {});

    const excs = [];
    for (const anexo of anexos) {
      for (const item of anexo.itens || []) {
        const valores = (item.ncm_excluidos_lei || []).map(digitos).filter(Boolean);
        if (!valores.length) continue;
        excs.push(Exclusao({
          tipo: 'ncm',
          valores,
          escopo: { artigo, anexo: null, item: null },
          motivo: item.condicao || `excluído do art. ${artigo} — ${arquivo}`,
        }));
      }
    }
    if (!excs.length) continue;

    for (let i = 0; i < normas.length; i += 1) {
      if (normas[i].artigo !== artigo) continue;
      normas[i] = Norma({ ...normas[i], exclusoes: [...normas[i].exclusoes, ...excs] });
      aplicadas += excs.length;
    }
  }
  return aplicadas;
}

/**
 * Âncoras vindas dos anexos da lei.
 *
 * `codigos_expressos.nbs_referencias_expressas` é a lista que a LC 214 **citou
 * expressamente** no anexo. É a fonte mais precisa de NBS que existe na base: não
 * corre o risco de incluir código que a lei não mencionou, que era a fragilidade do
 * `nbs_redutor.json` legado.
 *
 * O anexo não cria norma — ele acrescenta âncora à norma do artigo correspondente.
 */
function ancorarPelosAnexos(normas, anexos) {
  let acrescentadas = 0;
  for (const { arquivo, doc } of anexos || []) {
    const artigo = String(doc.artigo || '').trim();
    if (!artigo) continue;
    // NBS de anexo ancora tratamento de SERVIÇO. Espalhá-lo também pelas
    // normas NCM do mesmo artigo contaminava mercadoria com serviço e criava
    // milhares de candidatos falsos (notadamente arts. 138 e 142).
    const alvo = normas.filter((n) => n.artigo === artigo
      && String(n.origem?.arquivo || '').startsWith('serv_art_'));
    if (!alvo.length) continue;

    const ce = doc.codigos_expressos || {};
    const novas = [];
    for (const nbs of ce.nbs_referencias_expressas || []) {
      const d = digitos(nbs);
      // A lei cita tanto código completo (1.2301.11.00) quanto FAMÍLIA (1.2302,
      // 1.1103.4). Descartar as famílias perde cobertura real: `1.2302` é uma
      // citação expressa tão válida quanto as de 8 dígitos. O índice é por prefixo,
      // então a família casa naturalmente e a precisão menor a coloca abaixo do
      // código específico no desempate.
      if (d.length < 5) continue;
      novas.push(Ancora({
        tipo: 'nbs', valor: d.length === 7 ? `${d}0` : d,
        papel: 'propoe', precisao: d.length, origem: `anexo_${doc.anexo || ''}`,
      }));
    }
    // Só NBS. Os NCM do anexo NÃO entram: `ncm_por_artigo` já traz a lista item a
    // item, com anexo e item corretos. Espalhar a lista do anexo inteiro por todas
    // as normas do artigo destruiria essa precisão — cada item passaria a casar com
    // qualquer NCM do anexo.
    if (!novas.length) continue;

    for (let i = 0; i < normas.length; i += 1) {
      if (!alvo.some((n) => n.id === normas[i].id)) continue;
      const jaTem = new Set(normas[i].ancoras.map((a) => `${a.tipo}:${a.valor}`));
      const add = novas.filter((a) => !jaTem.has(`${a.tipo}:${a.valor}`));
      if (!add.length) continue;
      normas[i] = Norma({
        ...normas[i],
        ancoras: deduplicarAncoras([...normas[i].ancoras, ...add]),
        origem: { ...normas[i].origem, anexo: arquivo },
      });
      acrescentadas += add.length;
    }
  }
  return acrescentadas;
}

/** Compila a base inteira em normas. */
function compilarTudo(base) {
  const normas = [];
  for (const s of base.servicos) normas.push(...normasDeServico(s));
  for (const n of base.ncms) normas.push(...normasDeNcm(n));
  aplicarExclusoesDeArtigo(normas, base.ncms);
  ancorarPelosAnexos(normas, base.anexos);
  for (const norma of normas) {
    if (!norma.escopoOperacionalDeclarado || !norma.escopoOperacional?.familias?.length) {
      throw new Error(`MOTOR_LC214_NORMA_SEM_ESCOPO_OPERACIONAL: ${norma.id}`);
    }
  }
  return normas;
}

module.exports = {
  compilarTudo, normasDeServico, normasDeNcm, camadaDoTipo, ehMeta,
  ancorarPelosAnexos, aplicarExclusoesDeArtigo,
  normalizarVigencia, exigenciaDeVigencia, deduplicarAncoras,
  familiasDeclaradas, escopoDaNorma, familiasDaAncora,
};
