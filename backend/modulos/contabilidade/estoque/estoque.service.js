const { pool } = require('../../../config/database');
const lancamentoService = require('../lancamento.service');
const {
  gerarMovimentos,
  calcularCustoMedioMovel,
  calcularCmvPeriodico,
  prepararLancamentoCmv,
} = require('./estoque.motor');
const { mapContas, notaDoBanco } = require('../integracao/integracao.helpers');
const { dataIso } = require('../data-contabil');

function ultimoDiaCompetencia(competencia) {
  const ano = Number(String(competencia).slice(0, 4));
  const mes = Number(String(competencia).slice(4, 6));
  return new Date(Date.UTC(ano, mes, 0)).toISOString().slice(0, 10);
}

function primeiroDiaCompetencia(competencia) {
  return `${String(competencia).slice(0, 4)}-${String(competencia).slice(4, 6)}-01`;
}

function validarContexto({ empresaId, userId, competencia }) {
  if (!empresaId) throw new Error('Empresa é obrigatória.');
  if (!userId) throw new Error('Usuário é obrigatório.');
  if (!/^\d{6}$/.test(String(competencia || ''))) throw new Error('Competência inválida.');
}

function criarEstoqueService({
  dbPool = pool,
  lancamentos = lancamentoService,
} = {}) {
  async function upsertProduto(client, empresaId, produto, unidade) {
    const codigo = String(produto.codigo || produto.identidade || '').slice(0, 100);
    const descricao = String(produto.descricao || produto.codigo || produto.identidade || 'Produto sem descrição')
      .slice(0, 500);
    const result = await client.query(
      `INSERT INTO contabil_produto
        (empresa_id, identidade, codigo, gtin, ncm, descricao, unidade)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (empresa_id, identidade) DO UPDATE SET
         codigo = COALESCE(EXCLUDED.codigo, contabil_produto.codigo),
         gtin = COALESCE(EXCLUDED.gtin, contabil_produto.gtin),
         ncm = COALESCE(EXCLUDED.ncm, contabil_produto.ncm),
         descricao = COALESCE(EXCLUDED.descricao, contabil_produto.descricao),
         unidade = COALESCE(contabil_produto.unidade, EXCLUDED.unidade),
         atualizado_em = NOW()
       RETURNING id`,
      [
        empresaId,
        produto.identidade,
        codigo,
        produto.gtin,
        produto.ncm,
        descricao,
        unidade,
      ]
    );
    return result.rows[0].id;
  }

  async function persistirMovimentos(client, empresaId, execucaoId, movimentos) {
    let gravados = 0;
    for (const movimento of movimentos) {
      const produtoId = await upsertProduto(
        client,
        empresaId,
        movimento.produto,
        movimento.unidade
      );
      const entrada = ['compra', 'devolucao_venda'].includes(movimento.tipo);
      await client.query(
        `INSERT INTO contabil_estoque_movimento
          (empresa_id, produto_id, execucao_id, data, tipo, quantidade, unidade,
           custo_unitario, custo_total, documento, origem, origem_id, item_indice)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         ON CONFLICT (empresa_id, origem, origem_id, item_indice)
           WHERE origem_id IS NOT NULL
         DO UPDATE SET
           produto_id = EXCLUDED.produto_id,
           execucao_id = EXCLUDED.execucao_id,
           data = EXCLUDED.data,
           tipo = EXCLUDED.tipo,
           quantidade = EXCLUDED.quantidade,
           unidade = EXCLUDED.unidade,
           custo_unitario = EXCLUDED.custo_unitario,
           custo_total = EXCLUDED.custo_total,
           documento = EXCLUDED.documento`,
        [
          empresaId,
          produtoId,
          execucaoId,
          movimento.data,
          entrada ? 'entrada' : 'saida',
          movimento.quantidade,
          movimento.unidade,
          movimento.custoUnitarioAplicado,
          movimento.valorCusto,
          movimento.documento,
          movimento.origem,
          movimento.origemId,
          movimento.itemIndice,
        ]
      );
      gravados += 1;
    }
    return gravados;
  }

  async function carregarSaldosAnteriores(client, empresaId, competencia) {
    const result = await client.query(
      `SELECT
         p.identidade, p.codigo, p.gtin, p.ncm, p.descricao, ii.unidade,
         ii.quantidade_contada AS quantidade, ii.custo_unitario
       FROM contabil_inventario i
       JOIN contabil_inventario_item ii ON ii.inventario_id = i.id
       JOIN contabil_produto p ON p.id = ii.produto_id
       WHERE i.empresa_id = $1 AND i.competencia < $2
         AND i.tipo = 'fechamento' AND i.status IN ('conferido', 'postado')
       ORDER BY i.competencia DESC, i.id DESC`,
      [empresaId, competencia]
    );
    const vistos = new Set();
    return result.rows
      .filter((row) => {
        if (vistos.has(row.codigo)) return false;
        vistos.add(row.codigo);
        return true;
      })
      .map((row) => ({
        produto: {
          identidade: row.identidade,
          codigo: row.codigo,
          gtin: row.gtin,
          ncm: row.ncm,
          descricao: row.descricao,
          unidade: row.unidade,
        },
        unidade: row.unidade,
        quantidade: Number(row.quantidade),
        custoUnitario: Number(row.custo_unitario),
      }));
  }

  async function carregarConversoes(client, empresaId) {
    const result = await client.query(
      `SELECT p.identidade, c.unidade_origem, c.unidade_destino, c.fator
       FROM contabil_produto_unidade_conversao c
       JOIN contabil_produto p ON p.id = c.produto_id AND p.empresa_id = c.empresa_id
       WHERE c.empresa_id = $1`,
      [empresaId]
    );
    return result.rows.map((row) => ({
      produtoIdentidade: row.identidade,
      unidadeOrigem: row.unidade_origem,
      unidadeDestino: row.unidade_destino,
      fator: Number(row.fator),
    }));
  }

  async function salvarConversao({
    empresaId,
    userId,
    produtoId,
    unidadeOrigem,
    unidadeDestino,
    fator,
  }) {
    const valorFator = Number(fator);
    if (!(valorFator > 0)) throw new Error('Fator de conversão deve ser positivo.');
    const result = await dbPool.query(
      `INSERT INTO contabil_produto_unidade_conversao
        (empresa_id, produto_id, unidade_origem, unidade_destino, fator, criado_por)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (produto_id, unidade_origem, unidade_destino) DO UPDATE SET
         fator = EXCLUDED.fator, atualizado_em = NOW()
       RETURNING *`,
      [
        empresaId,
        Number(produtoId),
        String(unidadeOrigem || '').toUpperCase(),
        String(unidadeDestino || '').toUpperCase(),
        valorFator,
        userId || null,
      ]
    );
    return result.rows[0];
  }

  async function salvarInventarioFinal(client, empresaId, competencia, execucaoId, saldos) {
    const inventario = await client.query(
      `INSERT INTO contabil_inventario
        (empresa_id, competencia, tipo, status, data_base, execucao_id)
       VALUES ($1, $2, 'fechamento', 'postado', $3, $4)
       ON CONFLICT (empresa_id, data_base, tipo) DO UPDATE SET
         competencia = EXCLUDED.competencia,
         status = 'postado',
         execucao_id = EXCLUDED.execucao_id,
         atualizado_em = NOW()
       RETURNING id`,
      [empresaId, competencia, ultimoDiaCompetencia(competencia), execucaoId]
    );
    const inventarioId = inventario.rows[0].id;
    await client.query(
      'DELETE FROM contabil_inventario_item WHERE inventario_id = $1',
      [inventarioId]
    );
    for (const saldo of saldos) {
      const produtoId = await upsertProduto(client, empresaId, saldo.produto, saldo.unidade);
      await client.query(
        `INSERT INTO contabil_inventario_item
          (inventario_id, empresa_id, produto_id, quantidade_sistema,
           quantidade_contada, unidade, custo_unitario, valor_contado)
         VALUES ($1, $2, $3, $4, $4, $5, $6, $7)`,
        [
          inventarioId,
          empresaId,
          produtoId,
          saldo.quantidade,
          saldo.unidade,
          saldo.custoMedio,
          saldo.valor,
        ]
      );
    }
    return inventarioId;
  }

  async function salvarInventariosPeriodicos(client, empresaId, competencia, execucaoId, resultado) {
    const registros = [
      {
        tipo: 'abertura',
        data: primeiroDiaCompetencia(competencia),
        valor: resultado.estoqueInicial,
      },
      {
        tipo: 'fechamento',
        data: ultimoDiaCompetencia(competencia),
        valor: resultado.estoqueFinal,
      },
    ];
    for (const registro of registros) {
      await client.query(
        `INSERT INTO contabil_inventario
          (empresa_id, competencia, tipo, status, data_base, execucao_id,
           valor_total, criado_por, conferido_por, postado_por,
           conferido_em, postado_em)
         VALUES ($1, $2, $3, 'postado', $4, $5, $6, $7, $7, $7, NOW(), NOW())
         ON CONFLICT (empresa_id, data_base, tipo) DO UPDATE SET
           competencia = EXCLUDED.competencia, status = 'postado',
           execucao_id = EXCLUDED.execucao_id, valor_total = EXCLUDED.valor_total,
           postado_por = EXCLUDED.postado_por, postado_em = NOW(), atualizado_em = NOW()`,
        [
          empresaId,
          competencia,
          registro.tipo,
          registro.data,
          execucaoId,
          registro.valor,
          resultado.userId || null,
        ]
      );
    }
  }

  async function abrirExecucao(client, {
    empresaId,
    competencia,
    metodo,
    userId,
  }) {
    const result = await client.query(
      `INSERT INTO contabil_cmv_execucao
        (empresa_id, competencia_inicio, competencia_fim, metodo, status, executado_por)
       VALUES ($1, $2, $2, $3, 'calculando', $4)
       RETURNING id`,
      [empresaId, competencia, metodo === 'periodico' ? 'inventario_periodico' : 'media_movel', userId]
    );
    return result.rows[0].id;
  }

  async function finalizarExecucao(client, execucaoId, {
    status,
    cmv,
    diagnostico,
    lancamentoId = null,
  }) {
    await client.query(
      `UPDATE contabil_cmv_execucao
       SET status = $1, cmv = $2,
           memoria_calculo = jsonb_set(memoria_calculo, '{diagnostico}', $3::jsonb, true),
           lancamento_id = $4, executado_em = NOW(), atualizado_em = NOW()
       WHERE id = $5`,
      [status, cmv, JSON.stringify(diagnostico), lancamentoId, execucaoId]
    );
  }

  async function executar({
    empresaId,
    userId,
    competencia,
    itens = [],
    contextoItens = {},
    saldosIniciais,
    fallbackPeriodico,
    metodo = 'custo_medio_movel',
    contaCmvId,
    contaEstoqueId,
  }) {
    validarContexto({ empresaId, userId, competencia });
    const client = await dbPool.connect();
    try {
      await client.query('BEGIN');
      const execucaoId = await abrirExecucao(client, {
        empresaId,
        competencia,
        metodo,
        userId,
      });

      let resultado;
      if (metodo === 'periodico') {
        resultado = calcularCmvPeriodico(fallbackPeriodico || {});
      } else {
        const movimentos = gerarMovimentos(itens, contextoItens);
        const saldos = saldosIniciais
          || await carregarSaldosAnteriores(client, empresaId, competencia);
        const conversoes = await carregarConversoes(client, empresaId);
        resultado = calcularCustoMedioMovel(movimentos, saldos, conversoes);
        if (resultado.bloqueado && fallbackPeriodico) {
          const fallback = calcularCmvPeriodico(fallbackPeriodico);
          resultado = fallback.bloqueado
            ? resultado
            : { ...fallback, fallbackDe: 'custo_medio_movel' };
        }
      }

      if (resultado.bloqueado) {
        await finalizarExecucao(client, execucaoId, {
          status: 'erro',
          cmv: resultado.cmv,
          diagnostico: resultado.diagnostico,
        });
        await client.query('COMMIT');
        return { execucaoId, ...resultado, lancamento: null };
      }

      if (resultado.metodo === 'custo_medio_movel') {
        await persistirMovimentos(client, empresaId, execucaoId, resultado.movimentos);
        await salvarInventarioFinal(
          client,
          empresaId,
          competencia,
          execucaoId,
          resultado.saldos
        );
      } else if (resultado.metodo === 'periodico') {
        await salvarInventariosPeriodicos(
          client,
          empresaId,
          competencia,
          execucaoId,
          { ...resultado, userId }
        );
      }

      let lancamento = null;
      if (resultado.cmv > 0) {
        const dadosLancamento = prepararLancamentoCmv({
          empresaId,
          userId,
          competencia,
          data: ultimoDiaCompetencia(competencia),
          cmv: resultado.cmv,
          contaCmvId,
          contaEstoqueId,
          execucaoId,
          metodo: resultado.metodo,
        });
        const sincronizado = await lancamentos.sincronizarIntegracao(client, dadosLancamento);
        lancamento = sincronizado.lancamento;
      }

      await finalizarExecucao(client, execucaoId, {
        status: lancamento ? 'postado' : 'calculado',
        cmv: resultado.cmv,
        diagnostico: resultado.diagnostico,
        lancamentoId: lancamento?.id || null,
      });
      await client.query('COMMIT');
      return { execucaoId, ...resultado, lancamento };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async function executarCompetencia({
    empresaId,
    userId,
    competencia,
    fallbackPeriodico,
  }) {
    validarContexto({ empresaId, userId, competencia });
    const notas = await dbPool.query(
      `SELECT * FROM empresa_faturamento_notas
       WHERE empresa_id = $1 AND competencia = $2
         AND situacao = 'ativa'
         AND (origem IN ('nfe', 'nfce', 'sat')
           OR dados_parseados->>'layoutDetectado' IN ('nfe', 'nfce', 'sat'))
       ORDER BY data_emissao, id`,
      [empresaId, competencia]
    );
    const itens = [];
    const documentosSemItens = [];
    for (const raw of notas.rows) {
      const nota = notaDoBanco(raw);
      const lista = Array.isArray(nota.dados_parseados?.itens) ? nota.dados_parseados.itens : [];
      if (!lista.length) {
        documentosSemItens.push(nota.numero_nfse || String(nota.id));
        itens.push({
          id: `sem-item:${nota.id}`,
          data: dataIso(nota.data_emissao),
          origem: 'nota_mercadoria',
          origemId: nota.id,
          documento: nota.numero_nfse,
          tipoMovimento: nota.sentido === 'tomada' ? 'compra' : 'venda',
        });
        continue;
      }
      for (const item of lista) {
        itens.push({
          ...item,
          data: dataIso(nota.data_emissao),
          origem: 'nota_mercadoria',
          origemId: nota.id,
          documento: nota.numero_nfse,
          emitenteCnpj: nota.prestador_documento,
        });
      }
    }
    const perfil = await dbPool.query(
      `SELECT metodo_estoque, configuracao FROM empresa_perfil_contabil WHERE empresa_id = $1`,
      [empresaId]
    );
    const client = await dbPool.connect();
    let contas;
    try {
      contas = await mapContas(empresaId, client);
    } finally {
      client.release();
    }
    const metodoPerfil = perfil.rows[0]?.metodo_estoque;
    const metodo = metodoPerfil === 'inventario_periodico' ? 'periodico' : 'custo_medio_movel';
    const resultado = await executar({
      empresaId,
      userId,
      competencia,
      itens,
      contextoItens: {
        tributosRecuperaveis: perfil.rows[0]?.configuracao?.tributosRecuperaveis || [],
      },
      fallbackPeriodico,
      metodo,
      contaCmvId: contas.cmv,
      contaEstoqueId: contas.estoqueMercadorias,
    });
    return {
      ...resultado,
      documentosAnalisados: notas.rowCount,
      documentosSemItens,
    };
  }

  return {
    executar,
    executarCompetencia,
    carregarSaldosAnteriores,
    carregarConversoes,
    salvarConversao,
    persistirMovimentos,
    salvarInventarioFinal,
    salvarInventariosPeriodicos,
  };
}

module.exports = {
  criarEstoqueService,
  ...criarEstoqueService(),
};
