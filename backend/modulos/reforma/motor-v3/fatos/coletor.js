/**
 * Coletor de fatos — o que o sistema **sabe** sobre uma operação.
 *
 * Regra que não se negocia: **fato ausente nunca vira falso.** "Não sei" e "não
 * ocorre" são coisas diferentes, e confundi-las foi o que fez o motor anterior
 * conceder benefício sem prova.
 *
 * O coletor não vai ao banco. Recebe os dados já lidos e apenas os tipa, atribuindo
 * a força probatória declarada no vocabulário. Assim ele é testável sem infra.
 */
'use strict';

const { Fato, FactSet } = require('../contratos-internos');
const VOCAB = require('./vocabulario.json');
const ncmOficial = require('./ncm-oficial');

const PORID = new Map(VOCAB.fatos.map((f) => [f.id, f]));

function definicao(tipo) {
  const d = PORID.get(String(tipo));
  if (!d) {
    throw new Error(
      `MOTOR_LC214_FATO_FORA_DO_VOCABULARIO: "${tipo}" — `
      + 'acrescente em fatos/vocabulario.json antes de usar.'
    );
  }
  return d;
}

function digitos(v) { return String(v == null ? '' : v).replace(/\D/g, ''); }
function vazio(v) { return v === null || v === undefined || v === ''; }

function chavesServico(valor) {
  const d = digitos(valor);
  if (!d) return [];
  const chaves = new Set([d]);
  if (d.length === 3) chaves.add(d.padStart(4, '0'));
  if (d.length >= 6) chaves.add(d.slice(0, 4));
  return [...chaves];
}

/** Competência canônica usada pelas exigências de vigência: inteiro YYYYMM. */
function normalizarCompetencia(valor) {
  if (valor instanceof Date) {
    if (Number.isNaN(valor.getTime())) return null;
    return valor.getFullYear() * 100 + valor.getMonth() + 1;
  }
  const texto = String(valor == null ? '' : valor).trim();
  const match = texto.match(/^(\d{4})(?:-?)(\d{2})(?:-\d{2})?$/);
  if (!match) return null;
  const ano = Number(match[1]);
  const mes = Number(match[2]);
  if (ano < 1900 || mes < 1 || mes > 12) return null;
  return ano * 100 + mes;
}

/**
 * Cria um fato tipado. A força vem do vocabulário — quem chama não escolhe, para
 * ninguém promover indício a prova por conveniência.
 */
function criar(tipo, valor, { origem = null, ref = null, forca = null } = {}) {
  const def = definicao(tipo);
  return Fato({
    tipo,
    valor,
    origem: origem || def.origem_runtime,
    forca: forca || def.forca_maxima,
    ref,
  });
}

/** O documento que provaria um fato ausente — vira pedido de prova ao contador. */
function documentoQueProva(tipo) {
  const d = PORID.get(String(tipo));
  return d ? d.documento_que_prova : null;
}

/** Fatos que o sistema simplesmente não coleta hoje. Honestidade explícita. */
function indisponiveis() {
  return VOCAB.fatos.filter((f) => !f.disponivel_hoje).map((f) => f.id);
}

/**
 * Monta o FactSet de uma unidade de decisão (um item de um documento).
 *
 * @param {object} p
 * @param {object} p.item      { ncm, nbs, codigoServico, itemLc116, cfop, descricao, valor }
 * @param {object} p.empresa   { cnae, socios: [{ qualificacao }] }
 * @param {object} p.documento { competencia, destinatarioTipo, destinatarioRegime, segregado }
 */
