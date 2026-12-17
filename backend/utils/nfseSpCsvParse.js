'use strict';

const crypto = require('crypto');
const { competenciaFromDate } = require('./nfseXmlParse');

function soDigitos(valor) { return String(valor || '').replace(/\D/g, ''); }

function normalizarCabecalho(valor) {
  return String(valor || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .trim().toLowerCase().replace(/\s+/g, ' ');
}

function separarLinha(linha) {
  // O export da Prefeitura de São Paulo usa ponto e vírgula e não envolve
  // campos em aspas. Ainda assim, este leitor preserva ; dentro de aspas.
  const saida = [];
  let atual = '';
  let aspas = false;
  const texto = String(linha || '');
  for (let i = 0; i < texto.length; i += 1) {
    const ch = texto[i];
    if (ch === '"') {
      if (aspas && texto[i + 1] === '"') { atual += '"'; i += 1; }
      else aspas = !aspas;
    } else if (ch === ';' && !aspas) {
      saida.push(atual); atual = '';
    } else atual += ch;
  }
  saida.push(atual);
  return saida;
}

function numeroBr(valor) {
  const raw = String(valor ?? '').trim();
  if (!raw) return 0;
  const limpo = raw.replace(/\s/g, '').replace(/\./g, '').replace(',', '.');
  const numero = Number(limpo);
  if (!Number.isFinite(numero)) throw new Error(`Valor monetário inválido: ${raw}.`);
  return Math.round(numero * 100) / 100;
}

function dataSp(valor) {
  const match = String(valor || '').trim().match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!match) return null;
  const [, dia, mes, ano, hora = '00', minuto = '00', segundo = '00'] = match;
  return `${ano}-${mes}-${dia}T${hora}:${minuto}:${segundo}`;
}

function chaveSpCsv(cnpj, numero, verificacao) {
  const base = [soDigitos(cnpj), String(numero || '').trim(), String(verificacao || '').trim().toUpperCase()].join('|');
  return `NFSE-SP-${crypto.createHash('sha256').update(base).digest('hex').slice(0, 48).toUpperCase()}`;
}

function indiceCabecalho(cabecalhos) {
  const mapa = new Map();
  cabecalhos.forEach((nome, indice) => mapa.set(normalizarCabecalho(nome), indice));
  return mapa;
}

function campo(colunas, mapa, nome) {
  const indice = mapa.get(normalizarCabecalho(nome));
  return indice == null ? '' : String(colunas[indice] ?? '').trim();
}

function isSpCsvExport(texto) {
  const primeira = String(texto || '').replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0];
  if (!primeira.includes(';')) return false;
  const headers = new Set(separarLinha(primeira).map(normalizarCabecalho));
  return [
    'tipo de registro', 'nº nfs-e', 'data hora nfe',
    'codigo de verificacao da nfs-e', 'cpf/cnpj do prestador',
    'valor dos servicos', 'discriminacao dos servicos',
  ].every((item) => headers.has(normalizarCabecalho(item)));
}

function parseDetalheSpCsv(colunas, mapa) {
  const numero = campo(colunas, mapa, 'Nº NFS-e');
  const emissao = dataSp(campo(colunas, mapa, 'Data Hora NFE'));
  const fatoGerador = dataSp(campo(colunas, mapa, 'Data do Fato Gerador'));
  const prestadorDoc = soDigitos(campo(colunas, mapa, 'CPF/CNPJ do Prestador'));
  const tomadorDoc = soDigitos(campo(colunas, mapa, 'CPF/CNPJ do Tomador'));
  const codigoVerificacao = campo(colunas, mapa, 'Código de Verificação da NFS-e');
  const situacao = campo(colunas, mapa, 'Situação da Nota Fiscal').toUpperCase();
  const cancelada = /^(C|CANCELAD[AO]|2)$/.test(situacao)
    || !!campo(colunas, mapa, 'Data de Cancelamento');
  const valorServico = numeroBr(campo(colunas, mapa, 'Valor dos Serviços'));
  const valorIss = numeroBr(campo(colunas, mapa, 'ISS devido'));
  const aliquotaIss = numeroBr(campo(colunas, mapa, 'Alíquota'));
  const issRetido = /^S$/i.test(campo(colunas, mapa, 'ISS Retido'));
  const dataCompetencia = fatoGerador || emissao;
  if (!numero) throw new Error('Registro sem número da NFS-e.');
  if (!emissao) throw new Error(`NFS-e ${numero}: data de emissão inválida.`);
  if (!prestadorDoc) throw new Error(`NFS-e ${numero}: CPF/CNPJ do prestador ausente.`);

  return {
    numero_nfse: String(numero).replace(/^0+(?=\d)/, ''),
    chave_acesso: chaveSpCsv(prestadorDoc, numero, codigoVerificacao),
    data_emissao: emissao,
    data_competencia: dataCompetencia,
    competencia: competenciaFromDate(dataCompetencia),
    situacao: cancelada ? 'cancelada' : 'ativa',
    tomador_doc: tomadorDoc || null,
    tomador_nome: campo(colunas, mapa, 'Razão Social do Tomador') || null,
    prestador_doc: prestadorDoc,
    prestador_nome: campo(colunas, mapa, 'Razão Social do Prestador') || null,
    descricao_servico: campo(colunas, mapa, 'Discriminação dos Serviços') || null,
    valor_servico: valorServico,
    valor_iss: valorIss,
    valor_liquido: issRetido ? Math.round((valorServico - valorIss) * 100) / 100 : valorServico,
    aliquota_iss: aliquotaIss,
    codigo_servico: campo(colunas, mapa, 'Código do Serviço Prestado na Nota Fiscal') || null,
    _sentido: null,
    dados_parseados: {
      layoutDetectado: 'sp_csv',
      codigoVerificacao,
      imPrestador: campo(colunas, mapa, 'Inscrição Municipal do Prestador') || null,
      cnpjPrestador: prestadorDoc,
      razaoPrestador: campo(colunas, mapa, 'Razão Social do Prestador') || null,
      situacaoNfse: situacao || null,
      dataCancelamento: dataSp(campo(colunas, mapa, 'Data de Cancelamento')),
      issRetido,
      dataFatoGerador: fatoGerador,
      municipioPrestacaoIbge: campo(colunas, mapa, 'Município Prestação - cód. IBGE') || null,
    },
  };
}

