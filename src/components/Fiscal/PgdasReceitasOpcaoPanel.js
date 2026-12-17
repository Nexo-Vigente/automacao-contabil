'use client';

import { useState, useEffect, useCallback } from 'react';
import contabilService from '@/services/contabilService';
import { FiscalToolbar } from '@/components/Fiscal/FiscalToolbar';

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

function formatDataBr(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return d.toLocaleDateString('pt-BR');
}

/**
 * Receitas brutas dos meses anteriores à opção pelo Simples Nacional.
 * Alimenta receitasBrutasAnteriores[] no TRANSDECLARACAO11 (RBT12 / 1ª declaração).
 */
export default function PgdasReceitasOpcaoPanel({ empresaId, onErro = null, onSalvo = null }) {
  const [ctx, setCtx] = useState(null);
  const [linhas, setLinhas] = useState([]);
  const [loading, setLoading] = useState(false);
  const [salvando, setSalvando] = useState(false);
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
      const data = await contabilService.getPgdasReceitasOpcao(empresaId);
      setCtx(data);
      setLinhas(
        (data?.linhas || []).map((l) => ({
          pa: l.pa,
          label: l.label,
          valorInterno: String(l.valorInterno ?? 0),
          valorExterno: String(l.valorExterno ?? 0),
          sugestaoInterno: l.sugestaoInterno,
          sugestaoExterno: l.sugestaoExterno,
        }))
      );
    } catch (e) {
      setCtx(null);
      setLinhas([]);
      emitirErro(e.message || 'Erro ao carregar receitas anteriores.');
    } finally {
      setLoading(false);
    }
  }, [empresaId, emitirErro]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  function atualizarLinha(pa, campo, valor) {
    setLinhas((prev) =>
      prev.map((l) => (l.pa === pa ? { ...l, [campo]: valor } : l))
    );
  }

  async function salvar() {
    if (!empresaId) return;
    setSalvando(true);
    emitirErro('');
    try {
      const payload = linhas.map((l) => ({
        pa: l.pa,
        valorInterno: parseMoedaInput(l.valorInterno),
        valorExterno: parseMoedaInput(l.valorExterno),
      }));
      const data = await contabilService.salvarPgdasReceitasOpcao(empresaId, payload);
      setCtx(data);
      onSalvo?.(data);
    } catch (e) {
      emitirErro(e.message || 'Erro ao salvar.');
    } finally {
      setSalvando(false);
    }
  }

  if (!empresaId) {
    return <p className="fis-empty">Selecione uma empresa.</p>;
  }

  if (loading && !ctx) {
    return <p className="apu-hint">Carregando receitas anteriores…</p>;
  }

  if (ctx && !ctx.aplica) {
    return (
      <>
      <FiscalToolbar className="sn-view-toolbar">
        <span className="sn-view-toolbar__title">Receitas anteriores à opção</span>
      </FiscalToolbar>
      <div className="sn-view-card sn-receitas-opcao">
        <p className="fis-subtitle sn-intro">{ctx.motivo}</p>
        <p className="apu-hint">
          Cadastre a <strong>data de opção pelo Simples</strong> em Configuração → Dados da empresa
          se a empresa entrou no regime recentemente.
        </p>
      </div>
      </>
    );
  }

  const totalInterno = linhas.reduce((s, l) => s + parseMoedaInput(l.valorInterno), 0);
  const totalExterno = linhas.reduce((s, l) => s + parseMoedaInput(l.valorExterno), 0);

  return (
    <>
    <FiscalToolbar className="sn-view-toolbar">
      <span className="sn-view-toolbar__title">Receitas anteriores à opção</span>
    </FiscalToolbar>
    <div className="sn-view-card sn-receitas-opcao">
      <p className="fis-subtitle sn-intro">
        Receitas auferidas no <strong>regime de competência</strong> nos meses anteriores à opção
        pelo Simples (ano-calendário <strong>{ctx?.anoCalendario}</strong>).
        Esses valores entram no cálculo do RBT12 na declaração PGDAS-D.
      </p>

      <div className="sn-receitas-opcao__meta">
        <span>Opção SN: <strong>{formatDataBr(ctx?.dataOpcaoSimples)}</strong></span>
        {ctx?.dataInicioAtividade && (
          <span>Início atividade: <strong>{formatDataBr(ctx.dataInicioAtividade)}</strong></span>
        )}
        {ctx?.salvoEm && (
          <span className="sn-receitas-opcao__salvo">
            Salvo em {formatDataBr(ctx.salvoEm)}
          </span>
        )}
      </div>

      <p className="apu-hint apu-hint--warn">
        Informe R$ 0,00 nos meses sem receita. Mercado externo = exportação de mercadorias/serviços.
      </p>

      <div className="sn-receitas-opcao__table-wrap">
        <table className="sn-receitas-opcao__table">
          <thead>
            <tr>
              <th>Mês</th>
              <th>Mercado interno</th>
              <th>Mercado externo</th>
            </tr>
          </thead>
          <tbody>
            {linhas.map((l) => (
              <tr key={l.pa}>
                <td><strong>{l.label}</strong></td>
                <td>
                  <CampoMoeda
                    id={`rec-int-${l.pa}`}
                    value={l.valorInterno}
                    onChange={(v) => atualizarLinha(l.pa, 'valorInterno', v)}
                  />
                </td>
                <td>
                  <CampoMoeda
                    id={`rec-ext-${l.pa}`}
                    value={l.valorExterno}
                    onChange={(v) => atualizarLinha(l.pa, 'valorExterno', v)}
                  />
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td><strong>Total</strong></td>
              <td><strong>{formatMoeda(totalInterno)}</strong></td>
              <td><strong>{formatMoeda(totalExterno)}</strong></td>
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="fis-actions sn-ecac-actions sn-receitas-opcao__acoes">
        <button
          type="button"
          className="fis-btn fis-btn--primary"
          disabled={salvando || !linhas.length}
          onClick={salvar}
        >
          {salvando ? 'Salvando…' : 'Salvar receitas'}
        </button>
      </div>

      {erro && (
        <div className="fis-alert fis-alert--error">
          <p>{erro}</p>
        </div>
      )}
    </div>
    </>
  );
}
