'use client';

import { useState } from 'react';
import contabilService from '@/services/contabilService';
import { notificarToast } from '@/components/Toast/Toast';
import '@/app/apuracao/apuracao.css';

/**
 * Cadastro de parcelamentos dentro da Auditoria (#1562) — antes ficava na Configuração.
 * Grava pelo mesmo caminho de sempre: PUT /api/empresas/:id só com `parcelamentos`
 * (não regrava QSA/sócios). Depois de salvar, a Auditoria recarrega e cada parcelamento
 * ativo vira um item que exige a guia do mês.
 */

export const PARCELAMENTO_VAZIO = {
  ativo: true,
  tipo: 'das_sn',
  descricao: '',
  valor_parcela: '',
  data_inicio: '',
  data_fim: '',
};

export const TIPOS_PARCELAMENTO = [
  { v: 'das_sn', l: 'Parcelamento DAS (Simples Nacional)' },
  { v: 'das_mei', l: 'Parcelamento DAS (MEI)' },
  { v: 'refis', l: 'REFIS' },
  { v: 'pert', l: 'PERT / PERTSN' },
  { v: 'parc_lp', l: 'Parcelamento LP (PIS/COFINS/IRPJ)' },
  { v: 'outro', l: 'Outro parcelamento' },
];

const TIPO_PADRAO = { sn: 'das_sn', mei: 'das_mei', lp: 'parc_lp' };

function dataInput(v) {
  if (!v) return '';
  const s = String(v);
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  return s.slice(0, 10);
}

export default function ParcelamentosAuditoria({ empresaId, regime = 'sn', temCadastro = false, onSalvo }) {
  const [aberto, setAberto] = useState(false);
  const [lista, setLista] = useState([]);
  const [carregando, setCarregando] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const novo = () => ({ ...PARCELAMENTO_VAZIO, tipo: TIPO_PADRAO[regime] || 'das_sn' });

  async function abrir() {
    setCarregando(true);
    try {
      const empresa = await contabilService.getEmpresaDetalhes(empresaId, { force: true });
      const atuais = (Array.isArray(empresa?.parcelamentos) ? empresa.parcelamentos : [])
        .map((p) => ({ ...PARCELAMENTO_VAZIO, ...p, data_inicio: dataInput(p.data_inicio), data_fim: dataInput(p.data_fim) }));
      setLista(atuais.length ? atuais : [novo()]);
      setAberto(true);
    } catch (e) {
      notificarToast(e.message || 'Não foi possível carregar os parcelamentos.', 'erro');
    } finally {
      setCarregando(false);
    }
  }

  const patch = (i, campo, valor) => setLista((l) => l.map((p, k) => (k === i ? { ...p, [campo]: valor } : p)));

  async function salvar() {
    const semInicio = lista.find((p) => p.ativo && !p.data_inicio);
    if (semInicio) {
      notificarToast('Informe o início de cada parcelamento ativo (é ele que define em que meses a guia é exigida).', 'erro');
      return;
    }
    setSalvando(true);
    try {
      await contabilService.updateEmpresa(empresaId, { parcelamentos: lista });
      notificarToast(lista.length ? 'Parcelamento salvo. A auditoria do mês foi atualizada.' : 'Parcelamentos removidos.');
      setAberto(false);
      await onSalvo?.();
    } catch (e) {
      notificarToast(e.message || 'Erro ao salvar o parcelamento.', 'erro');
    } finally {
      setSalvando(false);
    }
  }

  if (!aberto) {
    return (
      <p className="apu-auditoria-portal-iss">
        <button type="button" className="fis-link-btn" onClick={abrir} disabled={carregando}>
          {carregando ? 'Carregando…' : temCadastro ? 'Editar parcelamentos' : 'Cadastrar parcelamento'}
        </button>
      </p>
    );
  }

  return (
    <div className="parc-aud">
      {lista.map((p, i) => (
        <div key={p.id || `novo-${i}`} className="parc-aud__item">
          <label className="parc-aud__check">
            <input type="checkbox" checked={!!p.ativo} onChange={(e) => patch(i, 'ativo', e.target.checked)} />
            Ativo
          </label>
          <label className="parc-aud__campo">
            <span>Tipo</span>
            <select className="ui-input" value={p.tipo || 'das_sn'} onChange={(e) => patch(i, 'tipo', e.target.value)}>
              {TIPOS_PARCELAMENTO.map((t) => <option key={t.v} value={t.v}>{t.l}</option>)}
            </select>
          </label>
          <label className="parc-aud__campo">
            <span>Descrição (opcional)</span>
            <input className="ui-input" value={p.descricao ?? ''} placeholder="Ex.: PERT 2024" onChange={(e) => patch(i, 'descricao', e.target.value)} />
          </label>
          <label className="parc-aud__campo">
            <span>Valor da parcela (R$)</span>
            <input className="ui-input" inputMode="decimal" value={p.valor_parcela ?? ''} placeholder="Opcional" onChange={(e) => patch(i, 'valor_parcela', e.target.value)} />
          </label>
          <label className="parc-aud__campo">
            <span>Início</span>
            <input className="ui-input" type="date" value={p.data_inicio || ''} onChange={(e) => patch(i, 'data_inicio', e.target.value)} />
          </label>
          <label className="parc-aud__campo">
            <span>Fim (opcional)</span>
            <input className="ui-input" type="date" value={p.data_fim || ''} onChange={(e) => patch(i, 'data_fim', e.target.value)} />
          </label>
          <button type="button" className="fis-btn fis-btn--ghost parc-aud__remover" onClick={() => setLista((l) => l.filter((_, k) => k !== i))}>
            Remover
          </button>
        </div>
      ))}
      <div className="parc-aud__acoes">
        <button type="button" className="fis-btn fis-btn--ghost" onClick={() => setLista((l) => [...l, novo()])} disabled={salvando}>
          + Outro parcelamento
        </button>
        <span className="parc-aud__espaco" />
        <button type="button" className="fis-btn fis-btn--ghost" onClick={() => setAberto(false)} disabled={salvando}>
          Cancelar
        </button>
        <button type="button" className="fis-btn fis-btn--primary" onClick={salvar} disabled={salvando}>
          {salvando ? 'Salvando…' : 'Salvar parcelamento'}
        </button>
      </div>
    </div>
  );
}
