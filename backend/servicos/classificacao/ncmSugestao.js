/**
 * Sugestão de NCM pelo nome do produto.
 *
 * O módulo de Classificação sempre aceitou o NCM que o cliente mandou e só
 * preencheu as colunas fiscais em volta. O erro caro está antes disso: o
 * cadastro traz o NCM errado e todo o resto sai certo *em cima do errado*.
 * Este módulo olha a DESCRIÇÃO do produto e devolve uma **sugestão** de NCM.
 *
 * Contrato (não negociável):
 *   · o NCM do cliente NUNCA é sobrescrito — aqui só sai sugestão, em campo
 *     separado (`ncmSugerido`), calculada na leitura e sem coluna no banco,
 *     igual à sugestão de CEST;
 *   · sugestão sem prova não existe: vem sempre com os termos que casaram
 *     (`por`) e com a descrição oficial da NCM inteira (capítulo → posição →
 *     subposição → item) como prova;
 *   · empate não vira escolha: devolve candidatos e não sugere;
 *   · sugerir NCM errado é pior que não sugerir — os limiares são altos de
 *     propósito e não se baixa limiar para "cobrir mais".
 *
 * Como casa (determinístico, auditável, sem IA e sem fuzzy):
 *   1. corpus = descrição oficial da NCM (a mesma de `ncm_base.descricao`)
 *      dentro da CADEIA da TEC: capítulo (2) → posição (4) → subposições
 *      (5/6/7) → item (8). É a cadeia que dá sentido ao "Outros" da folha;
 *   2. normaliza produto e texto oficial: minúsculas, sem acento, sem
 *      remissão a posição, sem número, sem unidade/peso/quantidade;
 *   3. o texto de cada nível é quebrado em SEGMENTOS, porque a norma não é
 *      uma bolsa de palavras:
 *        · alternativa  — "Torradas", "(tostas)", "pão torrado": basta UMA
 *          casar por inteiro (vírgula, "ou" e parêntese são sinônimo/lista);
 *        · restrição    — abre com preposição ("da extração do óleo de
 *          amendoim", "de malte", "com valor Brix..."): delimita a mercadoria,
 *          então precisa de termo casado, senão o candidato cai;
 *        · negativa     — abre com "exceto/salvo/não/nem": se casar, elimina;
 *        · dispensável  — abre com "mesmo/incluindo/inclusive": não restringe.
 *   4. o teste de segmentos roda no NÍVEL INFORMATIVO mais profundo (o mais
 *      específico que não é só "Outros") — é ele que individualiza a
 *      mercadoria. Os níveis acima entram como contexto (casamento de termo e
 *      veto de negativa), nunca como restrição, senão nada passaria;
 *   5. o quanto a NCM explica o PRODUTO é medido com peso por raridade (IDF)
 *      sobre as 10.515 NCM: termo que aparece em tudo não distingue nada.
 *      Palavra que não existe em nenhuma NCM (marca, fantasia) não conta nem
 *      a favor nem contra;
 *   6. o TERMO-NÚCLEO do produto (o primeiro conhecido — em português o
 *      núcleo vem à esquerda: "torta de palmito" é torta, não palmito) tem de
 *      estar entre os casados. É o que impede que o ingrediente/sabor puxe a
 *      classificação (palmito → 2008.91, avelã → 08, frango → 02).
 *
 * Alerta de capítulo: quando o NCM do cliente e o sugerido caem em capítulos
 * diferentes (2 primeiros dígitos) o erro não é de item, é de natureza da
 * mercadoria — bebida cadastrada como massa alimentícia. Vem marcado.
 */
const fs = require('fs');
const path = require('path');

/** Nomenclatura oficial (TEC/Siscomex) — capítulo, posição, subposição, item. */
const ARQ_TEC = path.join(__dirname, '..', '..', 'data', 'classificacao', 'ncm_nomenclatura_tec.json');

/** O quanto a NCM tem de explicar o produto (peso por raridade). */
const LIMIAR = 0.7;
/** Cobertura mínima de uma alternativa para dar o nível por satisfeito. */
const LIMIAR_ALTERNATIVA = 1;
/** Quantos candidatos devolver como prova para a tela. */
const MAX_CANDIDATOS = 5;

/** Unidade, peso, embalagem: dizem o volume, não a mercadoria. */
const UNIDADES = new Set([
  'kg', 'kgs', 'g', 'gr', 'grs', 'grama', 'gramas', 'mg', 'ml', 'l', 'lt', 'lts',
  'litro', 'litros', 'un', 'uni', 'und', 'unid', 'unidade', 'unidades', 'pct',
  'pcte', 'pacote', 'pacotes', 'pc', 'pcs', 'cx', 'cxs', 'caixa', 'caixas', 'fd',
  'fardo', 'dz', 'duzia', 'duzias', 'sc', 'saco', 'sacos', 'emb', 'embalagem',
  'embalagens', 'frasco', 'frascos', 'pote', 'potes', 'lata', 'latas', 'garrafa',
  'garrafas', 'pack', 'display', 'refil', 'sache', 'saches', 'tp', 'pt',
]);

/** Palavras vazias — aparecem em tudo e não distinguem mercadoria nenhuma. */
const STOPWORDS = new Set([
  'de', 'da', 'do', 'das', 'dos', 'e', 'ou', 'a', 'o', 'as', 'os', 'em', 'no',
  'na', 'nos', 'nas', 'um', 'uma', 'uns', 'umas', 'para', 'por', 'com', 'sem',
  'ao', 'aos', 'que', 'se', 'seu', 'sua', 'seus', 'suas', 'entre', 'sob',
  'sobre', 'ate', 'apos', 'cada', 'tais', 'tal', 'alem', 'ainda', 'quando',
  'desde', 'tipo', 'tipos', 'modo', 'modos', 'outro', 'outros', 'outra',
  'outras', 'qualquer', 'quaisquer', 'mesmo', 'mesma', 'mesmos', 'mesmas',
  'demais', 'inclusive', 'incluindo', 'seja', 'sejam', 'ser', 'esta', 'este',
  'estas', 'estes', 'pela', 'pelo', 'pelas', 'pelos', 'nao', 'seus',
  // enchimento de nomenclatura: não restringe mercadoria nenhuma
  'especie', 'especies', 'natureza', 'exemplo', 'posicao', 'posicoes',
  'capitulo', 'capitulos', 'subposicao', 'subposicoes', 'presente', 'partes',
  'semelhante', 'semelhantes', 'proprio', 'proprios', 'propria', 'proprias',
  'denominado', 'denominados', 'denominada', 'denominadas', 'apresentado',
  'apresentados', 'obtido', 'obtidos', 'utilizado', 'utilizados',
]);

