/**
 * Tabela CFOP de saída (grupos 5.000 / 6.000 / 7.000).
 * Fonte única: `reforma-anexo-cfop` e `reforma-ncm` consomem daqui (antes era espelho copiado).
 *
 * Natureza de cada CFOP (**não é** o Anexo do Simples):
 *   'I'           → venda de mercadoria adquirida/recebida de terceiros (revenda)
 *   'II'          → venda de produção do estabelecimento (origem no emitente)
 *   'servico'     → prestação de serviço em documento de mercadoria (CT-e, comunicação, ISSQN)
 *   'nao_receita' → transferência, devolução, remessa, retorno, ativo imobilizado, baixa de
 *                   estoque, lançamento de ajuste — NÃO é receita bruta (LC 123/2006 art. 3º §1º
 *                   c/c Res. CGSN 140/2018 art. 2º §4º/§5º)
 *   null          → fora do mapa (gap → auditoria; nunca some da base em silêncio)
 *
 * Anexo I/II do DAS vem do **cadastro** / lei federal. CFOP …101 em alimentação preparada
 * (SP) é compatível com Anexo I — não “abre” Anexo II sozinho.
 *
 * Sem chute: CFOP ambíguo (…949 “outra saída”, …251–258 energia) fica em
 * `CFOP_SUFIXO_GAP_DOCUMENTADO` — vira auditoria com rótulo próprio, não vira receita nem sai da base.
 *
 * Cópia seed do CFOP da Reforma — propriedade do módulo Auditoria Fiscal.
 * Não importar `modulos/reforma` em runtime.
 * @module modulos/auditoria-fiscal/af-cfop-tabela
 */

