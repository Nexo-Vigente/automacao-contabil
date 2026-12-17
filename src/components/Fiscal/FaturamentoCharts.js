'use client';

import { useCallback, useId, useMemo, useState } from 'react';

const CHART_H = 220;
const PAD = { top: 12, right: 12, bottom: 8, left: 4 };

function formatMoeda(v) {
  const n = Number(v);
  if (Number.isNaN(n)) return '—';
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatAxis(v) {
  const n = Number(v) || 0;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}k`;
  return String(Math.round(n));
}

function niceMax(value) {
  if (value <= 0) return 1;
  const exp = Math.floor(Math.log10(value));
  const base = 10 ** exp;
  const n = value / base;
  if (n <= 1) return base;
  if (n <= 2) return 2 * base;
  if (n <= 5) return 5 * base;
  return 10 * base;
}

function xLabelStep(total) {
  if (total <= 8) return 1;
  if (total <= 16) return 2;
  if (total <= 28) return 3;
  return Math.ceil(total / 10);
}

function useChartScale(pontos, valueKey) {
  return useMemo(() => {
    const values = pontos.map((p) => Number(p[valueKey]) || 0);
    const maxVal = niceMax(Math.max(...values, 1));
    const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(maxVal * t));
    return { maxVal, ticks };
  }, [pontos, valueKey]);
}

function plotGeometry(n) {
  const plotW = 1000 - PAD.left - PAD.right;
  const plotH = CHART_H - PAD.top - PAD.bottom;
  const slot = n > 0 ? plotW / n : plotW;
  return { plotW, plotH, slot };
}

function yPos(value, maxVal, plotH) {
  const ratio = maxVal > 0 ? Math.min(1, value / maxVal) : 0;
  return PAD.top + plotH - ratio * plotH;
}

function ChartTooltip({ tip }) {
  if (!tip) return null;
  return (
    <div
      className="fat-pro-chart__tip"
      style={{ left: `${tip.xPct}%`, top: tip.yPx }}
    >
      <strong>{tip.label}</strong>
      <span>{tip.value}</span>
    </div>
  );
}

function ChartShell({ pontos, valueKey, areaGradId, children, tip, onLeave }) {
  const { maxVal, ticks } = useChartScale(pontos, valueKey);
  const plotH = CHART_H - PAD.top - PAD.bottom;

  return (
    <div className="fat-pro-chart" onMouseLeave={onLeave}>
      <div className="fat-pro-chart__y">
        {[...ticks].reverse().map((t) => (
          <span key={t} className="fat-pro-chart__y-label">
            {formatAxis(t)}
          </span>
        ))}
      </div>
      <div className="fat-pro-chart__body">
        <svg
          viewBox={`0 0 1000 ${CHART_H}`}
          preserveAspectRatio="none"
          className="fat-pro-chart__svg"
          role="img"
          aria-hidden
        >
          <defs>
            <linearGradient id={areaGradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="rgba(191, 161, 74, 0.24)" />
              <stop offset="100%" stopColor="rgba(191, 161, 74, 0)" />
            </linearGradient>
          </defs>
          {ticks.slice(1).map((t) => {
            const y = yPos(t, maxVal, plotH);
            return (
              <line
                key={t}
                x1={PAD.left}
                y1={y}
                x2={1000 - PAD.right}
                y2={y}
                className="fat-pro-chart__grid"
              />
            );
          })}
          <line
            x1={PAD.left}
            y1={PAD.top + plotH}
            x2={1000 - PAD.right}
            y2={PAD.top + plotH}
            className="fat-pro-chart__axis"
          />
          {children({ maxVal, plotH })}
        </svg>
        <ChartTooltip tip={tip} />
      </div>
    </div>
  );
}

export function FaturamentoBarChart({ pontos }) {
  const [tip, setTip] = useState(null);
  const gradId = useId().replace(/:/g, '');
  const n = pontos.length;
  const { slot } = plotGeometry(n);

  const onBarEnter = useCallback((p, i) => {
    const cx = PAD.left + i * slot + slot / 2;
    setTip({
      label: p.label,
      value: formatMoeda(p.servicos),
      xPct: (cx / 1000) * 100,
      yPx: 6,
    });
  }, [slot]);

  return (
    <ChartShell
      pontos={pontos}
      valueKey="servicos"
      areaGradId={gradId}
      tip={tip}
      onLeave={() => setTip(null)}
    >
      {({ maxVal: scaleMax, plotH: h }) => (
        <>
          {pontos.map((p, i) => {
            const barW = Math.min(26, slot * 0.52);
            const bx = PAD.left + i * slot + (slot - barW) / 2;
            const barH = p.servicos > 0 ? Math.max(3, (p.servicos / scaleMax) * h) : 0;
            const by = PAD.top + h - barH;
            const hitX = PAD.left + i * slot;
            return (
              <g key={p.competencia}>
                <rect
                  x={hitX}
                  y={PAD.top}
                  width={slot}
                  height={h}
                  fill="transparent"
                  onMouseEnter={() => onBarEnter(p, i)}
                />
                {barH > 0 && (
                  <rect
                    x={bx}
                    y={by}
                    width={barW}
                    height={barH}
                    rx={3}
                    className="fat-pro-chart__bar"
                    onMouseEnter={() => onBarEnter(p, i)}
                  />
                )}
              </g>
            );
          })}
        </>
      )}
    </ChartShell>
  );
}

export function FaturamentoLineChart({ pontos }) {
  const [tip, setTip] = useState(null);
  const gradId = useId().replace(/:/g, '');
  const { maxVal } = useChartScale(pontos, 'acumulado');
  const n = pontos.length;
  const { plotW, plotH, slot } = plotGeometry(n);

  const coords = useMemo(
    () =>
      pontos.map((p, i) => {
        const cx = n === 1 ? PAD.left + plotW / 2 : PAD.left + i * slot + slot / 2;
        const cy = yPos(p.acumulado, maxVal, plotH);
        return { cx, cy, p };
      }),
    [pontos, n, plotW, plotH, slot, maxVal],
  );

  const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.cx} ${c.cy}`).join(' ');
  const areaPath =
    coords.length > 0
      ? `${linePath} L ${coords[coords.length - 1].cx} ${PAD.top + plotH} L ${coords[0].cx} ${PAD.top + plotH} Z`
      : '';

  return (
    <ChartShell
      pontos={pontos}
      valueKey="acumulado"
      areaGradId={gradId}
      tip={tip}
      onLeave={() => setTip(null)}
    >
      {() => (
        <>
          {areaPath && <path d={areaPath} className="fat-pro-chart__area" fill={`url(#${gradId})`} />}
          {linePath && <path d={linePath} className="fat-pro-chart__line" fill="none" />}
          {coords.map((c) => (
            <g key={c.p.competencia}>
              <circle
                cx={c.cx}
                cy={c.cy}
                r={12}
                fill="transparent"
                onMouseEnter={() =>
                  setTip({
                    label: c.p.label,
                    value: formatMoeda(c.p.acumulado),
                    xPct: (c.cx / 1000) * 100,
                    yPx: 6,
                  })
                }
              />
              <circle
                cx={c.cx}
                cy={c.cy}
                r={n > 24 ? 2.5 : 3.5}
                className="fat-pro-chart__dot"
                pointerEvents="none"
              />
            </g>
          ))}
        </>
      )}
    </ChartShell>
  );
}

export function FaturamentoChartXAxis({ pontos }) {
  const step = xLabelStep(pontos.length);
  const n = pontos.length;
  const { slot } = plotGeometry(n);

  return (
    <div className="fat-pro-chart__x">
      {pontos.map((p, i) => {
        const show = i === 0 || i === n - 1 || i % step === 0;
        const leftPct = ((PAD.left + i * slot + slot / 2) / 1000) * 100;
        return (
          <span
            key={p.competencia}
            className={`fat-pro-chart__x-label${show ? '' : ' fat-pro-chart__x-label--hide'}`}
            style={{ left: `${leftPct}%` }}
            title={p.label}
          >
            {show ? p.label.replace(/\/(\d{4})$/, (_, y) => `/${y.slice(-2)}`) : ''}
          </span>
        );
      })}
    </div>
  );
}
