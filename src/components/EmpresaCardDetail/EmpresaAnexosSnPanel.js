'use client';

import { useEffect, useState } from 'react';
import contabilService from '@/services/contabilService';
import { useAppAlert } from '@/hooks/useAppAlert';
import { notificarToast } from '@/components/Toast/Toast';
import EmpresaConfigCard from './EmpresaConfigCard';

const ANEXOS_OPCOES = [
  { v: 'I', l: 'Anexo I - Comercio' },
  { v: 'II', l: 'Anexo II - Industria' },
  { v: 'III', l: 'Anexo III - Servicos' },
  { v: 'IV', l: 'Anexo IV - Servicos (FPAS 507)' },
  { v: 'V', l: 'Anexo V - Servicos (Fator R)' },
];

const ORDEM = ['I', 'II', 'III', 'IV', 'V'];

function ordenarAnexos(arr) {
  return [...new Set((arr || []).map((a) => String(a).toUpperCase()))]
    .filter((a) => ORDEM.includes(a))
    .sort((a, b) => ORDEM.indexOf(a) - ORDEM.indexOf(b));
}

function dig7(v) {
  const d = String(v ?? '').replace(/\D/g, '');
  return d.length >= 7 ? d.slice(0, 7) : '';
}

function fmtCnae(c) {
  return c.length === 7 ? `${c.slice(0, 4)}-${c.slice(4, 5)}/${c.slice(5)}` : c;
}

/** Atividades da empresa (principal + secundárias) com a descrição do cadastro. */
function atividadesDaEmpresa(empresa) {
  const lista = [];
  const principal = dig7(empresa?.cnae_fiscal);
  if (principal) lista.push({ codigo: principal, descricao: empresa?.cnae_fiscal_descricao || '', principal: true });
  for (const c of Array.isArray(empresa?.cnaes_secundarios) ? empresa.cnaes_secundarios : []) {
    const cod = dig7(c?.codigo);
    if (cod && Number(cod) > 0 && !lista.some((x) => x.codigo === cod)) {
      lista.push({ codigo: cod, descricao: c?.descricao || '', principal: false });
    }
  }
  return lista;
}

function labelAnexo(v) {
  return ANEXOS_OPCOES.find((o) => o.v === v)?.l || `Anexo ${v}`;
}

