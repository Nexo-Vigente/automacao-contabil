/**
 * Integração faturamento → razão.
 * Somente RECEITA (Clientes × Receita). Impostos ficam no passo fiscal (SN: DAS | LP: apuração/MIT).
 * `valor_receita` é a fonte contábil: já exclui CFOP não-receita e traz
 * devolução de venda com sinal negativo.
 */
const { pool } = require('../../../config/database');
const { assertEmpresa, competenciaParam, round2 } = require('../contabilidade.helpers');
const lancamentoService = require('../lancamento.service');
const { dataFromRow, mapContas, notaDoBanco } = require('./integracao.helpers');
const { tipoForaFaturamento } = require('../../financeiro/faturamento.service');
const subledgerService = require('../subledger/subledger.service');
const {
  normalizarFonteNota,
  sqlNotasComFonte,
  filtrarFonte,
  selecionarCanonicas,
} = require('./integracao-fontes');

function montarFatoContabil(nota, contas) {
  const valorReceita = round2(
    nota.valor_receita == null ? nota.valor_servico : nota.valor_receita
  );
  const ativa = String(nota.situacao || 'ativa').toLowerCase() === 'ativa';
  if (!ativa) return null;
  const valorDocumento = Math.abs(round2(nota.valor_servico));
  if (
    Math.abs(valorReceita) <= 0.009
    && valorDocumento > 0.009
    && tipoForaFaturamento(nota) === 'devolucao'
  ) {
    return {
      valorReceita: 0,
      valor: valorDocumento,
      devolucao: false,
      devolucaoCompra: true,
      ehMercadoria: true,
      contaReceita: null,
      partidas: [
        { contaId: contas.fornecedores, debito: valorDocumento, credito: 0 },
        { contaId: contas.estoqueMercadorias, debito: 0, credito: valorDocumento },
      ],
    };
  }
  const foraReceita = Math.abs(valorReceita) <= 0.009
    || (nota.apenas_contabil === true && valorReceita >= -0.009);
  if (foraReceita) return null;

  const origem = String(nota.origem || '').toLowerCase();
  const layout = String(nota.dados_parseados?.layoutDetectado || '').toLowerCase();
  const ehMercadoria = ['nfe', 'nfce', 'sat'].includes(origem)
    || ['nfe', 'nfce', 'sat'].includes(layout);
  const contaReceita = ehMercadoria ? contas.receitaMercadorias : contas.receitaServicos;
  const valor = Math.abs(valorReceita);
  const devolucao = valorReceita < 0;
  return {
    valorReceita,
    valor,
    devolucao,
    ehMercadoria,
    contaReceita,
    partidas: devolucao
      ? [
        { contaId: contaReceita, debito: valor, credito: 0 },
        { contaId: contas.clientes, debito: 0, credito: valor },
      ]
      : [
        { contaId: contas.clientes, debito: valor, credito: 0 },
        { contaId: contaReceita, debito: 0, credito: valor },
      ],
  };
}

