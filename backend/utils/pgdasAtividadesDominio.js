/**
 * Domínio oficial idAtividade PGDASD — Serpro Integra Contador.
 * Usado no consultor IA e no payload TRANSDECLARACAO11.
 */

const PGDAS_ATIVIDADES = [
  { id: 1, grupo: '1 - Revenda de mercadorias, exceto para o exterior', descricao: 'Sem substituição tributária/tributação monofásica/antecipação com encerramento de tributação (substituto ICMS)' },
  { id: 2, grupo: '1 - Revenda de mercadorias, exceto para o exterior', descricao: 'Com substituição tributária/tributação monofásica/antecipação com encerramento de tributação (substituído ICMS)' },
  { id: 3, grupo: '2 - Revenda de mercadorias para o exterior', descricao: 'Revenda de mercadorias para o exterior' },
  { id: 4, grupo: '3 - Venda de mercadorias industrializadas, exceto para o exterior', descricao: 'Sem ST/monofásica/antecipação (substituto ICMS)' },
  { id: 5, grupo: '3 - Venda de mercadorias industrializadas, exceto para o exterior', descricao: 'Com ST/monofásica/antecipação (substituído ICMS)' },
  { id: 6, grupo: '4 - Venda industrializada para o exterior', descricao: 'Venda de mercadorias industrializadas para o exterior' },
  { id: 7, grupo: '5 - Locação de bens móveis, exceto para o exterior', descricao: 'Locação de bens móveis, exceto para o exterior' },
  { id: 8, grupo: '6 - Locação de bens móveis para o exterior', descricao: 'Locação de bens móveis para o exterior' },
  { id: 9, grupo: '7 - Prestação de serviços, exceto para o exterior', descricao: 'Escritórios contábeis com ISS em valor fixo no Município' },
  { id: 10, grupo: '7 - Prestação de serviços, exceto para o exterior', descricao: 'Sujeitos ao fator r, sem retenção/substituição ISS, ISS devido a outro(s) Município(s)' },
  { id: 11, grupo: '7 - Prestação de serviços, exceto para o exterior', descricao: 'Sujeitos ao fator r, sem retenção/substituição ISS, ISS devido ao próprio Município' },
  { id: 12, grupo: '7 - Prestação de serviços, exceto para o exterior', descricao: 'Sujeitos ao fator r, com retenção/substituição tributária de ISS' },
  { id: 13, grupo: '7 - Prestação de serviços, exceto para o exterior', descricao: 'Não sujeitos ao fator r, Anexo III, sem retenção ISS, ISS devido a outro(s) Município(s)' },
  { id: 14, grupo: '7 - Prestação de serviços, exceto para o exterior', descricao: 'Não sujeitos ao fator r, Anexo III, sem retenção ISS, ISS devido ao próprio Município' },
  { id: 15, grupo: '7 - Prestação de serviços, exceto para o exterior', descricao: 'Não sujeitos ao fator r, Anexo III, com retenção/substituição tributária de ISS' },
  { id: 16, grupo: '7 - Prestação de serviços, exceto para o exterior', descricao: 'Sujeitos ao Anexo IV, sem retenção ISS, ISS devido a outro(s) Município(s)' },
  { id: 17, grupo: '7 - Prestação de serviços, exceto para o exterior', descricao: 'Sujeitos ao Anexo IV, sem retenção ISS, ISS devido ao próprio Município' },
  { id: 18, grupo: '7 - Prestação de serviços, exceto para o exterior', descricao: 'Sujeitos ao Anexo IV, com retenção/substituição tributária de ISS' },
  { id: 19, grupo: '8 - Serviços construção civil 7.02/7.05/16.1', descricao: 'Construção civil Anexo III, sem retenção ISS, ISS outro município' },
  { id: 20, grupo: '8 - Serviços construção civil 7.02/7.05/16.1', descricao: 'Construção civil Anexo III, sem retenção ISS, ISS próprio município' },
  { id: 21, grupo: '8 - Serviços construção civil 7.02/7.05/16.1', descricao: 'Construção civil Anexo III, com retenção/substituição ISS' },
  { id: 22, grupo: '8 - Serviços construção civil 7.02/7.05/16.1', descricao: 'Construção civil Anexo IV, sem retenção ISS, ISS outro município' },
  { id: 23, grupo: '8 - Serviços construção civil 7.02/7.05/16.1', descricao: 'Construção civil Anexo IV, sem retenção ISS, ISS próprio município' },
  { id: 24, grupo: '8 - Serviços construção civil 7.02/7.05/16.1', descricao: 'Construção civil Anexo IV, com retenção/substituição ISS' },
  { id: 25, grupo: '8 - Transporte coletivo municipal', descricao: 'Transporte coletivo municipal, sem retenção ISS, ISS outro município' },
  { id: 26, grupo: '8 - Transporte coletivo municipal', descricao: 'Transporte coletivo municipal, sem retenção ISS, ISS próprio município' },
  { id: 27, grupo: '8 - Transporte coletivo municipal', descricao: 'Transporte coletivo municipal, com retenção/substituição ISS' },
  { id: 28, grupo: '9 - Prestação de serviços para o exterior', descricao: 'Escritórios contábeis ISS valor fixo (exterior)' },
  { id: 29, grupo: '9 - Prestação de serviços para o exterior', descricao: 'Sujeitos ao fator r (exterior)' },
  { id: 30, grupo: '9 - Prestação de serviços para o exterior', descricao: 'Não sujeitos ao fator r, Anexo III (exterior)' },
  { id: 31, grupo: '9 - Prestação de serviços para o exterior', descricao: 'Sujeitos ao Anexo IV (exterior)' },
  { id: 32, grupo: '10 - Construção civil para o exterior', descricao: 'Construção civil Anexo III (exterior)' },
  { id: 33, grupo: '10 - Construção civil para o exterior', descricao: 'Construção civil Anexo IV (exterior)' },
  { id: 34, grupo: '11 - Comunicação e transporte interestadual', descricao: 'Transporte sem ST ICMS (substituto)' },
  { id: 35, grupo: '11 - Comunicação e transporte interestadual', descricao: 'Transporte com ST ICMS (substituído)' },
  { id: 36, grupo: '11 - Comunicação e transporte interestadual', descricao: 'Comunicação sem ST ICMS (substituto)' },
  { id: 37, grupo: '11 - Comunicação e transporte interestadual', descricao: 'Comunicação com ST ICMS (substituído)' },
  { id: 38, grupo: '12 - Comunicação/transporte para o exterior', descricao: 'Transporte (exterior)' },
  { id: 39, grupo: '12 - Comunicação/transporte para o exterior', descricao: 'Comunicação (exterior)' },
  { id: 40, grupo: '13 - IPI e ISS simultâneos', descricao: 'Sem retenção ISS, ISS outro município' },
  { id: 41, grupo: '13 - IPI e ISS simultâneos', descricao: 'Sem retenção ISS, ISS próprio município' },
  { id: 42, grupo: '13 - IPI e ISS simultâneos', descricao: 'Com retenção/substituição ISS' },
  { id: 43, grupo: '14 - IPI e ISS para o exterior', descricao: 'Atividades com IPI e ISS para o exterior' },
];

