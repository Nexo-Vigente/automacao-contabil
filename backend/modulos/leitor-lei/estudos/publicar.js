/**
 * 🚪 O QUE DO ESTUDO PODE SER MOSTRADO.
 *
 * Os JSONs auditados são arquivo de trabalho: junto com a tese, carregam a máquina que
 * a produziu — versão de filtro, rito da sessão, estado de fila da auditoria, nome do
 * arquivo, hash do trecho, marcador de `vira_flag`. Nada disso é estudo; é bastidor.
 * Mostrar tudo transformou a tela num dump: apareceram na tela do cliente coisas como
 * `a_classificar_na_auditoria` no lugar do papel de um artigo correlacionado.
 *
 * Este módulo é o portão. A regra é **allowlist**: sai o que está declarado como
 * publicável; o resto fica no arquivo. Quando a dúvida for de conteúdo (esta frase é
 * tese ou é anotação?), a saída é não publicar — reter algo útil custa uma linha nova
 * aqui; publicar bastidor custa credibilidade na frente do cliente.
 *
 * Onde mexer quando quiser liberar mais: `COLUNA_PUBLICA` (tabelas) e `CAMPO_INTERNO`.
 */
'use strict';

/**
 * Colunas de tabela que podem ir para a tela, com o nome que o leitor vê.
 *
 * O que ficou de fora e por quê: `filtro_versao`, `rito`, `leitura_pdf`, `porque_mapa`,
 * `tratamento_sem_porta`, `tratamento_sem_cnae_claro`, `vira_flag`, `filtro3_intelectual`,
 * `filtro3_natureza`, `origem_conselho`, `lista_veio_de`, `veredito`, `fontes`, `status`
 * — são o método e o estado da auditoria, não a conclusão dela.
 */
const COLUNA_PUBLICA = {
  /* mapas de atividade */
  cnae: 'CNAE',
  forma: 'Código',
  concla: 'Atividade (CONCLA)',
  descricao_orgao: 'Como o conselho descreve',
  nome_completo: 'Atividade',
  item_lc116: 'Item LC 116',
  item_lc116_nome: 'Serviço (LC 116)',
  cClassTrib: 'cClassTrib',
  cClassTrib_nome: 'Classificação tributária',

  /* mapa por profissão */
  inciso: 'Inciso',
  nome: 'Profissão',
  orgao: 'Conselho',

  /* listas de anexo e produto */
  item: 'Item',
  descricao: 'Descrição legal',
  anexo: 'Anexo',
  redutor: 'Redutor',
  rotulo: 'Efeito',
  fator: 'Fator',
  condicao: 'Condição',
  ncm: 'NCM',
  nbs: 'NBS',
  valor: 'Valor',
  titulo: 'Título',
  artigo: 'Artigo',
  artigo_efeito: 'Artigo',
  papel: 'Papel',
};

/** Campos que nunca saem da ficha, mesmo dentro de um bloco publicável. */
const CAMPO_INTERNO = new Set([
  /* `resumo` é "1 · 3 · 36" — a mesma contagem que as sub-listas já dizem por extenso
     logo abaixo, e sem o rótulo que a torna legível. Repetir número solto é ruído. */
  'resumo',
  'plugado_no_motor',
  'status_auditoria',
  'origem_migracao',
  'fonte_catalogo',
  'fonte_decisoes',
  'gerado_como',
  'schema',
  'sha256_trecho',
  'filtro_versao',
  'rito',
  'leitura_pdf',
  'porque_mapa',
  'vira_flag',
  'lista_veio_de',
  'veredito',
  /* `porque` é o raciocínio interno — "Filtros aplicados (rito §9 — fórmula inteira)",
     "origem conselho: registro (peso fraco)". `tesev2` diz a mesma conclusão em texto
     escrito para ser lido de fora, e existe nas 1.450 linhas do art. 127 sem uma única
     menção a rito, peso ou filtro. Publica-se a tese; o rito fica no arquivo. */
  'porque',
]);

/** Os campos de prosa longa que a tela publica, com o nome que o leitor vê. */
const PROSA_PUBLICA = {
  tesev2: 'A tese',
  texto: 'Texto',
  descricao: 'Descrição',
};

/**
 * Marcadores de estado interno que aparecem como se fossem conteúdo.
 *
 * `a_classificar_na_auditoria` é o caso que motivou isto: é o "ainda não olhamos", e
 * chegou à tela do cliente ocupando o lugar da relação entre dois artigos. Frase em
 * snake_case sem espaço quase sempre é chave de máquina, não texto redigido.
 */
const MARCADOR_INTERNO = /^(a_classificar|nao_auditado|não_auditado|pendente|a_definir|indefinido|sem_dado|nao_aplicavel|tbd|todo)(_|$)/i;

function ehMarcadorInterno(valor) {
  if (typeof valor !== 'string') return false;
  const v = valor.trim();
  if (!v) return true;
  if (MARCADOR_INTERNO.test(v)) return true;
  /* Token único em snake_case, sem espaço e sem pontuação: chave, não frase. */
  return /^[a-z0-9]+(_[a-z0-9]+){1,}$/.test(v);
}

/** snake_case vira frase legível; texto já redigido passa intacto. */
function humanizar(valor) {
  if (typeof valor !== 'string') return valor;
  const v = valor.trim();
  if (!v || v.includes(' ')) return v;
  if (!/_/.test(v)) return v;
  const frase = v.replace(/_/g, ' ');
  return frase.charAt(0).toUpperCase() + frase.slice(1);
}

