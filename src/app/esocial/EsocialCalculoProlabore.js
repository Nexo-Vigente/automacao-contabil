'use client';

import { useState, useEffect, useCallback } from 'react';
import contabilService from '@/services/contabilService';
import HubLoadingCentro from '@/components/EmpresaHub/HubLoadingCentro';
import {
  formatMoney,
  formatDataBr,
  formatMoneyFromCents,
  moneyToCents,
} from '@/lib/esocialConstants';

/** Faixa da tabela IRRF (R$ de–até) em texto. */
function fmtFaixaIrrf(f) {
  if (f.de === 0) return `até ${formatMoney(f.ate)}`;
  if (f.ate == null) return `acima de ${formatMoney(f.de)}`;
  return `${formatMoney(f.de)} – ${formatMoney(f.ate)}`;
}

function fmtPctIrrf(aliq) {
  if (!aliq) return 'Isenta';
  return `${(aliq * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
}

/**
 * Passo 1 — cálculo do mês.
 * Linha de input + card de tributos (resumo + IRRF).
 */
export default function EsocialCalculoProlabore({
  socio,
  competencia,
  onCalculado,
}) {
  const [valorCents, setValorCents] = useState('');
  const [pro, setPro] = useState(null);
  const [loading, setLoading] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');

  const carregar = useCallback(async () => {
    if (!socio?.id) return;
    setLoading(true);
    try {
      const ctx = await contabilService.getEsocialProlabore(socio.id, competencia);
      setPro(ctx?.prolabore || null);
      const bruto = ctx?.prolabore?.valor ?? socio.proLaboreMensal;
      setValorCents(bruto != null && bruto !== '' ? moneyToCents(bruto) : '');
    } catch (e) {
      setErro(e.message || 'Erro ao carregar.');
    } finally {
      setLoading(false);
    }
  }, [socio?.id, socio?.proLaboreMensal, competencia]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  function aoDigitarValor(e) {
    setValorCents(String(e.target.value).replace(/\D/g, '').slice(0, 12));
  }

  async function calcular() {
    setSalvando(true);
    setErro('');
    try {
      const valor = Number(valorCents || '0') / 100;
      const res = await contabilService.executarEsocialPipeline(socio.id, {
        passoId: 'calcular_prolabore',
        competencia,
        ambiente: 'restrita',
        valor,
      });
      setPro(res.pipeline?.prolabore || null);
      onCalculado?.(res);
      await carregar();
    } catch (e) {
      setErro(e.message || 'Erro ao calcular.');
    } finally {
      setSalvando(false);
    }
  }

  const calculado = pro?.inssSocio != null || pro?.status === 'calculado';
  const valorDisplay = valorCents === '' ? '' : formatMoneyFromCents(valorCents);

  return (
    <div className="eso-calc">
      {loading ? (
        <section className="eso-calc-panel">
          <HubLoadingCentro text="Carregando cálculo…" compact />
        </section>
      ) : (
        <>
          <section className="eso-calc-panel">
            <div className="eso-calc-panel__row eso-calc-panel__row--head">
              <h3 className="eso-sec-head__title">1 · Cálculo do pró-labore</h3>
              <input
                className="ui-input eso-calc-panel__valor"
                value={valorDisplay}
                onChange={aoDigitarValor}
                inputMode="numeric"
                aria-label="Valor bruto do mês (R$)"
                placeholder="R$ 0,00"
              />
              <button
                type="button"
                className="fis-btn fis-btn--primary"
                disabled={salvando}
                onClick={calcular}
              >
                {salvando ? 'Calculando…' : 'Calcular'}
              </button>
              {calculado && <span className="ui-badge ui-badge--ok">Calculado</span>}
            </div>
          </section>

          {calculado && (
            <section className="eso-calc-tributos" aria-label="Tributos do pró-labore">
              <div className="eso-calc-panel__grid">
                <div>
                  <span>Bruto</span>
                  <strong>{formatMoney(pro.valor)}</strong>
                </div>
                <div>
                  <span>INSS sócio</span>
                  <strong>{formatMoney(pro.inssSocio)}</strong>
                </div>
                <div>
                  <span>INSS patronal</span>
                  <strong>
                    {pro.patronal && pro.patronal.incide === false
                      ? 'Incluído no DAS'
                      : formatMoney(pro.inssPatronal)}
                  </strong>
                </div>
                <div>
                  <span>IRRF</span>
                  <strong>{formatMoney(pro.irrf)}</strong>
                </div>
                <div>
                  <span>Pagamento S-1210</span>
                  <strong>{formatDataBr(pro.dataPagamento)}</strong>
                </div>
                <div className="eso-calc-panel__destaque">
                  <span>Líquido</span>
                  <strong>{formatMoney(pro.liquido)}</strong>
                </div>
              </div>

              {Array.isArray(pro.irrfTabela) && (
                <div className="eso-irrf">
                  <div className="eso-irrf__head">
                    Tabela IRRF · base {formatMoney(pro.baseIrrf)}
                  </div>
                  <table className="eso-irrf__tab">
                    <thead>
                      <tr>
                        <th>Base de cálculo</th>
                        <th>Alíquota</th>
                        <th>Dedução</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pro.irrfTabela.map((f, i) => (
                        <tr
                          key={i}
                          className={i === pro.faixaIrrf ? 'eso-irrf__row--ativa' : undefined}
                        >
                          <td>{fmtFaixaIrrf(f)}</td>
                          <td>{fmtPctIrrf(f.aliq)}</td>
                          <td>{f.ded ? formatMoney(f.ded) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </>
      )}

      {erro && <p className="eso-erro">{erro}</p>}
    </div>
  );
}
