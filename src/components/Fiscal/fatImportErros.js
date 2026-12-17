/**
 * Agrupa e traduz arquivos do preview que não entram como nota nova.
 * Linguagem pro contador: deixar claro o que é esperado vs o que precisa conferir.
 */

/** @typedef {{ key: string, titulo: string, texto: string, veredito: string, tom: 'info'|'aviso' }} GrupoErroMeta */

/** @type {Record<string, GrupoErroMeta>} */
export const METAS = {
  evento_sefaz: {
    key: 'evento_sefaz',
    titulo: 'Protocolos SEFAZ (CC-e e similares)',
    texto:
      'Não são venda. Carta de correção e outros eventos auxiliares ficam de fora de propósito. '
      + 'Cancelamento de NF-e/NFC-e (110111), se vier no lote, o sistema aplica na nota — não aparece aqui como falha.',
    veredito: 'Pode ignorar — nada falhou',
    tom: 'info',
  },
  sat_canc: {
    key: 'sat_canc',
    titulo: 'Cancelamento SAT (ADC… / CFeCanc)',
    texto:
      'É o cancelamento do cupom, não uma venda nova. Se o cupom (AD…/CFe…) estiver no mesmo lote ou já no fat, '
      + 'o sistema cancela pela chave. Se apareceu aqui com erro, falta o cupom original no lote/banco.',
    veredito: 'Cancelamento — não é falha do importador',
    tom: 'info',
  },
  entrada_propria: {
    key: 'entrada_propria',
    titulo: 'NF-e de entrada / devolução (emitida pela empresa)',
    texto:
      'A empresa emitiu como entrada, não como venda. Por regra, não conta como receita do faturamento. '
      + 'O XML foi lido e descartado de propósito.',
    veredito: 'Pode ignorar — regra do sistema',
    tom: 'info',
  },
  inutilizacao: {
    key: 'inutilizacao',
    titulo: 'Inutilização de numeração',
    texto:
      'Só anula números de NF-e que não foram usados. Não há venda nesse arquivo.',
    veredito: 'Pode ignorar — nada a lançar',
    tom: 'info',
  },
  protocolo: {
    key: 'protocolo',
    titulo: 'Protocolo ou recibo do portal fiscal',
    texto:
      'O arquivo foi reconhecido como recibo de processamento, sem os dados completos de uma nota. '
      + 'Ele não gera uma venda nova; procure o XML autorizado correspondente.',
    veredito: 'Auxiliar conhecido — não há nota para importar neste arquivo',
    tom: 'info',
  },
  nao_fiscal: {
    key: 'nao_fiscal',
    titulo: 'Planilha ou relatório com extensão XML',
    texto:
      'O conteúdo foi reconhecido como planilha/HTML, não como documento fiscal. '
      + 'A extensão é .xml, mas não há estrutura de NFS-e, NF-e/NFC-e ou CF-e SAT.',
    veredito: 'Arquivo não fiscal conhecido — não entra no faturamento',
    tom: 'info',
  },
  distdfe: {
    key: 'distdfe',
    titulo: 'Pacote de distribuição DF-e',
    texto:
      'É um envelope da consulta SEFAZ com documentos compactados, não uma nota unitária pronta para este importador. '
      + 'Use a integração SEFAZ ou extraia os documentos internos.',
    veredito: 'Envelope conhecido — não importar como nota solta',
    tom: 'info',
  },
  cte: {
    key: 'cte',
    titulo: 'CT-e — transporte de carga (mod. 57)',
    texto:
      'É frete, não venda de loja/serviço local. Reconhecido de propósito e fica fora do fat. '
      + 'Se a empresa for transportadora, no futuro dá para lançar como receita de frete.',
    veredito: 'Reconhecido — não entra na receita hoje',
    tom: 'info',
  },
  mdfe: {
    key: 'mdfe',
    titulo: 'MDF-e — manifesto de viagem',
    texto:
      'Só lista documentos da viagem. Nunca é receita — pode ignorar sempre.',
    veredito: 'Pode ignorar — nada a lançar',
    tom: 'info',
  },
  bpe: {
    key: 'bpe',
    titulo: 'BP-e — bilhete de passagem',
    texto:
      'Passagem de passageiros. Fora do fat de varejo/serviço. Estrutura pronta se a carteira tiver esse nicho.',
    veredito: 'Reconhecido — não entra na receita hoje',
    tom: 'info',
  },
  nfcom: {
    key: 'nfcom',
    titulo: 'NFCom — telecom / comunicação (mod. 62)',
    texto:
      'Nota de comunicação. Fora do fat típico do escritório; detector já identifica no ZIP.',
    veredito: 'Reconhecido — não entra na receita hoje',
    tom: 'info',
  },
  nf3e: {
    key: 'nf3e',
    titulo: 'NF3-e — energia elétrica',
    texto: 'Documento de concessionária de energia. Não é faturamento do cliente do escritório.',
    veredito: 'Pode ignorar',
    tom: 'info',
  },
  nfae: {
    key: 'nfae',
    titulo: 'NFA-e — nota avulsa',
    texto: 'Nota avulsa estadual (caso raro). Hoje não importa automaticamente.',
    veredito: 'Reconhecido — fora do import automático',
    tom: 'info',
  },
  ad_sat: {
    key: 'ad_sat',
    titulo: 'SAT em pacote que não abriu',
    texto:
      'Conteúdo ilegível (tipo Base64/compactado), não o XML &lt;CFe&gt;. '
      + 'Atenção: a maioria dos AD… do PDV já vem aberta e importa normal — estes da lista é que não abriram.',
    veredito: 'Conferir estes arquivos',
    tom: 'aviso',
  },
  outro_cnpj: {
    key: 'outro_cnpj',
    titulo: 'XML de outro CNPJ',
    texto:
      'Prestador/emitente ou tomador não é a empresa aberta agora. '
      + 'Confira se escolheu a empresa certa; senão, pode ignorar.',
    veredito: 'Conferir empresa ou ignorar',
    tom: 'aviso',
  },
  formato_nao_compativel: {
    key: 'formato_nao_compativel',
    titulo: 'Formato de XML ainda não compatível',
    texto:
      'O importador não reconheceu este formato com segurança. O arquivo pode conter notas fiscais, '
      + 'portanto nenhuma delas foi importada e o arquivo não deve ser ignorado. Chame o suporte para analisarmos o layout.',
    veredito: 'Não importado — envie ao suporte para implementar o formato',
    tom: 'aviso',
    suporte: true,
  },
  arquivo_vazio: {
    key: 'arquivo_vazio',
    titulo: 'Arquivo vazio ou corrompido',
    texto:
      'O arquivo não contém nenhuma estrutura XML utilizável. Exporte novamente no sistema emissor; '
      + 'não há layout fiscal para implementar neste conteúdo.',
    veredito: 'Não importado — exporte o arquivo novamente',
    tom: 'aviso',
  },
  relatorio_fiscal: {
    key: 'relatorio_fiscal',
    titulo: 'Relatório fiscal — não é XML individual de nota',
    texto:
      'O arquivo é um relatório tabular do portal fiscal. Ele pode listar notas, mas não possui a estrutura '
      + 'individual necessária para importá-las. Exporte os XMLs das NFS-e.',
    veredito: 'Não importado — obtenha os XMLs individuais das notas',
    tom: 'aviso',
  },
  conteudo_incompleto: {
    key: 'conteudo_incompleto',
    titulo: 'XML reconhecido, mas com conteúdo incompleto',
    texto:
      'O layout é compatível, porém este documento não possui todos os campos obrigatórios. '
      + 'Ele foi bloqueado e os demais documentos válidos do lote continuam visíveis.',
    veredito: 'Não importado — confira ou exporte novamente este documento',
    tom: 'aviso',
  },
  sem_data: {
    key: 'sem_data',
    titulo: 'NFS-e sem data de emissão',
    texto:
      'O XML de serviço veio sem data utilizável. Use o botão neste card se a pasta tiver '
      + 'ano/mês (ex. 2026/01) ou só o mês (ex. 02 — o ano vem do filtro do painel ou do ano atual). '
      + 'O sistema classifica emitida/tomada e não duplica.',
    veredito: null,
    tom: 'aviso',
  },
  cnpj_cadastro: {
    key: 'cnpj_cadastro',
    titulo: 'Empresa sem CNPJ no cadastro',
    texto: 'Corrija o CNPJ da empresa no sistema e importe de novo. Sem isso o classificador não sabe se a nota é dela.',
    veredito: 'Corrigir cadastro',
    tom: 'aviso',
  },
  duplicada: {
    key: 'duplicada',
    titulo: 'Já estavam no faturamento',
    texto:
      'Essas notas/cupons já tinham sido gravados (o backend confirmou após analisar o XML). '
      + 'O sistema não duplica na gravação. Cancelamento que ainda precisa aplicar não fica só neste grupo.',
    veredito: 'Tudo certo — já no banco',
    tom: 'info',
  },
  outro: {
    key: 'outro',
    titulo: 'Outros arquivos fora da lista',
    texto:
      'Não entraram como nota nova. Abra “Ver arquivos” se quiser o detalhe. '
      + 'As notas válidas do preview acima seguem normalmente.',
    veredito: 'Conferir se precisar',
    tom: 'aviso',
  },
};

