/**
 * Classificação genérica serviço NFS-e → LC 116 → item Manual PGDAS-D.
 * Sem viés por empresa — regras por código municipal/nacional, CNAE e texto da nota.
 */

const CODIGOS_SP_LC116 = {
  '02340': '16.01',
  '02341': '16.01',
  '02342': '16.01',
  '02343': '16.01',
};

const CNAE_TRANSPORTE_INTER = /^49(2[0-9]|3[0-9]|4[0-9]|5[0-9]|6[0-9]|7[0-9]|8[0-9]|9[0-9])/;

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

function normalizarTexto(v) {
  return String(v || '')
    .toUpperCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '');
}

function inferirLc116Codigo(codigoServico) {
  const raw = String(codigoServico || '').trim();
  const digits = onlyDigits(raw);

  const sp = digits.padStart(5, '0').slice(-5);
  if (CODIGOS_SP_LC116[sp]) {
    return { lc116: CODIGOS_SP_LC116[sp], fonte: `código municipal SP ${sp}` };
  }

  if (digits.length === 6) {
    const item = parseInt(digits.slice(0, 2), 10);
    const sub = digits.slice(2, 4);
    if (item > 0) {
      return { lc116: `${item}.${sub}`, fonte: `código nacional/LC ${digits}` };
    }
  }

  if (digits.length === 4) {
    const item = parseInt(digits.slice(0, 2), 10);
    const sub = digits.slice(2, 4);
    if (item > 0) return { lc116: `${item}.${sub}`, fonte: `código ${raw}` };
  }

  return null;
}

function textoIndicaTransporte(texto) {
  const t = normalizarTexto(texto);
  return (
    /\bTRANSPORTE\b/.test(t) ||
    /\bFRETAMENTO\b/.test(t) ||
    /\bTRANSLADO\b/.test(t) ||
    /\bPASSAGEIRO/.test(t) ||
    /\bONIBUS\b/.test(t) ||
    /\bLOCACAO DE ONIBUS\b/.test(t)
  );
}

function cnaeIndicaTransporteInter(cnaes) {
  return (cnaes || []).some((c) => {
    const cod = onlyDigits(c.codigo).slice(0, 7);
    if (!CNAE_TRANSPORTE_INTER.test(cod)) return false;
    const desc = normalizarTexto(c.descricao);
    return desc.includes('INTERMUNICIP') || desc.includes('FRETAMENTO') || cod.startsWith('4929');
  });
}

/**
 * @param {object} nota — enriquecida (codigoServico, descricaoServico, indiciosLocalPrestacao, ...)
 * @param {object} opts — { cnaes?: [] }
 */
function classificarServicoNota(nota, opts = {}) {
  const codigo = nota.codigoServico;
  const descricao = nota.descricaoServico || '';
  const lc = inferirLc116Codigo(codigo);
  const lc116 = lc?.lc116 || null;
  const transporteTexto = textoIndicaTransporte(descricao);
  const transporteLc116 = lc116 === '16.01';
  const transporte = transporteLc116 || transporteTexto;
  const cnaes = opts.cnaes || [];
  const cnaeInter = cnaeIndicaTransporteInter(cnaes);

  const out = {
    lc116,
    lc116Fonte: lc?.fonte || null,
    natureza: transporte ? 'transporte' : 'servico_generico',
    transporteColetivoMunicipal: transporteLc116,
    cnaeSugereTransporteIntermunicipal: cnaeInter,
    itemManualPgdas: null,
    idsPermitidos: null,
    idsProibidos: null,
    observacao: null,
  };

  if (transporteLc116 || (transporte && lc116 === '16.01')) {
    out.itemManualPgdas = 8;
    out.idsPermitidos = '25-27';
    out.idsProibidos = '9-18 (item 7 genérico — PROIBIDO para LC 116 16.01)';
    out.observacao =
      'Manual PGDAS-D item 8: transporte coletivo municipal rodoviário/metro/ferro/aquaviário (LC 116 subitem 16.01). Escolher 25/26/27 conforme ISS outro município, ISS próprio município ou retenção.';
  } else if (transporte && cnaeInter) {
    out.itemManualPgdas = '8 ou 11';
    out.idsPermitidos = '25-27 ou 34-35';
    out.idsProibidos = '9-18';
    out.observacao =
      'Nota indica transporte e CNAE sugere fretamento intermunicipal. Se código da nota for 16.01/municipal → item 8 (25-27). Se enquadrado no art. 17 VI LC 123/2006 (transporte intermunicipal de passageiros) → item 11 (34-35). Nunca item 7 genérico.';
  } else if (transporte) {
    out.itemManualPgdas = 8;
    out.idsPermitidos = '25-27';
    out.idsProibidos = '9-18';
    out.observacao = 'Natureza transporte detectada na discriminação — preferir item 8 (25-27), não item 7.';
  }

  if (lc116 && ['7.02', '7.05'].includes(lc116)) {
    out.itemManualPgdas = 8;
    out.idsPermitidos = '19-24';
    out.idsProibidos = '9-18';
    out.observacao = 'Construção civil LC 116 7.02/7.05 → item 8 PGDAS (ids 19-24), não item 7.';
  }

  return out;
}

function inferirIssTransporte(nota) {
  const prestador = {
    municipio: nota.prestadorMunicipio,
    uf: nota.prestadorUf,
  };
  const indicios = nota.indiciosLocalPrestacao || [];
  const evento = indicios.find((i) => i.tipo === 'evento')?.valor;
  const obra = indicios.find((i) => i.tipo === 'obra' || i.tipo === 'endereco_obra')?.valor;

  if (evento) {
    const ev = normalizarTexto(evento);
    if (/\bSP\b/.test(ev) && prestador.uf === 'SP') {
      return {
        municipioProvavel: prestador.municipio || 'São Paulo',
        uf: 'SP',
        fonte: `local execução (evento): ${evento.trim()}`,
        issProprioMunicipioPrestador: true,
      };
    }
  }

  if (obra) {
    return {
      municipioProvavel: null,
      uf: null,
      fonte: `obra/endereço na discriminação: ${obra.trim().slice(0, 80)}`,
      issProprioMunicipioPrestador: null,
    };
  }

  const pm = normalizarTexto(prestador.municipio);
  const tm = normalizarTexto(nota.tomadorMunicipio);
  if (pm && tm && pm === tm) {
    return {
      municipioProvavel: nota.prestadorMunicipio,
      uf: nota.prestadorUf,
      fonte: 'tomador e prestador no mesmo município',
      issProprioMunicipioPrestador: true,
    };
  }

  if (pm && tm && pm !== tm) {
    return {
      municipioProvavel: null,
      uf: null,
      fonte: 'tomador em município diferente do prestador — LC 116: ISS no local da prestação do transporte',
      issProprioMunicipioPrestador: null,
    };
  }

  return null;
}

function idEstaNoItem7Generico(id) {
  const n = Number(id);
  return n >= 9 && n <= 18;
}

function idEstaNoItem8Transporte(id) {
  const n = Number(id);
  return n >= 25 && n <= 27;
}

module.exports = {
  classificarServicoNota,
  inferirLc116Codigo,
  inferirIssTransporte,
  idEstaNoItem7Generico,
  idEstaNoItem8Transporte,
  textoIndicaTransporte,
};