/**
 * Abre oração negativa: o que vier depois é o que a NCM NÃO alcança.
 * "sem adição de álcool" e "não fermentados" são negativas, não restrições:
 * cobram AUSÊNCIA, então só derrubam o candidato se o produto disser aquilo.
 */
const NEGACOES = new Set([
  'exceto', 'salvo', 'sem', 'nao', 'nem', 'excluido', 'excluidos', 'excluida',
  'excluidas', 'excetuado', 'excetuados', 'excetuada', 'excetuadas',
]);

/** Abre complemento restritivo: delimita a mercadoria, precisa ser atendido. */
const PREPOSICOES = new Set([
  'de', 'da', 'do', 'das', 'dos', 'com', 'para', 'em', 'no', 'na', 'nos',
  'nas', 'a', 'ao', 'aos', 'que', 'contendo', 'sob', 'sobre', 'entre',
  'conforme', 'segundo', 'apresentadas', 'proveniente', 'provenientes',
]);

/** Abre oração dispensável: "mesmo cozidas", "incluindo o sal de mesa". */
const DISPENSAVEIS = new Set([
  'mesmo', 'mesma', 'mesmos', 'mesmas', 'incluindo', 'inclusive', 'ainda',
  'quer', 'apresentado', 'apresentados',
]);

/**
 * Prefixo de tamanho/marca na descrição — nunca é o núcleo da mercadoria.
 * Sem isso "MINI TORTA" vira "mini" → mínio (chumbo).
 */
const PREFIXOS_NAO_NUCLEO = new Set([
  'mini', 'maxi', 'mega', 'petit', 'baby', 'grande', 'pequeno', 'super', 'prime',
]);

/**
 * Núcleo curto demais para sozinho eleger NCM (sal→2501, mel→04…).
 * Sem segundo termo estrutural, não sugere.
 */
const NUCLEO_INSUFICIENTE = new Set(['sal', 'sol', 'mel', 'cha']);

/**
 * Nome comercial → termo que a TEC realmente usa.
 * Não aponta para código NCM; só traduz a palavra
 * do varejo para a palavra da nomenclatura. O NCM sai do casamento na cadeia.
 *
 * Ex.: "torta" na TEC é bagaço (cap. 23); a torta de padaria é "pastelaria"
 * na posição 19.05. Sem essa ponte o algoritmo nunca chega em 1905.90.90.
 */
const SINONIMOS_COMERCIAIS = Object.freeze({
  torta: ['pastelaria'],
  tortas: ['pastelaria'],
  quiche: ['pastelaria'],
  quiches: ['pastelaria'],
  empada: ['pastelaria'],
  empadão: ['pastelaria'],
  empadao: ['pastelaria'],
  bolo: ['pastelaria'],
  bolos: ['pastelaria'],
  gateau: ['pastelaria'],
  gat: ['pastelaria'],
  cheesecake: ['pastelaria'],
  macarrao: ['massas'],
  macarrão: ['massas'],
  mortadela: ['enchidos'],
  salsicha: ['enchidos'],
  linguica: ['enchidos'],
  linguiça: ['enchidos'],
  agua: ['aguas'],
  água: ['aguas'],
  iogurte: ['iogurtes'],
  // Marcas / cardápio → termo TEC aproximado (só para lista de candidatos)
  cheetos: ['milho', 'batata'],
  lays: ['batata', 'batatas'],
  doritos: ['milho'],
  ruffles: ['batata'],
  fandangos: ['milho'],
  bacon: ['suinos', 'suino'],
  egg: ['ovos', 'ovo'],
  lanche: ['preparacoes'],
  lanches: ['preparacoes'],
  lanchinho: ['preparacoes'],
  lanchinhos: ['preparacoes'],
  sandwich: ['preparacoes'],
  sanduiche: ['preparacoes'],
});

/** Contexto de refrigerante/embalagem — “coca” comercial ≠ folha de coca (12.11). */
const CTX_BEBIDA_COCA = /\b(zero|cola|ks|ml|litro|litros|\bl\b|lt|lata|latas|pet|garrafa|refriger)\b/;

/**
 * Homógrafo TEC que NÃO é a mercadoria do produto.
 * Ex.: “águas-vivas” (03.08) ≠ água de beber; “coca (folha)” ≠ Coca-Cola.
 */
function nucleoHomografoFalso(folha, buscaNucleo, descricao) {
  const info = semAcento((folha.informativo && folha.informativo.texto) || '');
  const cap = String(folha.codigo || '').slice(0, 2);
  const d = semAcento(descricao);
  const querAgua = buscaNucleo.has(radical('agua')) || buscaNucleo.has(radical('aguas'))
    || /\bagua\b/.test(d);
  if (querAgua) {
    if (/aguas-vivas|aguas vivas|lixivias|glicer/.test(info)) return true;
    // Capítulos de peixe/óleo: “água” só aparece de passagem
    if (cap === '03' || cap === '15') return true;
  }
  // Coca-Cola / KS / ZERO: nunca folha de coca (12.11), mesmo com núcleo remapado
  if (/\bcoca\b/.test(d) && CTX_BEBIDA_COCA.test(d)) {
    if (cap === '12' || /folha de/.test(info)) return true;
  }
  return false;
}

/** Preferência de capítulo quando o núcleo é ambíguo (água → bebidas 22). */
function bonusCapituloNucleo(codigo, buscaNucleo) {
  const cap = String(codigo || '').slice(0, 2);
  if (buscaNucleo.has(radical('agua')) || buscaNucleo.has(radical('aguas'))) {
    if (cap === '22') return 2;
    if (cap === '21') return 0;
    return -2;
  }
  return 0;
}

