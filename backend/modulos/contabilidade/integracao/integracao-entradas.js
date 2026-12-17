/**
 * Integração de documentos tomados/entradas → razão.
 *
 * A conta vem do documento, não de palpite: CFOP para mercadoria, item da
 * LC 116 para serviço (`plano-contas-mapa` → `classificar-entrada`). Uma nota
 * pode gerar mais de uma natureza — revenda e bonificação na mesma NF-e —
 * e cada uma vira seu próprio par de partidas.
 *
 * O título a pagar cobre só o que a empresa realmente deve: bonificação,
 * devolução e remessa entram no razão mas **não** viram dívida.
 */
const { pool } = require('../../../config/database');
const { assertEmpresa, competenciaParam, round2 } = require('../contabilidade.helpers');
const lancamentoService = require('../lancamento.service');
const { dataFromRow, mapContas, notaDoBanco } = require('./integracao.helpers');
const subledgerService = require('../subledger/subledger.service');
const planoContasService = require('../plano-contas.service');
const { classificarNotaEntrada, montarPartidas } = require('../classificar-entrada');
const {
  normalizarFonteNota,
  sqlNotasComFonte,
  filtrarFonte,
  selecionarCanonicas,
} = require('./integracao-fontes');

async function importarEntradas(userId, empresaId, ano, mes, { fonte = 'todas' } = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const comp = competenciaParam(ano, mes);
  if (!comp) throw new Error('Ano/mês inválidos.');
  const fonteNorm = normalizarFonteNota(fonte);

  const client = await pool.connect();
  let notasDaFonte = [];
  let notas = [];
  let duplicadas = [];
  let gerados = 0;
  let ignorados = 0;
  let corrigidos = 0;
  let removidos = 0;
  let mercadorias = 0;
  let servicos = 0;
  let aRevisar = 0;
  const porNatureza = {};
  // Cache por lote: a mesma natureza repete em quase toda nota, e sem isso
  // seria um `ensureContaExtensao` por item.
  const cacheContas = new Map();

  /** Resolve (e cria, se preciso) a conta da natureza no plano da empresa. */
  async function resolverConta(alvo, fallback) {
    if (!alvo?.referencial) return fallback.fornecedores;
    if (cacheContas.has(alvo.slug)) return cacheContas.get(alvo.slug);
    const conta = await planoContasService.ensureContaExtensao(empresaId, {
      referencialCodigo: alvo.referencial,
      descricao: alvo.descricao,
      slug: alvo.slug,
      client,
    });
    cacheContas.set(alvo.slug, conta.id);
    return conta.id;
  }
  try {
    await client.query('BEGIN');
    await client.query(
      'SELECT pg_advisory_xact_lock($1::integer, hashtext($2))',
      [empresaId, `ctb-notas-${comp}-tomada`]
    );
    const todasRows = await client.query(
      sqlNotasComFonte(),
      [empresaId, comp, 'tomada']
    );
    const todasNotas = todasRows.rows.map(notaDoBanco);
    notasDaFonte = filtrarFonte(todasNotas, fonteNorm);
    const lancadas = await client.query(
      `SELECT origem_id::int AS nota_id
       FROM lancamento
       WHERE empresa_id = $1 AND origem = 'notas_entrada' AND status <> 'estornado'
         AND origem_id ~ '^[0-9]+$'`,
      [empresaId]
    );
    const idsNoRazao = new Set(lancadas.rows.map((row) => Number(row.nota_id)));
    ({ selecionadas: notas, duplicadas } = selecionarCanonicas(
      todasNotas,
      notasDaFonte,
      idsNoRazao
    ));
    const contas = await mapContas(empresaId, client);
    // Mesma cura auditável das saídas: duplicidade antiga já postada é
    // estornada; a linha canônica e seu título permanecem.
    for (const duplicada of duplicadas.filter((item) => item.jaNoRazao)) {
      await subledgerService.cancelarPorOrigem(
        empresaId,
        'notas_entrada',
        duplicada.notaId,
        { client }
      );
      const removeu = await lancamentoService.removerIntegracao(
        client,
        empresaId,
        'notas_entrada',
        duplicada.notaId,
        userId
      );
      if (removeu) removidos += 1;
    }
    for (const nota of notas) {
      const valor = round2(nota.valor_servico);
      const ativa = String(nota.situacao || 'ativa').toLowerCase() === 'ativa';
      if (!ativa || valor <= 0) {
        await subledgerService.cancelarPorOrigem(
          empresaId,
          'notas_entrada',
          nota.id,
          { client }
        );
        const removeu = await lancamentoService.removerIntegracao(
          client,
          empresaId,
          'notas_entrada',
          nota.id
        );
        if (removeu) removidos += 1;
        else ignorados += 1;
        continue;
      }
      const plano = classificarNotaEntrada(nota, { valor });
      // O emitente é quem vendeu; `tomador_*` é a própria empresa.
      const dados = nota.dados_parseados || {};
      const contraparte = dados.razaoPrestador
        || nota.prestador_nome
        || nota.tomador_nome
        || 'fornecedor/prestador';
      // Mesma data para razão e título — ver nota em integracao-faturamento.js.
      const dataFato = dataFromRow(nota, comp);
      const partidas = await montarPartidas(plano, (alvo) => resolverConta(alvo, contas));

      const sync = await lancamentoService.sincronizarIntegracao(client, {
        empresaId,
        userId,
        data: dataFato,
        historico: `${plano.descricao} — doc. ${nota.numero_nfse || nota.id} — ${contraparte}`.slice(0, 500),
        documento: nota.numero_nfse,
        origem: 'notas_entrada',
        origemId: nota.id,
        partidas,
      });

      if (plano.geraTitulo) {
        await subledgerService.sincronizarTituloNota(
          empresaId,
          {
            ...nota,
            sentido: 'tomada',
            data_emissao: dataFato,
            // Só a parcela que gera dívida — bonificação e remessa ficam fora.
            valor_servico: plano.valorTitulo,
            prestador_nome: contraparte,
            prestador_documento: dados.cnpjPrestador || null,
          },
          {
            origem: 'notas_entrada',
            client,
            contaContabilId: contas.fornecedores,
            lancamentoId: sync.lancamento.id,
            userId,
          }
        );
      } else {
        // Nota que não gera passivo não pode deixar título antigo em aberto.
        await subledgerService.cancelarPorOrigem(empresaId, 'notas_entrada', nota.id, { client });
      }

      if (sync.criado) gerados += 1;
      else if (sync.atualizado) corrigidos += 1;
      else ignorados += 1;
      if (plano.tipo === 'mercadoria') mercadorias += 1;
      else servicos += 1;
      if (plano.revisar) aRevisar += 1;
      for (const g of plano.grupos) {
        porNatureza[g.natureza] = round2((porNatureza[g.natureza] || 0) + g.valor);
      }
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  return {
    competencia: comp,
    fonte: fonteNorm,
    notas: notasDaFonte.length,
    notasCanonicas: notas.length,
    valorDocumentos: notasDaFonte.reduce((s, nota) => s + Number(nota.valor_servico || 0), 0),
    duplicadosDocumento: duplicadas.length,
    duplicadosJaNoRazao: duplicadas.filter((item) => item.jaNoRazao).length,
    lancamentosEntrada: gerados,
    gerados,
    ignorados,
    corrigidos,
    removidos,
    mercadorias,
    servicos,
    aRevisar,
    porNatureza,
  };
}

module.exports = { importarEntradas };
