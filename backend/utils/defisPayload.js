/**
 * Normaliza rascunho/payload DEFIS para TRANSDECLARACAO141 (Serpro).
 */
const { onlyDigits } = require('../modulos/serpro/fiscal/serpro-config');
const { round2 } = require('./defisCalculo');

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function mapIssRetido(items) {
  if (!Array.isArray(items)) return [];
  return items
    .filter((i) => num(i.valor) > 0)
    .map((i) => ({
      uf: String(i.uf || i.Uf || '').toUpperCase().slice(0, 2),
      codMunicipio: String(i.codMunicipio || i.codigoMunicipio || i.CodigoMunicipio || '')
        .replace(/\D/g, '')
        .slice(-4)
        .padStart(4, '0'),
      valor: round2(i.valor),
    }))
    .filter((i) => i.uf && i.codMunicipio);
}

function mapSocio(s) {
  const cpf = onlyDigits(s.cpf).slice(0, 11);
  return {
    cpf,
    rendimentosIsentos: round2(s.rendimentosIsentos),
    rendimentosTributaveis: round2(s.rendimentosTributaveis),
    participacaoCapitalSocial: round2(s.participacaoCapitalSocial),
    irRetidoFonte: round2(s.irRetidoFonte ?? 0),
  };
}

function mapEstabelecimento(e) {
  const cnpj = onlyDigits(e.cnpjCompleto || e.cnpj).slice(0, 14);
  return {
    cnpjCompleto: cnpj,
    estoqueInicial: round2(e.estoqueInicial),
    estoqueFinal: round2(e.estoqueFinal),
    saldoCaixaInicial: round2(e.saldoCaixaInicial),
    saldoCaixaFinal: round2(e.saldoCaixaFinal),
    aquisicoesMercadoInterno: round2(e.aquisicoesMercadoInterno),
    importacoes: round2(e.importacoes),
    totalEntradasPorTransferencia: round2(e.totalEntradasPorTransferencia),
    totalSaidasPorTransferencia: round2(e.totalSaidasPorTransferencia),
    totalDevolucoesVendas: round2(e.totalDevolucoesVendas),
    totalEntradas: round2(e.totalEntradas),
    totalDevolucoesCompras: round2(e.totalDevolucoesCompras),
    totalDespesas: round2(e.totalDespesas),
    operacoesInterestaduais: Array.isArray(e.operacoesInterestaduais)
      ? e.operacoesInterestaduais.map((o) => ({
          uf: String(o.uf || o.Uf || '').toUpperCase().slice(0, 2),
          valor: round2(o.valor || o.Valor),
          tipoOperacao: Number(o.tipoOperacao || o.TipoOperacao || 1),
        }))
      : [],
    issRetidosFonte: mapIssRetido(e.issRetidosFonte || e.IssRetidosFonte),
    prestacoesServicoComunicacao: mapIssRetido(
      e.prestacoesServicoComunicacao || e.PrestacaoServicosComunicacao
    ),
    mudancaOutroMunicipio: Array.isArray(e.mudancaOutroMunicipio) ? e.mudancaOutroMunicipio : [],
    prestacoesServicoTransporte: mapIssRetido(
      e.prestacoesServicoTransporte || e.PrestacoesServicoTransporte
    ),
  };
}

/**
 * @param {object} input rascunho editável (preparar ou body do frontend)
 */
function buildDefisTransmissaoPayload(input) {
  const ano = Number(onlyDigits(String(input.ano || input.anoCalendario)).slice(0, 4));
  if (!ano || ano < 2000) {
    const err = new Error('Ano-calendário inválido.');
    err.status = 400;
    throw err;
  }

  const emp = input.empresa || {};
  const socios = (emp.socios || []).map(mapSocio).filter((s) => s.cpf.length === 11);
  if (!socios.length) {
    const err = new Error('Informe ao menos um sócio com CPF válido.');
    err.status = 400;
    throw err;
  }

  const pct = socios.reduce((s, x) => s + x.participacaoCapitalSocial, 0);
  if (Math.abs(pct - 100) > 0.05) {
    const err = new Error(`Participação dos sócios deve totalizar 100% (atual: ${round2(pct)}%).`);
    err.status = 400;
    throw err;
  }

  const estabelecimentos = (emp.estabelecimentos || []).map(mapEstabelecimento);
  if (!estabelecimentos.length) {
    const err = new Error('Informe ao menos um estabelecimento.');
    err.status = 400;
    throw err;
  }

  const payload = {
    ano,
    situacaoEspecial: input.situacaoEspecial || null,
    inatividade: input.inatividade != null ? Number(input.inatividade) : 0,
    empresa: {
      ganhoCapital: round2(emp.ganhoCapital),
      qtdEmpregadoInicial: Math.max(0, Math.floor(num(emp.qtdEmpregadoInicial))),
      qtdEmpregadoFinal: Math.max(0, Math.floor(num(emp.qtdEmpregadoFinal))),
      lucroContabil: emp.lucroContabil != null ? round2(emp.lucroContabil) : undefined,
      receitaExportacaoDireta: round2(emp.receitaExportacaoDireta),
      comerciaisExportadoras: emp.comerciaisExportadoras || [],
      socios,
      participacaoCotasTesouraria: round2(emp.participacaoCotasTesouraria),
      ganhoRendaVariavel: round2(emp.ganhoRendaVariavel),
      doacoesCampanhaEleitoral: emp.doacoesCampanhaEleitoral || [],
      estabelecimentos,
      naoOptante: emp.naoOptante || null,
    },
  };

  if (payload.empresa.lucroContabil === undefined) {
    delete payload.empresa.lucroContabil;
  }

  return payload;
}

module.exports = {
  buildDefisTransmissaoPayload,
};