/** Sufixo (últimos 3 dígitos) → natureza. Vale para 5.xxx (interna), 6.xxx (interestadual) e 7.xxx (exterior). */
const CFOP_SUFIXO_NATUREZA = {
  // --- 100: vendas de produção própria (II) ou de terceiros (I) ---
  101: 'II', // venda de produção do estabelecimento
  102: 'I', //  venda de mercadoria adquirida/recebida de terceiros
  103: 'II', // venda de produção efetuada fora do estabelecimento
  104: 'I', //  venda de mercadoria de terceiros efetuada fora do estabelecimento
  105: 'II', // venda de produção que não deva transitar pelo estabelecimento
  106: 'I', //  venda de mercadoria de terceiros que não deva transitar
  107: 'II', // venda de produção do estabelecimento destinada a não contribuinte
  108: 'I', //  venda de mercadoria adquirida/recebida de terceiros destinada a não contribuinte
  109: 'II', // venda de produção destinada à ZFM/ALC
  110: 'I', //  venda de mercadoria de terceiros destinada à ZFM/ALC
  111: 'II', // venda de produção remetida antes em consignação industrial
  112: 'I', //  venda de mercadoria de terceiros remetida antes em consignação industrial
  113: 'II', // venda de produção remetida antes em consignação mercantil
  114: 'I', //  venda de mercadoria de terceiros remetida antes em consignação mercantil
  115: 'I', //  venda de mercadoria de terceiros recebida antes em consignação mercantil
  116: 'II', // venda de produção originada de encomenda para entrega futura
  117: 'I', //  venda de mercadoria de terceiros originada de encomenda para entrega futura
  118: 'II', // venda de produção entregue por conta e ordem do adquirente originário
  119: 'I', //  venda de mercadoria de terceiros entregue por conta e ordem do adquirente originário
  120: 'I', //  venda de mercadoria de terceiros entregue pelo vendedor remetente
  122: 'II', // venda de produção remetida para industrialização por conta e ordem
  123: 'I', //  venda de mercadoria de terceiros remetida para industrialização por conta e ordem
  124: 'II', // industrialização efetuada para outra empresa
  125: 'II', // industrialização para outra empresa sem transitar pelo adquirente
  127: 'II', // venda de produção sob o regime de drawback (7.127)
  151: 'nao_receita', // transferência de produção
  152: 'nao_receita', // transferência de mercadoria de terceiros
  153: 'nao_receita', // transferência de energia elétrica
  155: 'nao_receita', // transferência de produção que não deva transitar
  156: 'nao_receita', // transferência de mercadoria de terceiros que não deva transitar
  159: 'II', // fornecimento de produção — ato cooperativo
  160: 'I', //  fornecimento de mercadoria de terceiros — ato cooperativo

  // --- 200: devoluções e anulações ---
  201: 'nao_receita', // devolução de compra para industrialização
  202: 'nao_receita', // devolução de compra para comercialização
  205: 'nao_receita', // anulação de valor — serviço de comunicação
  206: 'nao_receita', // anulação de valor — serviço de transporte
  207: 'nao_receita', // anulação de valor — energia elétrica
  208: 'nao_receita', // devolução de mercadoria recebida em transferência p/ industrialização
  209: 'nao_receita', // devolução de mercadoria recebida em transferência p/ comercialização
  210: 'nao_receita', // devolução de compra para utilização na prestação de serviço
  211: 'nao_receita', // devolução de compra para industrialização sob drawback (7.211)

  // --- 300 / 350: serviço (comunicação e transporte) em documento de mercadoria ---
  301: 'servico', 302: 'servico', 303: 'servico', 304: 'servico',
  305: 'servico', 306: 'servico', 307: 'servico',
  351: 'servico', 352: 'servico', 353: 'servico', 354: 'servico', 355: 'servico',
  356: 'servico', 357: 'servico', 358: 'servico', 359: 'servico', 360: 'servico',

  // --- 400: substituição tributária ---
  401: 'II', // venda de produção com ST, na condição de substituto
  402: 'II', // venda de produção com ST, entre substitutos do mesmo produto
  403: 'I', //  venda de mercadoria de terceiros com ST, na condição de substituto
  404: 'I', //  venda de mercadoria com ST cujo imposto já foi retido antes
  405: 'I', //  venda de mercadoria de terceiros com ST, na condição de substituído
  408: 'nao_receita', // transferência de produção com ST
  409: 'nao_receita', // transferência de mercadoria de terceiros com ST
  410: 'nao_receita', // devolução de compra p/ industrialização com ST
  411: 'nao_receita', // devolução de compra p/ comercialização com ST
  412: 'nao_receita', // devolução de bem do ativo imobilizado com ST
  413: 'nao_receita', // devolução de mercadoria de uso/consumo com ST
  414: 'nao_receita', // remessa de produção p/ venda fora do estabelecimento com ST
  415: 'nao_receita', // remessa de mercadoria de terceiros p/ venda fora do estabelecimento com ST

  // --- 500: exportação / fim específico de exportação ---
  501: 'II', // remessa de produção com fim específico de exportação (7.501 = exceção, ver PREFIXO)
  502: 'I', //  remessa de mercadoria de terceiros com fim específico de exportação
  503: 'nao_receita', // devolução de mercadoria recebida com fim específico de exportação
  504: 'nao_receita', // remessa p/ formação de lote de exportação (produção)
  505: 'nao_receita', // remessa p/ formação de lote de exportação (terceiros)

  // --- 550: ativo imobilizado e material de uso/consumo (fora da receita bruta) ---
  551: 'nao_receita', // venda de bem do ativo imobilizado
  552: 'nao_receita', // transferência de bem do ativo imobilizado
  553: 'nao_receita', // devolução de compra de bem para o ativo imobilizado
  554: 'nao_receita', // remessa de bem do ativo imobilizado para uso fora do estabelecimento
  555: 'nao_receita', // devolução de bem do ativo imobilizado de terceiro
  556: 'nao_receita', // devolução de compra de material de uso ou consumo
  557: 'nao_receita', // transferência de material de uso ou consumo

  // --- 650: combustíveis e lubrificantes ---
  651: 'II', // venda de combustível de produção p/ industrialização subsequente
  652: 'II', // venda de combustível de produção p/ comercialização
  653: 'II', // venda de combustível de produção a consumidor/usuário final
  654: 'I', //  venda de combustível de terceiros p/ industrialização subsequente
  655: 'I', //  venda de combustível de terceiros p/ comercialização
  656: 'I', //  venda de combustível de terceiros a consumidor/usuário final
  657: 'nao_receita', // remessa de combustível p/ venda fora do estabelecimento
  658: 'nao_receita', // transferência de combustível de produção
  659: 'nao_receita', // transferência de combustível de terceiros
  660: 'nao_receita', // devolução de compra de combustível p/ industrialização
  661: 'nao_receita', // devolução de compra de combustível p/ comercialização
  662: 'nao_receita', // devolução de compra de combustível por consumidor final
  663: 'nao_receita', // remessa para armazenagem de combustível
  664: 'nao_receita', // retorno de combustível recebido para armazenagem
  665: 'nao_receita', // retorno simbólico de combustível recebido para armazenagem
  666: 'nao_receita', // remessa por conta e ordem de combustível recebido para armazenagem
  667: 'I', //  venda de combustível a consumidor final de outra UF

  // --- 900: outras saídas ---
  901: 'nao_receita', // remessa para industrialização por encomenda
  902: 'nao_receita', // retorno de mercadoria utilizada na industrialização
  903: 'nao_receita', // retorno de mercadoria recebida p/ industrialização e não aplicada
  904: 'nao_receita', // remessa para venda fora do estabelecimento
  905: 'nao_receita', // remessa para depósito fechado ou armazém geral
  906: 'nao_receita', // retorno de mercadoria depositada
  907: 'nao_receita', // retorno simbólico de mercadoria depositada
  908: 'nao_receita', // remessa de bem por conta de contrato de comodato
  909: 'nao_receita', // retorno de bem recebido por conta de contrato de comodato
  910: 'nao_receita', // remessa em bonificação, doação ou brinde
  911: 'nao_receita', // remessa de amostra grátis
  912: 'nao_receita', // remessa para demonstração
  913: 'nao_receita', // retorno de mercadoria recebida para demonstração
  914: 'nao_receita', // remessa para exposição ou feira
  915: 'nao_receita', // remessa para conserto ou reparo
  916: 'nao_receita', // retorno de mercadoria recebida para conserto ou reparo
  917: 'nao_receita', // remessa em consignação mercantil ou industrial
  918: 'nao_receita', // devolução de mercadoria recebida em consignação
  919: 'nao_receita', // devolução simbólica de mercadoria recebida em consignação
  920: 'nao_receita', // remessa de vasilhame ou sacaria
  921: 'nao_receita', // devolução de vasilhame ou sacaria
  922: 'nao_receita', // simples faturamento de venda para entrega futura (a receita vem no …116/…117)
  923: 'nao_receita', // remessa por conta e ordem de terceiros (venda à ordem / armazém geral)
  924: 'nao_receita', // remessa p/ industrialização por conta e ordem do adquirente
  925: 'nao_receita', // retorno de industrialização por conta e ordem do adquirente
  926: 'nao_receita', // reclassificação de mercadoria (formação/desagregação de kit)
  927: 'nao_receita', // baixa de estoque por perda, roubo ou deterioração
  928: 'nao_receita', // baixa de estoque por encerramento da atividade
  929: 'nao_receita', // lançamento de NF-e relativa a operação já registrada em ECF/SAT (evita duplicidade)
  930: 'nao_receita', // devolução de bem sob admissão temporária (7.930)
  931: 'nao_receita', // ST do serviço de transporte por transportador autônomo
  932: 'servico', //     prestação de serviço de transporte iniciada em UF diversa
  933: 'servico', //     prestação de serviço tributado pelo ISSQN
  934: 'nao_receita', // remessa simbólica de mercadoria depositada em armazém geral
};