/**
 * Quando o núcleo não está na TEC (marca, cardápio), devolve candidatos
 * aproximados — nunca escolhe sozinho (sugerido fica null).
 */
function candidatosAproximados(descricao, apoio, idx) {
  const termos = termosDoProduto(descricao, apoio);
  const busca = new Set();
  const porPalavra = [];
  for (const t of termos) {
    if (idx.df.has(t.radical)) {
      busca.add(t.radical);
      porPalavra.push(t.palavra);
    }
    const sins = SINONIMOS_COMERCIAIS[t.palavra]
      || SINONIMOS_COMERCIAIS[t.radical]
      || [];
    for (const s of sins) {
      const r = radical(s);
      if (idx.df.has(r)) {
        busca.add(r);
        if (!porPalavra.includes(t.palavra)) porPalavra.push(t.palavra);
      }
    }
  }
  if (!busca.size) return [];

  const pontuados = [];
  for (const folha of idx.folhas.values()) {
    const cap = Number(folha.codigo.slice(0, 2));
    if (cap < 1 || cap > 24) continue;
    let num = 0;
    const por = [];
    for (const r of busca) {
      if (folha.nomes.has(r) || folha.contexto.has(r)) {
        num += idx.idf(r) || 0.4;
        if (!por.includes(r)) por.push(r);
      }
    }
    if (num <= 0) continue;
    // Cap abaixo do limiar duro — só lista, não auto-escolhe
    const score = Math.min(0.65, Number((num / (busca.size * 1.2)).toFixed(4)));
    pontuados.push({
      ncm: folha.codigo,
      ncmFmt: fmtNcm(folha.codigo),
      descricaoOficial: descricaoOficialCompleta(folha),
      nivel: folha.informativo ? folha.informativo.nivel : 0,
      score,
      scorePct: scorePctDe(score),
      por: porPalavra.length ? porPalavra : por,
      residual: ehResidual(folha),
      nucleoNoInformativo: false,
    });
  }
  pontuados.sort((a, b) => b.score - a.score || b.nivel - a.nivel || a.ncm.localeCompare(b.ncm));
  return pontuados.slice(0, MAX_CANDIDATOS).map((p) => ({
    ncm: p.ncm,
    ncmFmt: p.ncmFmt,
    descricaoOficial: p.descricaoOficial,
    score: p.score,
    scorePct: p.scorePct,
    por: p.por,
  }));
}

/** Folha cujo informativo é "mistura/pasta para preparar" — exige essa forma. */
function textoExigeFormaPreparo(texto) {
  const t = semAcento(texto);
  return /\bmisturas?\b/.test(t)
    || /\bpara a preparacao\b/.test(t)
    || /\bmassa para\b/.test(t)
    || (/\bpastas?\b/.test(t) && /\bprepar/.test(t));
}

/** Homônimo "torta" = bagaço / extração de óleo — não é pastelaria. */
function textoSentidoBagaco(texto) {
  const t = semAcento(texto);
  return /\bbagac/.test(t) || /\bextracao\b/.test(t);
}