/**
 * @param {object} it — item de preview (status erro/duplicada)
 * @returns {string}
 */
export function chaveGrupoErroImport(it) {
  const status = String(it?.status || '');
  if (status === 'duplicada') return 'duplicada';

  // Preview já manda grupoErro do detector de modelos extras
  const grupoExtra = it?.modeloExtra?.grupoErro || it?.grupoErro;
  if (grupoExtra && METAS[grupoExtra]) return grupoExtra;

  const motivo = String(it?.motivo || '');
  const arquivo = String(it?.arquivo || '');
  const tipo = String(it?.tipoLabel || '');
  const formato = String(it?.formato || '');
  const blob = `${tipo}\n${motivo}\n${arquivo}\n${formato}`;

  if (
    /Evento:\s*/i.test(tipo)
    || /protocolo de .+ \(evento SEFAZ\)/i.test(motivo)
    || /procEventoNFe/i.test(arquivo)
    || (/NFeDFe/i.test(arquivo) && /cancel|evento SEFAZ|carta de corre/i.test(motivo + tipo))
  ) {
    return 'evento_sefaz';
  }
  if (
    /CFeCanc|cancelamento SAT|SAT:\s*cancelamento/i.test(blob)
    || /^ADC/i.test(pathBase(arquivo))
  ) {
    return 'sat_canc';
  }
  if (/entrada emitida pela própria/i.test(motivo)) return 'entrada_propria';
  if (/ped-inu|inutNFe|inutiliz|Inutilização de numeração/i.test(blob) || /INUTILIZAR/i.test(motivo)) {
    return 'inutilizacao';
  }
  if (/CT-e|Conhecimento de Transporte|Evento CT-e|formato['"]?\s*:\s*['"]?cte/i.test(blob) || formato === 'cte' || formato === 'evento_cte') {
    return 'cte';
  }
  if (/MDF-e|Manifesto|formato['"]?\s*:\s*['"]?mdfe/i.test(blob) || formato === 'mdfe') return 'mdfe';
  if (/BP-e|Bilhete de Passagem|formato['"]?\s*:\s*['"]?bpe/i.test(blob) || formato === 'bpe') return 'bpe';
  if (/NFCom|comunicação \(mod\. 62\)|formato['"]?\s*:\s*['"]?nfcom/i.test(blob) || formato === 'nfcom') {
    return 'nfcom';
  }
  if (/NF3-e|energia elétrica|formato['"]?\s*:\s*['"]?nf3e/i.test(blob) || formato === 'nf3e') return 'nf3e';
  if (/NFA-e|Nota Fiscal Avulsa|formato['"]?\s*:\s*['"]?nfae/i.test(blob) || formato === 'nfae') return 'nfae';
  if (
    /^AD/i.test(pathBase(arquivo))
    && /Base64|compactad|pacote ilegível|não abriu como XML/i.test(motivo + tipo)
  ) {
    return 'ad_sat';
  }
  if (/XML de outro CNPJ/i.test(motivo)) return 'outro_cnpj';
  if (/Empresa sem CNPJ válido/i.test(motivo)) return 'cnpj_cadastro';
  if (/arquivo vazio ou corrompido|conteúdo vazio/i.test(motivo)) return 'arquivo_vazio';
  if (/relatório fiscal SEGISS|não é XML individual de nota/i.test(blob)) return 'relatorio_fiscal';
  if (/sem data de emissão|XML sem data|data da pasta/i.test(motivo) || it?.podeImportarComDataPasta) {
    return 'sem_data';
  }
  if (/não reconhecido|formato desconhecido|formato não suportado|XML inválido|falha.*XML/i.test(motivo)) {
    return 'formato_nao_compativel';
  }
  // Depois dos auxiliares e erros de negócio conhecidos acima, um XML que o preview
  // não conseguiu classificar é incompatibilidade — nunca autorização para ignorar.
  if (status === 'erro' || /\.xml$/i.test(pathBase(arquivo))) return 'formato_nao_compativel';
  return 'outro';
}

function pathBase(nome) {
  const s = String(nome || '');
  const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  return i >= 0 ? s.slice(i + 1) : s;
}

/**
 * @param {object[]} itens — previewErr e/ou previewDup
 * @returns {{ key: string, titulo: string, texto: string, veredito: string, tom: string, qtd: number, arquivos: string[], motivos: string[] }[]}
 */
export function agruparErrosImport(itens) {
  const map = new Map();
  for (const it of itens || []) {
    const key = chaveGrupoErroImport(it);
    const meta = METAS[key] || METAS.outro;
    if (!map.has(key)) {
      map.set(key, {
        key,
        titulo: meta.titulo,
        texto: meta.texto,
        veredito: meta.veredito,
        tom: meta.tom,
        suporte: !!meta.suporte,
        qtd: 0,
        arquivos: [],
        itens: [],
        motivos: [],
      });
    }
    const g = map.get(key);
    g.qtd += 1;
    if (g.itens.length < 80) g.itens.push(it);
    const arq = pathBase(it.arquivo) || '(sem nome)';
    if (g.arquivos.length < 40) g.arquivos.push(arq);
    const mot = String(it.motivo || '').trim();
    if (mot && !g.motivos.includes(mot) && g.motivos.length < 5) g.motivos.push(mot);
  }

  const ordem = [
    'evento_sefaz',
    'sat_canc',
    'cte',
    'mdfe',
    'bpe',
    'nfcom',
    'nf3e',
    'nfae',
    'ad_sat',
    'entrada_propria',
    'inutilizacao',
    'protocolo',
    'nao_fiscal',
    'distdfe',
    'outro_cnpj',
    'sem_data',
    'arquivo_vazio',
    'relatorio_fiscal',
    'conteudo_incompleto',
    'formato_nao_compativel',
    'cnpj_cadastro',
    'duplicada',
    'outro',
  ];
  return [...map.values()].sort(
    (a, b) => ordem.indexOf(a.key) - ordem.indexOf(b.key) || b.qtd - a.qtd
  );
}
