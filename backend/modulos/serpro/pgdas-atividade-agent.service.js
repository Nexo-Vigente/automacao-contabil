/**
 * Agente PGDAS idAtividade — 4 etapas: notas → Manual → id Serpro → revisor.
 * Cada etapa IA recebe só o subset relevante do pacote (não o manual inteiro).
 */
const fs = require('fs');
const path = require('path');
const { chamarOpenAIJson } = require('./pgdas-ia-openai');
const segredos = require('../../nucleo/seguranca/segredos');
const { montarPacoteDecisao, resumoPacote } = require('./pgdas-pacote-decisao.service');
const {
  validarIdAtividade,
  labelAtividade,
  atividadeRequerIssOutroMunicipio,
  idAtividadeIssProprioPar,
} = require('../../utils/pgdasAtividadesDominio');
const { idEstaNoItem7Generico } = require('../../utils/pgdasClassificacaoServico');
const logger = require('../../utils/logger');

const LOG_PATH = path.join(__dirname, '../logs/pgdas-agent-last.json');

function etapa1AnalisarNotas(pacote) {
  const analises = (pacote.notas || []).map((n) => {
    const c = n.classificacaoPgdas || {};
    const iss = n.issTransporte || {};
    const motivoPartes = [];
    if (c.lc116) motivoPartes.push(`LC 116 ${c.lc116} (${c.lc116Fonte || 'inferido'})`);
    if (c.itemManualPgdas) motivoPartes.push(`Manual item ${c.itemManualPgdas}`);
    if (c.idsPermitidos) motivoPartes.push(`ids permitidos ${c.idsPermitidos}`);
    if (iss.fonte) motivoPartes.push(`ISS: ${iss.fonte}`);

    return {
      numeroNfse: n.numeroNfse,
      codigoServico: n.codigoServico,
      valorServico: n.valorServico,
      issRetido: n.issRetido,
      tomadorMunicipio: n.tomadorMunicipio,
      tomadorUf: n.tomadorUf,
      lc116: c.lc116 || null,
      natureza: c.natureza || 'servico_generico',
      itemManualCandidato: c.itemManualPgdas || null,
      idsPermitidos: c.idsPermitidos || null,
      idsProibidos: c.idsProibidos || null,
      issProprioMunicipioPrestador:
        iss.issProprioMunicipioPrestador === true
          ? true
          : iss.issProprioMunicipioPrestador === false
            ? false
            : null,
      issMunicipioProvavel: iss.municipioProvavel || null,
      motivo: motivoPartes.join(' | ') || 'Dados da nota sem classificação automática.',
      fonte: 'sistema',
    };
  });

  return {
    etapa: 1,
    nome: 'Análise das notas',
    fonte: 'deterministico',
    analisesNotas: analises,
    resumo: {
      qtdNotas: analises.length,
      lc116Unicos: [...new Set(analises.map((a) => a.lc116).filter(Boolean))],
      naturezas: [...new Set(analises.map((a) => a.natureza))],
    },
  };
}

async function etapa2ItemManual(pacote, etapa1, model) {
  const system = `Você enquadra receitas de serviços no Manual PGDAS-D 2018 (itens 1–14).
Use as análises das notas (etapa 1) + CNAEs + trecho Manual.
PROIBIDO item 7 genérico (ids 9–18) para LC 116 16.01 transporte — use item 8.
Responda JSON:
{
  "item_manual_pgdas": 8,
  "subitem_descricao": "texto curto do subitem Manual",
  "ids_permitidos": "25-27",
  "consolidacao_pa": "uma linha ou split",
  "motivo": "parágrafos",
  "confianca": "alta|media|baixa",
  "alertas": []
}`;

  const user = JSON.stringify(
    {
      periodo: pacote.periodoApuracao,
      empresa: pacote.empresa,
      cnaes: pacote.cnaes,
      etapa1,
      novosTomadores: pacote.novosTomadores,
      manual_excerpt: pacote.manualAtividadesExcerpt?.slice(0, 10000),
      regras: pacote.regrasDecisao?.slice(0, 6000),
    },
    null,
    2
  );

  const resp = await chamarOpenAIJson({ model, systemPrompt: system, userMessage: user });
  if (!resp.ok) throw new Error(`Etapa 2: ${resp.parseErro || 'falha OpenAI'}`);
  if (!resp.json) throw new Error(`Etapa 2 JSON inválido: ${resp.parseErro}`);

  return {
    etapa: 2,
    nome: 'Item Manual PGDAS',
    fonte: 'ia',
    resultado: resp.json,
    usage: resp.usage,
  };
}

