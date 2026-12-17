/** Estado inicial do formulário DPS v1.01 (NFS-e Nacional — layout reforma). */

export const REGIME_NFSE = {
  simples_nacional: '1 — Simples Nacional',
  lucro_presumido: '2 — Lucro Presumido',
  lucro_real: '3 — Lucro Real',
  mei: '1 — MEI (Simples)',
};

export function emptyNfseForm() {
  const hoje = new Date();
  const competencia = hoje.toISOString().slice(0, 10);
  return {
    tpAmb: '2',
    dCompet: competencia,
    serie: '1',
    nDPS: '',
    tpEmit: '1',
    inscricaoMunicipal: '',

    tomaTipo: 'cnpj',
    tomaDoc: '',
    tomaNome: '',
    tomaEmail: '',
    tomaLogradouro: '',
    tomaNumero: '',
    tomaBairro: '',
    tomaMunicipio: '',
    tomaUf: '',
    tomaCep: '',
    tomaCodMunIbge: '',

    cLocPrestacao: '',
    cnaeAtividade: '',
    cTribNac: '',
    cTribMun: '',
    xDescServ: '',
    cNBS: '',

    vServ: '',
    vDescIncond: '',
    vDescCond: '',
    aliquotaIss: '',
    tpRetISSQN: '1',
    tribISSQN: '1',

    finNFSe: '0',
    cIndOp: '',
    indDest: '0',
    cLocalidadeIncid: '',
    vCalcReeRepRes: '',
    cstIbsCbs: '',
    cClassTrib: '',
    cCredPres: '',
  };
}

export function prestadorFromEmpresa(emp) {
  if (!emp) return {};
  const ibge = emp.codigo_municipio_ibge || '';
  return {
    inscricaoMunicipal: emp.inscricao_municipal || '',
    cLocPrestacao: ibge ? String(ibge) : '',
    cLocalidadeIncid: ibge ? String(ibge) : '',
  };
}

/** Lista CNAE principal + secundários da empresa (para seletor de atividade na nota). */
export function listarCnaesEmpresa(emp) {
  if (!emp) return [];
  const out = [];
  const seen = new Set();
  const push = (codigo, descricao, tipo) => {
    const cod = String(codigo || '').replace(/\D/g, '');
    if (!cod || seen.has(cod)) return;
    seen.add(cod);
    out.push({
      codigo: cod,
      descricao: String(descricao || '').trim(),
      tipo, // 'principal' | 'secundario'
    });
  };
  push(emp.cnae_fiscal, emp.cnae_fiscal_descricao, 'principal');
  const secs = Array.isArray(emp.cnaes_secundarios) ? emp.cnaes_secundarios : [];
  secs.forEach((c) => push(c?.codigo ?? c?.cnae, c?.descricao ?? c?.cnae_descricao, 'secundario'));
  return out;
}

export function labelCnaeAtividade(item) {
  if (!item) return '';
  const tag = item.tipo === 'principal' ? 'Principal' : 'Secundário';
  const desc = item.descricao || 'Sem descrição';
  return `${item.codigo} — ${desc} (${tag})`;
}

/** Monta payload alinhado ao XSD DPS v1.01 (para POST futuro /api/fiscal/nfse). */
export function buildDpsPayload(empresa, form) {
  const cnpj = String(empresa?.cnpj || '').replace(/\D/g, '');
  const docTomador = String(form.tomaDoc || '').replace(/\D/g, '');
  return {
    versao: '1.01',
    infDPS: {
      tpAmb: Number(form.tpAmb),
      dCompet: form.dCompet?.replace(/-/g, '') || '',
      serie: form.serie || '1',
      nDPS: form.nDPS || undefined,
      tpEmit: Number(form.tpEmit),
      cLocEmi: Number(form.cLocPrestacao || empresa?.codigo_municipio_ibge) || undefined,
      prest: {
        CNPJ: cnpj,
        IM: form.inscricaoMunicipal || undefined,
        xNome: empresa?.razao_social,
        end: {
          xLgr: empresa?.logradouro,
          nro: empresa?.numero,
          xBairro: empresa?.bairro,
          cMun: empresa?.codigo_municipio_ibge,
          UF: empresa?.uf,
          CEP: String(empresa?.cep || '').replace(/\D/g, ''),
        },
        regTrib: { regEspTrib: empresa?.regime_tributario },
      },
      toma: docTomador
        ? {
            [form.tomaTipo === 'cpf' ? 'CPF' : 'CNPJ']: docTomador,
            xNome: form.tomaNome,
            email: form.tomaEmail || undefined,
            end: form.tomaMunicipio
              ? {
                  xLgr: form.tomaLogradouro,
                  nro: form.tomaNumero,
                  xBairro: form.tomaBairro,
                  cMun: form.tomaCodMunIbge || undefined,
                  UF: form.tomaUf,
                  CEP: String(form.tomaCep || '').replace(/\D/g, ''),
                }
              : undefined,
          }
        : undefined,
      serv: {
        locPrest: { cLocPrestacao: Number(form.cLocPrestacao) || undefined },
        cServ: {
          cTribNac: form.cTribNac,
          cTribMun: form.cTribMun || undefined,
          xDescServ: form.xDescServ,
          cNBS: form.cNBS || undefined,
        },
      },
      valores: {
        vServPrest: { vServ: Number(String(form.vServ).replace(',', '.')) || 0 },
        vDescCondIncond:
          form.vDescIncond || form.vDescCond
            ? {
                vDescIncond: form.vDescIncond ? Number(String(form.vDescIncond).replace(',', '.')) : undefined,
                vDescCond: form.vDescCond ? Number(String(form.vDescCond).replace(',', '.')) : undefined,
              }
            : undefined,
        trib: {
          tribMun: {
            tribISSQN: Number(form.tribISSQN),
            tpRetISSQN: Number(form.tpRetISSQN),
            pAliq: form.aliquotaIss ? Number(String(form.aliquotaIss).replace(',', '.')) : undefined,
          },
        },
      },
      IBSCBS: {
        finNFSe: form.finNFSe,
        cIndOp: form.cIndOp || undefined,
        indDest: form.indDest,
        valores: {
          trib: {
            gIBSCBS: {
              CST: form.cstIbsCbs || undefined,
              cClassTrib: form.cClassTrib || undefined,
              cCredPres: form.cCredPres || undefined,
            },
          },
        },
      },
    },
  };
}
