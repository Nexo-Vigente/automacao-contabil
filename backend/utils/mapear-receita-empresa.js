/**
 * Mapeia resposta da BrasilAPI (Receita) para payload de empresas.service.criar.
 * Mesma logica da tela /cadastro.
 */

function inferirRegime(d) {
  if (d.opcao_pelo_mei) return 'MEI';
  if (d.opcao_pelo_simples && !d.data_exclusao_do_simples) return 'Simples Nacional';
  if (d.data_exclusao_do_simples) return 'Lucro Presumido';
  return 'Lucro Presumido';
}

function regimeParaDb(regime) {
  if (regime === 'MEI') return 'mei';
  if (regime === 'Simples Nacional') return 'simples_nacional';
  if (regime === 'Lucro Real') return 'lucro_real';
  return 'lucro_presumido';
}

function mapearReceitaParaEmpresa(d) {
  const regime = inferirRegime(d);
  return {
    cnpj: String((d.cnpj || '').replace(/\D/g, '')).slice(0, 14),
    razao_social: d.razao_social || '',
    nome_fantasia: d.nome_fantasia || null,
    porte: d.porte || null,
    codigo_porte: d.codigo_porte != null ? d.codigo_porte : null,
    natureza_juridica: d.natureza_juridica || null,
    codigo_natureza_juridica: d.codigo_natureza_juridica != null ? d.codigo_natureza_juridica : null,
    identificador_matriz_filial: d.identificador_matriz_filial != null ? d.identificador_matriz_filial : null,
    descricao_identificador_matriz_filial: d.descricao_identificador_matriz_filial || null,
    descricao_situacao_cadastral: d.descricao_situacao_cadastral || null,
    situacao_cadastral: d.situacao_cadastral != null ? d.situacao_cadastral : null,
    data_situacao_cadastral: d.data_situacao_cadastral || null,
    descricao_motivo_situacao_cadastral: d.descricao_motivo_situacao_cadastral || null,
    data_inicio_atividade: d.data_inicio_atividade || null,
    capital_social: d.capital_social != null ? Number(d.capital_social) : null,
    qualificacao_do_responsavel: d.qualificacao_do_responsavel != null ? d.qualificacao_do_responsavel : null,
    situacao_especial: d.situacao_especial || null,
    data_situacao_especial: d.data_situacao_especial || null,
    nome_cidade_no_exterior: d.nome_cidade_no_exterior || null,
    pais: d.pais || null,
    codigo_pais: d.codigo_pais != null ? d.codigo_pais : null,
    ente_federativo_responsavel: d.ente_federativo_responsavel || null,
    tipo_logradouro: d.descricao_tipo_de_logradouro || d.tipo_logradouro || null,
    logradouro: d.logradouro || null,
    numero: d.numero || null,
    complemento: d.complemento || null,
    bairro: d.bairro || null,
    municipio: d.municipio || null,
    codigo_municipio: d.codigo_municipio != null ? d.codigo_municipio : null,
    codigo_municipio_ibge: d.codigo_municipio_ibge != null ? d.codigo_municipio_ibge : null,
    uf: d.uf || null,
    cep: (d.cep || '').replace(/\D/g, '') || null,
    ddd_telefone_1: d.ddd_telefone_1 || null,
    ddd_telefone_2: d.ddd_telefone_2 || null,
    ddd_fax: d.ddd_fax || null,
    email: d.email || null,
    cnae_fiscal: d.cnae_fiscal != null ? d.cnae_fiscal : null,
    cnae_fiscal_descricao: d.cnae_fiscal_descricao || null,
    cnaes_secundarios: d.cnaes_secundarios || null,
    opcao_pelo_simples: !!d.opcao_pelo_simples,
    data_opcao_simples: d.data_opcao_pelo_simples || null,
    data_exclusao_simples: d.data_exclusao_do_simples || null,
    opcao_pelo_mei: !!d.opcao_pelo_mei,
    data_opcao_mei: d.data_opcao_pelo_mei || null,
    data_exclusao_mei: d.data_exclusao_do_mei || null,
    regime_tributario_anos: d.regime_tributario && d.regime_tributario.length > 0 ? d.regime_tributario : null,
    regime_tributario: regimeParaDb(regime),
    qsa: d.qsa && d.qsa.length > 0 ? d.qsa : null,
  };
}

function resumoReceitaTexto(d) {
  const regime = inferirRegime(d);
  const socios = Array.isArray(d.qsa)
    ? d.qsa.map((s) => s.nome_socio || s.nome || '?').join('; ')
    : '';
  return [
    `${d.razao_social || '?'}`,
    d.nome_fantasia ? `Fantasia: ${d.nome_fantasia}` : '',
    `CNPJ: ${String(d.cnpj || '').replace(/\D/g, '')}`,
    `Regime inferido: ${regime}`,
    `Situacao: ${d.descricao_situacao_cadastral || '?'}`,
    `CNAE: ${d.cnae_fiscal || '?'} ${d.cnae_fiscal_descricao || ''}`.trim(),
    `${d.municipio || ''}/${d.uf || ''}`,
    socios ? `Socios: ${socios}` : '',
  ].filter(Boolean).join('\n');
}

module.exports = {
  inferirRegime,
  regimeParaDb,
  mapearReceitaParaEmpresa,
  resumoReceitaTexto,
};
