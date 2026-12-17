/**
 * Modelo inicial cadastro e-Social — pró-labore LP (1 sócio).
 * Máximo pré-preenchido; só campos obrigatórios XSD ficam vazios para o usuário.
 */
export const MODELO_PROLABORE_LP = {
  ativoEsocial: true,
  qualificacao: 'Qualificado',
  categoriaEsocial: '722',
  categoriaSefip: '11',
  codRubrica: '100',
  ideTabRubr: '0001',
  codLotacao: '1',
  matricula: '1',
  cbo: '252105',
  nmCargo: 'SOCIO ADMINISTRADOR',
  proLaboreMensal: '',
  dados: {
    cad_ini: 'N',
    pais_nascto: '105',
    pais_nac: '105',
    est_civ: '1',
    grau_instr: '09',
    raca_cor: '',
    sexo: '',
    dt_nascimento: '',
    email: '',
    fone: '',
    logradouro: '',
    numero: '',
    complemento: '',
    bairro: '',
    cep: '',
    cod_munic: '',
    uf: 'SP',
  },
};

/** Campos que o usuário precisa preencher (destacados em vermelho na UI). */
export const CAMPOS_OBRIGATORIOS_UI = [
  'nome',
  'cpf',
  'dataInicioEsocial',
  'proLaboreMensal',
  'dados.sexo',
  'dados.dt_nascimento',
  'dados.grau_instr',
  'dados.raca_cor',
];

export function campoObrigatorioVazio(draft, path) {
  if (!draft) return true;
  const parts = path.split('.');
  let v = draft;
  for (const p of parts) {
    v = v?.[p];
  }
  if (path === 'proLaboreMensal') return v == null || v === '' || Number(v) <= 0;
  if (path === 'cpf') return String(v || '').replace(/\D/g, '').length !== 11;
  return v == null || String(v).trim() === '';
}

/** Mescla modelo nos campos vazios (não sobrescreve o que já foi preenchido). */
export function aplicarModeloProlabore(draft) {
  if (!draft) return draft;
  const m = MODELO_PROLABORE_LP;
  const dados = { ...(m.dados || {}), ...(draft.dados || {}) };
  for (const [k, v] of Object.entries(m.dados || {})) {
    if (v != null && v !== '' && !dados[k]) dados[k] = v;
  }
  return {
    ...draft,
    ativoEsocial: draft.ativoEsocial ?? m.ativoEsocial,
    qualificacao: draft.qualificacao || m.qualificacao,
    categoriaEsocial: draft.categoriaEsocial || m.categoriaEsocial,
    categoriaSefip: draft.categoriaSefip || m.categoriaSefip,
    codRubrica: draft.codRubrica || m.codRubrica,
    ideTabRubr: draft.ideTabRubr && draft.ideTabRubr !== '1' ? draft.ideTabRubr : m.ideTabRubr,
    codLotacao: draft.codLotacao || m.codLotacao,
    matricula: draft.matricula || m.matricula,
    cbo: draft.cbo || m.cbo,
    nmCargo: draft.nmCargo || m.nmCargo,
    proLaboreMensal: draft.proLaboreMensal ?? m.proLaboreMensal,
    dados,
  };
}
