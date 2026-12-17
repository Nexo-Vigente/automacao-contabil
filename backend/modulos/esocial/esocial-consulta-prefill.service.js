/**
 * Pós-consulta nacional: pré-preenche cadastro do sócio e marca passos dispensados.
 * Escritório não responde sim/não — a Receita define o cenário.
 */
const esocialService = require('./esocial.service');
const { PASSOS_CADASTRO, STATUS } = require('./esocial-pipeline-def');

/** Mapeia tipo de evento nacional → passo do pipeline */
const EVENTO_PARA_PASSO = {
  'S-1000': 's1000',
  'S-1005': 's1005',
  'S-1020': 's1020',
  'S-2300': 's2300',
};

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

function competenciaPrimeiroDia(competencia) {
  const m = String(competencia || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) return null;
  return `${m[1]}-${m[2]}-01`;
}

/**
 * Normaliza lista de eventos da consulta (mock ou SOAP futuro).
 * Formato esperado por item:
 * { tipo, nrRecibo?, cpf?, dtInicio?, cadIni?, matricula?, codRubr?, ideTabRubr?, codLotacao? }
 */
function normalizarEventos(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.map((e) => ({
    tipo: String(e.tipo || e.tipoEvento || '').toUpperCase(),
    nrRecibo: e.nrRecibo || e.nr_recibo || null,
    cpf: onlyDigits(e.cpf).slice(0, 11) || null,
    dtInicio: e.dtInicio || e.dt_inicio || null,
    cadIni: e.cadIni || e.cad_ini || null,
    matricula: e.matricula || null,
    codRubr: e.codRubr || e.cod_rubrica || null,
    ideTabRubr: e.ideTabRubr || e.ide_tab_rubr || null,
    codLotacao: e.codLotacao || e.cod_lotacao || null,
  }));
}

function eventoS2300Socio(eventos, cpfSocio) {
  const cpf = onlyDigits(cpfSocio).slice(0, 11);
  return eventos.find((e) => e.tipo === 'S-2300' && (!e.cpf || e.cpf === cpf));
}

function passosDispensadosPorEventos(eventos) {
  const dispensados = new Map();
  for (const ev of eventos) {
    if (!ev.nrRecibo) continue;
    if (ev.tipo === 'S-1010') {
      if (ev.codRubr === '100' || ev.codRubr === 100) dispensados.set('s1010', ev);
      if (ev.codRubr === '843' || ev.codRubr === 843) dispensados.set('s1010_inss', ev);
    } else {
      const passoId = EVENTO_PARA_PASSO[ev.tipo];
      if (passoId) dispensados.set(passoId, ev);
    }
  }
  return dispensados;
}

/**
 * Calcula Início contrato (dtInicio) e cadIni conforme MOS / cenário consultado.
 */
function calcularPrefillCadastro(socio, cenario, eventos, competencia) {
  const evs = normalizarEventos(eventos);
  const s2300 = eventoS2300Socio(evs, socio.cpf);
  const primeiroDiaComp = competenciaPrimeiroDia(competencia);

  if (s2300?.dtInicio) {
    return {
      dataInicioEsocial: String(s2300.dtInicio).slice(0, 10),
      cadIni: s2300.cadIni === 'S' ? 'S' : 'N',
      matricula: s2300.matricula || socio.matricula,
      codRubrica: socio.codRubrica,
      ideTabRubr: socio.ideTabRubr,
      codLotacao: socio.codLotacao,
      cenario,
      fonteInicioContrato: 'Copiado do S-2300 na Receita (consulta nacional)',
      autoPreenchido: true,
    };
  }

  if (cenario === 'A' || !evs.length) {
    return {
      dataInicioEsocial: primeiroDiaComp || socio.dataInicioEsocial || '',
      cadIni: 'N',
      matricula: socio.matricula || '1',
      codRubrica: socio.codRubrica || '100',
      ideTabRubr: socio.ideTabRubr || '0001',
      codLotacao: socio.codLotacao || '1',
      cenario: 'A',
      fonteInicioContrato: primeiroDiaComp
        ? `Automático: 1º dia da competência ${competencia} (cadIni N — empresa nova no e-Social)`
        : 'Informe a competência e consulte novamente',
      autoPreenchido: true,
    };
  }

  // Cenário B — empregador/tabelas existem, mas sem S-2300 deste CPF.
  // cadIni S é só da carga inicial (vínculo anterior à obrigatoriedade do empregador).
  // Sócio que passa a receber pró-labore agora é início novo: N. Editável no cadastro.
  return {
    dataInicioEsocial: socio.dataInicioEsocial || primeiroDiaComp || '',
    cadIni: 'N',
    matricula: socio.matricula || '1',
    codRubrica: socio.codRubrica || '100',
    ideTabRubr: socio.ideTabRubr || '0001',
    codLotacao: socio.codLotacao || '1',
    cenario: 'B',
    fonteInicioContrato: primeiroDiaComp
      ? `Empresa já existe no eSocial; sócio sem S-2300 — início novo (cadIni N). Confira a data de início.`
      : 'Migração: confirme 1º mês de pró-labore',
    autoPreenchido: true,
  };
}

