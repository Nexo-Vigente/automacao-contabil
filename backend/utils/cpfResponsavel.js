/**
 * CPF do responsável pela declaração MIT — extrai do QSA (sócio principal).
 * O certificado Serpro autentica o escritório; o MIT exige o CPF de quem assina a apuração na RFB.
 */
const { onlyDigits } = require('../modulos/serpro/fiscal/serpro-config');

function pickSocioPrincipal(qsa) {
  if (!Array.isArray(qsa) || qsa.length === 0) {
    return { nome: null, cpf: null, qualificacao: null };
  }

  for (const s of qsa) {
    const cpfRaw = s.cnpj_cpf_do_socio || s.cpf || '';
    const digits = onlyDigits(cpfRaw);
    if (digits.length === 11) {
      return {
        nome: (s.nome_socio || s.nome || '').trim() || null,
        cpf: digits,
        qualificacao: (s.qualificacao_socio || s.qualificacao || '').trim() || null,
      };
    }
  }

  const s = qsa[0];
  return {
    nome: (s?.nome_socio || s?.nome || '').trim() || null,
    cpf: null,
    qualificacao: (s?.qualificacao_socio || '').trim() || null,
  };
}

function resolverCpfResponsavel(empresa, cpfInformado) {
  const informado = onlyDigits(cpfInformado).slice(0, 11);
  if (informado.length === 11) {
    return {
      cpf: informado,
      nome: null,
      origem: 'informado',
    };
  }

  const socio = pickSocioPrincipal(empresa?.qsa);
  if (socio.cpf) {
    return {
      cpf: socio.cpf,
      nome: socio.nome,
      qualificacao: socio.qualificacao,
      origem: 'qsa',
    };
  }

  const err = new Error(
    'CPF do responsável não encontrado. Cadastre o QSA da empresa ou informe o CPF do sócio-administrador.'
  );
  err.status = 400;
  throw err;
}

module.exports = {
  pickSocioPrincipal,
  resolverCpfResponsavel,
};