const IDS_VALIDOS = new Set(PGDAS_ATIVIDADES.map((a) => a.id));

function labelAtividade(id) {
  const a = PGDAS_ATIVIDADES.find((x) => x.id === Number(id));
  return a ? `${a.id} — ${a.descricao}` : `Atividade ${id}`;
}

function formatarDominioParaPrompt() {
  return PGDAS_ATIVIDADES.map((a) => `id ${a.id} | ${a.grupo} | ${a.descricao}`).join('\n');
}

function validarIdAtividade(id) {
  return IDS_VALIDOS.has(Number(id));
}

/** Atividades cujo ISS é devido a outro município — exigem codigoOutroMunicipio + outraUf. */
function atividadeRequerIssOutroMunicipio(id) {
  const a = PGDAS_ATIVIDADES.find((x) => x.id === Number(id));
  if (!a) return false;
  const d = a.descricao.toLowerCase();
  return d.includes('iss outro') || d.includes('outro(s) município') || d.includes('outro município');
}

/** Par id "outro município" → "próprio município" (mesmo grupo Serpro). */
function idAtividadeIssProprioPar(id) {
  const n = Number(id);
  const pares = {
    10: 11, 13: 14, 16: 17, 19: 20, 22: 23, 25: 26, 40: 41,
  };
  return pares[n] || null;
}

module.exports = {
  PGDAS_ATIVIDADES,
  IDS_VALIDOS,
  labelAtividade,
  formatarDominioParaPrompt,
  validarIdAtividade,
  atividadeRequerIssOutroMunicipio,
  idAtividadeIssProprioPar,
};
