'use client';

import {
  FaturamentoBarChart,
  FaturamentoChartXAxis,
  FaturamentoLineChart,
} from '@/components/Fiscal/FaturamentoCharts';

function formatMoeda(v) {
  const n = Number(v);
  if (Number.isNaN(n)) return '—';
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatPct(v) {
  if (v == null || Number.isNaN(Number(v))) return '—';
  const n = Number(v);
  const s = n >= 0 ? '+' : '';
  return `${s}${n.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
}

function KpiCard({ k }) {
  return (
    <div
      className={`fat-kpi${k.destaque ? ' fat-kpi--receita' : ''}${k.tom === 'servico' ? ' fat-kpi--servico' : ''}${k.tom === 'comercio' ? ' fat-kpi--comercio' : ''}${k.tom === 'tomada' ? ' fat-kpi--tomada' : ''}${k.tom === 'cancelada' ? ' fat-kpi--cancelada' : ''}${k.tom === 'fora' ? ' fat-kpi--fora' : ''}${k.tom === 'entrada' ? ' fat-kpi--entrada' : ''}${k.crescimento != null ? ' fat-kpi--cresc' : ''}${k.secundario ? ' fat-kpi--secundario' : ''}`}
    >
      <p className="fat-kpi__label">{k.label}</p>
      <p
        className="fat-kpi__value"
        style={
          k.crescimento != null
            ? { color: k.crescimento >= 0 ? '#86efac' : '#fca5a5' }
            : undefined
        }
      >
        {k.value}
      </p>
    </div>
  );
}

export default function FaturamentoAnalitico({ dados, loading, aposResumo = null }) {
  if (loading) {
    return (
      <div className="fat-analitico">
        <p className="fis-empty">Carregando análise…</p>
        {aposResumo}
      </div>
    );
  }

  if (!dados) {
    return aposResumo ? <div className="fat-analitico">{aposResumo}</div> : null;
  }

  const kpis = dados.kpis || {};
  const pontos = dados.pontos || [];
  const resumoAnual = dados.resumoAnual || [];

  const kpiPrincipal = [
    { label: 'Receita bruta', value: formatMoeda(kpis.receitaBruta), detalhe: dados.filtro?.periodoLabel || 'período' },
    { label: 'Serviços', value: formatMoeda(kpis.receitaServicos || 0), detalhe: 'notas de serviço' },
    { label: 'Comércio', value: formatMoeda(kpis.receitaComercio || 0), detalhe: 'mercadorias' },
    { label: 'Média / mês', value: formatMoeda(kpis.mediaMensal), detalhe: 'no período' },
  ];

  const kpiSecundario = [
    { label: 'Notas ativas', value: String(kpis.notasAtivas ?? 0), secundario: true },
    { label: 'Competências', value: String(kpis.competencias ?? 0), secundario: true },
  ];
  if (kpis.crescimentoUltimoAno != null && kpis.ultimoAno) {
    kpiSecundario.push({
      label: `Cresc. ${kpis.ultimoAno}`,
      value: formatPct(kpis.crescimentoUltimoAno),
      crescimento: kpis.crescimentoUltimoAno,
      secundario: true,
    });
  }

  return (
    <div className="fat-analitico">
      <div className="fis-card fat-analitico__kpis-card">
        <div className="fat-analitico__head">
          <h2 className="fis-sectiontitle">
            Resumo — {dados.filtro?.periodoLabel || 'Período'}
          </h2>
        </div>

        <div className="fat-kpis--faixa">
          {kpiPrincipal.map((k) => (
            <article key={k.label}>
              <span>{k.label}</span>
              <strong>{k.value}</strong>
              <small>{k.detalhe}</small>
            </article>
          ))}
        </div>
      </div>

      {/* Lançamentos / etc. — logo abaixo do Resumo, antes de Indicadores/gráficos (#553). */}
      {aposResumo}

      {kpiSecundario.length > 0 && (
        <div className="fis-card fat-analitico__kpis-sec">
          <h3 className="fat-analitico__chart-title">Indicadores</h3>
          <div className="fat-kpis fat-kpis--secundario">
            {kpiSecundario.map((k) => (
              <KpiCard key={k.label} k={k} />
            ))}
          </div>
        </div>
      )}

      {resumoAnual.length > 0 && (
        <div className="fis-card">
          <h3 className="fat-analitico__chart-title">Crescimento por ano</h3>
          <p className="fat-analitico__chart-sub">Receita vs ano anterior</p>
          <div className="fat-cresc-anual">
            {resumoAnual.map((r) => (
              <div key={r.ano} className="fat-cresc-anual__card">
                <span className="fat-cresc-anual__ano">{r.ano}</span>
                <strong
                  className="fat-cresc-anual__pct"
                  style={{
                    color: r.crescimento > 0 ? '#86efac' : r.crescimento < 0 ? '#fca5a5' : undefined,
                  }}
                >
                  {r.crescimento != null ? formatPct(r.crescimento) : 'Base'}
                </strong>
                <span className="fat-cresc-anual__valor">{formatMoeda(r.servicos)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {pontos.length > 0 && (
        <div className="fat-analitico__charts">
          <div className="fis-card fat-analitico__chart-card fat-analitico__chart-card--full">
            <h3 className="fat-analitico__chart-title">Faturamento mensal</h3>
            <p className="fat-analitico__chart-sub">Receita por competência · passe o mouse para detalhes</p>
            <div className="fat-pro-chart-wrap">
              <FaturamentoBarChart pontos={pontos} />
              <FaturamentoChartXAxis pontos={pontos} />
            </div>
          </div>

          <div className="fis-card fat-analitico__chart-card fat-analitico__chart-card--full">
            <h3 className="fat-analitico__chart-title">Receita acumulada</h3>
            <p className="fat-analitico__chart-sub">Evolução patrimonial no período · passe o mouse para detalhes</p>
            <div className="fat-pro-chart-wrap">
              <FaturamentoLineChart pontos={pontos} />
              <FaturamentoChartXAxis pontos={pontos} />
            </div>
          </div>
        </div>
      )}

      {!pontos.length && (
        <div className="fis-card fis-empty">Sem dados para gráficos neste filtro.</div>
      )}
    </div>
  );
}
