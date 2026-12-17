/**
 * Monta payload TRANSDECLARACAO11 (PGDAS-D) conforme documentação Serpro.
 */
const {
  atividadeRequerIssOutroMunicipio,
  idAtividadeIssProprioPar,
} = require('./pgdasAtividadesDominio');
const { resolverAnexoAtividade } = require('./pgdasMemoriaCalculo');
const { listarCompetenciasFolhaDeclaracao } = require('./pgdasFolhaAnterior');
function onlyDigits(v) {
  return String(v ?? '').replace(/\D/g, '');
}

function numOrZero(v) {
  const n = Number(v);
  return Number.isNaN(n) ? 0 : n;
}

function folhaObrigatoriaTodasAtividades(pa) {
  return Number(pa) >= 202611;
}

function validarFolhasSalarioObrigatorias(folhas, pa, { inicioAtividade = null } = {}) {
  // A janela começa no início de atividade quando a empresa tem menos de 12 meses.
  const esperados = listarCompetenciasFolhaDeclaracao(pa, { inicioAtividade });
  const recebidos = Array.isArray(folhas) ? folhas.map((row) => row.pa) : [];
  const unicos = new Set(recebidos);
  const janelaCorreta =
    recebidos.length === esperados.length &&
    unicos.size === esperados.length &&
    esperados.every((periodo) => unicos.has(periodo));

  if (!janelaCorreta) {
    const err = new Error(
      `A folha é obrigatória no PGDAS-D a partir do PA 11/2026. ` +
        `Informe as ${esperados.length} competências de ${esperados[0]} a ${esperados.at(-1)} ` +
        `(12 meses anteriores ou desde o início de atividade, mais o PA atual).`
    );
    err.code = 'PGDAS_FOLHA_OBRIGATORIA';
    throw err;
  }
}

/**
 * @param {object} p
 * @returns {object} dados para idServico TRANSDECLARACAO11
 */
