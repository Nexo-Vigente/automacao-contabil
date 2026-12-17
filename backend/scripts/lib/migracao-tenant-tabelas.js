/**
 * Manifesto de tabelas para migração do banco legado → plataforma_{slug}.
 *
 * Ordem respeita FKs (pais antes dos filhos).
 * Tabelas de REFERÊNCIA ficam em o banco de referência (DB_REFERENCIA) — não copiar do legado.
 */

/** Tabelas compartilhadas — já em o banco de referência (DB_REFERENCIA) via popular:referencia */
const TABELAS_REFERENCIA = new Set([
  'cnae_secoes',
  'cnae_divisoes',
  'cnae_grupos',
  'cnae_classes',
  'cnae_subclasses',
  'cnae_simples_nacional',
  'agenda_mensal',
  'ato_declaratorio',
  'legal_documents',
  'leis_imobiliarias',
  'leis_imobiliarias_conversations',
  'leis_imobiliarias_messages',
  'leis_imobiliarias_treinamento_blocos',
  'leis_imobiliarias_treinamento_rascunhos',
  'leis_imobiliarias_treinamentos',
  'noticias',
  'noticias_digest_log',
  'obligations_matrix',
]);

/**
 * Tabelas do tenant — ordem de cópia (pais → filhos).
 * users: cópia sombra no tenant (FK de cartões, quadro, etc.) — não confundir com plataforma_central.users.
 */
const TABELAS_TENANT_ORDEM = [
  'users',
  'empresas',
  'escritorio_responsavel',
  'etiquetas',
  'quadros',
  'plano_contas_referencial',
  'obrigacoes_regime',
  'cartoes',
  'user_companies',
  'empresa_socios',
  'empresa_certificados',
  'empresa_anexos',
  'empresa_comentarios',
  'empresa_etiquetas',
  'empresa_faturamento_notas',
  'empresa_faturamento_importacao',
  'empresa_nfse_sync',
  'empresa_apuracao_lp',
  'empresa_caixa_postal_leitura',
  'empresa_obrigacao_entrega',
  'empresa_obrigacoes',
  'empresa_parcelamento',
  'empresa_pgdas_linha',
  'empresa_pgdas_perfil',
  'empresa_pgdas_receitas_opcao',
  'empresa_pgdas_folha_anterior',
  'empresa_pgdas_transmissao',
  'empresa_plano_conta',
  'empresa_prolabore_mensal',
  'empresa_reforma_config',
  'consultor_conversas',
  'consultor_mensagens',
  'consultor_documentos',
  'consultor_uso',
  'consultor_uso_modelo',
  'consultor_web_cache',
  'esocial_empregador_config',
  'esocial_consulta_nacional',
  'esocial_dctfweb_folha',
  'esocial_eventos',
  'esocial_transmissao_log',
  'conta_bancaria',
  'periodo_contabil',
  'extrato_movimento',
  'regra_classificacao_extrato',
  'lancamento',
  'lancamento_partida',
  'cartao_comentarios',
  'cartao_etiquetas',
  'serpro_cache',
  'serpro_consumo_events',
  'openai_usage_events',
  'notificacao_envios',
  'user_sessions',
];

module.exports = {
  TABELAS_REFERENCIA,
  TABELAS_TENANT_ORDEM,
};
