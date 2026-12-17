/**
 * Pacote único de dados para decisão idAtividade PGDAS — fonte para agente e UI.
 */
const fs = require('fs');
const path = require('path');
const pgdasPerfilService = require('./pgdas-perfil.service');
const { PGDAS_ATIVIDADES } = require('../../utils/pgdasAtividadesDominio');

const EXCERPT_PATH = path.join(__dirname, '../../data/serpro/PGDAS_MANUAL_ATIVIDADES_EXCERPT.txt');
const REGRAS_PATH = path.join(__dirname, '../../data/serpro/PGDAS_REGRAS_ATIVIDADE.txt');

function lerArquivoData(filePath, maxChars = 8000) {
  try {
    if (fs.existsSync(filePath)) {
      return fs.readFileSync(filePath, 'utf8').slice(0, maxChars);
    }
  } catch {
    /* ignore */
  }
  return null;
}

function compactarNota(n) {
  return {
    id: n.id,
    numeroNfse: n.numeroNfse,
    competencia: n.competencia,
    codigoServico: n.codigoServico,
    valorServico: n.valorServico,
    valorIss: n.valorIss,
    aliquotaIss: n.aliquotaIss,
    issRetido: n.issRetido,
    tomadorNome: n.tomadorNome,
    tomadorDoc: n.tomadorDoc,
    tomadorMunicipio: n.tomadorMunicipio,
    tomadorUf: n.tomadorUf,
    tomadorCep: n.tomadorCep,
    prestadorMunicipio: n.prestadorMunicipio,
    prestadorUf: n.prestadorUf,
    descricaoServico: String(n.descricaoServico || '').slice(0, 2000),
    classificacaoPgdas: n.classificacaoPgdas,
    issTransporte: n.issTransporte,
    indiciosLocalPrestacao: n.indiciosLocalPrestacao,
    issDevidoMunicipioInferido: n.issDevidoMunicipioInferido,
  };
}

function compactarCnaes(cnaes) {
  return (cnaes || []).map((c) => ({
    codigo: c.codigo,
    principal: c.principal,
    descricao: c.descricao,
    anexo: c.simples?.anexo || null,
    fatorR: c.simples?.tem_fator_r ? true : false,
  }));
}

function resumoPacote(pacote) {
  const codigos = [...new Set((pacote.notas || []).map((n) => n.codigoServico).filter(Boolean))];
  const tomadores = [...new Set((pacote.notas || []).map((n) => n.tomadorDoc).filter(Boolean))];
  const total = (pacote.notas || []).reduce((s, n) => s + (n.valorServico || 0), 0);
  return {
    periodoApuracao: pacote.periodoApuracao,
    qtdNotas: pacote.notas?.length || 0,
    codigosServico: codigos,
    qtdTomadores: tomadores.length,
    valorTotal: total,
    charsPacoteJson: JSON.stringify(pacote).length,
  };
}

async function montarPacoteDecisao(empresaId, userId, periodoApuracao) {
  const periodo = String(periodoApuracao || '').replace(/\D/g, '').slice(0, 6);
  if (periodo.length !== 6) throw new Error('Informe periodoApuracao no formato AAAAMM.');

  const contexto = await pgdasPerfilService.montarContextoConsultor(empresaId, userId);
  if (!contexto) throw new Error('Empresa não encontrada.');

  if (contexto.empresa.regime !== 'simples_nacional' && contexto.empresa.regime !== 'mei') {
    throw new Error('Consultor PGDAS disponível apenas para Simples Nacional ou MEI.');
  }

  const notas = await pgdasPerfilService.listarNotasCompetencia(empresaId, periodo, {
    ...contexto.empresa,
    cnaes: contexto.cnaes,
  });

  const recorrencia = pgdasPerfilService.avaliarRecorrenciaAtividade(contexto.perfilAtual, notas);

  const declaracoesResumo = (contexto.declaracoes?.periodos || []).slice(0, 8).map((d) => ({
    periodoApuracao: d.periodoApuracao,
    operacao: d.operacao || null,
  }));

  const pacote = {
    versao: 1,
    geradoEm: new Date().toISOString(),
    periodoApuracao: periodo,
    empresa: {
      id: contexto.empresa.id,
      razaoSocial: contexto.empresa.razaoSocial,
      cnpj: contexto.empresa.cnpj,
      regime: contexto.empresa.regime,
      municipio: contexto.empresa.municipio,
      uf: contexto.empresa.uf,
      dataInicioAtividade: contexto.empresa.dataInicioAtividade,
    },
    cnaes: compactarCnaes(contexto.cnaes),
    anexosSimples: contexto.anexosSimples || [],
    notas: notas.map(compactarNota),
    notasDetalhadas: notas,
    recorrencia,
    perfilAtual: contexto.perfilAtual,
    novosTomadores: recorrencia.novosTomadores || [],
    novosCodigosServico: recorrencia.novosCodigos || [],
    declaracoesResumo,
    manualAtividadesExcerpt: lerArquivoData(EXCERPT_PATH, 12000) || contexto.manualPgdas?.slice(0, 12000),
    regrasDecisao: lerArquivoData(REGRAS_PATH, 10000),
    dominioIds: PGDAS_ATIVIDADES.map((a) => ({
      id: a.id,
      grupo: a.grupo,
      descricao: a.descricao,
    })),
  };

  pacote.resumo = resumoPacote(pacote);

  return pacote;
}

module.exports = {
  montarPacoteDecisao,
  compactarNota,
  resumoPacote,
};
