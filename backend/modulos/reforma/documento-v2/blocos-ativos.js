/**
 * Blocos ativos no PDF Reforma v2 (hub + Gerar PDF).
 *
 * ORDEM = ordem desta lista (nunca “igualar” o PDF legado).
 * Novos blocos: só no fim, salvo pedido explícito de posição.
 * Checklist: docs/modulos/REFORMA_PDF_V2_REESTRUTURA.md
 *
 * C0D (emissão) imediatamente acima do B0 (tabela RBT12).
 * C0T (clientes) entre C0D e B0.
 * C3 (fornecedores) após C2.
 * C4 (crédito compras + híbrido com crédito) após C3.
 *
 * Pedido (crédito): C0N (notas de entrada) acima do C0D — entrada e saída coladas.
 *
 * Atual: H1 → A1 → A3 → A2 → C0N → C0D → C0T → B0 → B1 → B2 → B3 → C0 → C0E → C1 → C2 → C3 → C4
 */
'use strict';

module.exports = ['H1', 'A1', 'A3', 'A2', 'C0N', 'C0D', 'C0T', 'B0', 'B1', 'B2', 'B3', 'C0', 'C0E', 'C1', 'C2', 'C3', 'C4'];