function parseDetalheLineSpCsv(linha, cabecalhos) {
  if (!Array.isArray(cabecalhos) || !cabecalhos.length) throw new Error('Cabeçalho do CSV de São Paulo ausente.');
  return parseDetalheSpCsv(separarLinha(linha), indiceCabecalho(cabecalhos));
}

function parseNfseSpCsvExport(texto, { nomeArquivo = '' } = {}) {
  const linhas = String(texto || '').replace(/^\uFEFF/, '').split(/\r?\n/)
    .map((linha) => linha.trimEnd()).filter((linha) => linha.trim());
  if (!linhas.length) throw new Error('Arquivo CSV de São Paulo vazio.');
  if (!isSpCsvExport(linhas[0])) throw new Error('Cabeçalho do CSV de São Paulo não reconhecido.');
  const cabecalhos = separarLinha(linhas[0]);
  const mapa = indiceCabecalho(cabecalhos);
  const sentidoArquivo = /^NFSe_R_/i.test(String(nomeArquivo || '')) ? 'tomada' : 'emitida';
  const notas = [];
  const linhasErro = [];
  let trailer = null;

  for (let i = 1; i < linhas.length; i += 1) {
    const colunas = separarLinha(linhas[i]);
    const tipo = String(colunas[0] || '').trim();
    if (/^total$/i.test(tipo)) {
      if (trailer || i !== linhas.length - 1) throw new Error('Totalizador deve ser único e o último registro do CSV.');
      trailer = {
        quantidade: Number(String(colunas[1] || '').replace(/\D/g, '')) || 0,
        valorServicos: numeroBr(colunas[mapa.get(normalizarCabecalho('Valor dos Serviços'))]),
      };
      continue;
    }
    if (tipo !== '2') {
      linhasErro.push({ linha: i + 1, erro: `Tipo de registro desconhecido no CSV de São Paulo: ${tipo || '(vazio)'}.` });
      continue;
    }
    try {
      const nota = parseDetalheSpCsv(colunas, mapa);
      nota._sentido = sentidoArquivo;
      nota._linhaBruta = linhas[i];
      nota._numeroLinha = i + 1;
      notas.push(nota);
    } catch (erro) {
      linhasErro.push({ linha: i + 1, numero: colunas[1] || null, erro: erro.message });
    }
  }
  return {
    header: { layout: 'sp_csv', colunas: cabecalhos.length, cabecalhos },
    notas, trailer, linhasErro, sentidoArquivo,
  };
}

function conferirTrailerSpCsv(notas, trailer) {
  if (!trailer) return ['Arquivo CSV de São Paulo sem totalizador.'];
  const ativas = notas.filter((nota) => nota.situacao !== 'cancelada');
  const totalCentavos = ativas.reduce((soma, nota) => soma + Math.round(nota.valor_servico * 100), 0);
  const erros = [];
  if (trailer.quantidade !== notas.length) erros.push(`Totalizador indica ${trailer.quantidade} nota(s), mas foram lidas ${notas.length}.`);
  if (Math.round(trailer.valorServicos * 100) !== totalCentavos) {
    erros.push(`Totalizador R$ ${trailer.valorServicos.toFixed(2)} ≠ soma das notas ativas R$ ${(totalCentavos / 100).toFixed(2)}.`);
  }
  return erros;
}

module.exports = {
  isSpCsvExport,
  parseNfseSpCsvExport,
  parseDetalheSpCsv,
  parseDetalheLineSpCsv,
  conferirTrailerSpCsv,
  separarLinha,
};