export default function EmpresaAnexosSnPanel({ empresaId, empresa, onSaved }) {
  const { showAlert } = useAppAlert();
  const [editando, setEditando] = useState(false);
  const [selecionados, setSelecionados] = useState([]);
  const [salvando, setSalvando] = useState(false);
  const [conferindo, setConferindo] = useState(false);
  const [proposta, setProposta] = useState(null);

  const regime = empresa?.regime_tributario;
  const ehSimples = regime === 'simples_nacional' || regime === 'mei';
  const manual = ordenarAnexos(empresa?.anexos_simples_manual || []);
  const efetivos = manual;

  useEffect(() => {
    if (!editando) {
      setSelecionados(efetivos);
    }
  }, [editando, efetivos.join(',')]);

  if (!empresaId || !ehSimples) return null;

  function toggleAnexo(v) {
    setSelecionados((prev) => (
      prev.includes(v) ? prev.filter((x) => x !== v) : ordenarAnexos([...prev, v])
    ));
  }

  async function salvar() {
    if (!selecionados.length) {
      showAlert('Selecione pelo menos um anexo do Simples Nacional.');
      return;
    }
    setSalvando(true);
    try {
      const atualizada = await contabilService.updateEmpresa(empresaId, {
        anexos_simples_manual: selecionados,
      });
      setEditando(false);
      onSaved?.(atualizada);
    } catch (err) {
      showAlert(err.message || 'Erro ao salvar anexos.');
    } finally {
      setSalvando(false);
    }
  }

  /** Refaz os anexos a partir das atividades: cada CNAE na base CNAE×Anexo. */
  async function conferirPelosCnaes() {
    const atividades = atividadesDaEmpresa(empresa);
    if (!atividades.length) {
      notificarToast('A empresa não tem CNAE cadastrado.', 'erro');
      return;
    }
    setConferindo(true);
    try {
      const r = await contabilService.lookupCnaeAnexoSimples(atividades.map((a) => a.codigo));
      const porCodigo = new Map((r?.detalhes || []).map((d) => [dig7(d.codigo), d]));
      setProposta({
        anexos: ordenarAnexos(r?.anexos || []),
        linhas: atividades.map((a) => ({ ...a, ...(porCodigo.get(a.codigo) || { status: 'fora_da_base' }) })),
      });
    } catch (err) {
      notificarToast(err.message || 'Não foi possível consultar a tabela de anexos.', 'erro');
    } finally {
      setConferindo(false);
    }
  }

  async function aplicarProposta() {
    if (!proposta?.anexos?.length) return;
    setSalvando(true);
    try {
      const atualizada = await contabilService.updateEmpresa(empresaId, {
        anexos_simples_manual: proposta.anexos,
      });
      setProposta(null);
      notificarToast(`Anexos atualizados pelas atividades: ${proposta.anexos.join(', ')}.`);
      onSaved?.(atualizada);
    } catch (err) {
      notificarToast(err.message || 'Erro ao salvar anexos.', 'erro');
    } finally {
      setSalvando(false);
    }
  }

  async function limparAnexos() {
    setSalvando(true);
    try {
      const atualizada = await contabilService.updateEmpresa(empresaId, {
        anexos_simples_manual: null,
      });
      setEditando(false);
      onSaved?.(atualizada);
    } catch (err) {
      showAlert(err.message || 'Erro ao limpar anexos.');
    } finally {
      setSalvando(false);
    }
  }

  const acoes = editando ? (
    <>
      <button
        type="button"
        className="ui-btn-ghost empresa-config-card__btn"
        onClick={() => setEditando(false)}
        disabled={salvando}
      >
        Cancelar
      </button>
      {manual.length > 0 && (
        <button
          type="button"
          className="ui-btn-ghost empresa-config-card__btn"
          onClick={limparAnexos}
          disabled={salvando}
        >
          Limpar
        </button>
      )}
      <button
        type="button"
        className="ui-btn-primary empresa-config-card__btn"
        onClick={salvar}
        disabled={salvando}
      >
        {salvando ? 'Salvando...' : 'Salvar anexos'}
      </button>
    </>
  ) : proposta ? (
    <>
      <button
        type="button"
        className="ui-btn-ghost empresa-config-card__btn"
        onClick={() => setProposta(null)}
        disabled={salvando}
      >
        Descartar
      </button>
      <button
        type="button"
        className="ui-btn-primary empresa-config-card__btn"
        onClick={aplicarProposta}
        disabled={salvando || !proposta.anexos.length || proposta.anexos.join(',') === efetivos.join(',')}
      >
        {salvando ? 'Salvando...' : 'Aplicar anexos'}
      </button>
    </>
  ) : (
    <>
      <button
        type="button"
        className="ui-btn-ghost empresa-config-card__btn"
        onClick={conferirPelosCnaes}
        disabled={conferindo}
        title="Confere cada atividade (CNAE) na tabela CNAE × Anexo"
      >
        {conferindo ? 'Conferindo...' : 'Atualizar pelos CNAEs'}
      </button>
      <button
        type="button"
        className="ui-btn-primary empresa-config-card__btn"
        onClick={() => setEditando(true)}
      >
        {efetivos.length ? 'Alterar anexos' : 'Definir anexos'}
      </button>
    </>
  );

  const STATUS_LINHA = {
    ok: null,
    fora_da_base: 'Fora da tabela — defina à mão',
    impeditivo: 'Atividade impeditiva ao Simples',
  };

  const blocoProposta = proposta && (
    <div className="empresa-anexos-sn__proposta">
      <p className="empresa-anexos-sn__proposta-resumo">
        Pelas atividades: <strong>{proposta.anexos.length ? proposta.anexos.map((a) => `Anexo ${a}`).join(' + ') : 'nenhum anexo encontrado'}</strong>
        {' · '}hoje: <strong>{efetivos.length ? efetivos.map((a) => `Anexo ${a}`).join(' + ') : '—'}</strong>
        {proposta.anexos.length > 0 && proposta.anexos.join(',') === efetivos.join(',') ? ' — já confere.' : ''}
      </p>
      <ul className="empresa-anexos-sn__proposta-lista">
        {proposta.linhas.map((l) => (
          <li key={l.codigo}>
            <span className="empresa-anexos-sn__cnae">{fmtCnae(l.codigo)}{l.principal ? ' · principal' : ''}</span>
            <span className="empresa-anexos-sn__cnae-desc">{l.descricao || '—'}</span>
            <span className="empresa-anexos-sn__cnae-anexo">
              {STATUS_LINHA[l.status] || (l.anexos || []).map((a) => `Anexo ${a}`).join(' / ') || '—'}
              {l.fator_r ? ' (Fator R)' : ''}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );

  return (
    <EmpresaConfigCard
      title="Anexos do Simples Nacional"
      hint="Os anexos vêm da tabela CNAE × Anexo (união das atividades). Mudou atividade? Use “Atualizar pelos CNAEs”. Também pode ajustar à mão."
      actions={acoes}
    >
      {blocoProposta}
      {!editando ? (
        efetivos.length ? (
          <ul className="empresa-anexos-sn__lista">
            {efetivos.map((a) => (
              <li key={a} className="empresa-anexos-sn__item">
                <span className="empresa-anexos-sn__chip empresa-anexos-sn__chip--ativo">{a}</span>
                <span className="empresa-anexos-sn__label">{labelAnexo(a)}</span>
                <span className="empresa-anexos-sn__tag">Manual</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="empresa-config-card__empty">
            Nenhum anexo definido. Use o botão à direita para informar I, II, III, IV ou V.
          </p>
        )
      ) : (
        <div className="empresa-anexos-sn__opcoes">
          {ANEXOS_OPCOES.map((o) => (
            <label key={o.v} className={`empresa-anexos-sn__opcao${selecionados.includes(o.v) ? ' is-on' : ''}`}>
              <input
                type="checkbox"
                checked={selecionados.includes(o.v)}
                onChange={() => toggleAnexo(o.v)}
                disabled={salvando}
              />
              <span className="empresa-anexos-sn__opcao-badge">{o.v}</span>
              <span className="empresa-anexos-sn__opcao-text">{o.l}</span>
            </label>
          ))}
        </div>
      )}
    </EmpresaConfigCard>
  );
}
