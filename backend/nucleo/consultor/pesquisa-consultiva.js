/**
 * Contrato do Auxiliar de Pesquisa Contábil.
 * Contexto explícito vindo da UI orienta o loop, mas nunca autoriza escrita.
 */

const MODOS = new Set(['rapida', 'empresa', 'estudo', 'legislacao', 'comparacao']);

function texto(v, max = 180) {
  return String(v || '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function normalizarPesquisa(input = {}) {
  const modo = MODOS.has(input.modo) ? input.modo : 'rapida';
  const empresa = input.empresa && typeof input.empresa === 'object'
    ? {
        id: Number(input.empresa.id) || null,
        nome: texto(input.empresa.nome || input.empresa.razaoSocial || input.empresa.fantasia),
        cnpj: texto(input.empresa.cnpj, 20).replace(/\D/g, '').slice(0, 14),
        regime: texto(input.empresa.regime, 80),
      }
    : null;
  const competencia = /^\d{6}$/.test(String(input.competencia || ''))
    ? String(input.competencia)
    : '';
  return { modo, empresa: empresa?.nome || empresa?.cnpj ? empresa : null, competencia };
}

function inferirPesquisa(pergunta) {
  const q = String(pergunta || '').toLowerCase();
  let modo = 'rapida';
  if (/\b(compare|comparar|comparação|cenários?|vantagens?\s+e\s+desvantagens?|qual\s+compensa)\b/i.test(q)) modo = 'comparacao';
  else if (/\b(estudo|análise\s+completa|aprofund|levantamento|pesquisa\s+completa)\b/i.test(q)) modo = 'estudo';
  else if (/\b(lei|artigo|decreto|portaria|resolução|instrução\s+normativa|norma|vigência|publicad)\b/i.test(q)) modo = 'legislacao';
  else if (/\b(empresa|cliente|cnpj|faturamento|pendências?|cadastro|sócios?|carteira)\b/i.test(q)) modo = 'empresa';
  return normalizarPesquisa({ modo });
}

function nomesExtras(pesquisa) {
  const p = normalizarPesquisa(pesquisa);
  if (p.modo === 'empresa') {
    return ['listar_empresas', 'dados_empresa', 'faturamento', 'obrigacoes_pendentes', 'auditoria_empresa', 'buscar_socio'];
  }
  if (p.modo === 'estudo') {
    return ['buscar_lei', 'grep_lei', 'ler_lei', 'buscar_cnae', 'listar_empresas', 'dados_empresa', 'faturamento', 'tabela_simples', 'calcular_simples'];
  }
  if (p.modo === 'legislacao') return ['buscar_lei', 'grep_lei', 'ler_lei'];
  if (p.modo === 'comparacao') {
    return ['listar_empresas', 'dados_empresa', 'faturamento', 'simular_regime', 'buscar_lei', 'grep_lei', 'ler_lei', 'tabela_simples', 'calcular_simples'];
  }
  return [];
}

function usarWeb(pesquisa, usarWebRota) {
  normalizarPesquisa(pesquisa);
  return !!usarWebRota;
}

function rotuloModo(modo) {
  return ({
    rapida: 'Pergunta rápida',
    empresa: 'Pesquisa de empresa',
    estudo: 'Estudo interno',
    legislacao: 'Pesquisa legislativa',
    comparacao: 'Comparação de cenários',
  })[modo] || 'Pergunta rápida';
}

function regraPesquisa(pesquisa, pergunta = '') {
  const p = normalizarPesquisa(pesquisa);
  const contexto = [
    `Tipo de trabalho: ${rotuloModo(p.modo)}.`,
    p.empresa ? `Empresa escolhida pelo contador: ${p.empresa.nome || 'não informada'}${p.empresa.id ? ` (ID ${p.empresa.id})` : ''}${p.empresa.regime ? ` · regime cadastrado: ${p.empresa.regime}` : ''}.` : '',
    p.competencia ? `Competência escolhida: ${p.competencia.slice(4, 6)}/${p.competencia.slice(0, 4)}.` : '',
  ].filter(Boolean);

  const regras = [
    'Este turno faz parte de uma pesquisa contábil somente leitura.',
    'Antes de afirmar dado de empresa, valor, situação, CNAE ou regra legal, consulte a fonte apropriada disponível neste turno.',
    'Priorize sempre as bases locais: leis integrais, carteira, faturamento, auditoria, CNAE e cálculos. A internet é complementar e só deve ser usada quando o usuário pedir atualização/web ou quando a base local declarar expressamente que não possui a informação.',
    'Faça quantas consultas diferentes forem necessárias, sem repetir argumentos idênticos, e pare quando houver evidência suficiente.',
    'Se a empresa escolhida não corresponder ao pedido, sinalize a divergência; não troque silenciosamente de empresa.',
    'Separe fato comprovado, interpretação técnica e informação ainda pendente.',
    'Na resposta final use, quando aplicável: Conclusão; Dados considerados; Análise; Base legal e fontes; Pendências ou limites.',
    'Não mencione ferramentas internas. Não gere arquivo, não altere cadastro e não execute ação externa.',
  ];

  if (p.modo === 'empresa') regras.push('Comece identificando a empresa na carteira e consulte o cadastro antes das demais fontes.');
  if (p.modo === 'legislacao') regras.push('Diferencie proposta, aprovação, publicação, vigência e produção de efeitos; informe a data das fontes.');
  if (p.modo === 'estudo') regras.push('Entregue um estudo autossuficiente em Markdown, com conclusão executiva e trilha de evidências.');
  if (p.modo === 'comparacao') regras.push('Declare premissas, use a mesma base de dados nos cenários e não recomende sem apontar incertezas.');

  const q = String(pergunta || '');
  if (/reforma\s+tribut[aá]ria/i.test(q) && /\bart(?:igo)?\.?\s*\d+/i.test(q)) {
    regras.push('Referência a artigo da Reforma Tributária do consumo deve ser resolvida primeiro na LC 214/2025: use grep_lei com diploma "LC 214/2025" e o artigo pedido, leia o bloco integral retornado e só então responda. É proibido concluir que o artigo não existe usando apenas buscar_lei. Não substitua pelo artigo de mesmo número da Constituição ou de outra norma. Só use web se a busca textual integral não localizar o dispositivo ou se o pedido for sobre atualização posterior.');
  }

  return `${contexto.join('\n')}\n\nPROTOCOLO DE PESQUISA:\n- ${regras.join('\n- ')}`;
}

module.exports = { normalizarPesquisa, inferirPesquisa, nomesExtras, usarWeb, regraPesquisa, rotuloModo };