/** Texto publicável, ou null quando é marcador interno. */
function texto(valor) {
  if (valor == null) return null;
  const v = String(valor).trim();
  if (!v || ehMarcadorInterno(v)) return null;
  return v;
}

/** Lista publicável: sem marcador interno, sem repetido, sem vazio. */
function lista(valores) {
  if (!Array.isArray(valores)) return [];
  const vistos = new Set();
  const saida = [];
  for (const v of valores) {
    const t = texto(typeof v === 'string' ? v : v && (v.texto || v.descricao));
    if (!t || vistos.has(t)) continue;
    vistos.add(t);
    saida.push(t);
  }
  return saida;
}

/** As colunas de uma tabela que vão para a tela, já com rótulo humano. */
function colunasPublicas(colunas) {
  return (colunas || [])
    .filter((c) => COLUNA_PUBLICA[c.chave] && !CAMPO_INTERNO.has(c.chave))
    .map((c) => ({ ...c, rotulo: COLUNA_PUBLICA[c.chave] }));
}

/** Uma linha de tabela reduzida às colunas publicáveis (mantendo `_i`/`_longos`/`_listas`). */
function linhaPublica(linha) {
  const saida = {};
  for (const [chave, valor] of Object.entries(linha || {})) {
    if (chave.startsWith('_')) {
      saida[chave] = valor;
      continue;
    }
    if (!COLUNA_PUBLICA[chave] || CAMPO_INTERNO.has(chave)) continue;
    saida[chave] = typeof valor === 'string' ? humanizar(valor) : valor;
  }
  /* Sub-lista aberta também passa pelo portão, item a item. */
  if (saida._inline && typeof saida._inline === 'object') {
    const limpo = {};
    for (const [chave, itens] of Object.entries(saida._inline)) {
      if (!Array.isArray(itens)) continue;
      const linhas = itens.map(linhaPublica).filter((l) => Object.keys(l).some((k) => !k.startsWith('_')));
      if (linhas.length) limpo[chave] = linhas;
    }
    if (Object.keys(limpo).length) saida._inline = limpo;
    else delete saida._inline;
  }
  if (Array.isArray(saida._longos)) {
    /* `porque` e `tesev2` são a tese — o que este módulo mais quer publicar. */
    saida._longos = saida._longos.filter((c) => !CAMPO_INTERNO.has(c));
    if (!saida._longos.length) delete saida._longos;
  }
  return saida;
}

/** Uma linha aberta (com a prosa) reduzida ao que é publicável. */
function linhaAbertaPublica(linha) {
  const saida = {};
  for (const [chave, valor] of Object.entries(linha || {})) {
    if (chave === '_i' || chave === '_colecoes') {
      saida[chave] = valor;
      continue;
    }
    if (CAMPO_INTERNO.has(chave)) continue;
    /* Prosa longa: sai inteira, mas só a que é escrita para ser lida de fora. */
    if (typeof valor === 'string' && valor.length > 200) {
      if (PROSA_PUBLICA[chave]) saida[chave] = valor;
      continue;
    }
    if (!COLUNA_PUBLICA[chave]) continue;
    saida[chave] = typeof valor === 'string' ? humanizar(valor) : valor;
  }
  return saida;
}

/**
 * Rótulo humano das coleções do corpus. O nome no arquivo é chave de máquina
 * (`profissoes`, `excluido`, `bloco_calculo`); na tela precisa ser nome.
 */
const ROTULO_LISTA = {
  profissoes: 'Profissões mapeadas',
  anexos: 'Anexos',
  itens: 'Itens do anexo',
  entra: 'Entram',
  duvida: 'Em dúvida',
  excluido: 'Fora do mapa',
  blocos: 'Atividades mapeadas',
  bloco_calculo: 'Atividades mapeadas',
  adicionais_do_estudo_fora_da_ponte_positiva: 'Atividades adicionais',
  exclusoes_por_operacao_sem_cnae_automatico: 'Exclusões por operação',
};

function rotuloDeLista(chave) {
  return ROTULO_LISTA[chave] || humanizar(String(chave || ''));
}

/**
 * Pendência de roadmap interno não é pendência do estudo.
 *
 * A auditoria usa o campo `pendencias` para duas coisas diferentes: o que o contador
 * precisa confirmar no caso concreto (estudo, publicável) e o que falta na nossa fila
 * — "manter desligado do motor até deliberação", "integração ao motor bloqueada",
 * "ainda não plugado no catálogo/PDF". Só a primeira interessa a quem lê; a segunda é
 * combinado de casa e sai da tela. São 46+32+30+28 ocorrências das internas no corpus.
 */
const PENDENCIA_INTERNA = /\b(motor|integra(ç|c)(ã|a)o ao|deliberaç(ã|a)o|catálogo v2|catalogo v2|plugad|desligado|bloqueada at(é|e)|PDF)\b/i;

function pendenciaPublicavel(texto) {
  return !!texto && !PENDENCIA_INTERNA.test(texto);
}

module.exports = {
  PROSA_PUBLICA,
  ROTULO_LISTA,
  rotuloDeLista,
  pendenciaPublicavel,
  COLUNA_PUBLICA,
  CAMPO_INTERNO,
  ehMarcadorInterno,
  humanizar,
  texto,
  lista,
  colunasPublicas,
  linhaPublica,
  linhaAbertaPublica,
};
