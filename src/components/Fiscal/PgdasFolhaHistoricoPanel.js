'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import contabilService from '@/services/contabilService';
import { MESES_NOMES } from '@/components/Fiscal/CarteiraRail';
import {
  FiscalToolbar,
  FiscalToolbarActions,
  FiscalToolbarExtra,
  FiscalToolbarField,
  FiscalToolbarSelect,
} from '@/components/Fiscal/FiscalToolbar';
import { buildAnosCalendario } from '@/utils/fiscalAnos';

const ANOS = buildAnosCalendario();

function formatMoeda(v) {
  if (v == null || v === '') return '—';
  const n = Number(v);
  if (Number.isNaN(n)) return String(v);
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function parseMoedaInput(v) {
  if (v === '' || v == null) return 0;
  const s = String(v).trim();
  if (s.includes(',')) {
    const n = Number(s.replace(/\./g, '').replace(',', '.'));
    return Number.isNaN(n) ? 0 : n;
  }
  const n = Number(s);
  return Number.isNaN(n) ? 0 : n;
}

function formatMoedaCampo(v) {
  const n = parseMoedaInput(v);
  return n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function handleMoedaDigitos(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '0';
  return String(Number(digits) / 100);
}

function formatDataBr(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return d.toLocaleDateString('pt-BR');
}

/** PA da declaração em que a folha de um mês passa a contar (mês seguinte). */
function paQueUsa(pa) {
  const ano = Math.floor(pa / 100);
  const mes = pa % 100;
  return mes === 12 ? (ano + 1) * 100 + 1 : ano * 100 + (mes + 1);
}

function paLabel(pa) {
  const s = String(pa);
  return `${s.slice(4, 6)}/${s.slice(0, 4)}`;
}

function CampoMoeda({ value, onChange, id, disabled = false }) {
  return (
    <div className="sn-ecac-moeda">
      <span className="sn-ecac-moeda__prefix" aria-hidden>
        R$
      </span>
      <input
        id={id}
        className="sn-ecac-input sn-ecac-input--moeda"
        type="text"
        inputMode="decimal"
        disabled={disabled}
        value={formatMoedaCampo(value)}
        onChange={(e) => onChange(handleMoedaDigitos(e.target.value))}
      />
    </div>
  );
}

/**
 * Cadastro contínuo da folha de salários / pró-labore por competência.
 *
 * Existe para lançar a folha no mês em que ela acontece, sem depender de haver
 * declaração com faturamento naquele mês. Grava na mesma tabela que a grade do
 * FS12 no PGDAS-D lê (empresa_pgdas_folha_anterior), então a declaração futura
 * já vem preenchida. A folha de um mês só entra no Fator R a partir do PA
 * seguinte (LC 123/2006, art. 18, §24 — FS12 = 12 meses anteriores ao PA).
 */
export default function PgdasFolhaHistoricoPanel({ empresaId, onErro = null, onSalvo = null }) {
  const [ano, setAno] = useState(() => new Date().getFullYear());
  const [ctx, setCtx] = useState(null);
  const [linhas, setLinhas] = useState([]);
  const [sujos, setSujos] = useState(() => new Set());
  const [loading, setLoading] = useState(false);
  // null | 'todos' | pa (número) — qual salvamento está em curso.
  const [salvando, setSalvando] = useState(null);
  const [erro, setErro] = useState('');

  const emitirErro = useCallback((msg) => {
    setErro(msg || '');
    if (msg) onErro?.(msg);
  }, [onErro]);

  const carregar = useCallback(async () => {
    if (!empresaId) {
      setCtx(null);
      setLinhas([]);
      return;
    }
    setLoading(true);
    emitirErro('');
    try {
      const data = await contabilService.getPgdasFolhaHistorico(empresaId, ano);
      setCtx(data);
      setLinhas(
        (data?.linhas || []).map((l) => ({
          ...l,
          valor: String(l.valor ?? 0),
        }))
      );
      setSujos(new Set());
    } catch (e) {
      setCtx(null);
      setLinhas([]);
      emitirErro(e.message || 'Erro ao carregar histórico de folha.');
    } finally {
      setLoading(false);
    }
  }, [empresaId, ano, emitirErro]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  function editar(pa, valor) {
    setLinhas((prev) => prev.map((l) => (l.pa === pa ? { ...l, valor } : l)));
    setSujos((prev) => new Set(prev).add(pa));
  }

  /** Mês que ainda precisa ser gravado: não salvo ou editado depois de salvo. */
  const precisaSalvar = useCallback(
    (l) => !l.futuro && !l.anteriorInicio && (!l.salvo || sujos.has(l.pa)),
    [sujos]
  );

  /**
   * Grava os meses como estão na tela. O valor exibido já é o do pró-labore/folha
   * (zero quando zerado); o operador só edita se quiser e salva — tudo ou um mês.
   */
  async function salvarMeses(pas, chave) {
    if (!empresaId || !pas.length) return;
    setSalvando(chave);
    emitirErro('');
    try {
      const alvo = new Set(pas);
      const payload = linhas
        .filter((l) => alvo.has(l.pa))
        .map((l) => ({ pa: l.pa, valor: parseMoedaInput(l.valor) }));
      const data = await contabilService.salvarPgdasFolhaHistorico(empresaId, payload, ano);
      // Preserva edições ainda não salvas dos outros meses.
      const editados = new Map(linhas.filter((l) => sujos.has(l.pa) && !alvo.has(l.pa)).map((l) => [l.pa, l.valor]));
      setCtx(data);
      setLinhas((data?.linhas || []).map((l) => ({
        ...l,
        valor: editados.has(l.pa) ? editados.get(l.pa) : String(l.valor ?? 0),
      })));
      setSujos((prev) => new Set([...prev].filter((pa) => !alvo.has(pa))));
      onSalvo?.(data);
    } catch (e) {
      emitirErro(e.message || 'Erro ao salvar folha.');
    } finally {
      setSalvando(null);
    }
  }

  const totalAno = useMemo(
    () => linhas.reduce((s, l) => s + parseMoedaInput(l.valor), 0),
    [linhas]
  );
  const aSalvar = useMemo(() => linhas.filter(precisaSalvar).map((l) => l.pa), [linhas, precisaSalvar]);

  if (!empresaId) {
    return <p className="fis-empty">Selecione uma empresa.</p>;
  }

  if (loading && !ctx) {
    return <p className="apu-hint">Carregando histórico de folha…</p>;
  }

  return (
    <div className="sn-folha-hist">
      <FiscalToolbar className="sn-view-toolbar sn-folha-hist__toolbar">
        <span className="sn-view-toolbar__title">Folha / Pró-labore</span>
        <FiscalToolbarField label="Ano" htmlFor="sn-folha-ano" variant="ano">
          <FiscalToolbarSelect
            id="sn-folha-ano"
            value={String(ano)}
            disabled={loading}
            onChange={(e) => setAno(Number(e.target.value))}
          >
            {ANOS.map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </FiscalToolbarSelect>
        </FiscalToolbarField>
        {ctx?.salvoEm && (
          <FiscalToolbarExtra>
            Salvo em {formatDataBr(ctx.salvoEm)}
          </FiscalToolbarExtra>
        )}
        <FiscalToolbarActions>
          <button
            type="button"
            className="fis-btn fis-btn--primary"
            disabled={salvando != null || !aSalvar.length}
            aria-busy={salvando === 'todos'}
            onClick={() => salvarMeses(aSalvar, 'todos')}
          >
            {`Salvar folha${aSalvar.length ? ` (${aSalvar.length})` : ''}`}
          </button>
        </FiscalToolbarActions>
      </FiscalToolbar>

      <div className="sn-view-card">
        <div className="sn-receitas-opcao__table-wrap">
          <table className="sn-receitas-opcao__table sn-folha-hist__table">
            <thead>
              <tr>
                <th>Competência</th>
                <th>Folha / pró-labore</th>
                <th>Conta a partir de</th>
                <th>Status</th>
                <th aria-label="Ação" />
              </tr>
            </thead>
            <tbody>
              {linhas.map((l) => (
                <tr key={l.pa} className={l.pendente ? 'sn-folha-hist__row--pend' : undefined}>
                  <td><strong>{MESES_NOMES[l.mes - 1]}/{ctx?.ano}</strong></td>
                  <td>
                    <CampoMoeda
                      id={`folha-${l.pa}`}
                      value={l.valor}
                      disabled={l.futuro}
                      onChange={(v) => editar(l.pa, v)}
                    />
                  </td>
                  <td className="sn-receitas-opcao__sug">PA {paLabel(paQueUsa(l.pa))}</td>
                  <td className="sn-folha-hist__status">
                    {l.futuro && <span className="sn-folha-hist__tag">futuro</span>}
                    {!l.futuro && l.anteriorInicio && (
                      <span className="sn-folha-hist__tag">antes da abertura</span>
                    )}
                    {!l.futuro && !l.anteriorInicio && l.salvo && (
                      <span className="sn-folha-hist__tag sn-folha-hist__tag--ok">
                        {l.origem === 'esocial' ? 'do eSocial' : 'informado'}
                      </span>
                    )}
                    {l.pendente && (
                      <span className="sn-folha-hist__tag sn-folha-hist__tag--pend">pendente</span>
                    )}
                    {l.corrente && !l.salvo && (
                      <span className="sn-folha-hist__tag">mês corrente</span>
                    )}
                  </td>
                  <td className="sn-folha-hist__acao">
                    {precisaSalvar(l) && (
                      <button
                        type="button"
                        className="fis-btn fis-btn--ghost sn-folha-hist__salvar"
                        disabled={salvando != null}
                        aria-busy={salvando === l.pa}
                        title={`Salvar a folha de ${MESES_NOMES[l.mes - 1]}/${ctx?.ano}`}
                        onClick={() => salvarMeses([l.pa], l.pa)}
                      >
                        Salvar
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td><strong>Total {ctx?.ano}</strong></td>
                <td><strong>{formatMoeda(totalAno)}</strong></td>
                <td colSpan={3} />
              </tr>
            </tfoot>
          </table>
        </div>

        {erro && (
          <div className="fis-alert fis-alert--error">
            <p>{erro}</p>
          </div>
        )}
      </div>
    </div>
  );
}
