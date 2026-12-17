/**
 * Família de receita proxy por perfilId (merc / serv / ambos).
 * Cópia da regra sem depender de reforma-enquadramento.service.
 */
'use strict';

function familiaReceitaParaPerfil(perfilId) {
  const id = String(perfilId || '');
  const merc = new Set([
    'comercio_geral',
    'industria',
    'alimentos_art135',
    'higiene_art136',
    'produtos_agropecuarios_art137',
    'insumos_agropecuarios_art138',
    'medicamentos_art133',
    'dispositivos_medicos_art131',
    'dispositivos_acessibilidade_art132',
    'cesta_basica_art125',
    'horticolas_art148',
    'combustiveis_art172',
    'imovel_venda_art252',
    'imovel_locacao_art252',
  ]);
  if (merc.has(id)) return 'merc';

  const serv = new Set([
    'servico_geral',
    'profissao_art127',
    'educacao_art129',
    'saude_art130',
    'producoes_artisticas_art139',
    'comunicacao_institucional_art140',
    'atividades_desportivas_art141',
    'soberania_art142',
    'transporte_coletivo_urbano_art157',
    'transporte_intermunicipal_art284',
    'transporte_urbano_ferro_hidro_art285',
    'servicos_financeiros_art181',
    'planos_saude_art234',
    'intermediacao_planos_art240',
    'bens_imoveis_art251',
    'imovel_corretagem_art252',
    'imovel_administracao_art252',
    'construcao_civil_art252',
    'reabilitacao_urbana_art158',
    'agencia_turismo_art288',
  ]);
  if (serv.has(id)) return 'serv';

  if (id === 'restaurante_bar' || id === 'hotelaria') return 'ambos';

  if (id.includes('servico') || id.includes('saude') || id.includes('educacao') || id.includes('construcao')) {
    return 'serv';
  }
  if (id.includes('comercio') || id.includes('industria') || id.includes('alimento')) return 'merc';
  return 'ambos';
}

module.exports = { familiaReceitaParaPerfil };
