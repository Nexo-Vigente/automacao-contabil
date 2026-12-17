const empresasService = require('../../services/empresas.service');

function competenciaFromDate(dateInput) {
  if (!dateInput) return null;
  if (dateInput instanceof Date && !Number.isNaN(dateInput.getTime())) {
    const y = dateInput.getFullYear();
    const m = String(dateInput.getMonth() + 1).padStart(2, '0');
    return `${y}${m}`;
  }
  const s = String(dateInput).slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return `${s.slice(0, 4)}${s.slice(5, 7)}`;
  }
  const d = new Date(dateInput);
  if (!Number.isNaN(d.getTime())) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    return `${y}${m}`;
  }
  return null;
}

function competenciaParam(ano, mes) {
  const y = Number(ano);
  const m = Number(mes);
  if (!y || !m || m < 1 || m > 12) return null;
  return `${y}${String(m).padStart(2, '0')}`;
}

async function assertEmpresa(userId, empresaId) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  return empresa || null;
}

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}

module.exports = {
  competenciaFromDate,
  competenciaParam,
  assertEmpresa,
  round2,
};
