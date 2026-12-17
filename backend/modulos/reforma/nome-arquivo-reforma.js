'use strict';

const LIMITE_RAZAO_SOCIAL = 110;

function slugParte(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function pastaDaEmpresa(empresa, empresaId) {
  const cadastrado = String(empresa?.numero_empresa ?? '').trim();
  const digitos = cadastrado.replace(/\D/g, '');
  if (digitos) return digitos.padStart(4, '0');

  const fallback = String(empresa?.id ?? empresaId ?? '').replace(/\D/g, '');
  return (fallback || '0').padStart(4, '0');
}

function nomeArquivoDiagnosticoReforma(empresa, empresaId, empresaFilial) {
  const pasta = pastaDaEmpresa(empresa, empresaId);
  const razaoSocial = slugParte(empresa?.razao_social || empresa?.nome_fantasia || 'empresa')
    .slice(0, LIMITE_RAZAO_SOCIAL)
    .replace(/-+$/g, '') || 'empresa';
  const pastaFilial = empresaFilial
    ? pastaDaEmpresa(empresaFilial, empresaFilial.id)
    : '';
  if (pastaFilial && pastaFilial !== pasta) {
    return `diagnostico-reforma-tributaria-${pasta}-e-filial-${pastaFilial}-${razaoSocial}.pdf`;
  }

  return `diagnostico-reforma-tributaria-${pasta}-${razaoSocial}.pdf`;
}

module.exports = { nomeArquivoDiagnosticoReforma, pastaDaEmpresa, slugParte };