async function importarFaturamento(userId, empresaId, ano, mes, { fonte = 'todas' } = {}) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const comp = competenciaParam(ano, mes);
  if (!comp) throw new Error('Ano/mês inválidos.');
  const fonteNorm = normalizarFonteNota(fonte);

  const client = await pool.connect();
  let notasDaFonte = [];
  let notas = [];
  let duplicadasFonte = [];
  let duplicadosDocumento = [];
  let gerados = 0;
  let ignorados = 0;
  let corrigidos = 0;
  let removidos = 0;
  try {
    await client.query('BEGIN');
    await client.query(
      'SELECT pg_advisory_xact_lock($1::integer, hashtext($2))',
      [empresaId, `ctb-notas-${comp}-emitida`]
    );
    const todasRows = await client.query(
      sqlNotasComFonte(),
      [empresaId, comp, 'emitida']
    );
    const todasNotas = todasRows.rows.map(notaDoBanco);
    notasDaFonte = filtrarFonte(todasNotas, fonteNorm);
    const lancadas = await client.query(
      `SELECT origem_id::int AS nota_id
       FROM lancamento
       WHERE empresa_id = $1 AND origem = 'faturamento' AND status <> 'estornado'
         AND origem_id ~ '^[0-9]+$'`,
      [empresaId]
    );
    const idsNoRazao = new Set(lancadas.rows.map((row) => Number(row.nota_id)));
    ({ selecionadas: notas, duplicadas: duplicadasFonte } = selecionarCanonicas(
      todasNotas,
      notasDaFonte,
      idsNoRazao
    ));
    duplicadosDocumento = [...duplicadasFonte];
    const contas = await mapContas(empresaId, client);

    // Cura duplicidade histórica sem apagar diário: qualquer via já postada
    // que não seja a canônica recebe estorno simétrico e o título é cancelado.
    for (const duplicada of duplicadasFonte.filter((item) => item.jaNoRazao)) {
      await subledgerService.cancelarPorOrigem(
        empresaId,
        'faturamento',
        duplicada.notaId,
        { client }
      );
      const removeu = await lancamentoService.removerIntegracao(
        client,
        empresaId,
        'faturamento',
        duplicada.notaId,
        userId
      );
      if (removeu) removidos += 1;
    }

    for (const nota of notas) {
      const fato = montarFatoContabil(nota, contas);
      if (!fato) {
        await subledgerService.cancelarPorOrigem(
          empresaId,
          'faturamento',
          nota.id,
          { client }
        );
        const removeu = await lancamentoService.removerIntegracao(
          client,
          empresaId,
          'faturamento',
          nota.id
        );
        if (removeu) removidos += 1;
        else ignorados += 1;
        continue;
      }

      const hist = fato.devolucaoCompra
        ? `Devolução de compra ${nota.numero_nfse || nota.id} — ${nota.tomador_nome || 'fornecedor'}`
        : fato.devolucao
        ? `Devolução de venda ${nota.numero_nfse || nota.id} — ${nota.tomador_nome || 'cliente'}`
        : `${fato.ehMercadoria ? 'Venda' : 'NFS-e'} ${nota.numero_nfse || nota.id} — ${nota.tomador_nome || 'cliente'}`;
      // Mesma data para razão e título: `data_emissao` é nullable, e o fato
      // contábil já resolve o fallback da competência.
      const dataFato = dataFromRow(nota, comp);
      const sync = await lancamentoService.sincronizarIntegracao(client, {
        empresaId,
        userId,
        data: dataFato,
        historico: hist.slice(0, 500),
        documento: nota.numero_nfse,
        origem: 'faturamento',
        origemId: nota.id,
        partidas: fato.partidas,
      });
      if (fato.devolucao || fato.devolucaoCompra) {
        await subledgerService.cancelarPorOrigem(
          empresaId,
          'faturamento',
          nota.id,
          { client }
        );
      } else {
        const tituloSync = await subledgerService.sincronizarTituloNota(
          empresaId,
          { ...nota, sentido: 'emitida', data_emissao: dataFato },
          {
            origem: 'faturamento',
            client,
            contaContabilId: contas.clientes,
            lancamentoId: sync.lancamento.id,
            userId,
          }
        );
        // Mesmo documento fiscal vindo por dois canais (ex.: NFS-e nacional e
        // SIGISS). O lançamento é feito, mas o título não duplica o passivo.
        if (tituloSync?.duplicado) {
          duplicadosDocumento.push({
            notaId: nota.id,
            documento: tituloSync.documento,
            contraparte: tituloSync.contraparteDocumento,
          });
        }
      }
      if (sync.criado) {
        gerados += 1;
      } else if (sync.atualizado) {
        corrigidos += 1;
      } else {
        ignorados += 1;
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
    lancamentosReceita: gerados,
    gerados,
    ignorados,
    corrigidos,
    removidos,
    // Documento fiscal repetido na base (mesma nota por dois canais): o
    // lançamento sai, o título não é duplicado, e o caso fica declarado.
    duplicadosDocumento: duplicadosDocumento.length,
    duplicadosJaNoRazao: duplicadosDocumento.filter((item) => item.jaNoRazao).length,
    duplicadosDetalhe: duplicadosDocumento.slice(0, 50),
  };
}

module.exports = {
  importarFaturamento,
  montarFatoContabil,
};