async function etapa3IdSerpro(pacote, etapa1, etapa2, model) {
  const system = `Escolha UM idAtividade Serpro (1–43) para o PA inteiro.
Respeite ids_permitidos da etapa 2 e análises da etapa 1.
Coerência ISS: retido → id retenção; ISS prestador → id próprio município; ISS outro → id outro município.
JSON:
{
  "id_atividade_padrao": 26,
  "id_atividade_fator_r": null,
  "rotulo": "curto",
  "tipo_nota": "servico",
  "codigos_servico": ["02341"],
  "regras": { "iss_retido": false, "iss_proprio_municipio": true },
  "motivo": "cite notas, LC 116, item Manual",
  "base_legal": "refs",
  "instrucao": "texto PGDAS",
  "confianca": "alta|media|baixa",
  "alertas": []
}`;

  const user = JSON.stringify(
    {
      periodo: pacote.periodoApuracao,
      etapa1_resumo: etapa1.resumo,
      etapa1_analises: etapa1.analisesNotas,
      etapa2: etapa2.resultado,
      dominio_ids: pacote.dominioIds,
    },
    null,
    2
  );

  const resp = await chamarOpenAIJson({ model, systemPrompt: system, userMessage: user });
  if (!resp.json) throw new Error(`Etapa 3 JSON inválido: ${resp.parseErro}`);

  const id = Number(resp.json.id_atividade_padrao);
  if (!validarIdAtividade(id)) {
    throw new Error(`Etapa 3: idAtividade inválido (${resp.json.id_atividade_padrao})`);
  }

  return {
    etapa: 3,
    nome: 'id Serpro',
    fonte: 'ia',
    resultado: resp.json,
    usage: resp.usage,
  };
}

function etapa4Revisor(pacote, etapa1, etapa2, etapa3) {
  const json = { ...etapa3.resultado };
  json.alertas = Array.isArray(json.alertas) ? [...json.alertas] : [];

  const id = Number(json.id_atividade_padrao);
  const regras = json.regras || {};
  const notas = pacote.notasDetalhadas || pacote.notas || [];

  if (regras.iss_proprio_municipio === true && atividadeRequerIssOutroMunicipio(id)) {
    const par = idAtividadeIssProprioPar(id);
    json.alertas.push(
      `Id ${id} exige ISS outro município, mas regras marcam ISS próprio${par ? ` (par sugerido: ${par})` : ''}.`
    );
  }
  if (regras.iss_proprio_municipio === false && regras.iss_retido !== true && !atividadeRequerIssOutroMunicipio(id)) {
    json.alertas.push(`Id ${id} é ISS próprio município, mas regras marcam ISS outro.`);
  }

  const transporte = (notas || []).some(
    (n) =>
      n.classificacaoPgdas?.transporteColetivoMunicipal ||
      n.classificacaoPgdas?.lc116 === '16.01' ||
      n.classificacaoPgdas?.natureza === 'transporte'
  );

  const bloqueios = [];
  if (transporte && idEstaNoItem7Generico(id)) {
    const msg =
      'INCOMPATÍVEL: notas indicam transporte (LC 116 16.01). Id item 7 genérico (9–18) proibido — use item 8 (25–27) ou 11 (34–35).';
    json.alertas.push(msg);
    bloqueios.push(msg);
  }

  const idsPermitidos = String(etapa2.resultado?.ids_permitidos || '');
  if (idsPermitidos && transporte && idEstaNoItem7Generico(id)) {
    bloqueios.push(`Item Manual etapa 2 permitia ${idsPermitidos}, mas id escolhido foi ${id}.`);
  }

  const confiancaEtapa2 = etapa2.resultado?.confianca;
  const confiancaEtapa3 = json.confianca;
  let confiancaFinal = confiancaEtapa3 || 'media';
  if (confiancaEtapa2 === 'baixa' || confiancaEtapa3 === 'baixa') confiancaFinal = 'baixa';
  if (bloqueios.length) confiancaFinal = 'baixa';

  json.confianca = confiancaFinal;

  const trilhaTexto = (etapa1.analisesNotas || [])
    .map(
      (a) =>
        `NF ${a.numeroNfse}: ${a.lc116 || '?'} → item Manual ${a.itemManualCandidato || '?'} → candidato ids ${a.idsPermitidos || '?'}`
    )
    .join('\n');

  json.motivo = [json.motivo, `\n--- Trilha ---\n${trilhaTexto}`, `\nItem Manual PA: ${etapa2.resultado?.item_manual_pgdas} — ${etapa2.resultado?.subitem_descricao || ''}`]
    .filter(Boolean)
    .join('\n');

  return {
    etapa: 4,
    nome: 'Revisor',
    fonte: 'sistema',
    resultado: json,
    bloqueioAprovacao: bloqueios.length > 0,
    bloqueios,
  };
}

