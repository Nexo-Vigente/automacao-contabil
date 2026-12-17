/**
 * Carga leve da empresa p/ PDF v2 — sem montarDados do monólito legado.
 */
'use strict';

const empresasService = require('../../../services/empresas.service');
const cnaeAnexoSimples = require('../../../services/cnae-anexo-simples.service');

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

function metaAnexoDoCnae(cod) {
  const dig = cnaeAnexoSimples.dig7(cod);
  if (!dig) return { anexos: [], fator_r: false };
  const { detalhes } = cnaeAnexoSimples.sugerirAnexosPorCnaes([dig]);
  const row = detalhes[0];
  if (!row || row.status !== 'ok') return { anexos: [], fator_r: false };
  return {
    anexos: Array.isArray(row.anexos) ? row.anexos : [],
    fator_r: !!row.fator_r,
  };
}

function normalizarAnexos(val) {
  if (Array.isArray(val)) {
    return val.map((a) => String(a).replace(/ANEXO\s*/i, '').trim().toUpperCase()).filter(Boolean);
  }
  if (typeof val === 'string' && val.trim()) {
    try {
      const p = JSON.parse(val);
      if (Array.isArray(p)) return normalizarAnexos(p);
    } catch (_) {
      return val.split(/[,+/|]/).map((a) => a.replace(/ANEXO\s*/i, '').trim().toUpperCase()).filter(Boolean);
    }
  }
  return [];
}

/** Nunca expor snake_case interno (simples_nacional) no PDF do cliente. */
function rotuloRegimeHumano(raw) {
  const s = String(raw || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[_-]+/g, ' ');
  if (!s) return '';
  if (s.includes('mei')) return 'MEI';
  if (s.includes('simples')) return 'Simples Nacional';
  if (s.includes('presumido')) return 'Lucro Presumido';
  if (s.includes('real')) return 'Lucro Real';
  if (s.includes('imune') || s.includes('isento')) return 'Imune/Isento';
  // Se ainda parecer código interno, não devolve cru
  if (/^[a-z0-9]+(\s+[a-z0-9]+)*$/.test(s) && !s.includes(' ')) {
    return '';
  }
  // Título amigável residual
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

function parseAtividades(emp) {
  const lista = [];
  const visto = new Set();

  function push(cod, desc, principal) {
    const d = onlyDigits(cod).slice(0, 7);
    if (!d || visto.has(d)) return;
    visto.add(d);
    const meta = metaAnexoDoCnae(d);
    lista.push({
      codigo: d,
      descricao: String(desc || '').trim() || null,
      principal: !!principal,
      anexos: meta.anexos,
      fator_r: meta.fator_r,
    });
  }

  push(emp.cnae_fiscal || emp.cnae_principal, emp.cnae_fiscal_descricao, true);

  let sec = emp.cnaes_secundarios;
  if (typeof sec === 'string') {
    try { sec = JSON.parse(sec); } catch (_) { sec = []; }
  }
  if (Array.isArray(sec)) {
    for (const s of sec) {
      if (s == null) continue;
      if (typeof s === 'string' || typeof s === 'number') {
        push(s, null, false);
      } else {
        push(s.codigo || s.cnae || s.code, s.descricao || s.descricao_cnae || s.nome || s.texto, false);
      }
    }
  }
  return lista;
}

async function carregarEmpresaLeve(userId, empresaId) {
  const id = Number(empresaId);
  if (!id) return null;

  const emp = await empresasService.buscarPorId(id, userId);
  if (!emp) return null;

  const nome = emp.razao_social || emp.nome_fantasia || emp.nome || `empresa-${id}`;
  const anexos = normalizarAnexos(emp.anexos_simples_efetivos || emp.anexos_simples_manual || emp.anexos_simples);
  const atividades = parseAtividades(emp);
  const principal = atividades.find((a) => a.principal) || atividades[0] || null;

  return {
    id,
    nome,
    razao: emp.razao_social || nome,
    fantasia: emp.nome_fantasia || null,
    cnpj: emp.cnpj || '',
    municipio: emp.municipio || emp.cidade || null,
    uf: emp.uf || null,
    regime: emp.regime_tributario || null,
    regimeLabel: rotuloRegimeHumano(emp.regime_tributario),
    cnae_principal: principal?.codigo || null,
    cnae_descricao: principal?.descricao || null,
    atividades,
    anexos,
    pasta: emp.numero_pasta || emp.pasta || null,
    raw: emp,
  };
}

module.exports = {
  carregarEmpresaLeve,
  rotuloRegimeHumano,
  parseAtividades,
};
