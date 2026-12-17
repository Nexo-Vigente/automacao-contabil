/**
 * 📄 FICHA DO ESTUDO — as até quatro camadas de um artigo, normalizadas numa leitura só.
 *
 * Os três schemas principais (`reforma_artigo_isolado_v1`, `serv_art_v1`, `ncm_art_v1`)
 * compartilham o mesmo envelope — `metadata` · `regra_tributaria` · `base_normativa` ·
 * `mapa_operacional` · `pdf` · `auditoria` · `pendencias` — com nomes e formatos que
 * variam nas beiradas (às vezes string, às vezes array; às vezes `condicoes`, às vezes
 * `gates`). O quarto (`reforma_anexo_isolado_v1`) é mais simples e entra como bloco
 * próprio, um por anexo.
 *
 * Este módulo junta o que as camadas dizem **sem escolher por elas**:
 *
 *  - cada afirmação viaja com a camada que a fez (`origem`), então a tela pode mostrar
 *    "a norma diz X, o estudo de serviço diz Y" em vez de fingir uma voz só;
 *  - quando duas camadas declaram fatores diferentes para o mesmo artigo, isso vira
 *    `tratamento.divergencia` — não se escolhe a primeira em silêncio;
 *  - lista pesada não entra: entra a descrição dela (`mapas`), e o conteúdo sai pelo
 *    `mapa-estudo.js`, paginado.
 *
 * O QUE SAI E O QUE FICA. A ficha publica a **conclusão**, não o arquivo de trabalho.
 * Tudo passa por `publicar.js`: método da auditoria, estado de fila, versão de filtro,
 * nome de arquivo e hash de trecho ficam no disco. A primeira versão disto mostrava o
 * envelope inteiro e a tela virou dump — apareceu `a_classificar_na_auditoria` no lugar
 * da relação entre dois artigos.
 *
 * `plugado_no_motor` e o `status_auditoria` dos `INDEX.json` também não saem: estão
 * congelados em 19/08/2026 e hoje mentem — o motor lê estas pastas desde então.
 */
'use strict';

const catalogo = require('./catalogo-estudos');
const mapa = require('./mapa-estudo');
const publicar = require('./publicar');

/** Diretório de cada camada, na ordem em que a ficha as apresenta. */
const DIR = {
  norma: 'artigos_isolados',
  servico: 'serv_por_artigo',
  produto: 'ncm_por_artigo',
  anexo: 'anexos_isolados',
};

const ROTULO_CAMADA = {
  norma: 'Norma',
  servico: 'Serviço',
  produto: 'Produto',
  anexo: 'Anexo',
};

/* ── utilitários de forma ─────────────────────────────────────────────── */

/** Aceita string, array de string ou array de objeto e devolve sempre array de string. */
function comoLista(valor) {
  if (valor == null) return [];
  if (Array.isArray(valor)) {
    return valor
      .map((v) => {
        if (typeof v === 'string') return v.trim();
        if (v && typeof v === 'object') return String(v.texto || v.descricao || v.regra || '').trim();
        return '';
      })
      .filter(Boolean);
  }
  const s = String(valor).trim();
  return s ? [s] : [];
}

/** Marca cada item com a camada que o afirmou — a tela precisa poder dizer quem falou. */
function comOrigem(valor, origem) {
  return comoLista(valor).map((texto) => ({ texto, origem }));
}

/** Lista publicável e sem repetição, já sem marcador interno. */
function listaPublica(itens) {
  return publicar.lista(itens.map((x) => (typeof x === 'string' ? x : x.texto)));
}