function coletar({ item = {}, empresa = {}, documento = {} } = {}) {
  const fatos = [];
  const ausentes = new Set();
  const alertas = [];
  const ref = documento.ref || null;

  const por = (tipo, valor, opts) => {
    if (vazio(valor)) { ausentes.add(tipo); return; }
    fatos.push(criar(tipo, valor, { ref, ...opts }));
  };

  // ── item ──
  // NCM inexistente na nomenclatura NÃO vira fato: sem isso, um código inventado
  // casa por prefixo com o capítulo de algum artigo e leva redutor indevido.
  // Medido: `11111111` ("PRODUTOS DIVERSOS") pegava −60% pelo capítulo 11.
  const ncmBruto = digitos(item.ncm);
  if (ncmBruto) {
    const v = ncmOficial.validar(ncmBruto);
    if (v.valido) por('ncm', v.ncm);
    else {
      ausentes.add('ncm');
      alertas.push({
        tipo: 'ncm_invalido', valor: ncmBruto, motivo: v.motivo,
        efeito: 'item não recebe benefício por NCM — verificar a classificação na nota',
        ref,
      });
    }
  } else ausentes.add('ncm');
  por('nbs', digitos(item.nbs) || null);
  por('cclasstrib', digitos(item.cClassTrib || item.cclasstrib) || null);
  const codigosServico = chavesServico(item.codigoServico);
  const itensLc116 = chavesServico(item.itemLc116);
  if (codigosServico.length) codigosServico.forEach((codigo) => por('codigo_servico', codigo));
  else ausentes.add('codigo_servico');
  /* A base auditada ancora a lista LC 116. Muitos municipios entregam apenas o
     codigo 050101/501; sua raiz 05.01 e evidencia correlata da mesma lista. */
  const chavesLc116 = itensLc116.length ? itensLc116
    : codigosServico.filter((codigo) => codigo.length === 4);
  if (chavesLc116.length) chavesLc116.forEach((codigo) => por('item_lc116', codigo, {
    origem: itensLc116.length ? 'item_lc116_documento' : 'codigo_servico_normalizado_lc116',
    forca: 'indicio',
  }));
  else ausentes.add('item_lc116');
  por('cfop', digitos(item.cfop) || null);
  por('descricao_item', item.descricao);
  por('valor_item', item.valor != null ? Number(item.valor) : null);

  // ── empresa ──
  por('cnae_estabelecimento', digitos(empresa.cnae).slice(0, 7) || null);
  por('cnae_nota', digitos(item.cnae).slice(0, 7) || null);
  const identificacao = item.identificacaoOperacional;
  if (identificacao?.aplicada) {
    por('identificacao_operacional_aplicada', true, {
      origem: 'identificacao_operacional_v3', forca: 'prova',
    });
    for (const cnae of identificacao.cnaesIdentificados || []) {
      por('cnae_operacao_identificado', digitos(cnae).slice(0, 7), {
        origem: 'identificacao_operacional_v3', forca: 'indicio',
      });
    }
    if (!identificacao.nbs && !(identificacao.cnaesIdentificados || []).length) {
      alertas.push({
        tipo: 'atividade_operacional_nao_identificada',
        status: identificacao.status,
        codigoServico: identificacao.codigoServico,
        itemLc116: identificacao.itemLc116,
        efeito: 'código municipal não escolhe tratamento jurídico isoladamente',
        ref,
      });
    }
  }

  // Sócio PJ: derivável da qualificação, mas a qualificação é proxy — entra como
  // INDÍCIO. Exigência que pede prova continuará condicionada, e é o correto.
  if (Array.isArray(empresa.socios) && empresa.socios.length) {
    const temPj = empresa.socios.some((s) =>
      /pessoa\s+jur[ií]dica|s[óo]cio\s+pj|\bPJ\b/i.test(String(s?.qualificacao || '')));
    fatos.push(criar('socio_pessoa_juridica', temPj, {
      ref, origem: 'empresa_socios', forca: 'indicio',
    }));
  } else {
    ausentes.add('socio_pessoa_juridica');
  }

  // ── documento ──
  const familiaOperacao = ['mercadoria', 'servico', 'misto'].includes(documento.familia)
    ? documento.familia : null;
  por('familia_operacao_documental', familiaOperacao, {
    origem: 'camada_fiscal_v3', forca: 'prova',
  });
  const competencia = normalizarCompetencia(documento.competencia);
  if (!vazio(documento.competencia) && competencia == null) {
    alertas.push({
      tipo: 'competencia_invalida', valor: documento.competencia,
      efeito: 'vigência legal não pode ser confirmada — corrigir a competência do documento',
      ref,
    });
  }
  por('competencia', competencia);
  por('destinatario_tipo', documento.destinatarioTipo);
  por('destinatario_regime', documento.destinatarioRegime);
  por('segregacao_documental', documento.segregado);

  // Tudo que o vocabulário declara e não foi preenchido fica explicitamente ausente.
  for (const def of VOCAB.fatos) {
    const conhecido = fatos.some((f) => f.tipo === def.id);
    if (!conhecido) ausentes.add(def.id);
  }

  return FactSet({
    fatos,
    alertas,
    ausentes: [...ausentes],
    escopo: { notaId: documento.id || null, itemId: item.id || null },
    competencia,
  });
}

module.exports = {
  coletar, criar, definicao, documentoQueProva, indisponiveis, chavesServico,
  normalizarCompetencia, VOCAB,
};