function semAcento(txt) {
  return String(txt || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Remissão a posição/subposição ("da posição 19.05") e código NCM não são
 * descrição de mercadoria: saem antes de virar termo.
 */
function limparCodigos(txt) {
  return String(txt || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\b\d{4}\.\d{2}(?:\.\d{2})?\b/g, ' ')
    .replace(/\b\d{2}\.\d{2}\b/g, ' ');
}

/**
 * Radical simples: tira plural e a vogal final de gênero. Não é stemmer de
 * linguística — é só o bastante para "sucos" casar com "suco" e "torradas"
 * com "torrado" sem inventar parentesco entre palavras curtas.
 */
function radical(token) {
  let t = token;
  if (t.length >= 4 && t.endsWith('s')) t = t.slice(0, -1);
  if (t.length >= 5 && /[aeo]$/.test(t)) t = t.slice(0, -1);
  return t;
}

/** Formas de "mistura/pasta/massa para preparar" — distinto de pastelaria. */
const RADICAIS_FORMA_PREPARO = new Set(
  ['mistura', 'misturas', 'pasta', 'pastas', 'massa', 'preparacao', 'preparo'].map(radical),
);

/** Palavra que descreve mercadoria (fora número, unidade, stopword e sigla). */
function ehSignificativo(token) {
  if (!token || token.length < 3) return false;
  if (/\d/.test(token)) return false;
  if (UNIDADES.has(token)) return false;
  if (STOPWORDS.has(token)) return false;
  return true;
}

/** Texto → tokens normalizados na ordem (mantém stopword: a sintaxe usa). */
function tokenizar(txt) {
  return semAcento(limparCodigos(txt))
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

/** Tokens de um trecho → grupo (Map radical → palavra original). */
function grupoDeTermos(trecho) {
  const termos = new Map();
  for (const tk of tokenizar(trecho)) {
    if (!ehSignificativo(tk)) continue;
    const r = radical(tk);
    if (!termos.has(r)) termos.set(r, tk);
  }
  return termos;
}

/**
 * Quebra o texto de um nível em segmentos sintáticos.
 *
 * O parêntese vem primeiro e sai da linha de corte: na nomenclatura ele é
 * sinônimo ("Tortas (bagaços)", "Sucos (sumos)") ou ampliação ("de fruta
 * (incluindo os mostos de uvas e a água de coco)") do trecho em que está —
 * vira um GRUPO alternativo dentro do mesmo segmento, e o que estiver dentro
 * dele nunca é lido como restrição autônoma.
 *
 * Depois vírgula, ponto-e-vírgula, " ou " e " e " separam os segmentos. A
 * primeira palavra diz o que o segmento é; a exceção é a ELIPSE: segmento que
 * abre com preposição logo após "ou"/"e" está repetindo o anterior ("produtos
 * de padaria, pastelaria **ou da indústria de bolachas**"), então herda o tipo
 * do anterior em vez de virar restrição nova.
 *
 * @returns {Array<{tipo:'alternativa'|'restricao'|'negativa'|'dispensavel',
 *                  grupos:Array<Map<string,string>>}>}
 */
function segmentar(texto) {
  const limpo = semAcento(limparCodigos(texto));

  // 1. parênteses fora da linha de corte
  const parenteses = [];
  const semParenteses = limpo.replace(/\(([^)]*)\)/g, (_m, dentro) => {
    parenteses.push(dentro);
    return ` «P${parenteses.length - 1}» `;
  });

  // 2. separadores de lista, guardando qual separou o quê
  const partes = semParenteses
    .replace(/[,;:]/g, ' «C» ')
    .replace(/\s+ou\s+/g, ' «OU» ')
    .replace(/\s+e\s+/g, ' «OU» ')
    .split(/«(C|OU)»/);

  const segmentos = [];
  let sepAnterior = null;
  for (let i = 0; i < partes.length; i += 1) {
    const parte = partes[i];
    if (parte === 'C' || parte === 'OU') {
      sepAnterior = parte;
      continue;
    }
    const marcas = [...String(parte).matchAll(/«P(\d+)»/g)].map((m) => Number(m[1]));
    const fora = String(parte).replace(/«P\d+»/g, ' ');
    const tokens = tokenizar(fora);

    const grupos = [];
    const principal = grupoDeTermos(fora);
    if (principal.size) grupos.push(principal);
    for (const k of marcas) {
      const g = grupoDeTermos(parenteses[k] || '');
      if (g.size) grupos.push(g);
    }
    if (!grupos.length) continue;

    const anterior = segmentos[segmentos.length - 1];
    let tipo = 'alternativa';
    if (tokens.length && NEGACOES.has(tokens[0])) tipo = 'negativa';
    else if (tokens.length && DISPENSAVEIS.has(tokens[0])) tipo = 'dispensavel';
    else if (tokens.length && PREPOSICOES.has(tokens[0])) {
      tipo = sepAnterior === 'OU' && anterior ? anterior.tipo : 'restricao';
    }
    // parêntese que abre com "incluindo/mesmo" amplia o segmento, não restringe
    segmentos.push({ tipo, grupos });
  }
  return segmentos;
}

/**
 * Alternativa: grupo casado por INTEIRO, OU núcleo como cabeça do grupo com
 * ≥1 termo casado (ex.: “cervejas de malte” aceita só “cerveja”).
 * Cabeça = primeiro radical do grupo (ordem da TEC) — evita “indústria da
 * cerveja” / “selecionar ovos” elegerem o núcleo incidental.
 * `nucleos` = radicais do núcleo (inclui sinônimo TEC).
 */
function alternativaCasou(seg, radicais, nucleos = null) {
  for (const g of seg.grupos) {
    if (!g.size) continue;
    let casados = 0;
    for (const r of g.keys()) if (radicais.has(r)) casados += 1;
    if (casados / g.size >= LIMIAR_ALTERNATIVA) return true;
    // Núcleo na cabeça + cobertura mínima (evita “ovos de bicho-da-seda”).
    if (nucleos && casados >= 1) {
      const cabeca = g.keys().next().value;
      if (nucleos.has(cabeca) && (g.size <= 2 || casados / g.size >= 0.5)) return true;
    }
  }
  return false;
}

/** Restrição/negativa: basta UM termo casado para acionar. */
function algumTermoCasou(seg, radicais) {
  for (const g of seg.grupos) {
    for (const r of g.keys()) if (radicais.has(r)) return true;
  }
  return false;
}

let _indice = null;

/**
 * Índice da nomenclatura: para cada NCM de 8 dígitos, a cadeia de níveis
 * (capítulo → posição → subposições → item) já segmentada, o conjunto de
 * termos de contexto e a raridade (IDF) de cada termo no universo.
 */
function indiceTec() {
  if (_indice) return _indice;

  const bruto = JSON.parse(fs.readFileSync(ARQ_TEC, 'utf8'));
  const porCodigo = new Map();
  for (const n of bruto.Nomenclaturas || []) {
    porCodigo.set(String(n.Codigo || '').replace(/\D/g, ''), String(n.Descricao || ''));
  }

  const NIVEIS = [2, 4, 5, 6, 7, 8];
  const folhas = new Map();
  for (const codigo of porCodigo.keys()) {
    if (codigo.length !== 8) continue;

    const cadeia = [];
    for (const n of NIVEIS) {
      const chave = codigo.slice(0, n);
      if (!porCodigo.has(chave)) continue;
      cadeia.push({ nivel: n, texto: porCodigo.get(chave), segmentos: segmentar(porCodigo.get(chave)) });
    }
    if (!cadeia.length) continue;

    // contexto = tudo o que a cadeia afirma; nomes = só o que ela CHAMA a
    // mercadoria (segmento alternativa, da posição para baixo). O complemento
    // ("- De óxido de prata") descreve o material, não nomeia o produto: serve
    // para eliminar candidato, nunca para eleger um.
    const contexto = new Map();
    const negativos = new Map();
    const nomes = new Map();
    for (const passo of cadeia) {
      for (const seg of passo.segmentos) {
        for (const grupo of seg.grupos) {
          for (const [r, palavra] of grupo) {
            if (seg.tipo === 'negativa') {
              if (!negativos.has(r)) negativos.set(r, palavra);
              continue;
            }
            if (!contexto.has(r)) contexto.set(r, palavra);
            if (seg.tipo === 'alternativa' && passo.nivel >= 4 && !nomes.has(r)) {
              nomes.set(r, palavra);
            }
          }
        }
      }
    }

    // nível informativo = o mais profundo que diz algo além de "Outros"
    let informativo = null;
    for (let i = cadeia.length - 1; i >= 0; i -= 1) {
      const uteis = cadeia[i].segmentos.filter((s) => s.tipo === 'alternativa' || s.tipo === 'restricao');
      if (uteis.length) {
        informativo = cadeia[i];
        break;
      }
    }

    folhas.set(codigo, { codigo, cadeia, contexto, nomes, negativos, informativo });
  }

  // raridade: termo que está em quase toda NCM não distingue mercadoria
  const df = new Map();
  for (const folha of folhas.values()) {
    for (const r of folha.contexto.keys()) df.set(r, (df.get(r) || 0) + 1);
  }
  const total = folhas.size || 1;

  // índice invertido pelos NOMES: só entra na disputa a NCM que CHAMA a
  // mercadoria pelo termo-núcleo do produto
  const porTermo = new Map();
  for (const folha of folhas.values()) {
    for (const r of folha.nomes.keys()) {
      if (!porTermo.has(r)) porTermo.set(r, []);
      porTermo.get(r).push(folha.codigo);
    }
  }

  _indice = {
    folhas,
    df,
    porTermo,
    total,
    idf: (r) => {
      const d = df.get(r);
      return d ? Math.log(total / d) : 0;
    },
  };
  return _indice;
}

/** Descrição do produto (+ colunas de apoio) → termos na ordem, sem repetir. */
function termosDoProduto(descricao, apoio = []) {
  const textos = [descricao, ...(Array.isArray(apoio) ? apoio : [apoio])];
  const out = [];
  const vistos = new Set();
  for (let i = 0; i < textos.length; i += 1) {
    for (const tk of tokenizar(textos[i])) {
      if (!ehSignificativo(tk)) continue;
      const r = radical(tk);
      if (vistos.has(r)) continue;
      vistos.add(r);
      out.push({ radical: r, palavra: tk, apoio: i > 0 });
    }
  }
  return out;
}

/** Só a subposição e o item delimitam mercadoria; a posição é enumeração. */
const NIVEL_RESTRINGE = 5;

/**
 * Restrição só vale para o bloco da alternativa que casou. Na posição 19.05,
 * "em folhas" qualifica "pastas secas…", não "pastelaria". Se outra alternativa
 * separa o match da restrição, a restrição não se aplica a este produto.
 */
function restricoesAplicaveis(passo, radicaisProduto, nucleos = null) {
  const segs = passo.segmentos;
  let matchIdx = -1;
  for (let i = 0; i < segs.length; i += 1) {
    if (segs[i].tipo === 'alternativa' && alternativaCasou(segs[i], radicaisProduto, nucleos)) {
      matchIdx = i;
      break;
    }
  }
  if (matchIdx < 0) {
    return segs.filter((s) => s.tipo === 'restricao');
  }
  const out = [];
  for (let i = 0; i < segs.length; i += 1) {
    if (segs[i].tipo !== 'restricao') continue;
    if (i < matchIdx) {
      out.push(segs[i]);
      continue;
    }
    let outraAlt = false;
    for (let j = matchIdx + 1; j < i; j += 1) {
      if (segs[j].tipo === 'alternativa') {
        outraAlt = true;
        break;
      }
    }
    if (!outraAlt) out.push(segs[i]);
  }
  return out;
}

/**
 * A NCM aceita o produto?
 *
 * A cadeia é lida como a norma manda: cada degrau tem de ser verdadeiro para
 * o produto, não só o último.
 *
 * · em toda SUBPOSIÇÃO/ITEM (nível ≥ 5) — e também no NÍVEL INFORMATIVO,
 *   mesmo que ele seja a posição de 4 dígitos:
 *     · se o degrau ENUMERA mercadorias, uma delas tem de ser o produto
 *       ("- Fósforo" não vira refrigerante só porque o item abaixo se chama
 *       "Vermelho");
 *     · cada RESTRIÇÃO do bloco da alternativa casada precisa de termo
 *       casado ("da extração do óleo" com "torta" bagaço);
 * · a posição de 4 dígitos só é cobrada quando é ela o nível informativo:
 *   fora disso a norma enumera famílias inteiras ("produtos de padaria,
 *   pastelaria ou da indústria de bolachas") e cobrar cada complemento dela
 *   reprovaria qualquer produto.
 */
/** Alguma alternativa do passo casou e contém o núcleo do produto. */
function alternativaComNucleoCasou(passo, radicaisProduto, nucleos) {
  if (!nucleos || !nucleos.size) return false;
  for (const seg of passo.segmentos) {
    if (seg.tipo !== 'alternativa') continue;
    if (!alternativaCasou(seg, radicaisProduto, nucleos)) continue;
    for (const g of seg.grupos) {
      for (const n of nucleos) {
        if (g.has(n)) return true;
      }
    }
  }
  return false;
}

/**
 * Núcleo no nível informativo (não basta aparecer na cadeia residual “Outros”).
 * Em enumerações longas, grupo só com o núcleo costuma ser fragmento
 * (“caixas para pó de arroz” → 42.02) — rejeita.
 */
function temNucleoNoInformativo(folha, buscaNucleo) {
  const inf = folha && folha.informativo;
  if (!inf || !buscaNucleo || !buscaNucleo.size) return false;

  const alts = inf.segmentos.filter((s) => s.tipo === 'alternativa');
  let achouBom = false;
  for (const seg of inf.segmentos) {
    if (seg.tipo !== 'alternativa' && seg.tipo !== 'restricao') continue;
    for (const g of seg.grupos) {
      for (const r of g.keys()) {
        if (!buscaNucleo.has(r)) continue;
        const fragmento = seg.tipo === 'alternativa' && g.size <= 1 && alts.length >= 15;
        if (!fragmento) achouBom = true;
      }
    }
  }
  return achouBom;
}

function nivelAceita(folha, radicaisProduto, nucleos = null) {
  const informativo = folha && folha.informativo;
  if (!informativo) return { ok: false, motivo: 'ncm_nivel_sem_texto' };

  for (const passo of folha.cadeia) {
    if (passo.nivel < NIVEL_RESTRINGE && passo !== informativo) continue;

    const alternativas = passo.segmentos.filter((s) => s.tipo === 'alternativa');
    if (
      alternativas.length
      && !alternativas.some((s) => alternativaCasou(s, radicaisProduto, nucleos))
    ) {
      return { ok: false, motivo: 'ncm_alternativa_nao_casou' };
    }
    for (const seg of restricoesAplicaveis(passo, radicaisProduto, nucleos)) {
      if (!algumTermoCasou(seg, radicaisProduto)) {
        // Restrição faltando (“com casca”) ainda OK se alternativa do passo
        // já casou com o núcleo (ovo sem dizer “casca”).
        if (alternativaComNucleoCasou(passo, radicaisProduto, nucleos)) continue;
        return { ok: false, motivo: 'ncm_restricao_nao_atendida', bloqueio: seg };
      }
    }
  }
  return { ok: true, motivo: 'ncm_nivel_ok' };
}

function scorePctDe(score) {
  return Math.round(Number(score || 0) * 100);
}

/**
 * Critério que o NOME de um produto nunca informa: embalagem, peso, teor,
 * grau, dimensão. Quando é isso que separa dois irmãos, a descrição não
 * decide — quem decide é o rótulo.
 */
const CRITERIOS_FORA_DO_NOME = new Set([
  'embalagem', 'embalagens', 'imediata', 'imediatas', 'conteudo', 'peso',
  'liquido', 'bruto', 'teor', 'grau', 'graus', 'brix', 'dimensao', 'dimensoes',
  'espessura', 'largura', 'comprimento', 'diametro', 'densidade',
  'concentracao', 'capacidade', 'potencia', 'tensao', 'volume', 'valor',
  'titulo', 'gramatura', 'granulometria', 'resistencia', 'percentagem',
]);

/** O que bloqueou o irmão é critério de rótulo, não de nome? */
function bloqueioForaDoNome(seg) {
  if (!seg) return false;
  for (const grupo of seg.grupos) {
    for (const r of grupo.keys()) {
      for (const criterio of CRITERIOS_FORA_DO_NOME) {
        if (radical(criterio) === r) return true;
      }
    }
  }
  return false;
}

/** Folha residual: o item de 8 dígitos é "Outros" e herda o nome de cima. */
function ehResidual(folha) {
  return Boolean(folha && folha.informativo && folha.informativo.nivel < 8);
}

function fmtNcm(codigo) {
  const d = String(codigo || '').replace(/\D/g, '');
  if (d.length !== 8) return '';
  return `${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6)}`;
}

/** Descrição oficial inteira (a prova): capítulo → posição → … → item. */
function descricaoOficialCompleta(folha) {
  return folha.cadeia
    .map((p) => String(p.texto || '').replace(/<[^>]*>/g, '').replace(/^[-\s]+/, '').trim())
    .filter(Boolean)
    .join(' › ');
}

/**
 * Cadeia TEC completa do NCM de 8 dígitos (capítulo › … › folha).
 * Vazio se código inválido ou fora da nomenclatura.
 */
function descricaoCadeiaTec(codigo) {
  const d = String(codigo || '').replace(/\D/g, '').slice(0, 8);
  if (d.length !== 8) return '';
  const folha = indiceTec().folhas.get(d);
  if (!folha) return '';
  return descricaoOficialCompleta(folha);
}

/**
 * Busca folhas cuja cadeia TEC contém o termo (não só o texto da folha).
 * Ex.: “arroz” acha 1006.30.21 (“Polido…”) porque o pai diz Arroz.
 * Ranking: posição/capítulo que NOMEIA o termo primeiro; menções
 * residuais (“exclusão do arroz”, “pó de arroz”) no fim.
 * Aceita plural simples (carne ↔ carnes).
 */
function buscarCodigosTecPorTexto(q, limit = 50) {
  const termo = semAcento(String(q || '').trim()).toLowerCase();
  if (termo.length < 2) return [];
  const max = Math.min(200, Math.max(1, Number(limit) || 50));
  const esc = termo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // carne casa “carne” e “carnes”; não exige palavra exata no plural
  const re = new RegExp(`(?:^|[^a-z0-9])${esc}s?(?:[^a-z0-9]|$)`, 'i');

  function nomeiaTermo(texto) {
    const limpo = semAcento(texto || '')
      .toLowerCase()
      .replace(/<[^>]*>/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return limpo === termo
      || limpo === `${termo}s`
      || limpo.startsWith(`${termo} `)
      || limpo.startsWith(`${termo}s `);
  }

  const scored = [];
  for (const [codigo, folha] of indiceTec().folhas) {
    const cadeia = semAcento(descricaoOficialCompleta(folha)).toLowerCase();
    if (!re.test(cadeia)) continue;

    let score = 3;
    for (const passo of folha.cadeia) {
      const t = semAcento(passo.texto || '').toLowerCase().replace(/<[^>]*>/g, '');
      if (!re.test(t)) continue;
      if (passo.nivel === 4 && nomeiaTermo(t)) {
        score = Math.min(score, 0);
      } else if (passo.nivel === 2 && nomeiaTermo(t)) {
        score = Math.min(score, 1);
      } else if (passo.nivel === 8 && nomeiaTermo(t)) {
        score = Math.min(score, 1);
      } else if (/exclusao|exceto|salvo|nao especificados/.test(t) && re.test(t)) {
        score = Math.min(score, 4);
      } else {
        score = Math.min(score, 2);
      }
    }
    scored.push({ codigo, score });
  }

  scored.sort((a, b) => a.score - b.score || a.codigo.localeCompare(b.codigo));
  // Se achou posição/capítulo que NOMEIA o termo (ex. 10.06 Arroz), não mistura
  // “pó de arroz” / “exclusão do arroz”.
  const melhor = scored.length ? scored[0].score : 99;
  const lista = melhor <= 1 ? scored.filter((x) => x.score <= 1) : scored;
  return lista.slice(0, max).map((x) => x.codigo);
}

/**
 * Sugere o NCM a partir do nome do produto.
 *
 * NUNCA devolve valor para gravar: quem chama continua com o NCM do cliente.
 *
 * @param {string} descricao descrição do produto (a do cliente)
 * @param {object} [opcoes]
 * @param {string[]} [opcoes.apoio] colunas de apoio da planilha (GRUPO,
 *   SUBGRUPO, LINHA, TIPO…), quando existirem
 * @param {string} [opcoes.ncmCliente] NCM que veio no cadastro — só para o
 *   alerta de capítulo; não influencia o casamento
 * @returns {{sugerido:string|null, sugeridoFmt:string|null, score:number,
 *            scorePct:number, por:string[], candidatos:Array, motivo:string,
 *            alertaCapitulo:boolean, validacaoCliente:object|null}}
 */
function sugerirNcm(descricao, opcoes = {}) {
  const { apoio = [], ncmCliente = '' } = opcoes || {};
  const vazio = (motivo, candidatos = [], validacaoCliente = null) => ({
    sugerido: null,
    sugeridoFmt: null,
    score: 0,
    scorePct: 0,
    por: [],
    candidatos,
    motivo,
    alertaCapitulo: false,
    validacaoCliente,
  });

  const idx = indiceTec();
  const termos = termosDoProduto(descricao, apoio);

  const sinonimosDe = (rad) => {
    const palavras = [];
    for (const [comercial, lista] of Object.entries(SINONIMOS_COMERCIAIS)) {
      if (radical(comercial) === rad) {
        for (const s of lista) palavras.push(s);
      }
    }
    return palavras;
  };

  // Núcleo: primeira palavra significativa da descrição (não apoio, não tamanho).
  const primeiro = termos.find((t) => !t.apoio && !PREFIXOS_NAO_NUCLEO.has(t.radical));
  if (!primeiro) return vazio('ncm_sem_nucleo');
  if (NUCLEO_INSUFICIENTE.has(primeiro.radical)) {
    return vazio('ncm_nucleo_insuficiente');
  }

  const descNorm = semAcento(descricao);
  let sinsNucleo = sinonimosDe(primeiro.radical)
    .map((p) => ({ radical: radical(p), palavra: p }))
    .filter((s) => idx.df.has(s.radical));
  let nucleoConhecido = idx.df.has(primeiro.radical);
  let forcarSoSinonimo = false;

  // Coca-Cola / “COCA KS ZERO” → bebidas, não folha de coca (12.11)
  if (primeiro.radical === radical('coca') && CTX_BEBIDA_COCA.test(descNorm)) {
    const viaBebida = ['bebidas', 'refrigerantes', 'gaseificadas']
      .map((p) => ({ radical: radical(p), palavra: p }))
      .filter((s) => idx.df.has(s.radical));
    if (viaBebida.length) {
      sinsNucleo = viaBebida;
      forcarSoSinonimo = true;
      nucleoConhecido = false;
    }
  }

  // Água com gás / tônica → gaseificadas (22.01 / 22.02)
  if (
    (primeiro.radical === radical('agua') || primeiro.radical === radical('aguas'))
    && /\b(gas|gaseif|tonica|mineral|com gas|sem gas)\b/.test(descNorm)
  ) {
    for (const p of ['gaseificadas', 'gaseificada', 'aguas']) {
      const r = radical(p);
      if (idx.df.has(r) && !sinsNucleo.some((s) => s.radical === r)) {
        sinsNucleo.push({ radical: r, palavra: p });
      }
    }
  }

  if (!nucleoConhecido && !sinsNucleo.length) {
    const aprox = candidatosAproximados(descricao, apoio, idx)
      .filter((c) => {
        const f = idx.folhas.get(c.ncm);
        return f && !nucleoHomografoFalso(f, new Set([primeiro.radical]), descricao);
      });
    return vazio('ncm_aproximacao', aprox);
  }

  // Radicais do produto + sinônimos TEC (para passar nas alternativas da norma)
  const radicaisProduto = new Set();
  for (const t of termos) {
    if (idx.df.has(t.radical)) radicaisProduto.add(t.radical);
    for (const s of sinonimosDe(t.radical)) {
      const r = radical(s);
      if (idx.df.has(r)) radicaisProduto.add(r);
    }
  }
  for (const s of sinsNucleo) radicaisProduto.add(s.radical);

  const buscaNucleo = forcarSoSinonimo
    ? new Set(sinsNucleo.map((s) => s.radical))
    : new Set([primeiro.radical, ...sinsNucleo.map((s) => s.radical)]);
  // Sinônimo comercial (torta→pastelaria) ou marca forçada (coca→bebida):
  // o nome comercial não dilui / não puxa homônimo da TEC.
  const usouSinonimo = forcarSoSinonimo || sinsNucleo.length > 0;
  const pesoEstrutural = usouSinonimo
    ? sinsNucleo.map((s) => ({ radical: s.radical, palavra: s.palavra }))
    : (nucleoConhecido
      ? [{ radical: primeiro.radical, palavra: primeiro.palavra }]
      : []);
  const denom = pesoEstrutural.reduce((s, t) => s + idx.idf(t.radical), 0);
  if (!denom) return vazio('ncm_termos_sem_peso');

  const pontuarCodigo = (codigo) => {
    const folha = idx.folhas.get(codigo);
    if (!folha) return null;

    if (nucleoHomografoFalso(folha, buscaNucleo, descricao)) return null;

    // Sinônimo comercial → só capítulos de mercadoria (01–24); fora = máquina etc.
    if (usouSinonimo) {
      const cap = Number(codigo.slice(0, 2));
      if (cap < 1 || cap > 24) return null;
      if (textoSentidoBagaco((folha.informativo && folha.informativo.texto) || '')) return null;
    }

    // "Misturas/pastas para preparação de pastelaria" ≠ produto acabado
    if (
      textoExigeFormaPreparo((folha.informativo && folha.informativo.texto) || '')
      && ![...radicaisProduto].some((r) => RADICAIS_FORMA_PREPARO.has(r))
    ) {
      return null;
    }

    for (const r of radicaisProduto) {
      if (folha.negativos.has(r)) return null;
    }

    const aceita = nivelAceita(folha, radicaisProduto, buscaNucleo);
    if (!aceita.ok) return null;

    if (!temNucleoNoInformativo(folha, buscaNucleo)) return null;

    let num = 0;
    const por = [];
    for (const t of pesoEstrutural) {
      if (folha.contexto.has(t.radical) || folha.nomes.has(t.radical)) {
        num += idx.idf(t.radical);
        if (!por.includes(t.palavra)) por.push(t.palavra);
      }
    }
    if (usouSinonimo && !por.includes(primeiro.palavra)) {
      por.unshift(primeiro.palavra);
    }
    if (!por.length) return null;

    const score = Number((num / denom).toFixed(4));
    return {
      ncm: codigo,
      ncmFmt: fmtNcm(codigo),
      descricaoOficial: descricaoOficialCompleta(folha),
      nivel: folha.informativo ? folha.informativo.nivel : 0,
      score,
      scorePct: scorePctDe(score),
      por,
      residual: ehResidual(folha),
      nucleoNoInformativo: true,
    };
  };

  const codigos = new Set();
  for (const r of buscaNucleo) {
    for (const c of idx.porTermo.get(r) || []) codigos.add(c);
  }

  const pontuados = [];
  for (const codigo of codigos) {
    const p = pontuarCodigo(codigo);
    if (p) pontuados.push(p);
  }

  // Preferir: núcleo no informativo → capítulo coerente → score → nível → residual → código
  pontuados.sort((a, b) => (
    Number(b.nucleoNoInformativo) - Number(a.nucleoNoInformativo)
    || bonusCapituloNucleo(b.ncm, buscaNucleo) - bonusCapituloNucleo(a.ncm, buscaNucleo)
    || b.score - a.score
    || b.nivel - a.nivel
    || Number(b.residual) - Number(a.residual)
    || a.ncm.localeCompare(b.ncm)
  ));
  const lista = pontuados.slice(0, MAX_CANDIDATOS).map((p) => ({
    ncm: p.ncm,
    ncmFmt: p.ncmFmt,
    descricaoOficial: p.descricaoOficial,
    score: p.score,
    scorePct: p.scorePct,
    por: p.por,
  }));

  const ncmCli = String(ncmCliente || '').replace(/\D/g, '').slice(0, 8);
  let validacaoCliente = null;
  if (ncmCli.length === 8) {
    const folhaCli = idx.folhas.get(ncmCli);
    if (folhaCli) {
      const pontuadoCli = pontuarCodigo(ncmCli);
      if (pontuadoCli) {
        const score = pontuadoCli.score;
        validacaoCliente = {
          ncm: ncmCli,
          score,
          scorePct: scorePctDe(score),
          ok: false, // preenchido após escolher sugerido
        };
      } else {
        // Folha existe mas não passa nos filtros — score 0 (nome×NCM diverge)
        validacaoCliente = { ncm: ncmCli, score: 0, scorePct: 0, ok: false };
      }
    } else {
      validacaoCliente = null;
    }
  }

  const fecharValidacao = (sugerido) => {
    if (!validacaoCliente) return null;
    const score = validacaoCliente.score;
    const mesmo = Boolean(sugerido) && validacaoCliente.ncm === sugerido;
    const scoreAlto = score >= 0.9;
    return {
      ...validacaoCliente,
      ok: score >= LIMIAR && (mesmo || scoreAlto || !sugerido),
    };
  };

  const melhor = pontuados[0];
  if (!melhor) {
    const aprox = candidatosAproximados(descricao, apoio, idx);
    if (aprox.length) return vazio('ncm_aproximacao', aprox, fecharValidacao(null));
    return vazio('ncm_sem_candidato', lista, fecharValidacao(null));
  }
  if (melhor.score < LIMIAR) {
    const aprox = candidatosAproximados(descricao, apoio, idx)
      .filter((c) => {
        const f = idx.folhas.get(c.ncm);
        return f && !nucleoHomografoFalso(f, buscaNucleo, descricao);
      });
    const merge = [...lista];
    for (const a of aprox) {
      if (!merge.some((m) => m.ncm === a.ncm)) merge.push(a);
    }
    return vazio('ncm_abaixo_do_limiar', merge.slice(0, MAX_CANDIDATOS), fecharValidacao(null));
  }

  const segundo = pontuados[1];
  if (segundo && segundo.score >= melhor.score) {
    // Empate no score: desempata só se houver um único no nível mais específico
    // (ex.: 2208.70 “Licores” vence 2208.90 “Outros”). Residual sozinho no
    // topo ainda vale; senão devolve candidatos sem escolher.
    const empatados = pontuados.filter((p) => p.score >= melhor.score);
    const maxNivel = Math.max(...empatados.map((p) => p.nivel));
    const noTopo = empatados.filter((p) => p.nivel === maxNivel);
    if (noTopo.length === 1) {
      const unico = noTopo[0];
      const capCliente = ncmCli.slice(0, 2);
      const alertaCapitulo = Boolean(capCliente) && capCliente !== unico.ncm.slice(0, 2);
      return {
        sugerido: unico.ncm,
        sugeridoFmt: unico.ncmFmt,
        score: unico.score,
        scorePct: unico.scorePct,
        por: unico.por,
        candidatos: lista,
        motivo: 'ncm_sugestao_ok',
        alertaCapitulo,
        validacaoCliente: fecharValidacao(unico.ncm),
      };
    }
    return vazio('ncm_empate', lista, fecharValidacao(null));
  }

  const capCliente = ncmCli.slice(0, 2);
  const alertaCapitulo = Boolean(capCliente) && capCliente !== melhor.ncm.slice(0, 2);

  return {
    sugerido: melhor.ncm,
    sugeridoFmt: melhor.ncmFmt,
    score: melhor.score,
    scorePct: melhor.scorePct,
    por: melhor.por,
    candidatos: lista,
    motivo: 'ncm_sugestao_ok',
    alertaCapitulo,
    validacaoCliente: fecharValidacao(melhor.ncm),
  };
}

/**
 * Sugestão para uma linha já classificada: só faz sentido quando existe
 * descrição. O NCM do cliente entra apenas para o alerta de capítulo — e a
 * sugestão nunca substitui o valor dele.
 */
function sugestaoNcmDoItem(descricao, ncmCliente, apoio) {
  if (!String(descricao || '').trim()) return null;
  return sugerirNcm(descricao, { apoio: apoio || [], ncmCliente: ncmCliente || '' });
}

module.exports = {
  sugerirNcm,
  sugestaoNcmDoItem,
  descricaoCadeiaTec,
  buscarCodigosTecPorTexto,
  indiceTec,
  segmentar,
  termosDoProduto,
  nivelAceita,
  radical,
};
