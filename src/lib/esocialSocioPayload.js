/**
 * Monta payload seguro para PUT /api/esocial/socios/:id
 * — não envia campos read-only nem data_entrada (QSA).
 */
/**
 * O backend lê o pró-labore no formato brasileiro (remove pontos e troca vírgula por ponto).
 * Enviar `1621.5` como número viraria 16215 — por isso sempre "1621,50".
 */
function proLaboreParaApi(valor) {
  if (valor == null || valor === '') return valor;
  if (typeof valor === 'number') {
    return Number.isFinite(valor) ? valor.toFixed(2).replace('.', ',') : null;
  }
  return valor;
}

export function buildEsocialSocioPayload(draft) {
  if (!draft) return {};

  const {
    id,
    pendencias,
    cadastroOk,
    camposObrigatorios,
    razaoSocial,
    nomeFantasia,
    cnpj,
    regime,
    municipio,
    uf,
    empresaId,
    ordem,
    competencia,
    prolaboreMes,
    dataEntrada,
    ...rest
  } = draft;

  return {
    nome: rest.nome,
    cpf: rest.cpf,
    qualificacao: rest.qualificacao,
    ativoEsocial: rest.ativoEsocial,
    proLaboreMensal: proLaboreParaApi(rest.proLaboreMensal),
    dataInicioEsocial: rest.dataInicioEsocial || null,
    nis: rest.nis,
    cbo: rest.cbo,
    categoriaEsocial: rest.categoriaEsocial,
    categoriaSefip: rest.categoriaSefip,
    matricula: rest.matricula,
    codRubrica: rest.codRubrica,
    ideTabRubr: rest.ideTabRubr,
    codLotacao: rest.codLotacao,
    nmCargo: rest.nmCargo,
    dados: { ...(rest.dados || {}) },
  };
}
