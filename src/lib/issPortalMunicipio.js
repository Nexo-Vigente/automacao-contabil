/**
 * Portais municipais de ISS — links operacionais por município do prestador.
 * Prioridade: código IBGE no cadastro da empresa → nome do município + UF.
 */

const PORTAIS_POR_IBGE = {
  3550308: {
    municipio: 'São Paulo',
    uf: 'SP',
    sistema: 'NFS-e Paulistana / Nota do Milhão',
    links: [
      {
        label: 'Guias de pagamento ISS (NFS-e)',
        url: 'https://nfe.prefeitura.sp.gov.br/login.aspx?tipo=guia',
        destaque: true,
        hint: 'Recomendado para ISS sobre NFS-e emitidas em SP.',
      },
      {
        label: 'Portal Nota do Milhão',
        url: 'https://notadomilhao.prefeitura.sp.gov.br/',
      },
      {
        label: 'DAMSP — emissão de guia',
        url: 'https://www3.prefeitura.sp.gov.br/damsp_iss/App/f002_dados.aspx',
        hint: 'Alternativo; para NFS-e o sistema prefere guia pela NFS-e.',
      },
    ],
  },
  3510500: {
    municipio: 'Caraguatatuba',
    uf: 'SP',
    sistema: 'SIGISS — Meu Município',
    links: [
      {
        label: 'Portal ISS — Caraguatatuba',
        url: 'https://caraguatatuba.meumunicipio.online/iss',
        destaque: true,
      },
      {
        label: 'SIGISS (acesso alternativo)',
        url: 'https://caraguatatuba.sigiss.com.br/',
      },
    ],
  },
};

function normalizarChaveMunicipio(municipio, uf) {
  const m = String(municipio || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim();
  const u = String(uf || '').toUpperCase().trim();
  return `${m}|${u}`;
}

const PORTAIS_POR_NOME = Object.fromEntries(
  Object.values(PORTAIS_POR_IBGE).map((p) => [
    normalizarChaveMunicipio(p.municipio, p.uf),
    p,
  ])
);

/**
 * @param {{ codigo_municipio_ibge?: number|string, municipio?: string, uf?: string }} empresa
 */
export function resolverPortalIss(empresa = {}) {
  const ibge = Number(empresa.codigo_municipio_ibge);
  if (ibge && PORTAIS_POR_IBGE[ibge]) {
    return { ...PORTAIS_POR_IBGE[ibge], ibge, origem: 'ibge' };
  }

  const chave = normalizarChaveMunicipio(empresa.municipio, empresa.uf);
  if (PORTAIS_POR_NOME[chave]) {
    return { ...PORTAIS_POR_NOME[chave], ibge: ibge || null, origem: 'nome' };
  }

  const municipio = empresa.municipio || null;
  const uf = empresa.uf || null;
  if (!municipio) {
    return {
      municipio: null,
      uf: null,
      sistema: null,
      links: [],
      ibge: ibge || null,
      origem: null,
      generico: true,
    };
  }

  const busca = `prefeitura ${municipio} ${uf || ''} ISS guia`.trim();
  return {
    municipio,
    uf,
    sistema: 'Portal da prefeitura',
    links: [
      {
        label: `Buscar portal ISS — ${municipio}${uf ? `/${uf}` : ''}`,
        url: `https://www.google.com/search?q=${encodeURIComponent(busca)}`,
        destaque: true,
        externo: true,
      },
    ],
    ibge: ibge || null,
    origem: 'generico',
    generico: true,
  };
}
