/** Helpers de regime tributário (sem dependência de services — evita circular require). */

function isLucroPresumido(regime) {
  const r = String(regime || '').toLowerCase();
  return r === 'lucro_presumido' || r === 'lucro presumido' || r.includes('presumido');
}

function isMei(regime) {
  const r = String(regime || '').toLowerCase().trim();
  return r === 'mei' || r.includes('microempreendedor');
}

function isSimplesNacional(regime) {
  if (isMei(regime)) return false;
  const r = String(regime || '').toLowerCase();
  return r.includes('simples');
}

module.exports = { isLucroPresumido, isSimplesNacional, isMei };
