/**
 * Documento 3.001 — porta pública do módulo.
 *
 * Quem estiver de fora (controller, rota, script) fala só com este arquivo.
 * Nada importa `montar.js` ou `blocos/` direto: a superfície pública é esta,
 * para que a montagem interna possa mudar sem arrastar o resto do sistema.
 *
 * Cadeia pretendida, da esquerda para a direita:
 *
 *   dados-v3 (banco) ─┐
 *                     ├─→ contexto ─→ blocos ─→ montar ─→ Tela | PDF
 *   motor-v3 (regra) ─┘
 *
 * `gerarHtml({ modo })` e `gerarPdf()` atravessam a cadeia inteira. O modo
 * ('tela' | 'pdf') é decidido no servidor: a Tela recebe fragmento e o PDF
 * recebe documento completo. O frontend nunca converte um no outro.
 *
 * Isolamento (regra do módulo): nada de `documento-v2/`, `reforma-documento.service`
 * ou catálogo legado. A base de dados da 3.001 é `data/auditoria_fiscal/V3/`,
 * lida exclusivamente pelo `motor-v3/`.
 */
'use strict';

const {
  REGISTRO,
  registrarBloco,
  listarBlocos,
  idsAtivos,
  montarFragmento,
  montarDocumento,
  montarPdf,
  cssDosBlocos,
} = require('./montar');
const servico = require('./servico');

module.exports = {
  /** Versão exibida no seletor do Hub. */
  VERSAO: '3.001',

  // Cadeia completa (o que o controller usa)
  gerarHtml: servico.gerarHtml,
  gerarPdf: servico.gerarPdf,
  gerarPacoteHtml: servico.gerarPacoteHtml,
  gerarPdfDeHtml: servico.gerarPdfDeHtml,
  simularLucroPresumido: servico.simularLucroPresumido,
  FORMATOS: servico.FORMATOS,
  exigirFormato: servico.exigirFormato,
  MODOS: servico.MODOS,

  // Montagem
  montarFragmento,
  montarDocumento,
  montarPdf,
  cssDosBlocos,

  // Registro de blocos
  REGISTRO,
  registrarBloco,
  listarBlocos,
  idsAtivos,
};
