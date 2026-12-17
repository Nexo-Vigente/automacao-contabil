'use strict';

/**
 * Linguagem pública das hipóteses jurídicas.
 *
 * A base auditada preserva notas técnicas, chaves de trabalho e instruções de
 * depuração. Elas são valiosas para a auditoria, mas não pertencem ao estudo do
 * cliente. Este catálogo não decide o enquadramento e não altera fatores: apenas
 * traduz a condição que o Motor já vinculou à parcela.
 */
const POR_ARTIGO = Object.freeze({
  125: 'O produto deve estar na cesta básica nacional e ser destinado à alimentação humana; hortícolas, frutas e ovos seguem a hipótese própria do art. 148.',
  131: 'O dispositivo médico deve constar do Anexo IV e possuir regularização vigente na Anvisa.',
  132: 'O produto deve ser um dispositivo de acessibilidade do Anexo V, destinado à pessoa com deficiência e conforme a norma do órgão competente.',
  133: 'O medicamento ou a composição nutricional deve atender ao enquadramento do artigo, com registro sanitário e demais controles aplicáveis.',
  135: 'O produto deve constar do Anexo VII e ser destinado ao consumo humano; itens para semeadura ou com tratamento próprio devem ser separados.',
  136: 'O produto deve constar do Anexo VIII como item de higiene pessoal ou limpeza; no NCM 9619, produtos menstruais seguem a alíquota zero do art. 147.',
  137: 'O produto deve permanecer in natura, admitidos apenas os tratamentos simples previstos na lei.',
  138: 'O insumo deve constar do Anexo IX e ter destinação agropecuária ou aquícola, com registro no MAPA quando exigido.',
  142: 'O bem ou serviço deve constar do Anexo XI e atender à destinação e ao tipo de adquirente previstos no artigo.',
  144: 'A alíquota zero depende do dispositivo médico e do adquirente previstos no artigo, além da regularização sanitária aplicável.',
  145: 'A alíquota zero depende do dispositivo de acessibilidade e do adquirente previstos no artigo, além da conformidade técnica aplicável.',
  146: 'O medicamento deve atender à hipótese legal correspondente, com registro na Anvisa, destinação e lista vigente quando exigidos.',
  147: 'O item deve ser um produto menstrual previsto no artigo, classificado no NCM 9619.00.00 e conforme a norma da Anvisa.',
  148: 'O produto deve constar do Anexo XV como hortícola, fruta ou ovo e manter uma forma de apresentação admitida pela lei.',
  273: 'O regime alcança alimentação e bebida não alcoólica preparadas no estabelecimento; bebida alcoólica, simples revenda e fornecimento excluído seguem tratamento próprio.',
});

const TERMOS_INTERNOS = /(?:misturado_nbs|lookup|stub|fora do mapa|modo\s+[a-z0-9_]+|s[oó]\s+grava|≠|→|\b[a-z]+(?:_[a-z0-9]+)+\b)/i;

function artigoDa(exigencia = {}) {
  const bruto = exigencia?.fonte?.artigo ?? exigencia?.artigo;
  const achou = String(bruto ?? '').match(/\d+/);
  return achou ? achou[0] : null;
}

function fallbackPublico(exigencia = {}) {
  const artigo = artigoDa(exigencia);
  const natureza = String(exigencia?.natureza || 'condicao');
  const dispositivo = exigencia?.fonte?.dispositivo || exigencia?.dispositivo;
  const referencia = [artigo ? `art. ${artigo}` : null, dispositivo].filter(Boolean).join(', ');
  if (natureza === 'exclusao') {
    return `A operação deve ser conferida para verificar se não se encontra entre as exclusões${referencia ? ` do ${referencia}` : ' da hipótese'}.`;
  }
  return `A aplicação depende da compatibilidade da operação e dos documentos fiscais com os requisitos${referencia ? ` do ${referencia}` : ' da hipótese legal'}.`;
}

function textoPublicoCondicao(exigencia = {}) {
  const artigo = artigoDa(exigencia);
  const especifico = String(exigencia?.textoPublico
    || exigencia?.prova_que_resolve?.texto_publico || '')
    .replace(/\s+/g, ' ').trim();
  // Item de anexo prevalece sobre a frase genérica do artigo porque contém o
  // recorte que decide a hipótese ("exceto...", destinatário, finalidade etc.).
  // A condição geral continua em seguida, sem substituir o escopo específico.
  if (especifico) {
    const geral = artigo ? POR_ARTIGO[artigo] : null;
    return [especifico, geral].filter(Boolean).join(' ');
  }
  if (artigo && POR_ARTIGO[artigo]) return POR_ARTIGO[artigo];

  const bruto = String(exigencia?.prova_que_resolve?.texto || exigencia?.texto || exigencia?.rotulo || '')
    .replace(/\s+/g, ' ').trim();
  if (!bruto || TERMOS_INTERNOS.test(bruto)) return fallbackPublico(exigencia);
  return bruto.replace(/\s*→\s*/g, '; ').replace(/_/g, ' ');
}

module.exports = { textoPublicoCondicao, artigoDa, POR_ARTIGO, TERMOS_INTERNOS };