/**
 * Exceção por prefixo: mesmo sufixo com significado diferente no grupo 7 (exterior).
 * 7.501 = exportação de mercadoria **recebida** com fim específico → revenda (I),
 * enquanto 5.501/6.501 = remessa da **própria produção** (II).
 */
const CFOP_NATUREZA_POR_PREFIXO = {
  7: { 501: 'I' },
};

/**
 * CFOP conhecido, mas ambíguo demais para virar receita I/II sem chute.
 * Fica como auditoria com rótulo próprio (não é "CFOP fora do mapa" nem não-receita).
 */
const CFOP_SUFIXO_GAP_DOCUMENTADO = new Map([
  ['949', 'outra_saida_nao_especificada'],
  // Energia elétrica: a tabela CFOP não separa geração (II) de comercialização (I).
  ['251', 'energia_eletrica_sem_familia'],
  ['252', 'energia_eletrica_sem_familia'],
  ['253', 'energia_eletrica_sem_familia'],
  ['254', 'energia_eletrica_sem_familia'],
  ['255', 'energia_eletrica_sem_familia'],
  ['256', 'energia_eletrica_sem_familia'],
  ['257', 'energia_eletrica_sem_familia'],
  ['258', 'energia_eletrica_sem_familia'],
]);

/** Rótulo curto por sufixo, para PDF/auditoria. */
const CFOP_SUFIXO_ROTULO = {
  151: 'transferência', 152: 'transferência', 153: 'transferência',
  155: 'transferência', 156: 'transferência',
  408: 'transferência (ST)', 409: 'transferência (ST)',
  552: 'transferência (ativo imobilizado)', 557: 'transferência (uso/consumo)',
  658: 'transferência (combustível)', 659: 'transferência (combustível)',
  201: 'devolução de compra', 202: 'devolução de compra', 208: 'devolução',
  209: 'devolução', 210: 'devolução', 211: 'devolução',
  410: 'devolução de compra (ST)', 411: 'devolução de compra (ST)',
  412: 'devolução (ST)', 413: 'devolução (ST)', 503: 'devolução',
  553: 'devolução (ativo imobilizado)', 555: 'devolução (ativo imobilizado)',
  556: 'devolução (uso/consumo)', 660: 'devolução (combustível)',
  661: 'devolução (combustível)', 662: 'devolução (combustível)',
  918: 'devolução de consignação', 919: 'devolução de consignação',
  921: 'devolução de vasilhame',
  205: 'anulação de valor', 206: 'anulação de valor', 207: 'anulação de valor',
  414: 'remessa p/ venda fora do estabelecimento', 415: 'remessa p/ venda fora do estabelecimento',
  504: 'remessa p/ formação de lote', 505: 'remessa p/ formação de lote',
  551: 'venda de ativo imobilizado (fora da receita bruta)',
  554: 'remessa de ativo imobilizado',
  657: 'remessa (combustível)', 663: 'remessa p/ armazenagem',
  664: 'retorno de armazenagem', 665: 'retorno simbólico', 666: 'remessa por conta e ordem',
  901: 'remessa p/ industrialização', 902: 'retorno de industrialização',
  903: 'retorno de industrialização', 904: 'remessa p/ venda fora do estabelecimento',
  905: 'remessa p/ armazém geral', 906: 'retorno de armazém geral',
  907: 'retorno simbólico', 908: 'remessa em comodato', 909: 'retorno de comodato',
  910: 'bonificação, doação ou brinde', 911: 'amostra grátis',
  912: 'remessa p/ demonstração', 913: 'retorno de demonstração',
  914: 'remessa p/ exposição ou feira', 915: 'remessa p/ conserto',
  916: 'retorno de conserto', 917: 'remessa em consignação',
  920: 'remessa de vasilhame', 922: 'simples faturamento (entrega futura)',
  923: 'remessa por conta e ordem', 924: 'remessa p/ industrialização por conta e ordem',
  925: 'retorno de industrialização por conta e ordem',
  926: 'reclassificação de mercadoria (kit)',
  927: 'baixa de estoque (perda/roubo/deterioração)',
  928: 'baixa de estoque (encerramento)',
  929: 'lançamento de operação já registrada em ECF/SAT',
  930: 'devolução (admissão temporária)', 931: 'ST de transporte (autônomo)',
  934: 'remessa simbólica (armazém geral)',
};

