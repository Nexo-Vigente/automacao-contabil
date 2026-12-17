/**
 * Extrai receita bruta de texto de declaração/extrato PGDAS-D (PDF → texto).
 */

function parseMoedaBr(v) {
  if (v == null || v === '') return 0;
  const s = String(v).trim();
  const n = Number(s.replace(/\./g, '').replace(',', '.'));
  return Number.isNaN(n) ? 0 : n;
}

function parseReceitaFromPgdasText(text) {
  if (!text || typeof text !== 'string') return null;

  const t = text.replace(/\r/g, '\n');

  const internoMatch = t.match(
    /receitas?\s+(?:no\s+)?mercado\s+interno[^\d\n]{0,80}([\d]{1,3}(?:\.[\d]{3})*,[\d]{2}|[\d]+,[\d]{2})/i
  );
  const externoMatch = t.match(
    /receitas?\s+(?:no\s+)?mercado\s+externo[^\d\n]{0,80}([\d]{1,3}(?:\.[\d]{3})*,[\d]{2}|[\d]+,[\d]{2})/i
  );
  const receitaInterno = internoMatch ? parseMoedaBr(internoMatch[1]) : 0;
  const receitaExterno = externoMatch ? parseMoedaBr(externoMatch[1]) : 0;
  if (receitaInterno + receitaExterno > 0) {
    return {
      receitaInterno,
      receitaExterno,
      receitaTotal: receitaInterno + receitaExterno,
      fonte: 'pdf_texto',
    };
  }

  const patterns = [
    /receita\s+bruta\s+total[^\d\n]{0,120}([\d]{1,3}(?:\.[\d]{3})*,[\d]{2})/i,
    /receita\s+bruta\s+(?:do\s+)?per[ií]odo[^\d\n]{0,120}([\d]{1,3}(?:\.[\d]{3})*,[\d]{2})/i,
    /receita\s+bruta\s+informada[^\d\n]{0,120}([\d]{1,3}(?:\.[\d]{3})*,[\d]{2})/i,
    /total\s+das\s+receitas[^\d\n]{0,80}([\d]{1,3}(?:\.[\d]{3})*,[\d]{2})/i,
    /RPA[^\d\n]{0,40}([\d]{1,3}(?:\.[\d]{3})*,[\d]{2})/i,
  ];

  for (const re of patterns) {
    const m = t.match(re);
    if (m) {
      const total = parseMoedaBr(m[1]);
      if (total > 0) {
        return {
          receitaInterno: total,
          receitaExterno: 0,
          receitaTotal: total,
          fonte: 'pdf_texto',
        };
      }
    }
  }

  return null;
}

function extrairReceitaPeriodoIndice(periodo) {
  if (!periodo || typeof periodo !== 'object') return null;

  const interno = Number(
    periodo.receitaPaCompetenciaInterno ??
      periodo.receitaInterno ??
      periodo.receitaBrutaInterna ??
      periodo.valorReceitaInterno ??
      0
  );
  const externo = Number(
    periodo.receitaPaCompetenciaExterno ??
      periodo.receitaExterno ??
      periodo.receitaBrutaExterna ??
      periodo.valorReceitaExterno ??
      0
  );
  const totalDireto = Number(
    periodo.receitaBruta ??
      periodo.receitaBrutaTotal ??
      periodo.valorReceita ??
      periodo.receitaTotal ??
      0
  );

  if (!Number.isNaN(interno) && !Number.isNaN(externo) && interno + externo > 0) {
    return {
      receitaInterno: interno,
      receitaExterno: externo,
      receitaTotal: interno + externo,
      fonte: 'indice_serpro',
    };
  }
  if (!Number.isNaN(totalDireto) && totalDireto > 0) {
    return {
      receitaInterno: totalDireto,
      receitaExterno: 0,
      receitaTotal: totalDireto,
      fonte: 'indice_serpro',
    };
  }

  const decl = periodo.declaracao || periodo.resumoDeclaracao;
  if (decl && typeof decl === 'object') {
    return extrairReceitaPeriodoIndice(decl);
  }

  return null;
}

/** Total do DAS no extrato PGDAS-D (PDF → texto). */
function parseDasTotalFromExtratoText(text) {
  if (!text || typeof text !== 'string') return 0;

  const t = text.replace(/\r/g, '');

  const secDas = t.match(
    /Principal([\d]{1,3}(?:\.[\d]{3})*,[\d]{2})Multa[\d.,]+Juros[\d.,]+Total([\d]{1,3}(?:\.[\d]{3})*,[\d]{2})/i
  );
  if (secDas) {
    const total = parseMoedaBr(secDas[2]);
    if (total > 0) return total;
  }

  const secExigivel = t.match(
    /Total do Débito Exigível \(R\$\)[\s\S]{0,400}?Total([\d]{1,3}(?:\.[\d]{3})*,[\d]{2})/i
  );
  if (secExigivel) {
    const total = parseMoedaBr(secExigivel[1]);
    if (total > 0) return total;
  }

  return 0;
}

module.exports = {
  parseReceitaFromPgdasText,
  extrairReceitaPeriodoIndice,
  parseDasTotalFromExtratoText,
  parseMoedaBr,
};
