/**
 * Tabelas de faixa do Simples (por anexo/cenário com receita).
 * Fecha o capítulo “como está hoje”.
 */
'use strict';

const reformaSim = require('../reforma-simulacao.service');
const reformaReceita = require('../reforma-receita.service');

function brToNum(s) {
  return Number(String(s == null ? '' : s).replace(/\./g, '').replace(',', '.').replace('%', '')) || 0;
}

function fFaixaAte(v) {
  const n = brToNum(v);
  if (n >= 1e6) {
    return `R$ ${(n / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`;
  }
  if (n >= 1e3) return `R$ ${Math.round(n / 1e3)} mil`;
  return `R$ ${n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * @param {object} resumo — carregarResumoHoje
 */
function montarTabelasSimples(resumo) {
  if (!resumo) return { tabelas: [] };

  const rbt12 = reformaReceita.round2(Number(resumo.faturamento12m) || 0);
  const tabRoot = reformaSim.getSimplesTabela();
  const detalhe = Array.isArray(resumo.detalheAnexos) ? resumo.detalheAnexos : [];

  let anexosParaTabela = [];
  if (detalhe.length) {
    const seen = new Set();
    for (const d of detalhe) {
      const an = reformaSim.normalizarAnexo(d.anexo);
      if (!an || seen.has(an)) continue;
      // Só anexa com receita/DAS (empresa real)
      if ((Number(d.receita) || 0) <= 0 && (Number(d.das) || 0) <= 0) continue;
      seen.add(an);
      anexosParaTabela.push({
        anexo: an,
        cenario: !!d.cenario,
        das: d.das,
        aliq: d.aliquotaEfetiva,
        receita: d.receita,
      });
    }
  }

  if (!anexosParaTabela.length && resumo.anexo) {
    const an = reformaSim.normalizarAnexo(resumo.anexo);
    if (an) {
      anexosParaTabela.push({
        anexo: an,
        cenario: false,
        das: resumo.dasMes,
        aliq: resumo.aliquotaEfetiva,
        receita: resumo.faturamentoMes,
      });
    }
  }

  // Fallback: anexos do cadastro (mesmo sem detalhe)
  if (!anexosParaTabela.length && Array.isArray(resumo.anexos)) {
    for (const a of resumo.anexos) {
      const an = reformaSim.normalizarAnexo(a);
      if (an) anexosParaTabela.push({ anexo: an, cenario: false });
    }
  }

  const tabelas = [];
  for (const item of anexosParaTabela) {
    const anexoObj = (tabRoot.anexos || []).find((a) => a.anexo === item.anexo);
    if (!anexoObj) continue;
    const { faixa: fx, aliquotaEfetiva } = reformaSim.aliquotaEfetivaSimples(rbt12, item.anexo);
    const faixas = (anexoObj.faixas || []).map((f) => ({
      faixa: f.faixa,
      ate: fFaixaAte(f.receita_bruta_12_meses_ate),
      aliq: f.aliquota_nominal,
      deduzir: f.valor_deduzir,
      atual: f.faixa === fx,
    }));
    tabelas.push({
      anexo: item.anexo,
      nome: anexoObj.nome || null,
      cenario: !!item.cenario,
      faixas,
      faixaAtual: fx,
      dasCenario: item.das != null ? reformaReceita.round2(Number(item.das) || 0) : null,
      aliqCenario: item.aliq != null
        ? reformaReceita.round2(Number(item.aliq) || 0)
        : aliquotaEfetiva,
      receitaCenario: item.receita != null
        ? reformaReceita.round2(Number(item.receita) || 0)
        : null,
      rbt12,
    });
  }

  return {
    tabelas,
    multiCenario: !!resumo.multiCenario,
    rbt12,
  };
}

module.exports = { montarTabelasSimples };