function sufixoCfop(cfop) {
  const d = String(cfop == null ? '' : cfop).replace(/\D/g, '');
  if (d.length < 3) return null;
  return d.slice(-3);
}

/** CFOP de entrada (1.xxx nacional · 2.xxx interestadual · 3.xxx importação). */
function isCfopEntrada(cfop) {
  const d = String(cfop == null ? '' : cfop).replace(/\D/g, '');
  if (d.length < 4) return false;
  return ['1', '2', '3'].includes(d[0]);
}

/**
 * Natureza do CFOP: 'I' | 'II' | 'servico' | 'nao_receita' | null (fora do mapa).
 * Entrada em documento emitido nunca é receita do emitente.
 */
function naturezaCfop(cfop) {
  const d = String(cfop == null ? '' : cfop).replace(/\D/g, '');
  if (d.length < 3) return null;
  if (isCfopEntrada(d)) return 'nao_receita';
  const suf = d.slice(-3);
  const prefixo = d.length >= 4 ? Number(d[0]) : null;
  const excecao = prefixo != null ? CFOP_NATUREZA_POR_PREFIXO[prefixo]?.[suf] : null;
  if (excecao) return excecao;
  return CFOP_SUFIXO_NATUREZA[suf] || null;
}

function isCfopNaoReceita(cfop) {
  return naturezaCfop(cfop) === 'nao_receita';
}

/**
 * Natureza da operação no CFOP: 'I' (revenda) ou 'II' (produção do estabelecimento).
 * Nome histórico `anexoPorCfop` — **não** decide o Anexo do Simples.
 */
function anexoPorCfop(cfop) {
  const nat = naturezaCfop(cfop);
  return nat === 'I' || nat === 'II' ? nat : null;
}

function isCfopServico(cfop) {
  return naturezaCfop(cfop) === 'servico';
}

