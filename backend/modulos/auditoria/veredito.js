/**
 * Veredito de status "feito" de uma entrega JÁ SALVA.
 *
 * Substitui o antigo veredito genérico (uma função de ~10 ramos `if` que adivinhava o tipo
 * por `arquivos.guia/recibo/valorIss` — o mesmo padrão que causou os bugs MEI×ISS e recibo×DAS).
 *
 * Regra: o status vem da **decisão por tipo já tomada no upload/geração**. Cada documento é
 * salvo com `arquivos.validacao` produzido pelo VALIDADOR DO SEU TIPO (roteador da Auditoria)
 * ou pelo fluxo automático (transmissão/geração). "feito" = esse validador disse `valido:true`.
 * Nada de re-adivinhar tipo aqui.
 *
 * Equivalência com o antigo: ele já exigia `validacao.valido===true` como pré-condição, e os
 * gates extras (cnpj/competência/valorIss/débitos conferidos) são redundantes quando
 * `valido===true` (o validador do tipo só marca `valido` com esses campos conferidos).
 * As únicas divergências são bug-fixes (guia válida que o antigo barrava pela trap do ramo ISS).
 */
function entregaValidada(arquivos) {
  if (!arquivos) return false;
  if (arquivos.isento) return true;
  return arquivos.validacao?.valido === true;
}

module.exports = { entregaValidada };