function shapeSugestaoFinal(json, periodoApuracao, etapa4) {
  const id = Number(json.id_atividade_padrao);
  return {
    periodoApuracao,
    idAtividadePadrao: id,
    idAtividadeFatorR: json.id_atividade_fator_r != null ? Number(json.id_atividade_fator_r) : null,
    rotulo: json.rotulo || labelAtividade(id).slice(0, 80),
    tipoNota: json.tipo_nota || 'servico',
    codigosServico: Array.isArray(json.codigos_servico) ? json.codigos_servico : [],
    confianca: json.confianca || 'media',
    motivo: json.motivo || '',
    baseLegal: json.base_legal || json.baseLegal || '',
    instrucao: json.instrucao || '',
    quandoUsar: json.quando_usar || json.quandoUsar || '',
    regras: json.regras || {},
    alertas: Array.isArray(json.alertas) ? json.alertas : [],
    labelAtividade: labelAtividade(id),
    bloqueioAprovacao: etapa4.bloqueioAprovacao,
    bloqueios: etapa4.bloqueios || [],
  };
}

function salvarDebug(payload) {
  if (process.env.PGDAS_AGENT_DEBUG !== '1') return;
  try {
    fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });
    fs.writeFileSync(LOG_PATH, JSON.stringify(payload, null, 2), 'utf8');
  } catch {
    /* ignore */
  }
}

async function executarAgente(empresaId, userId, periodoApuracao) {
  const pacote = await montarPacoteDecisao(empresaId, userId, periodoApuracao);
  const periodo = pacote.periodoApuracao;
  const model = segredos.obter('OPENAI_PGDAS_CONSULTOR_MODEL', 'gpt-4o-mini');

  logger.block([
    '🤖 PGDAS_AGENTE',
    `Empresa ${empresaId} | PA ${periodo}`,
    `Notas: ${pacote.notas.length} | Pacote JSON ~${pacote.resumo.charsPacoteJson} chars`,
    `Modelo: ${model}`,
  ]);

  const trilha = [];

  const e1 = etapa1AnalisarNotas(pacote);
  trilha.push(e1);

  const e2 = await etapa2ItemManual(pacote, e1, model);
  trilha.push(e2);

  const e3 = await etapa3IdSerpro(pacote, e1, e2, model);
  trilha.push(e3);

  const e4 = etapa4Revisor(pacote, e1, e2, e3);
  trilha.push(e4);

  const sugestao = shapeSugestaoFinal(e4.resultado, periodo, e4);

  const resultado = {
    sugestao,
    trilha,
    pacoteResumo: pacote.resumo,
    notas: pacote.notas.length,
    notasDetalhadas: pacote.notasDetalhadas,
    recorrencia: pacote.recorrencia,
    pacoteVersao: pacote.versao,
    modelo: model,
    agente: 'pgdas-atividade-4-etapas',
  };

  salvarDebug({ ...resultado, pacote });

  return resultado;
}

function avaliarBloqueioAprovacao(sugestao, notas) {
  const bloqueios = [...(sugestao?.bloqueios || [])];
  const id = Number(sugestao?.idAtividadePadrao || sugestao?.id_atividade_padrao);

  if (sugestao?.bloqueioAprovacao && bloqueios.length) {
    return { bloqueado: true, bloqueios };
  }

  const transporte = (notas || []).some(
    (n) =>
      n.classificacaoPgdas?.transporteColetivoMunicipal ||
      n.classificacaoPgdas?.lc116 === '16.01' ||
      n.classificacaoPgdas?.natureza === 'transporte'
  );

  if (transporte && validarIdAtividade(id) && idEstaNoItem7Generico(id)) {
    bloqueios.push('Transporte LC 116 16.01 não pode usar id item 7 genérico (9–18).');
  }

  return { bloqueado: bloqueios.length > 0, bloqueios };
}

module.exports = {
  executarAgente,
  etapa1AnalisarNotas,
  avaliarBloqueioAprovacao,
  shapeSugestaoFinal,
};