function primeiro(...valores) {
  for (const v of valores) {
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return null;
}

/**
 * Número, ou `null` — nunca zero por descuido.
 *
 * `Number(null)` é 0 e `Number.isFinite(0)` é verdade: aceitar `Number()` cru faria
 * `fator: null` virar `fator: 0`, isto é, ausência de dado virando alíquota zero. É o
 * caso real dos arts. 234, 273, 277 e 288 — regimes específicos que declaram fator nulo
 * de propósito, porque têm apuração própria. Dado ausente não vira zero.
 */
/** "−60% nas alíquotas de referência" → "−60%" */
function curtoDoRotulo(rotulo) {
  if (!rotulo) return null;
  const m = /^\s*(−|-)?\s*\d+\s*%/.exec(String(rotulo));
  return m ? m[0].trim() : String(rotulo).trim();
}

/** …e o resto da frase, que vira nota. */
function notaDoRotulo(rotulo) {
  if (!rotulo) return null;
  const curto = curtoDoRotulo(rotulo);
  const resto = String(rotulo).slice(curto.length).trim();
  return resto || null;
}

function numeroOuNulo(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/* ── leitura das camadas ──────────────────────────────────────────────── */

function carregarCamadas(entrada) {
  const carregadas = { norma: null, servico: null, produto: null, anexo: [] };
  const arquivos = [];

  for (const id of ['norma', 'servico', 'produto']) {
    const info = entrada.camadas[id];
    if (!info) continue;
    try {
      carregadas[id] = mapa.carregar(DIR[id], info.arquivo);
      arquivos.push({ camada: id, dir: DIR[id], arquivo: info.arquivo });
    } catch (erro) {
      // Camada ilegível não derruba a ficha; some, e o resto continua sendo verdade.
      console.error(`❌ [estudos] ${DIR[id]}/${info.arquivo}:`, erro.message);
    }
  }

  for (const info of entrada.camadas.anexo) {
    try {
      const json = mapa.carregar(DIR.anexo, info.arquivo);
      carregadas.anexo.push({ info, json });
      arquivos.push({ camada: 'anexo', dir: DIR.anexo, arquivo: info.arquivo });
    } catch (erro) {
      console.error(`❌ [estudos] ${DIR.anexo}/${info.arquivo}:`, erro.message);
    }
  }

  return { carregadas, arquivos };
}

/* ── tratamento ───────────────────────────────────────────────────────── */

/**
 * O número — fator e percentual — e de onde ele veio.
 *
 * Se duas camadas discordarem, as duas versões ficam em `divergencia` e a tela avisa.
 * Escolher a primeira caladamente foi exatamente o defeito que a auditoria do motor
 * declarou proibido.
 */
function montarTratamento(c) {
  const candidatos = [];

  const push = (origem, r) => {
    if (!r) return;
    const fator = numeroOuNulo(r.fator);
    const pct = numeroOuNulo(r.reducao_percentual);
    if (fator == null && pct == null && !r.tipo && !r.rotulo) return;
    candidatos.push({
      origem,
      fator,
      reducaoPercentual: pct,
      rotulo: primeiro(r.rotulo, pct != null ? `−${pct}%` : null),
      tipo: r.tipo || null,
      objeto: r.objeto || null,
      tributos: Array.isArray(r.tributos) ? r.tributos : null,
      cClassTrib: primeiro(r.cClassTrib_futuro, r.cClassTrib),
      efeitoCredito: r.efeito_credito || null,
      producaoEfeitos: r.producao_efeitos || null,
      observacao: r.observacao || null,
    });
  };

  push('norma', c.norma && c.norma.regra_tributaria);
  push('servico', c.servico && c.servico.regra_tributaria);
  push('produto', c.produto && c.produto.regra_tributaria);

  for (const { info, json } of c.anexo) {
    const t = json.tratamento;
    if (!t) continue;
    candidatos.push({
      origem: `anexo ${info.anexo}`,
      fator: numeroOuNulo(t.fator),
      reducaoPercentual: numeroOuNulo(t.reducao_percentual),
      rotulo: t.reducao_percentual != null ? `−${t.reducao_percentual}%` : null,
      tipo: t.tipo || null,
      objeto: json.objeto || null,
      tributos: Array.isArray(t.tributos) ? t.tributos : null,
      cClassTrib: null,
      efeitoCredito: null,
      producaoEfeitos: null,
      observacao: null,
    });
  }

  if (!candidatos.length) return null;

  const fatores = [...new Set(candidatos.map((x) => x.fator).filter((f) => f != null))];
  const base = candidatos.find((x) => x.fator != null) || candidatos[0];

  return {
    fator: base.fator,
    reducaoPercentual: primeiro(...candidatos.map((x) => x.reducaoPercentual)),
    /* O rótulo é o número: "−60%". A qualificação ("nas alíquotas de referência") é
       importante mas não cabe numa célula de indicador — vai como nota ao lado. */
    rotulo: primeiro(...candidatos.map((x) => curtoDoRotulo(x.rotulo))),
    rotuloNota: primeiro(...candidatos.map((x) => notaDoRotulo(x.rotulo))),
    tipo: primeiro(...candidatos.map((x) => x.tipo)),
    objeto: primeiro(...candidatos.map((x) => x.objeto)),
    tributos: primeiro(...candidatos.map((x) => x.tributos)) || [],
    cClassTrib: primeiro(...candidatos.map((x) => x.cClassTrib)),
    efeitoCredito: primeiro(...candidatos.map((x) => x.efeitoCredito)),
    producaoEfeitos: primeiro(...candidatos.map((x) => x.producaoEfeitos)),
    observacao: primeiro(...candidatos.map((x) => x.observacao)),
    origem: base.origem,
    // Mais de um fator declarado para o mesmo artigo: mostrar os dois, nunca escolher.
    divergencia: fatores.length > 1
      ? candidatos.filter((x) => x.fator != null).map((x) => ({ origem: x.origem, fator: x.fator, rotulo: x.rotulo }))
      : null,
  };
}

/* ── regra operacional, condições e gates ─────────────────────────────── */

function montarRegraOperacional(c) {
  const saida = { entra: [], duvida: [], excluido: [], prioridade: [] };

  const absorver = (origem, fonte) => {
    if (!fonte) return;
    for (const chave of ['entra', 'duvida', 'excluido', 'prioridade']) {
      saida[chave].push(...comOrigem(fonte[chave], origem));
    }
  };

  absorver('norma', c.norma && c.norma.mapa_operacional);
  absorver('servico', c.servico && c.servico.regra_tributaria && c.servico.regra_tributaria.regra_operacional);
  absorver('servico', c.servico && c.servico.mapa_operacional && {
    // Alguns arquivos de serviço guardam a regra no próprio mapa, não em regra_tributaria.
    entra: Array.isArray(c.servico.mapa_operacional.entra) ? null : c.servico.mapa_operacional.entra,
    duvida: Array.isArray(c.servico.mapa_operacional.duvida) ? null : c.servico.mapa_operacional.duvida,
    excluido: Array.isArray(c.servico.mapa_operacional.excluido) ? null : c.servico.mapa_operacional.excluido,
    prioridade: c.servico.mapa_operacional.regra_selecao,
  });
  absorver('produto', c.produto && c.produto.regra_operacional);
  absorver('produto', c.produto && c.produto.regra_tributaria && c.produto.regra_tributaria.regra_operacional);

  /* Repetição entre camadas não é informação nova, e a origem (qual arquivo afirmou)
     é bastidor: o leitor quer a conclusão, não a procedência interna dela. */
  for (const chave of Object.keys(saida)) {
    saida[chave] = listaPublica(saida[chave]);
  }
  return saida;
}

function montarCondicoes(c) {
  const lista = [];
  const cond = c.servico && c.servico.regra_tributaria && c.servico.regra_tributaria.condicoes;
  if (Array.isArray(cond)) {
    for (const x of cond) {
      if (typeof x === 'string') lista.push({ id: null, texto: x, origem: 'servico' });
      else if (x && typeof x === 'object') {
        lista.push({
          id: x.id || x.anexo || null,
          texto: String(x.texto || x.condicao || '').trim(),
          origem: 'servico',
        });
      }
    }
  }
  const condProd = c.produto && c.produto.regra_tributaria && c.produto.regra_tributaria.condicoes;
  if (Array.isArray(condProd)) {
    for (const x of condProd) {
      const texto = String((x && (x.condicao || x.texto)) || '').trim();
      if (texto) lista.push({ id: (x && (x.anexo || x.id)) || null, texto, origem: 'produto' });
    }
  }
  return lista.filter((x) => publicar.texto(x.texto));
}

function montarGates(c) {
  const gates = [];
  gates.push(...comOrigem(c.norma && c.norma.mapa_operacional && c.norma.mapa_operacional.gates, 'norma'));
  gates.push(...comOrigem(c.servico && c.servico.regra_tributaria && c.servico.regra_tributaria.gates_cumulativos, 'servico'));
  for (const { info, json } of c.anexo) {
    gates.push(...comOrigem(json.gates, `anexo ${info.anexo}`));
  }
  return listaPublica(gates);
}

/* ── correlacionados ──────────────────────────────────────────────────── */

/** Artigos que disputam com este. Marca quais também têm estudo, para virar link. */
function montarCorrelacionados(c) {
  const achados = new Map();

  const absorver = (fonte) => {
    if (!Array.isArray(fonte)) return;
    for (const x of fonte) {
      const numero = catalogo.normalizar(x && (x.artigo || x));
      if (!numero) continue;
      /* `a_classificar_na_auditoria` é estado de fila, não relação entre artigos. */
      const papel = publicar.texto(x && (x.papel || x.relacao));
      const jaTem = achados.get(numero);
      if (jaTem) {
        if (papel && !jaTem.papeis.includes(papel)) jaTem.papeis.push(papel);
      } else {
        achados.set(numero, { artigo: numero, rotulo: `Art. ${numero}`, papeis: papel ? [papel] : [] });
      }
    }
  };

  absorver(c.norma && c.norma.base_normativa && c.norma.base_normativa.correlacionada);
  absorver(c.servico && c.servico.base_normativa && c.servico.base_normativa.correlacionada);
  absorver(c.produto && c.produto.base_normativa && c.produto.base_normativa.correlacionada);
  absorver(c.produto && c.produto.lei && c.produto.lei.artigos_relacionados);

  return [...achados.values()].map((x) => ({ ...x, temEstudo: !!catalogo.porArtigo(x.artigo) }));
}

/* ── anexos ───────────────────────────────────────────────────────────── */

/**
 * Os anexos legais do artigo, cada um com a lista de itens pendurada nele.
 *
 * Antes o mesmo anexo saía duas vezes: como seção própria (com objeto e gates) e de
 * novo como coleção genérica do mapa, que só sabia chamá-lo de "Itens (26)". Era o
 * cartão dentro de cartão. Agora o anexo é um lugar só, e os itens são a lista dele.
 */
function montarAnexos(c, arquivos) {
  /* A camada de produto guarda os itens de cada anexo; casa pela letra do anexo. */
  const doProduto = Array.isArray(c.produto && c.produto.anexos) ? c.produto.anexos : [];

  return c.anexo.map(({ info, json }) => {
    const letra = json.anexo || info.anexo;
    const i = doProduto.findIndex((a) => String(a.anexo) === String(letra));
    const itens = i >= 0 && Array.isArray(doProduto[i].itens) ? doProduto[i].itens : null;

    return {
      anexo: letra,
      tipo: publicar.humanizar(publicar.texto((json.tratamento && json.tratamento.tipo) || info.tipo)),
      titulo: i >= 0 ? publicar.texto(doProduto[i].titulo) : null,
      fator: numeroOuNulo(json.tratamento && json.tratamento.fator),
      reducaoPercentual: numeroOuNulo(json.tratamento && json.tratamento.reducao_percentual),
      tributos: Array.isArray(json.tratamento && json.tratamento.tributos) ? json.tratamento.tributos : [],
      objeto: publicar.texto(json.objeto),
      gates: publicar.lista(json.gates),
      excecoes: publicar.lista(json.linhas_com_excecoes_ou_ressalvas),
      alerta: publicar.texto(json.alerta),
      /* Quantos códigos o anexo cita — a lista inteira é consulta de base, não leitura. */
      codigos: {
        ncm: ((json.codigos_expressos && json.codigos_expressos.ncm_referencias_expressas) || []).length,
        nbs: ((json.codigos_expressos && json.codigos_expressos.nbs_referencias_expressas) || []).length,
        capitulos: ((json.codigos_expressos && json.codigos_expressos.capitulos_ncm_expressos) || []).length,
      },
      /* A lista de itens vive aqui, não numa seção separada. */
      lista: itens
        ? { camada: 'produto', caminho: `anexos[${i}].itens`, rotulo: `Itens do Anexo ${letra}`, linhas: itens.length }
        : null,
    };
  });
}

/* ── auditoria e pendências ───────────────────────────────────────────── */

/**
 * Da auditoria sai só o que é conclusão publicável: a data da última revisão e os
 * limites que ela declarou não ter assinado. Status de fila, certeza em chave de
 * máquina, método, rito, evidências e decisões internas ficam no arquivo — quem precisa
 * disso abre o JSON, não a tela do cliente.
 */
function montarAuditoria(c) {
  const limites = [];
  let ultimaRevisao = null;

  const absorver = (fonte, meta) => {
    const rev = primeiro(fonte && fonte.ultima_revisao, meta && meta.ultima_reauditoria, meta && meta.gerado_em);
    if (rev && (!ultimaRevisao || String(rev) > ultimaRevisao)) ultimaRevisao = String(rev);
    if (fonte) limites.push(...publicar.lista(fonte.limites));
  };

  absorver(c.norma && c.norma.auditoria, c.norma && c.norma.metadata);
  absorver(c.servico && c.servico.auditoria, c.servico && c.servico.metadata);
  absorver(c.produto && c.produto.auditoria, c.produto && c.produto.metadata);

  return { ultimaRevisao, limites: [...new Set(limites)] };
}

function montarPendencias(c) {
  const lista = [];
  const absorver = (fonte) => {
    if (!Array.isArray(fonte)) return;
    for (const x of fonte) {
      const t = publicar.texto(typeof x === 'string' ? x : x && (x.descricao || x.texto));
      if (t) lista.push(t);
    }
  };
  absorver(c.norma && c.norma.pendencias);
  absorver(c.servico && c.servico.pendencias);
  absorver(c.produto && c.produto.pendencias);
  /* Fica só o que é pendência do estudo; roadmap da nossa fila não vai para a tela. */
  return [...new Set(lista)].filter(publicar.pendenciaPublicavel);
}

/* ── conteúdo de cliente e fontes ─────────────────────────────────────── */

/**
 * A nossa posição, em texto redigido.
 *
 * Três campos diferentes contam a mesma coisa com palavras quase iguais: o `pdf` de
 * cada camada, a `observacao` da regra e o `objeto`. No art. 234 os três abriam
 * repetindo *"os planos de assistência à saúde ficam sujeitos a regime específico…"* —
 * a tela virava eco. Aqui eles são deduplicados por semelhança real, não por igualdade
 * literal, e o que sobra entra na ordem do mais específico para o mais geral.
 */
function montarParaCliente(c) {
  const p = (x) => (x && x.pdf) || null;
  const norma = p(c.norma);
  const servico = p(c.servico);
  const produto = p(c.produto);

  const documentos = [
    ...publicar.lista(norma && norma.documentos_para_confirmar),
    ...publicar.lista(produto && produto.mostrar),
  ];
  const disclaimer = publicar.texto(
    primeiro(norma && norma.disclaimer, produto && produto.alerta, servico && servico.alerta)
  );
  const resumo = publicar.texto(
    primeiro(norma && norma.resumo_curto, produto && produto.resumo_cliente, servico && servico.resumo_cliente)
  );
  const explicacao = publicar.texto(primeiro(norma && norma.explicacao_cliente, produto && produto.explicacao_cliente));

  if (!resumo && !explicacao && !documentos.length && !disclaimer) return null;
  return { resumo, explicacao, documentos: [...new Set(documentos)], disclaimer };
}

/** Assinatura de uma frase para comparar semelhança: só as palavras que carregam sentido. */
function assinatura(texto) {
  return String(texto || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 3);
}

/** Duas frases dizem a mesma coisa quando compartilham a maior parte das palavras. */
function repete(a, b) {
  const A = new Set(assinatura(a));
  const B = assinatura(b);
  if (!A.size || !B.length) return false;
  const comuns = B.filter((w) => A.has(w)).length;
  return comuns / B.length >= 0.7;
}

/**
 * A `observacao` de 49 artigos é uma concatenação de três fatos rotulados:
 * `Objeto: … Créditos: … Produção de efeitos: …`. Mostrada inteira vira um parágrafo
 * que repete o objeto e enterra os outros dois no meio da frase. Aqui ela volta a ser
 * três coisas — o objeto entra na posição, os outros dois viram linhas rotuladas.
 */
function desmembrarObservacao(observacao) {
  const texto = publicar.texto(observacao);
  if (!texto) return {};
  const partes = {};
  const marcadores = [
    ['objeto', /(^|\s)Objeto:\s*/],
    ['creditos', /(^|\s)Cr[ée]ditos:\s*/],
    ['producaoEfeitos', /(^|\s)Produ[çc][ãa]o de efeitos:\s*/],
  ];

  let resto = texto;
  const cortes = [];
  for (const [chave, re] of marcadores) {
    const m = re.exec(resto);
    if (m) cortes.push({ chave, inicio: m.index + m[0].length, marca: m.index });
  }
  if (!cortes.length) return { objeto: texto };

  cortes.sort((a, b) => a.marca - b.marca);
  cortes.forEach((c, i) => {
    const fim = i + 1 < cortes.length ? cortes[i + 1].marca : resto.length;
    partes[c.chave] = resto.slice(c.inicio, fim).trim();
  });
  return partes;
}

/** Texto montado por template a partir do caput — a lei já está na coluna do lado. */
function ehTemplateDoCaput(texto) {
  return typeof texto === 'string' && /^O art\.\s*\d/.test(texto.trim());
}

/**
 * Os parágrafos da posição, do mais específico para o mais geral, sem os que repetem
 * um anterior e sem os montados por template a partir do próprio caput.
 */
function montarPosicao(tratamento, paraCliente, desmembrada) {
  const candidatos = [
    tratamento && tratamento.objeto,
    desmembrada.objeto,
    paraCliente && paraCliente.explicacao,
    paraCliente && paraCliente.resumo,
  ];

  const saida = [];
  for (const bruto of candidatos) {
    const texto = publicar.texto(bruto);
    if (!texto || ehTemplateDoCaput(texto)) continue;
    if (saida.some((x) => repete(x, texto) || repete(texto, x))) continue;
    saida.push(texto);
  }
  return saida;
}

/** Fatos curtos e rotulados que acompanham a posição — alinhados, um por linha. */
function montarNotas(tratamento, desmembrada) {
  const notas = [];
  const junta = (rotulo, ...valores) => {
    const texto = publicar.texto(primeiro(...valores));
    if (texto) notas.push({ rotulo, texto });
  };
  junta('Créditos', tratamento && tratamento.efeitoCredito, desmembrada.creditos);
  junta('Produção de efeitos', tratamento && tratamento.producaoEfeitos, desmembrada.producaoEfeitos);
  return notas;
}

function montarFontes(c, arquivos) {
  const bn = (x) => (x && x.base_normativa && x.base_normativa.principal) || null;
  const pNorma = bn(c.norma);
  const pProduto = bn(c.produto);
  const oficiais = new Set();
  for (const camada of [c.norma, c.servico, c.produto]) {
    for (const u of comoLista(camada && camada.base_normativa && camada.base_normativa.fontes_oficiais)) oficiais.add(u);
    for (const u of comoLista(camada && camada.auditoria && camada.auditoria.fontes_oficiais)) oficiais.add(u);
    for (const u of comoLista(bn(camada) && bn(camada).fontes_oficiais)) oficiais.add(u);
  }
  for (const { json } of c.anexo) {
    if (json.fonte && json.fonte.oficial_lc214) oficiais.add(json.fonte.oficial_lc214);
    if (json.fonte && json.fonte.oficial_lc227) oficiais.add(json.fonte.oficial_lc227);
  }
  return {
    diploma: primeiro(
      pNorma && pNorma.diploma,
      c.anexo[0] && c.anexo[0].json.metadata && c.anexo[0].json.metadata.diploma,
      'Lei Complementar 214/2025'
    ),
    dataConsulta: primeiro(pNorma && pNorma.data_consulta, pProduto && pProduto.data_consulta),
    oficiais: [...oficiais],
    /* Nome de arquivo do corpus é endereço interno; não vai para a tela. */
    camadas: arquivos.map((a) => ROTULO_CAMADA[a.camada]),
  };
}

/* ── mapas pesados: só a descrição ────────────────────────────────────── */

/**
 * Descreve as coleções de cada camada sem carregar nada delas para a resposta.
 * A tela recebe "existe uma tabela de 18 linhas aqui, com estas colunas" e busca a
 * primeira página por conta própria.
 */
function montarMapas(c, arquivos) {
  const mapas = [];
  const de = (camadaId, json, raizes) => {
    if (!json) return;
    for (const raiz of raizes) {
      const alvo = json[raiz];
      if (!alvo || typeof alvo !== 'object') continue;
      for (const desc of mapa.descreverColecoes({ [raiz]: alvo })) {
        /* Coleção curta sem sub-tabela já cabe na própria ficha; não vira mapa. */
        if (desc.linhas < 3 && !desc.subcolecoes.length) continue;
        /* Coleção sem nenhuma coluna publicável é estrutura interna: não vira lista. */
        if (!publicar.colunasPublicas(desc.colunas).length) continue;
        mapas.push({
          camada: camadaId,
          caminho: desc.caminho,
          rotulo: publicar.rotuloDeLista(desc.rotulo),
          linhas: desc.linhas,
        });
      }
    }
  };

  de('servico', c.servico, ['mapa_operacional']);
  de('norma', c.norma, ['mapa_operacional']);
  /* `produto.anexos` de propósito fora: cada anexo já é uma seção com a lista dele. */
  return mapas;
}

/* ── montagem ─────────────────────────────────────────────────────────── */

/** Ficha completa de um artigo, ou null se ele não tem estudo. */
function montar(numero) {
  const entrada = catalogo.porArtigo(numero);
  if (!entrada) return null;

  const { carregadas: c, arquivos } = carregarCamadas(entrada);
  if (!arquivos.length) return null;

  const meta = (x) => (x && x.metadata) || {};
  const tema = primeiro(
    meta(c.servico).tema,
    meta(c.produto).tema,
    c.produto && c.produto.ideia && c.produto.ideia.o_que,
    meta(c.norma).tema,
    entrada.tema
  );

  const tratamento = montarTratamento(c);
  const paraCliente = montarParaCliente(c);
  const desmembrada = desmembrarObservacao(tratamento && tratamento.observacao);

  return {
    artigo: entrada.artigo,
    rotulo: entrada.rotulo,
    lei: catalogo.SLUG,
    tema,
    /* Quando o tema do artigo é igual ao nome do assunto, mostrar os dois é ruído. */
    bloco:
      entrada.bloco && entrada.blocoNome !== tema
        ? { id: entrada.bloco, nome: entrada.blocoNome, prioridade: entrada.prioridade }
        : null,
    camada: primeiro(meta(c.norma).camada, entrada.camada),
    tipo: publicar.humanizar(publicar.texto(primeiro(meta(c.servico).tipo, meta(c.produto).tipo))),
    camadas: arquivos.map((a) => ({ id: a.camada, rotulo: ROTULO_CAMADA[a.camada] })),
    tratamento,
    posicao: montarPosicao(tratamento, paraCliente, desmembrada),
    notas: montarNotas(tratamento, desmembrada),
    regraOperacional: montarRegraOperacional(c),
    condicoes: montarCondicoes(c),
    naoImpede: comoLista(c.servico && c.servico.regra_tributaria && c.servico.regra_tributaria.nao_impede),
    excecao: primeiro(c.servico && c.servico.regra_tributaria && c.servico.regra_tributaria.excecao),
    gates: montarGates(c),
    correlacionados: montarCorrelacionados(c),
    anexos: montarAnexos(c, arquivos),
    mapas: montarMapas(c, arquivos),
    paraCliente,
    auditoria: montarAuditoria(c),
    pendencias: montarPendencias(c),
    fontes: montarFontes(c, arquivos),
  };
}

/** Carrega o JSON cru de uma camada — usado pelas rotas de mapa. */
function arquivoDaCamada(numero, camadaId) {
  const entrada = catalogo.porArtigo(numero);
  if (!entrada || !DIR[camadaId]) return null;
  if (camadaId === 'anexo') return null; // anexo não tem lista pesada; sai inteiro na ficha
  const info = entrada.camadas[camadaId];
  if (!info) return null;
  return mapa.carregar(DIR[camadaId], info.arquivo);
}

module.exports = { montar, arquivoDaCamada, DIR, ROTULO_CAMADA };