function buildDeclaracaoPgdasPayload(p) {
  const cnpj = onlyDigits(p.cnpj).slice(0, 14);
  const pa = Number(onlyDigits(p.periodoApuracao).slice(0, 6));
  if (cnpj.length !== 14) throw new Error('CNPJ inválido.');
  if (!pa || String(pa).length !== 6) throw new Error('Período inválido (AAAAMM).');

  const semAtividade = !!p.semAtividade;
  const receitaInt = semAtividade ? 0 : numOrZero(p.receitaInterno);
  const receitaExt = semAtividade ? 0 : numOrZero(p.receitaExterno);
  const total = receitaInt + receitaExt;

  function mapAtividadeSerpro(idAtividade, valor, ctx = {}) {
    let id = Number(idAtividade);
    const v = numOrZero(valor);

    if (
      atividadeRequerIssOutroMunicipio(id) &&
      !ctx.ufOutro &&
      !ctx.codigoMunicipioOutro
    ) {
      const alt = idAtividadeIssProprioPar(id);
      if (alt) id = alt;
    }

    const receita = {
      valor: v,
      isencoes: null,
      reducoes: null,
      qualificacoesTributarias: null,
      exigibilidadesSuspensas: null,
    };

    if (atividadeRequerIssOutroMunicipio(id)) {
      const uf = String(ctx.ufOutro || ctx.uf || '').trim().toUpperCase().slice(0, 2);
      const codigo = onlyDigits(ctx.codigoMunicipioOutro || ctx.codigoMunicipio).slice(0, 7);
      if (!uf || uf.length !== 2 || !codigo) {
        const alt = idAtividadeIssProprioPar(id);
        throw new Error(
          `Atividade ${idAtividade} exige ISS em outro município (UF + código IBGE). ` +
            (alt
              ? `Se o ISS for no município da empresa, use a atividade ${alt}.`
              : 'Informe município/UF de prestação.')
        );
      }
      receita.codigoOutroMunicipio = codigo;
      receita.outraUf = uf;
    } else {
      receita.codigoOutroMunicipio = null;
      receita.outraUf = null;
    }

    return {
      idAtividade: id,
      valorAtividade: v,
      receitasAtividade: [receita],
    };
  }

  const ctxEmpresa = {
    uf: p.uf,
    codigoMunicipio: p.codigoMunicipio,
    ufOutro: p.ufOutro,
    codigoMunicipioOutro: p.codigoMunicipioOutro,
  };

  let atividadesEstab = [];
  let idsAtividade = [];
  if (!semAtividade && Array.isArray(p.atividadesReceita) && p.atividadesReceita.length) {
    const comValor = p.atividadesReceita.filter((a) => numOrZero(a.valor) > 0);
    idsAtividade = comValor.map((a) => Number(a.idAtividade));
    atividadesEstab = comValor.map((a) =>
      mapAtividadeSerpro(a.idAtividade, a.valor, {
        ...ctxEmpresa,
        ufOutro: a.ufOutro,
        codigoMunicipioOutro: a.codigoMunicipioOutro,
      })
    );
  } else if (!semAtividade && total > 0) {
    idsAtividade = [Number(p.idAtividade) || 1];
    atividadesEstab = [mapAtividadeSerpro(Number(p.idAtividade) || 1, total, ctxEmpresa)];
  }

  // Sem movimento: Serpro MSG_ISN_023 — não enviar lista `atividades` (nem vazia).
  const estabelecimento = { cnpjCompleto: cnpj };
  if (atividadesEstab.length > 0) {
    estabelecimento.atividades = atividadesEstab;
  }
  const estabelecimentos = [estabelecimento];

  // Fator R: folhasSalario[] deve trazer os 12 meses anteriores ao PA (FS12).
  // Se a UI enviar folhasSalarioAnteriores, usa esses; senão, cai no comportamento
  // antigo (folha só do mês) para atividades sem Fator R.
  const folhasSalarioAnteriores = Array.isArray(p.folhasSalarioAnteriores)
    ? p.folhasSalarioAnteriores
        .map((row) => {
          const paF = Number(onlyDigits(row?.pa).slice(0, 6));
          if (!paF || String(paF).length !== 6) return null;
          return { pa: paF, valor: numOrZero(row.valor) };
        })
        .filter(Boolean)
    : null;

  // Até 10/2026, o Serpro só aceita folha quando a declaração tem atividade sujeita
  // ao Fator R. A partir de 11/2026, folhasSalario passa a ser obrigatório para toda
  // declaração, inclusive atividade de outro anexo e declaração sem movimento.
  const temAtividadeFatorR = idsAtividade.some(
    (id) => resolverAnexoAtividade(id).temFatorR
  );
  const folhaObrigatoria = folhaObrigatoriaTodasAtividades(pa);

  if (folhaObrigatoria) {
    validarFolhasSalarioObrigatorias(folhasSalarioAnteriores, pa, {
      inicioAtividade: p.dataInicioAtividade || null,
    });
  }

  let folhasSalario = null;
  if (folhaObrigatoria) {
    folhasSalario = folhasSalarioAnteriores;
  } else if (atividadesEstab.length > 0 && temAtividadeFatorR) {
    if (folhasSalarioAnteriores && folhasSalarioAnteriores.length) {
      folhasSalario = folhasSalarioAnteriores;
    } else {
      const folha = numOrZero(p.folhaSalario);
      folhasSalario = folha > 0 ? [{ pa, valor: folha }] : null;
    }
  }

  const declaracao = {
    tipoDeclaracao: Number(p.tipoDeclaracao) || 1,
    receitaPaCompetenciaInterno: receitaInt,
    receitaPaCompetenciaExterno: receitaExt,
    receitaPaCaixaInterno: null,
    receitaPaCaixaExterno: null,
    valorFixoIcms: p.valorFixoIcms != null && p.valorFixoIcms !== '' ? numOrZero(p.valorFixoIcms) : null,
    valorFixoIss: p.valorFixoIss != null && p.valorFixoIss !== '' ? numOrZero(p.valorFixoIss) : null,
    receitasBrutasAnteriores: Array.isArray(p.receitasBrutasAnteriores) && p.receitasBrutasAnteriores.length
      ? p.receitasBrutasAnteriores
          .map((row) => {
            const pa = Number(onlyDigits(row?.pa).slice(0, 6));
            if (!pa || String(pa).length !== 6) return null;
            return {
              pa,
              valorInterno: numOrZero(row.valorInterno),
              valorExterno: numOrZero(row.valorExterno),
            };
          })
          .filter(Boolean)
      : null,
    folhasSalario,
    naoOptante: null,
    estabelecimentos,
  };

  const dados = {
    cnpjCompleto: cnpj,
    pa,
    indicadorTransmissao: !!p.indicadorTransmissao,
    indicadorComparacao: p.indicadorComparacao !== false,
    declaracao,
  };

  if (Array.isArray(p.valoresParaComparacao) && p.valoresParaComparacao.length) {
    dados.valoresParaComparacao = p.valoresParaComparacao.map((v) => ({
      codigoTributo: Number(v.codigoTributo),
      valor: numOrZero(v.valor),
    }));
  }

  return dados;
}

function normalizarValoresDevidos(dadosParsed) {
  if (!dadosParsed) return [];
  const raw =
    dadosParsed.valoresDevidos ||
    dadosParsed.valorDevido ||
    dadosParsed.declaracaoTransmitida?.valoresDevidos ||
    (Array.isArray(dadosParsed) ? dadosParsed[0]?.valoresDevidos : null);
  if (!Array.isArray(raw)) return [];
  return raw.map((v) => ({
    codigoTributo: v.codigoTributo ?? v.codTributo,
    valor: v.valor ?? v.valorDevido,
  }));
}

module.exports = {
  buildDeclaracaoPgdasPayload,
  folhaObrigatoriaTodasAtividades,
  validarFolhasSalarioObrigatorias,
  normalizarValoresDevidos,
};
