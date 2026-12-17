/**
 * Classificação CNAE só pelo catálogo v2 (auditoria_fiscal).
 * Substitui reforma-enquadramento.service no PDF documento-v2.
 */
'use strict';

const {
  statusCnaeCatalogo,
  resolverEnquadramentoCatalogoV2,
} = require('./catalogo-cnae-status-v2');

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

/**
 * Shape compatível com o que emissão/código-serviço esperavam do motor antigo,
 * mas fator/artigo vêm só do catálogo v2.
 */
function classificarCnaeDigitoV2(digitosCnae) {
  const dig = onlyDigits(digitosCnae).slice(0, 7);
  const res = resolverEnquadramentoCatalogoV2(dig);
  const f = Number(res.fatorAliquota);
  const fator = Number.isFinite(f) ? f : 1;
  const ref = require('../reforma-simulacao.service').aliquotaReferenciaPadrao();
  return {
    desfecho: fator < 1 ? 'enquadrado_com_redutor' : 'enquadrado_sem_redutor',
    perfilId: res.perfilId,
    perfilNome: res.perfilNome,
    artigos: res.artigos || ['16'],
    artigosLabel: res.artigosLabel || 'art. 16',
    baseLegal: res.baseLegal,
    fatorAliquota: fator,
    reducaoPct: fator < 1 ? Math.round((1 - fator) * 100) : 0,
    aliquotaReferencia: ref,
    aliquotaEfetiva: {
      total: Math.round(ref.total * fator * 100) / 100,
      cbs: Math.round(ref.cbs * fator * 100) / 100,
      ibs: Math.round(ref.ibs * fator * 100) / 100,
    },
    creditoAdquirente: true,
    hibridoCompetitivo: true,
    regimeEspecifico: false,
    simulavel: true,
    temRedutor: fator < 1,
    cnae: dig || null,
    cnaeUsado: dig || null,
    mapaStatus: res.mapaStatus,
    origem: res.origem || 'catalogo_v2',
    inciso: res.inciso || null,
  };
}

/** CNAEs do cadastro da empresa (sem motor antigo). */
function listarCnaesEmpresaV2(empresa) {
  const out = [];
  const seen = new Set();
  const add = (codigo, opts = {}) => {
    const dig = onlyDigits(codigo).slice(0, 7);
    if (!dig || seen.has(dig)) return;
    seen.add(dig);
    const cls = classificarCnaeDigitoV2(dig);
    const cat = statusCnaeCatalogo(dig);
    out.push({
      ...cls,
      cnae: dig,
      cnaeUsado: dig,
      principal: !!opts.principal,
      descricao: opts.descricao || cat?.nome || null,
    });
  };

  const ativs = Array.isArray(empresa?.atividades) ? empresa.atividades : [];
  const principal = ativs.find((a) => a.principal) || ativs[0] || null;
  if (empresa?.cnae_principal || principal?.codigo) {
    add(empresa.cnae_principal || principal.codigo, {
      principal: true,
      descricao: empresa.cnae_descricao || principal?.descricao || null,
    });
  }
  for (const a of ativs) {
    add(a.codigo, { principal: !!(principal && a.codigo === principal.codigo), descricao: a.descricao });
  }
  for (const s of empresa?.cnaes_secundarios || []) {
    add(s.codigo || s, { descricao: s.descricao || null });
  }
  return out;
}

function empresaParaMotorV2(empresa) {
  const ativs = Array.isArray(empresa?.atividades) ? empresa.atividades : [];
  const principal = ativs.find((a) => a.principal) || ativs[0] || null;
  const secundarios = ativs
    .filter((a) => a && (!principal || a.codigo !== principal.codigo))
    .map((a) => ({ codigo: a.codigo, descricao: a.descricao || null }));
  return {
    cnae_fiscal: empresa?.cnae_principal || principal?.codigo || null,
    cnae_fiscal_descricao: empresa?.cnae_descricao || principal?.descricao || null,
    nome_fantasia: empresa?.fantasia || null,
    razao_social: empresa?.razao || empresa?.nome || null,
    cnaes_secundarios: secundarios,
    regime_tributario: empresa?.regime || null,
  };
}

module.exports = {
  classificarCnaeDigitoV2,
  listarCnaesEmpresaV2,
  empresaParaMotorV2,
  onlyDigits,
};
