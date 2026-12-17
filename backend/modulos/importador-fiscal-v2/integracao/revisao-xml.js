'use strict';

const { randomUUID } = require('node:crypto');
const { encrypt, decrypt } = require('../../../utils/encryption');
const { criarProjecaoFaturamento } = require('../contratos/projecao-faturamento');
const { criarManifestoProjecoes } = require('../contratos/manifesto-projecoes');

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const MOTIVO_CFOP = 'CFOP_SEM_CLASSIFICACAO_SEGURA';
function falha(message, status = 422) { return Object.assign(new Error(message), { status }); }
const soma = (itens, campo) => itens.reduce((n, item) => n + (item[campo] || 0), 0);

function montarRevisao(preparada) {
  const planos = preparada.planos;
  const pais = new Map(planos.map((p) => [p.decisaoV2.projecoes[0]?.grupoId, p.decisaoV2.projecoes[0]?.grupoId]));
  function grupo(id) {
    let raiz = id;
    while (pais.get(raiz) !== raiz) raiz = pais.get(raiz);
    while (id !== raiz) {
      const pai = pais.get(id);
      pais.set(id, raiz);
      id = pai;
    }
    return raiz;
  }
  const relacionar = (a, b) => {
    if (pais.has(a) && pais.has(b)) pais.set(grupo(b), grupo(a));
  };
  for (const estado of preparada.estados.estados) {
    for (const relacionado of estado.grupoIdsRelacionados || []) relacionar(estado.grupoId, relacionado);
  }
  const chaves = new Map(planos.filter((p) => p.parsed.chave_acesso)
    .map((p) => [p.parsed.chave_acesso, p.decisaoV2.projecoes[0].grupoId]));
  for (const plano of planos) {
    for (const ref of plano.parsed.dados_parseados.referencias || []) {
      if (['devolucao', 'substituicao'].includes(ref.tipo)) {
        relacionar(plano.decisaoV2.projecoes[0].grupoId, chaves.get(ref.chave));
      }
    }
  }
  const tamanhos = new Map();
  for (const id of pais.keys()) tamanhos.set(grupo(id), (tamanhos.get(grupo(id)) || 0) + 1);
  // Problema de um arquivo (ilegível, tipo não suportado, evento sem a nota) vira linha "Com erro"
  // da revisão e não trava o envio inteiro. Pendências do pacote sem alvo continuam bloqueando.
  const POR_ARQUIVO = ['PROJECAO_REQUER_REVISAO', 'NORMALIZACAO_COM_PENDENCIAS', 'EVENTOS_PENDENTES'];
  const bloqueios = [
    ...preparada.bloqueios.filter((b) => !POR_ARQUIVO.includes(b)).map((codigo) => ({ codigo })),
    // Arquivo (arquivoId) e evento (eventoIds) viram linha "Com erro"; referência sem alvo vira
    // pendência da própria nota. O resto, sem dono, continua bloqueando o envio.
    ...preparada.projecoes.pendencias
      .filter((b) => !b.projecaoId && !b.arquivoId && !b.eventoIds && !b.grupoOrigemId)
      .map((b) => ({ codigo: b.codigo || 'PENDENCIA_DO_PACOTE' })),
  ];
  const referenciaSemAlvo = new Map();
  for (const p of preparada.projecoes.pendencias) {
    if (p.grupoOrigemId && !p.projecaoId) referenciaSemAlvo.set(p.grupoOrigemId, p.referencia?.chave || p.referencia?.numero || null);
  }
  const nomeArquivo = new Map(preparada.recebimento.arquivos.map((a) => [a.id, a.nome]));
  const arquivoDoEvento = new Map(preparada.normalizacao.eventos.map((e) => [e.id, e.arquivoId]));
  // Evento de cancelamento ainda sem prova sobre uma nota do envio: a nota não pode entrar como ativa.
  const eventoPendentePorGrupo = new Map();
  const erros = [];
  for (const p of preparada.normalizacao.pendencias) {
    erros.push({ arquivo: nomeArquivo.get(p.arquivoId) || null, codigo: p.codigo, detalhe: p.detalhe || null });
  }
  for (const e of preparada.estados.eventosPendentes) {
    if (e.grupoId) { eventoPendentePorGrupo.set(e.grupoId, e.codigo); continue; }
    const arquivoId = (e.eventoIds || []).map((id) => arquivoDoEvento.get(id)).find(Boolean);
    erros.push({ arquivo: nomeArquivo.get(arquivoId) || null, codigo: e.codigo, chave: e.alvo?.chave || null, detalhe: null });
  }
  const doc = (valor) => {
    const digitos = String(valor || '').replace(/\D/g, '');
    return digitos.length === 14 ? digitos : digitos.length === 11 ? 'CPF' : null;
  };
  const notas = planos.map((plano) => {
    const projecoes = plano.decisaoV2.projecoes;
    const id = projecoes[0].grupoId;
    const pendentes = projecoes.filter((p) => p.decisao === 'revisar');
    const vinculo = grupo(id);
    const eventoPendente = eventoPendentePorGrupo.get(id);
    const dados = {
      numero: plano.parsed.numero_nfse, arquivo: plano.arquivo, competencia: plano.parsed.competencia,
      chave: plano.parsed.chave_acesso || null, origem: plano.origem,
      // Só documento (CNPJ). CPF de consumidor e nomes não ficam em claro na revisão.
      emitente: doc(plano.parsed.prestador_doc), destinatario: doc(plano.parsed.tomador_doc),
      regra: plano.decisaoV2.regras[0] || null,
      sentido: plano.decisaoV2.sentido, situacao: plano.parsed.situacao,
      valor: soma(projecoes, 'valorBaseCentavos'),
      servico: soma(projecoes.filter((p) => p.decisao === 'incluir' && p.familia === 'servico'), 'valorProjetadoCentavos'),
      comercio: soma(projecoes.filter((p) => p.decisao === 'incluir' && p.familia === 'comercio'), 'valorProjetadoCentavos'),
      semReceita: !plano.decisaoV2.inclui && !pendentes.length,
      baseRevisao: soma(pendentes, 'valorBaseCentavos'),
      motivos: [
        ...pendentes.flatMap((p) => p.pendencias.map(({ codigo, cfop }) => ({ codigo, cfop }))),
        ...(eventoPendente ? [{ codigo: 'EVENTO_CANCELAMENTO_SEM_PROVA', evento: eventoPendente }] : []),
        ...(referenciaSemAlvo.has(id) ? [{ codigo: 'REFERENCIA_SEM_DOCUMENTO_ALVO', referencia: referenciaSemAlvo.get(id) }] : []),
      ],
      cfops: [...new Set(plano.parsed.dados_parseados.itens.map((i) => i.cfop).filter(Boolean))],
      revisavel: pendentes.length > 0 && !eventoPendente && !referenciaSemAlvo.has(id) && tamanhos.get(vinculo) === 1 && plano.origem === 'nfe'
        && plano.decisaoV2.sentido === 'emitida' && plano.decisaoV2.estado === 'ativo'
        && pendentes.every((p) => p.regra === MOTIVO_CFOP && p.valorBaseCentavos > 0 && p.competencia),
    };
    return { id, vinculo, dados, plano };
  });
  const { projecoes, pendencias, totais, porCompetencia, ...contexto } = preparada.projecoes;

  // Cada arquivo recebido cai em exatamente uma categoria: a conta da tela sempre fecha.
  const categoria = new Map();
  const copias = [];
  const docPorId = new Map(preparada.identidades.documentos.map((d) => [d.id, d]));
  preparada.identidades.grupos.forEach((g, i) => {
    const referencia = docPorId.get(g.documentoReferenciaId) || docPorId.get(g.documentoIds[0]);
    categoria.set(referencia.arquivoId, 'nota');
    for (const docId of g.documentoIds) {
      const d = docPorId.get(docId);
      if (!d || d.id === referencia.id || categoria.get(d.arquivoId) === 'nota') continue;
      categoria.set(d.arquivoId, 'copia');
      copias.push({ arquivo: nomeArquivo.get(d.arquivoId), igualA: nomeArquivo.get(referencia.arquivoId), numero: planos[i]?.parsed.numero_nfse || null });
    }
  });
  const eventosPorArquivo = new Map();
  for (const evento of preparada.normalizacao.eventos) {
    if (!eventosPorArquivo.has(evento.arquivoId)) eventosPorArquivo.set(evento.arquivoId, []);
    eventosPorArquivo.get(evento.arquivoId).push(evento);
  }
  const notaPorChave = new Map(notas.filter((n) => n.dados.chave).map((n) => [n.dados.chave, n.dados]));
  const foraEscopo = new Set((preparada.estados.eventosForaEscopo || []).map((e) => e.alvo?.chave).filter(Boolean));
  const arquivosComErro = new Set(preparada.normalizacao.pendencias.map((p) => p.arquivoId));
  // Evento que não pôde ser aplicado (ex.: cancelamento sem a nota) conta como "Com erro", não como aviso.
  for (const e of preparada.estados.eventosPendentes) {
    if (e.grupoId) continue;
    for (const eventoId of e.eventoIds || []) if (arquivoDoEvento.get(eventoId)) arquivosComErro.add(arquivoDoEvento.get(eventoId));
  }
  const somenteEventos = [];
  const outros = [];
  for (const arquivo of preparada.recebimento.arquivos) {
    if (categoria.has(arquivo.id)) continue;
    if (eventosPorArquivo.has(arquivo.id) && !arquivosComErro.has(arquivo.id)) {
      categoria.set(arquivo.id, 'evento');
      const evento = eventosPorArquivo.get(arquivo.id)[0];
      const chave = evento.alvo?.chave || null;
      const nota = chave ? notaPorChave.get(chave) : null;
      somenteEventos.push({
        arquivo: arquivo.nome, codigo: evento.codigo || null, tipo: evento.tipo || null, chave,
        numero: nota?.numero || null, competencia: nota?.competencia || null,
        resultado: nota ? (nota.situacao === 'cancelada' ? 'aplicado' : 'sem_efeito')
          : foraEscopo.has(chave) ? 'outra_competencia' : 'nota_ausente',
      });
    } else if (arquivosComErro.has(arquivo.id)) {
      categoria.set(arquivo.id, 'erro');
    } else {
      categoria.set(arquivo.id, 'outro');
      outros.push({ arquivo: arquivo.nome, motivo: arquivo.repeticaoDeId ? 'CONTEUDO_REPETIDO' : 'SEM_NOTA_NEM_EVENTO',
        igualA: arquivo.repeticaoDeId ? nomeArquivo.get(arquivo.repeticaoDeId) : null });
    }
  }
  const conta = { nota: 0, copia: 0, evento: 0, erro: 0, outro: 0 };
  for (const c of categoria.values()) conta[c] += 1;
  contexto.ocorrencias = {
    conta, somenteEventos, copias, outros,
    erros: erros.map((e, i) => ({ id: `erro-${i}`, ...e })),
    representacoesConsolidadas: preparada.identidades.totais.documentos - notas.length,
  };
  return { contexto, bloqueios, notas };
}

