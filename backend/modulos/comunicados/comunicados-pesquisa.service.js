'use strict';

const consultor = require('../../services/consultor.service');
const modelosConsultor = require('../../nucleo/ia/modelos-consultor');

let pesquisadorTeste = null;

function temaSeguro(instrucao) {
  return String(instrucao || '')
    .trim()
    .slice(0, 2000)
    .replace(/\b(comunicados?|documentos?|arquivos?|pdfs?)\b/gi, 'orientação')
    .replace(/\b(crie|criar|gere|gerar|produza|produzir)\b/gi, 'pesquisar');
}

function montarPromptPesquisa(tema) {
  return `Faça uma pesquisa jurídica e tributária somente leitura sobre o assunto abaixo.
Não execute ações. Entregue somente uma base técnica fundamentada para uso interno do contador.
Consulte primeiro as leis locais com busca textual e leitura do artigo integral. Verifique também a
situação atual e vigente hoje em fontes oficiais na internet. Diferencie norma publicada, vigência,
produção de efeitos, interpretação e ponto ainda pendente. Não invente artigo, prazo ou conclusão.
Liste ao final os diplomas, artigos confirmados, órgãos, data de consulta e URLs oficiais encontradas.

ASSUNTO INFORMADO PELO CONTADOR:
${tema}`;
}

async function pesquisar({ tenant, db, instrucao, empresa, competencia, usuario, userId }) {
  const tema = temaSeguro(instrucao);
  if (tema.length < 4) {
    const e = new Error('Explique o tema que deve ser pesquisado.');
    e.status = 400;
    throw e;
  }

  if (pesquisadorTeste) return pesquisadorTeste({ tenant, db, tema, empresa, competencia });

  let texto = '';
  const ferramentas = [];
  const evidencias = [];
  const prompt = montarPromptPesquisa(tema);
  const modelo = modelosConsultor.resolver(null, tenant?.consultor_modelo).id;
  const uso = await consultor.responder({
    tenant,
    db,
    mensagens: [{ role: 'user', content: prompt }],
    pesquisa: {
      modo: 'estudo',
      empresa: empresa ? {
        id: empresa.id || empresa.empresa_id,
        nome: empresa.nome_fantasia || empresa.razao_social,
        cnpj: empresa.cnpj,
        regime: empresa.regime_tributario,
      } : null,
      competencia: String(competencia || '').replace(/\D/g, '').slice(0, 6),
    },
    onTexto: (delta) => { texto += delta || ''; },
    onFerramenta: (evento) => {
      if (evento?.fase !== 'fim' || !evento?.nome) return;
      ferramentas.push(evento.nome);
      if (!['buscar_lei', 'grep_lei', 'ler_lei', 'web_search'].includes(evento.nome)) return;
      const bruto = typeof evento.saida === 'string' ? evento.saida : JSON.stringify(evento.saida || '');
      const trecho = String(bruto || '').trim().slice(0, 8000);
      if (trecho) evidencias.push(`${evento.nome}:\n${trecho}`);
    },
    usuario,
    userId,
    conversaId: null,
    modelo,
  });

  const ferramentasUsadas = [...new Set(ferramentas.length ? ferramentas : (uso.ferramentasChamadas || []))];
  const consultouFonte = ferramentasUsadas.some((nome) => ['buscar_lei', 'grep_lei', 'ler_lei', 'web_search'].includes(nome));
  if (texto.trim().length < 20 && !evidencias.length) {
    const e = new Error('Não consegui concluir a pesquisa agora. Tente novamente; você pode escrever o tema de forma simples.');
    e.status = 422;
    throw e;
  }
  if (!consultouFonte && !evidencias.length) {
    const e = new Error('A pesquisa não conseguiu consultar uma fonte legal ou oficial. Tente novamente em alguns instantes.');
    e.status = 422;
    throw e;
  }
  const textoFundamentado = [
    texto.trim(),
    evidencias.length ? `EVIDÊNCIAS BRUTAS CONSULTADAS PELO SISTEMA:\n\n${evidencias.join('\n\n')}` : '',
  ].filter(Boolean).join('\n\n');
  return {
    texto: textoFundamentado,
    ferramentas: ferramentasUsadas,
    modelo,
    usage: {
      prompt_tokens: uso.tokensEntrada || 0,
      completion_tokens: uso.tokensSaida || 0,
      total_tokens: (uso.tokensEntrada || 0) + (uso.tokensSaida || 0),
    },
  };
}

function setPesquisadorForTests(fn) { pesquisadorTeste = fn; }

module.exports = {
  pesquisar,
  _setPesquisadorForTests: setPesquisadorForTests,
  _temaSeguro: temaSeguro,
  _montarPromptPesquisa: montarPromptPesquisa,
};