/** Motivo de auditoria de um CFOP sem família I/II. Null quando o CFOP resolve. */
function motivoCfopSemFamilia(cfop) {
  const nat = naturezaCfop(cfop);
  if (nat === 'I' || nat === 'II') return null;
  if (nat === 'servico') return 'cfop_servico';
  if (nat === 'nao_receita') return null;
  const suf = sufixoCfop(cfop);
  if (suf && CFOP_SUFIXO_GAP_DOCUMENTADO.has(suf)) return CFOP_SUFIXO_GAP_DOCUMENTADO.get(suf);
  return 'cfop_fora_do_mapa';
}

/** “5927 · baixa de estoque (perda/roubo/deterioração)” — rótulo do CFOP para PDF/auditoria. */
function rotuloCfop(cfop) {
  const d = String(cfop == null ? '' : cfop).replace(/\D/g, '');
  const suf = sufixoCfop(d);
  if (!suf) return String(cfop || '—');
  if (isCfopEntrada(d)) return `${d} · entrada (não é receita do emitente)`;
  const desc = CFOP_SUFIXO_ROTULO[suf];
  return desc ? `${d} · ${desc}` : d;
}

/**
 * Bucket curto p/ UI/script (fora do faturamento): devolucao · remessa · transferencia…
 * Entrada por CFOP 1xxx/2xxx/3xxx → 'entrada'. Null se não for não-receita.
 */
function tipoNaoReceitaCfop(cfop) {
  const d = String(cfop == null ? '' : cfop).replace(/\D/g, '');
  if (!d) return null;
  if (isCfopEntrada(d)) return 'entrada';
  if (naturezaCfop(d) !== 'nao_receita') return null;
  const suf = sufixoCfop(d);
  const rot = String(CFOP_SUFIXO_ROTULO[suf] || '').toLowerCase();
  if (!rot) return 'outros';
  if (rot.includes('devolução') || rot.includes('devolucao')) return 'devolucao';
  if (rot.includes('transferência') || rot.includes('transferencia')) return 'transferencia';
  if (rot.includes('baixa')) return 'baixa';
  if (rot.includes('retorno')) return 'retorno';
  if (rot.includes('anulação') || rot.includes('anulacao')) return 'anulacao';
  if (rot.includes('simples faturamento')) return 'simples_faturamento';
  if (
    rot.includes('remessa')
    || rot.includes('bonificação')
    || rot.includes('bonificacao')
    || rot.includes('amostra')
    || rot.includes('comodato')
    || rot.includes('consignação')
    || rot.includes('consignacao')
    || rot.includes('reclassificação')
    || rot.includes('reclassificacao')
    || rot.includes('lançamento de operação')
    || rot.includes('lancamento de operacao')
  ) {
    return 'remessa';
  }
  return 'outros';
}

/** Sets derivados — compatibilidade com quem já consumia as listas. */
const CFOP_SUFIXO_NAO_RECEITA = new Set(
  Object.keys(CFOP_SUFIXO_NATUREZA).filter((s) => CFOP_SUFIXO_NATUREZA[s] === 'nao_receita')
);
const CFOP_SUFIXO_ANEXO_I = new Set(
  Object.keys(CFOP_SUFIXO_NATUREZA).filter((s) => CFOP_SUFIXO_NATUREZA[s] === 'I')
);
const CFOP_SUFIXO_ANEXO_II = new Set(
  Object.keys(CFOP_SUFIXO_NATUREZA).filter((s) => CFOP_SUFIXO_NATUREZA[s] === 'II')
);
const CFOP_SUFIXO_SERVICO = new Set(
  Object.keys(CFOP_SUFIXO_NATUREZA).filter((s) => CFOP_SUFIXO_NATUREZA[s] === 'servico')
);

module.exports = {
  CFOP_SUFIXO_NATUREZA,
  CFOP_NATUREZA_POR_PREFIXO,
  CFOP_SUFIXO_GAP_DOCUMENTADO,
  CFOP_SUFIXO_NAO_RECEITA,
  CFOP_SUFIXO_ANEXO_I,
  CFOP_SUFIXO_ANEXO_II,
  CFOP_SUFIXO_SERVICO,
  sufixoCfop,
  isCfopEntrada,
  isCfopServico,
  naturezaCfop,
  isCfopNaoReceita,
  anexoPorCfop,
  motivoCfopSemFamilia,
  rotuloCfop,
  tipoNaoReceitaCfop,
};