async function criarRevisao(db, escopo, id, preparada) {
  if (!UUID.test(id)) throw falha('Identificador inválido para a revisão.');
  const r = montarRevisao(preparada);
  const cliente = await db.connect();
  try {
    await cliente.query('BEGIN');
    const criada = await cliente.query(
      `INSERT INTO fat_xml_revisao (id, empresa_id, usuario_id, arquivos, contexto, bloqueios)
       VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
      [id, escopo.empresaId, escopo.userId, preparada.recebimento.arquivos.length, r.contexto, JSON.stringify(r.bloqueios)],
    );
    if (criada.rowCount) {
      for (let i = 0; i < r.notas.length; i += 20) {
        const registros = r.notas.slice(i, i + 20).map(({ plano, ...nota }) => {
          const cifrado = encrypt(JSON.stringify(plano));
          if (!cifrado?.startsWith('v2:')) throw falha('Não foi possível proteger os documentos da revisão.', 503);
          return { ...nota, cifrado };
        });
        await cliente.query(
          `INSERT INTO fat_xml_revisao_nota (revisao_id,id,vinculo,dados,plano_cifrado)
           SELECT $1,id,vinculo,dados,cifrado
           FROM jsonb_to_recordset($2::jsonb) AS n(id text,vinculo text,dados jsonb,cifrado text)`,
          [id, JSON.stringify(registros)],
        );
      }
    }
    await cliente.query('COMMIT');
  } catch (e) {
    await cliente.query('ROLLBACK');
    throw e;
  } finally { cliente.release(); }
  return consultarRevisao(db, escopo, id);
}

const ABERTA = 'n.gravado_em IS NULL AND n.descartado_em IS NULL';
// Nota aberta numa revisão, mas já gravada no faturamento por outra (mesma chave), não está pendente.
const CHAVE_NOTA = "COALESCE(n.dados->>'chave', substring(n.dados->>'arquivo' from '([0-9]{44})'))";
const PENDENTE_DE_FATO = `${ABERTA} AND NOT EXISTS (SELECT 1 FROM empresa_faturamento_notas f
  WHERE f.empresa_id=r.empresa_id AND f.chave_acesso IS NOT NULL AND f.chave_acesso <> ''
    AND f.chave_acesso=${CHAVE_NOTA})`;
const errosAbertos = (contexto) => (contexto?.ocorrencias?.erros || []).filter((e) => !e.tiradoEm);

async function listarRevisoes(db, escopo) {
  const { rows } = await db.query(
    `SELECT r.id, r.criado_em AS "criadoEm", r.arquivos, r.contexto,
            COUNT(n.id) FILTER (WHERE ${PENDENTE_DE_FATO})::int AS restantes,
            COUNT(n.id) FILTER (WHERE ${PENDENTE_DE_FATO} AND jsonb_array_length(n.dados->'motivos') > 0)::int AS pendentes,
            COUNT(n.id) FILTER (WHERE ${ABERTA} AND NOT (${PENDENTE_DE_FATO}))::int AS "jaNoFaturamento",
            COALESCE(array_agg(DISTINCT n.dados->>'competencia') FILTER (WHERE ${PENDENTE_DE_FATO}), '{}') AS competencias
       FROM fat_xml_revisao r LEFT JOIN fat_xml_revisao_nota n ON n.revisao_id=r.id
      WHERE r.empresa_id=$1 AND r.usuario_id=$2
      GROUP BY r.id ORDER BY r.atualizado_em DESC`,
    [escopo.empresaId, escopo.userId],
  );
  // Evento cuja nota-alvo já entrou cancelada no faturamento (importação
  // posterior do mês dela) está resolvido de fato e não conta mais como erro.
  const chavesEventos = [...new Set(rows.flatMap((r) => errosAbertos(r.contexto).map((e) => e.chave)).filter(Boolean))];
  const resolvidas = new Set();
  if (chavesEventos.length) {
    const { rows: canceladas } = await db.query(
      `SELECT chave_acesso FROM empresa_faturamento_notas
        WHERE empresa_id=$1 AND situacao='cancelada' AND chave_acesso=ANY($2::varchar[])`,
      [escopo.empresaId, chavesEventos],
    );
    for (const n of canceladas) resolvidas.add(n.chave_acesso);
  }
  const errosDeFato = (contexto) => errosAbertos(contexto)
    .filter((e) => !(e.codigo === 'EVENTO_SEM_DOCUMENTO_ALVO' && e.chave && resolvidas.has(e.chave)));
  return { revisoes: rows
    .map(({ contexto, ...r }) => ({ ...r, erros: errosDeFato(contexto).length, competencias: r.competencias.filter(Boolean).sort() }))
    .filter((r) => r.restantes > 0 || r.erros > 0) };
}

async function sessao(db, escopo, id, travar = false) {
  if (!id || !UUID.test(id)) throw falha('Revisão inválida.');
  const { rows: [row] } = await db.query(
    `SELECT id, arquivos, contexto, bloqueios, ultimo_pedido, recibo, criado_em FROM fat_xml_revisao
     WHERE empresa_id=$1 AND usuario_id=$2 AND id=$3 ${travar ? 'FOR UPDATE' : ''}`,
    [escopo.empresaId, escopo.userId, id],
  );
  if (!row) throw falha('Revisão XML não encontrada.', 404);
  return row;
}

/** Competências desta empresa que ainda têm documento aberto em alguma revisão XML. */
async function competenciasAbertas(db, empresaId) {
  const { rows } = await db.query(
    `SELECT DISTINCT n.dados->>'competencia' AS c FROM fat_xml_revisao r JOIN fat_xml_revisao_nota n ON n.revisao_id=r.id
      WHERE r.empresa_id=$1 AND ${PENDENTE_DE_FATO} AND n.dados->>'competencia' IS NOT NULL
        AND (n.dados->>'sentido' <> 'tomada' OR (n.dados->>'comercio')::bigint > 0
             OR (n.dados->>'servico')::bigint > 0 OR jsonb_array_length(n.dados->'motivos') > 0)`,
    [empresaId],
  );
  return rows.map((r) => r.c);
}


/** Marca "parcial" das competências conforme o que ainda está pendente de fato na empresa. */
async function atualizarParcial(db, empresaId, competencias) {
  const abertas = new Set(await competenciasAbertas(db, empresaId));
  if (competencias.length) {
    await db.query(
      `UPDATE empresa_faturamento_importacao
          SET metadados = jsonb_set(metadados, '{parcial}', to_jsonb(competencia = ANY($3::text[])))
        WHERE empresa_id=$1 AND competencia = ANY($2::text[]) AND metadados ? 'parcial'`,
      [empresaId, competencias, [...abertas]],
    );
  }
  return competencias.filter((c) => abertas.has(c)).sort();
}

async function consultarRevisao(db, escopo, id) {
  const row = await sessao(db, escopo, id);
  const { rows } = await db.query(
    `SELECT n.id, n.vinculo, n.dados, n.gravado_em, n.descartado_em,
            (${ABERTA} AND EXISTS (SELECT 1 FROM empresa_faturamento_notas f
              WHERE f.empresa_id=$2 AND f.chave_acesso IS NOT NULL AND f.chave_acesso <> ''
                AND f.chave_acesso=${CHAVE_NOTA})) AS ja_no_faturamento
       FROM fat_xml_revisao_nota n WHERE n.revisao_id=$1 ORDER BY n.dados->>'numero', n.id`,
    [row.id, escopo.empresaId],
  );
  const ocorrencias = row.contexto.ocorrencias ? { ...row.contexto.ocorrencias } : {};
  // Revisões anteriores guardam só o nome do arquivo; o nome traz `<tpEvento>-<chave>`.
  const eventos = (ocorrencias.somenteEventos || []).map((e) => {
    const item = typeof e === 'string' ? { arquivo: e } : { ...e };
    const nome = String(item.arquivo || '').match(/(?:^|[^\d])(\d{6})-(\d{44})(?!\d)/);
    item.codigo ||= nome?.[1] || null;
    item.chave ||= nome?.[2] || null;
    if (item.chave) {
      item.numero ||= String(Number(item.chave.slice(25, 34)));
      item.emitente = item.chave.slice(6, 20);
    }
    return item;
  });
  const erros = (ocorrencias.erros || []).map((e) => ({ ...e }));
  const chaves = [...new Set([...eventos, ...erros].map((e) => e.chave).filter(Boolean))];
  if (chaves.length) {
    // Só leitura: como a nota-alvo do evento está hoje no faturamento desta empresa.
    const { rows: existentes } = await db.query(
      `SELECT chave_acesso, numero_nfse, competencia, situacao FROM empresa_faturamento_notas
        WHERE empresa_id=$1 AND chave_acesso=ANY($2::varchar[])`,
      [escopo.empresaId, chaves],
    );
    const porChave = new Map(existentes.map((n) => [n.chave_acesso, n]));
    for (const e of [...eventos, ...erros]) {
      const nota = e.chave && porChave.get(e.chave);
      if (nota) Object.assign(e, { numero: nota.numero_nfse || e.numero, competencia: e.competencia || nota.competencia, noFaturamento: nota.situacao || 'ativa' });
    }
  }
  ocorrencias.somenteEventos = eventos;
  ocorrencias.erros = erros;
  const abertas = new Set(await competenciasAbertas(db, escopo.empresaId));
  const competencias = [...new Set(rows.map((n) => n.dados.competencia).filter(Boolean))].sort();
  return { revisao: {
    id: row.id, arquivos: row.arquivos, bloqueios: row.bloqueios, recibo: row.recibo, criadoEm: row.criado_em,
    ocorrencias, competenciasParciais: competencias.filter((c) => abertas.has(c)),
    notas: rows.map((n) => ({
      id: n.id, vinculo: n.vinculo, ...n.dados, gravada: Boolean(n.gravado_em), descartada: Boolean(n.descartado_em), jaNoFaturamento: n.ja_no_faturamento,
    })),
  } };
}

function aplicarDecisao(plano, revisao, usuario, id) {
  const projecoes = plano.decisaoV2.projecoes.map((p) => {
    if (p.decisao !== 'revisar') return p;
    const incluir = revisao.destino === 'receita';
    return criarProjecaoFaturamento({
      ...p, decisao: incluir ? 'incluir' : 'excluir', familia: incluir ? 'comercio' : 'nao_aplicavel',
      valorProjetadoCentavos: incluir ? p.valorBaseCentavos : 0,
      regra: incluir ? 'RECEITA_CONFIRMADA_EM_REVISAO_XML' : 'SEM_RECEITA_CONFIRMADO_EM_REVISAO_XML',
      pendencias: [], evidencias: [...p.evidencias, { revisaoXml: id, usuario, ...revisao }],
    });
  });
  const incluidas = projecoes.filter((p) => p.decisao === 'incluir');
  plano.decisaoV2 = {
    ...plano.decisaoV2, projecoes, inclui: incluidas.length > 0,
    valorReceita: soma(incluidas, 'valorProjetadoCentavos') / 100,
    regras: [...new Set(projecoes.map((p) => p.regra))],
  };
  plano.parsed.dados_parseados.revisaoXml = { id, usuario, ...revisao };
}

function montarPromocao(contexto, planos, chaveExecucao) {
  const projecoes = planos.flatMap((p) => p.decisaoV2.projecoes);
  const incluidas = projecoes.filter((p) => p.decisao === 'incluir');
  const excluidas = projecoes.filter((p) => p.decisao === 'excluir');
  const porCompetencia = {};
  for (const p of incluidas) {
    const comp = porCompetencia[p.competencia] ||= { servicoCentavos: 0, comercioCentavos: 0, totalCentavos: 0 };
    comp[p.familia === 'servico' ? 'servicoCentavos' : 'comercioCentavos'] += p.valorProjetadoCentavos;
    comp.totalCentavos += p.valorProjetadoCentavos;
  }
  return { planos, chaveExecucao, completa: true, estado: 'pronto', projecoes: criarManifestoProjecoes({
    ...contexto, id: chaveExecucao, projecoes, porCompetencia, pendencias: [],
    totais: {
      grupos: planos.length, projecoes: projecoes.length, incluidas: incluidas.length, excluidas: excluidas.length,
      revisar: projecoes.length - incluidas.length - excluidas.length,
      valorDocumentalCentavos: planos.reduce((total, p) => total + Math.round(p.parsed.valor_servico * 100), 0),
      valorAlocadoCentavos: soma(projecoes, 'valorBaseCentavos'),
      receitaServicoCentavos: soma(incluidas.filter((p) => p.familia === 'servico'), 'valorProjetadoCentavos'),
      receitaComercioCentavos: soma(incluidas.filter((p) => p.familia === 'comercio'), 'valorProjetadoCentavos'),
      receitaLiquidaCentavos: soma(incluidas, 'valorProjetadoCentavos'),
      baseExcluidaCentavos: soma(excluidas, 'valorBaseCentavos'), baseEmRevisaoCentavos: 0,
    },
  }) };
}

/**
 * Aplica, numa transação, o que o usuário escolheu na revisão:
 * - `selecionadas`: documentos a gravar (pendentes só com decisão justificada);
 * - `descartar.notas`: documentos tirados desta importação (com justificativa, vínculo inteiro);
 * - `descartar.erros`: arquivos com erro tirados desta importação.
 * Ao final recalcula a marca "parcial" das competências da revisão.
 */
async function gravarRevisao(db, escopo, id, comando, promover) {
  const { pedido, selecionadas = [], decisoes = [], descartar = {} } = comando;
  const descNotas = Array.isArray(descartar.notas) ? descartar.notas : [];
  const descErros = Array.isArray(descartar.erros) ? descartar.erros : [];
  if (!UUID.test(pedido) || !Array.isArray(selecionadas) || !Array.isArray(decisoes)
      || selecionadas.length > 100000 || descNotas.length > 100000 || descErros.length > 100000
      || !(selecionadas.length + descNotas.length + descErros.length)) throw falha('Selecione os documentos a gravar.');
  const cliente = await db.connect();
  try {
    await cliente.query('BEGIN');
    const row = await sessao(cliente, escopo, id, true);
    if (row.ultimo_pedido !== pedido) {
      if (row.bloqueios.length) throw falha('Há ocorrências que impedem a gravação deste envio.');
      const { rows } = await cliente.query(
        `SELECT id,vinculo,dados FROM fat_xml_revisao_nota n WHERE revisao_id=$1 AND ${ABERTA}`, [id],
      );
      const ids = new Set(selecionadas);
      const tirar = new Map(descNotas.map((d) => [d?.id, String(d?.justificativa || '').trim()]));
      if ([...ids].some((n) => tirar.has(n))) throw falha('Uma nota não pode ser gravada e tirada ao mesmo tempo.');
      const escolhidas = rows.filter((n) => ids.has(n.id));
      const tiradas = rows.filter((n) => tirar.has(n.id));
      if (escolhidas.length !== ids.size || tiradas.length !== tirar.size) {
        throw falha('A seleção mudou. Atualize a revisão antes de gravar.', 409);
      }
      if ([...tirar.values()].some((j) => !j || j.length > 500)) throw falha('Justifique por que a nota sai desta importação.');
      for (const grupoIds of [ids, new Set(tirar.keys())]) {
        const vinculos = new Set(rows.filter((n) => grupoIds.has(n.id)).map((n) => n.vinculo));
        if (rows.some((n) => vinculos.has(n.vinculo) && !grupoIds.has(n.id))) throw falha('Documentos vinculados precisam ficar juntos.');
      }
      const errosAbertosIds = new Set(errosAbertos(row.contexto).map((e) => e.id));
      if (descErros.some((e) => !errosAbertosIds.has(e))) throw falha('A seleção mudou. Atualize a revisão antes de gravar.', 409);

      const escolhas = new Map(decisoes.map((d) => [d.id, d]));
      const { rows: fontes } = ids.size ? await cliente.query(
        'SELECT id,plano_cifrado FROM fat_xml_revisao_nota WHERE revisao_id=$1 AND id=ANY($2::text[])',
        [id, [...ids]],
      ) : { rows: [] };
      const planos = [];
      const decisoesGravadas = [];
      const fontesPorId = new Map(fontes.map((f) => [f.id, f.plano_cifrado]));
      for (const n of escolhidas) {
        const plano = JSON.parse(decrypt(fontesPorId.get(n.id)));
        if (n.dados.motivos.length) {
          const decisao = escolhas.get(n.id);
          const justificativa = String(decisao?.justificativa || '').trim();
          if (!n.dados.revisavel || !['receita', 'sem_receita'].includes(decisao?.destino)
              || !justificativa || justificativa.length > 500) throw falha('Confirme e justifique a classificação das notas em revisão.');
          aplicarDecisao(plano, { destino: decisao.destino, justificativa }, escopo.userId, id);
          const cifrada = encrypt(JSON.stringify(plano.parsed.dados_parseados.revisaoXml));
          if (!cifrada?.startsWith('v2:')) throw falha('Não foi possível proteger a decisão da revisão.', 503);
          decisoesGravadas.push({ id: n.id, cifrada });
        }
        planos.push(plano);
      }
      for (const n of tiradas) {
        const cifrada = encrypt(JSON.stringify({ destino: 'tirado', justificativa: tirar.get(n.id), usuario: escopo.userId, revisaoXml: id }));
        if (!cifrada?.startsWith('v2:')) throw falha('Não foi possível proteger a decisão da revisão.', 503);
        decisoesGravadas.push({ id: n.id, cifrada });
      }

      const restantes = rows.filter((n) => !ids.has(n.id) && !tirar.has(n.id));
      const competenciasParciais = [...new Set(restantes
        .filter((n) => n.dados.sentido !== 'tomada' || n.dados.comercio || n.dados.servico || n.dados.motivos.length)
        .map((n) => n.dados.competencia).filter(Boolean))];
      let resultado = { salvos: 0, duplicadas: 0 };
      let faturamentoCentavos = 0;
      if (planos.length) {
        const preparacao = montarPromocao(row.contexto, planos, randomUUID());
        resultado = await promover(cliente, preparacao, competenciasParciais, row.criado_em);
        faturamentoCentavos = preparacao.projecoes.totais.receitaLiquidaCentavos;
      }
      if (ids.size) await cliente.query(`UPDATE fat_xml_revisao_nota SET gravado_em=now(),plano_cifrado=NULL WHERE revisao_id=$1 AND id=ANY($2::text[])`, [id, [...ids]]);
      if (tirar.size) await cliente.query(`UPDATE fat_xml_revisao_nota SET descartado_em=now(),plano_cifrado=NULL WHERE revisao_id=$1 AND id=ANY($2::text[])`, [id, [...tirar.keys()]]);
      if (decisoesGravadas.length) await cliente.query(
        `UPDATE fat_xml_revisao_nota n SET decisao_cifrada=d.cifrada
           FROM jsonb_to_recordset($2::jsonb) AS d(id text,cifrada text)
          WHERE n.revisao_id=$1 AND n.id=d.id`,
        [id, JSON.stringify(decisoesGravadas)],
      );
      const contexto = row.contexto;
      if (descErros.length) {
        const agora = new Date().toISOString();
        const tirarErros = new Set(descErros);
        contexto.ocorrencias.erros = contexto.ocorrencias.erros.map((e) => (tirarErros.has(e.id) ? { ...e, tiradoEm: agora } : e));
      }

      // A marca "parcial" segue o que ainda está pendente de fato em qualquer revisão XML da empresa.
      const competenciasRevisao = [...new Set(rows.map((n) => n.dados.competencia).filter(Boolean))];
      const parciais = await atualizarParcial(cliente, escopo.empresaId, competenciasRevisao);
      const recibo = {
        salvos: resultado.salvos, duplicadas: resultado.duplicadas, faturamentoCentavos,
        tiradas: tiradas.length, errosTirados: descErros.length,
        foraDoEnvio: restantes.filter((n) => !n.dados.motivos.length).length,
        pendentes: restantes.filter((n) => n.dados.motivos.length).length,
        errosAbertos: errosAbertos(contexto).length,
        competenciasParciais: parciais,
      };
      await cliente.query(
        'UPDATE fat_xml_revisao SET ultimo_pedido=$2,recibo=$3,contexto=$4,atualizado_em=now() WHERE id=$1',
        [id, pedido, recibo, contexto],
      );
    }
    await cliente.query('COMMIT');
  } catch (e) {
    await cliente.query('ROLLBACK');
    throw e;
  } finally { cliente.release(); }
  return consultarRevisao(db, escopo, id);
}

/** "Descartar revisão": tira desta importação tudo que ainda está aberto (nada é gravado). */
async function descartarRevisao(db, escopo, id) {
  const cliente = await db.connect();
  try {
    await cliente.query('BEGIN');
    const row = await sessao(cliente, escopo, id, true);
    const cifrada = encrypt(JSON.stringify({ destino: 'revisao_descartada', usuario: escopo.userId, revisaoXml: id }));
    if (!cifrada?.startsWith('v2:')) throw falha('Não foi possível proteger a decisão da revisão.', 503);
    const { rows } = await cliente.query(
      `UPDATE fat_xml_revisao_nota n SET descartado_em=now(), plano_cifrado=NULL, decisao_cifrada=$2
        WHERE revisao_id=$1 AND ${ABERTA} RETURNING dados->>'competencia' AS c`,
      [id, cifrada],
    );
    const agora = new Date().toISOString();
    const contexto = row.contexto;
    if (contexto.ocorrencias?.erros) contexto.ocorrencias.erros = contexto.ocorrencias.erros.map((e) => (e.tiradoEm ? e : { ...e, tiradoEm: agora }));
    await atualizarParcial(cliente, escopo.empresaId, [...new Set(rows.map((r) => r.c).filter(Boolean))]);
    await cliente.query('UPDATE fat_xml_revisao SET contexto=$2, atualizado_em=now() WHERE id=$1', [id, contexto]);
    await cliente.query('COMMIT');
    return { descartadas: rows.length };
  } catch (e) {
    await cliente.query('ROLLBACK');
    throw e;
  } finally { cliente.release(); }
}

/**
 * O pacote só pode seguir com pendência por documento quando cada
 * problema tem dono (uma nota ou um arquivo). Recebimento incompleto, staging,
 * pendência de consolidação sem dono e qualquer bloqueio desconhecido continuam
 * travando o pacote inteiro (fail-closed).
 */
function aceitaPendenciaPorDocumento(preparada, { permitirArquivoIlegivel = false } = {}) {
  if (!preparada || preparada.estado === 'pronto') return false;
  if (preparada.recebimento?.estado !== 'completo') return false;
  // Na SIEG, arquivo ilegível/não XML é documento que o Cofre contou e não
  // chegou legível: buraco de cobertura, não pendência de uma nota.
  if (!permitirArquivoIlegivel && (preparada.normalizacao?.pendencias || []).length) return false;
  return montarRevisao(preparada).bloqueios.length === 0;
}

/** Notas abertas que podem gravar já: sem pendência e com o vínculo inteiro limpo. */
function selecionarProntas(notas) {
  const vinculosPendentes = new Set(notas.filter((n) => (n.dados.motivos || []).length).map((n) => n.vinculo));
  return notas.filter((n) => !vinculosPendentes.has(n.vinculo)).map((n) => n.id);
}

/**
 * Grava, numa única transação, todas as notas abertas da revisão que não têm
 * pendência e cujo vínculo inteiro (devolução/substituição) também está limpo.
 * O restante fica aberto na revisão e a competência dele fica parcial.
 */
async function gravarProntasDaRevisao(db, escopo, id, promover) {
  const { rows } = await db.query(
    `SELECT n.id, n.vinculo, n.dados FROM fat_xml_revisao r JOIN fat_xml_revisao_nota n ON n.revisao_id=r.id
      WHERE r.id=$1 AND r.empresa_id=$2 AND r.usuario_id=$3 AND ${ABERTA}`,
    [id, escopo.empresaId, escopo.userId],
  );
  const selecionadas = selecionarProntas(rows);
  if (!selecionadas.length) return { revisao: (await consultarRevisao(db, escopo, id)).revisao, gravou: false };
  const resultado = await gravarRevisao(db, escopo, id, { pedido: randomUUID(), selecionadas, decisoes: [] }, promover);
  return { revisao: resultado.revisao, gravou: true };
}

module.exports = {
  criarRevisao, listarRevisoes, consultarRevisao, gravarRevisao, descartarRevisao, montarRevisao, montarPromocao,
  aceitaPendenciaPorDocumento, selecionarProntas, gravarProntasDaRevisao,
};
