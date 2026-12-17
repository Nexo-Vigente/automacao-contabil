/**
 * Roteamento leve de ferramentas do Consultor.
 *
 * A IA recebe somente as ferramentas plausiveis para a pergunta atual. Isso reduz
 * tokens, ambiguidade e chamadas acidentais sem retirar a trava de entitlement do tenant.
 */

const ROTAS = {
  legal: ['buscar_lei', 'grep_lei', 'ler_lei'],
  cnae: ['buscar_cnae'],
  empresas: ['listar_empresas', 'dados_empresa', 'consultar_cnpj'],
  cadastro: ['listar_empresas', 'dados_empresa', 'consultar_cnpj'],
  socios: ['buscar_socio', 'dados_empresa'],
  auditoria: ['listar_empresas', 'obrigacoes_pendentes', 'auditoria_mes', 'auditoria_empresa'],
  faturamento: ['listar_empresas', 'dados_empresa', 'faturamento'],
  financeiro: ['financeiro_carteira'],
  agenda: ['agenda'],
  simples: ['buscar_cnae', 'tabela_simples', 'calcular_simples'],
  reforma: ['listar_empresas', 'dados_empresa', 'faturamento', 'simular_regime', 'buscar_lei', 'grep_lei', 'ler_lei'],
  cps: ['listar_empresas', 'dados_empresa'],
  documentos: ['listar_documentos'],
  estudo: ['buscar_lei', 'grep_lei', 'ler_lei', 'buscar_cnae'],
  template: ['listar_empresas', 'dados_empresa'],
  confirmacao: [],
  geral: ['buscar_lei', 'grep_lei', 'buscar_cnae', 'listar_empresas', 'dados_empresa', 'agenda'],
};

function normalizar(texto) {
  return String(texto || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function decidirRota(pergunta, flags = {}) {
  const q = normalizar(pergunta);

  if (flags.pedeListarDocs) return { rota: 'documentos', usarWeb: false };
  if (flags.pedeFinanceiro) return { rota: 'financeiro', usarWeb: false };
  if (flags.pedeTabela || flags.pedeCalcular) return { rota: 'simples', usarWeb: false };
  if (flags.pedeCps) return { rota: 'cps', usarWeb: false };
  if (flags.querTemplate) return { rota: 'template', usarWeb: false };
  if (flags.elaborarEstudo || flags.exportarEstudo) {
    return { rota: 'estudo', usarWeb: !!flags.pedePesquisaAtual };
  }
  if (flags.pedeImportFat) return { rota: 'faturamento', usarWeb: false };
  if (flags.pedePesquisaAtual) return { rota: 'legal', usarWeb: true };

  if (/^(sim|confirmo|pode aplicar|pode confirmar|confirmado)$/.test(q)) {
    return { rota: 'confirmacao', usarWeb: false };
  }
  if (/\b(cnae|atividade economica|anexo|fator r|ocupacao|ibge)\b/.test(q)) {
    return { rota: 'cnae', usarWeb: false };
  }
  if (/\b(socio|socios|qsa|administrador|representante)\b/.test(q)) {
    return { rota: 'socios', usarWeb: false };
  }
  if (/\b(auditoria|pendencia|pendencias|quem falta|entregou|obrigacoes pendentes|mit|dctfweb|efd|pgdas|das|iss)\b/.test(q)) {
    return { rota: 'auditoria', usarWeb: false };
  }
  if (/\b(faturamento|receita bruta|notas emitidas|nfse|nfs e|xml|txt)\b/.test(q)) {
    return { rota: 'faturamento', usarWeb: false };
  }
  if (/\b(honorario|honorarios|mrr|ticket medio|valor da carteira|receita do escritorio|cps da carteira)\b/.test(q)) {
    return { rota: 'financeiro', usarWeb: false };
  }
  if (/\b(agenda|vencimento|vencimentos|prazo|prazos do mes)\b/.test(q)) {
    return { rota: 'agenda', usarWeb: false };
  }
  if (/\b(reforma tributaria|reforma da empresa|analise da reforma|ibs|cbs|imposto seletivo|regime hibrido|simular regime)\b/.test(q)
      || /\bsimul\w*\s+(?:a\s+)?reforma\b/.test(q)) {
    return { rota: 'reforma', usarWeb: /\b(hoje|atual|nova|novo|mudou|saiu|202[6-9])\b/.test(q) };
  }
  if (/\b(simples nacional|aliquota|rbt12|calcular das|tabela do simples)\b/.test(q)) {
    return { rota: 'simples', usarWeb: false };
  }
  if (/\b(lei|decreto|portaria|resolucao|instrucao normativa|artigo|lc 123|lc 214|norma)\b/.test(q)) {
    return { rota: 'legal', usarWeb: /\b(hoje|atual|nova|novo|mudou|saiu|ultima|recente|202[6-9])\b/.test(q) };
  }
  if (/\b(cadastrar empresa|cadastre|editar empresa|altere o cadastro|novo cliente|consultar cnpj)\b/.test(q)) {
    return { rota: 'cadastro', usarWeb: false };
  }
  if (/\b(empresa|empresas|cliente|clientes|carteira|cnpj|cadastro)\b/.test(q)) {
    return { rota: 'empresas', usarWeb: false };
  }
  return { rota: 'geral', usarWeb: false };
}

function selecionarFerramentas(pergunta, flags = {}) {
  const decisao = decidirRota(pergunta, flags);
  return {
    ...decisao,
    nomes: [...(ROTAS[decisao.rota] || ROTAS.geral)],
  };
}

module.exports = { ROTAS, normalizar, decidirRota, selecionarFerramentas };