function resumoConsultaParaUi(cenario, eventos, passosDispensados) {
  const evs = normalizarEventos(eventos);
  const linhas = PASSOS_CADASTRO.filter((p) => p.id !== 'consulta_nacional').map((p) => {
    const disp = passosDispensados.get(p.id);
    return {
      passoId: p.id,
      titulo: p.titulo,
      acao: disp ? 'dispensado' : 'enviar',
      nrRecibo: disp?.nrRecibo || null,
    };
  });
  return {
    cenario,
    cenarioLabel: cenario === 'B' ? 'Migração — histórico na Receita' : 'Cliente novo — enviar cadastro completo',
    totalEventos: evs.length,
    linhas,
    explicacao: cenario === 'A'
      ? 'Nenhum evento na Receita: envie S-1000 até S-2300, depois a folha do mês.'
      : 'Eventos com recibo não são reenviados. Envie somente o que falta + folha do mês.',
  };
}

async function upsertEventoDispensado({ upsertEvento, empresaId, socioId, passoId, ev, ambiente }) {
  await upsertEvento({
    empresaId,
    socioId,
    competencia: null,
    passoId,
    fase: 'cadastro',
    ambiente,
    patch: {
      status: STATUS.DISPENSADO,
      nr_recibo: ev.nrRecibo,
      desc_resposta_lote: 'Já existe na Receita — não reenviar',
      consultado_em: new Date(),
    },
  });
}

/**
 * Aplica consulta: pré-preenche sócio + marca passos dispensados.
 */
async function aplicarResultadoConsulta({
  socio,
  socioId,
  userId,
  consulta,
  competencia,
  ambiente,
  upsertEvento,
}) {
  const eventos = consulta?.eventosEncontrados || [];
  const cenario = consulta?.cenario || 'A';
  const prefill = calcularPrefillCadastro(socio, cenario, eventos, competencia);
  const passosDisp = passosDispensadosPorEventos(normalizarEventos(eventos));

  const socioAtualizado = await esocialService.atualizarSocio(socioId, userId, {
    dataInicioEsocial: prefill.dataInicioEsocial,
    matricula: prefill.matricula,
    codRubrica: prefill.codRubrica,
    ideTabRubr: prefill.ideTabRubr,
    codLotacao: prefill.codLotacao,
    dados: {
      cad_ini: prefill.cadIni,
      inicio_contrato_fonte: prefill.fonteInicioContrato,
      inicio_contrato_auto: prefill.autoPreenchido,
      consulta_cenario: cenario,
    },
  });

  for (const [passoId, ev] of passosDisp.entries()) {
    await upsertEventoDispensado({
      upsertEvento,
      empresaId: socio.empresaId,
      socioId,
      passoId,
      ev,
      ambiente,
    });
  }

  const resumo = resumoConsultaParaUi(cenario, eventos, passosDisp);
  return { socio: socioAtualizado, prefill, resumo, passosDispensados: [...passosDisp.keys()] };
}

module.exports = {
  calcularPrefillCadastro,
  normalizarEventos,
  passosDispensadosPorEventos,
  resumoConsultaParaUi,
  aplicarResultadoConsulta,
};
