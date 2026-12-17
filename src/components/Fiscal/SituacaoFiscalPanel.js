'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import SincronizarReceitaButton from '@/components/Fiscal/SincronizarReceitaButton';
import contabilService from '@/services/contabilService';
import { useAuth } from '@/contexts/AuthContext';
import LoginPrompt from '@/components/LoginPrompt/LoginPrompt';
import SitfisRelatorio from '@/components/Fiscal/SitfisRelatorio';
import ConfirmModal from '@/components/ConfirmModal/ConfirmModal';
import HubLoadingCentro from '@/components/EmpresaHub/HubLoadingCentro';
import {
  FiscalToolbar,
  FiscalToolbarField,
  FiscalToolbarSelect,
  FiscalToolbarActions,
  FiscalEmpresaOptions,
} from '@/components/Fiscal/FiscalToolbar';
import { formatCnpj } from '@/hooks/useFiscalPage';
import '@/app/fiscal-modulos.css';
import './SitfisHub.css';
import { useRegisterHubModuleStrip } from '@/components/EmpresaHub/HubFiscalChromeContext';

export default function SituacaoFiscalPanel({
  embedded = false,
  empresaIdFixo = null,
  cartao = null,
}) {
  const { token, loading: authLoading } = useAuth();
  const [empresas, setEmpresas] = useState([]);
  const [empresaId, setEmpresaId] = useState(
    embedded && empresaIdFixo ? String(empresaIdFixo) : ''
  );
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState('');
  const [dados, setDados] = useState(null);
  const [ultimaSync, setUltimaSync] = useState(null);
  const [confirmarEmissao, setConfirmarEmissao] = useState(false);

  useEffect(() => {
    if (embedded && empresaIdFixo) {
      setEmpresaId(String(empresaIdFixo));
      return;
    }
  }, [embedded, empresaIdFixo]);

  useEffect(() => {
    if (authLoading || !token) return;
    if (embedded) return;
    contabilService
      .getEmpresas()
      .then((list) => setEmpresas(Array.isArray(list) ? list : []))
      .catch(() => setEmpresas([]));
  }, [token, authLoading, embedded]);

  const consultar = useCallback(async (idOverride, { sync = false } = {}) => {
    const id = idOverride || empresaId;
    if (!id) return;
    const cached = contabilService.getSituacaoFiscalCache(id);
    if (cached) setDados(cached);
    // Abrir a tela = último relatório gravado no banco (sem chamar o Serpro, R$ 0).
    // A emissão (Apoiar + Emitir, paga) só roda em "Emitir/Solicitar nova situação fiscal".
    if (!sync) {
      try {
        const salvo = await contabilService.consultarSituacaoFiscal(id, { force: true, sync: false });
        if (salvo?.relatorio?.pdfDisponivel) setDados(salvo);
      } catch {
        /* sem relatório salvo: a tela oferece emitir */
      }
      return;
    }
    // Emissão paga (Apoiar + Emitir): sempre mostra progresso, mesmo com relatório anterior na tela.
    setCarregando(true);
    if (!cached) setDados(null);
    setErro('');
    try {
      const res = await contabilService.consultarSituacaoFiscal(id, { force: true, sync: true });
      setDados(res);
      const agora = new Date().toISOString();
      setUltimaSync(agora);
      try {
        localStorage.setItem(`sitfis-sync-${id}`, agora);
      } catch {
        /* ignore */
      }
    } catch (err) {
      if (!cached && !err.notificadoGlobalmente) setErro(err.message || 'Erro na consulta.');
    } finally {
      setCarregando(false);
    }
  }, [empresaId]);

  useEffect(() => {
    if (!embedded || !empresaId || authLoading || !token) return;
    consultar(empresaId);
  }, [embedded, empresaId, authLoading, token, consultar]);

  useEffect(() => {
    if (!empresaId) {
      setUltimaSync(null);
      return;
    }
    try {
      setUltimaSync(localStorage.getItem(`sitfis-sync-${empresaId}`) || null);
    } catch {
      setUltimaSync(null);
    }
  }, [empresaId]);

  const stripTrailing = useMemo(() => {
    if (!embedded || !empresaId) return null;
    return (
      <SincronizarReceitaButton
        compact
        onSync={() => consultar(empresaId, { sync: true })}
        loading={carregando}
        disabled={!empresaId}
        ultimaSincronizacao={ultimaSync}
      />
    );
  }, [embedded, empresaId, carregando, ultimaSync, consultar]);

  useRegisterHubModuleStrip(embedded && !!empresaId, null, stripTrailing);

  if (!embedded && !authLoading && !token) {
    return <LoginPrompt />;
  }

  const toolbar = (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        // Clique explícito = sync (Apoiar+Emitir). Load da aba só usa cache local.
        consultar(undefined, { sync: true });
      }}
    >
      <FiscalToolbar>
        {!embedded && (
          <FiscalToolbarField label="Empresa" htmlFor="sitfis-empresa" variant="empresa">
            <FiscalToolbarSelect
              id="sitfis-empresa"
              value={empresaId}
              onChange={(e) => setEmpresaId(e.target.value)}
              required
            >
              <FiscalEmpresaOptions empresas={empresas} />
            </FiscalToolbarSelect>
          </FiscalToolbarField>
        )}
        <FiscalToolbarActions>
          <button className="fis-btn" type="submit" disabled={carregando || !empresaId}>
            {carregando ? 'Consultando…' : 'Consultar'}
          </button>
        </FiscalToolbarActions>
      </FiscalToolbar>
    </form>
  );

  const temRelatorio = !!dados?.relatorio?.pdfDisponivel
    || !!dados?.relatorio?.pdfBase64
    || !!dados?.relatorio?.dados?.pdf;

  const corpo = (
    <div className="sn-view-card">
      {erro && (
        <div className="sn-view-aviso sitfis-erro" role="alert">
          {erro}
        </div>
      )}
      {carregando && (
        <HubLoadingCentro
          compact={temRelatorio}
          text={temRelatorio
            ? 'Solicitando nova situação fiscal à Receita… isso pode levar alguns segundos.'
            : 'Emitindo situação fiscal na Receita… isso pode levar alguns segundos.'}
        />
      )}
      {temRelatorio && !carregando && (
        <SitfisRelatorio data={dados} formatCnpj={formatCnpj}>
          <button
            type="button"
            className="ui-btn-ghost fis-sitfis__btn"
            disabled={carregando || !empresaId}
            onClick={() => setConfirmarEmissao(true)}
          >
            Solicitar nova
          </button>
        </SitfisRelatorio>
      )}
      {!temRelatorio && !erro && !carregando && embedded && (
        <div className="fis-empty sitfis-vazio">
          <p>Nenhuma situação fiscal emitida para esta empresa.</p>
          <button
            type="button"
            className="fis-btn fis-btn--primary"
            disabled={carregando || !empresaId}
            aria-busy={carregando}
            onClick={() => setConfirmarEmissao(true)}
          >
            {carregando ? 'Emitindo…' : 'Emitir situação fiscal'}
          </button>
        </div>
      )}
      <ConfirmModal
        open={confirmarEmissao}
        title={temRelatorio ? 'Solicitar nova situação fiscal?' : 'Emitir situação fiscal?'}
        message="A plataforma solicita o relatório de situação fiscal (SITFIS) à Receita para esta empresa."
        detail="Cada emissão é uma consulta ao Serpro e entra no consumo do escritório."
        confirmLabel={temRelatorio ? 'Solicitar nova' : 'Emitir'}
        loading={carregando}
        onCancel={() => setConfirmarEmissao(false)}
        onConfirm={() => {
          setConfirmarEmissao(false);
          consultar(empresaId, { sync: true });
        }}
      />
    </div>
  );

  if (embedded) {
    return (
      <div className="sitfis-page sitfis-page--hub">
        <FiscalToolbar className="sn-view-toolbar">
          <span className="sn-view-toolbar__title">Situação fiscal</span>
        </FiscalToolbar>
        <div className="sitfis-hub-body ui-scroll-y">{corpo}</div>
      </div>
    );
  }

  return (
    <div className="fis-page fis-page--wide sitfis-page">
      <header className="fis-header">
        <h1 className="fis-title">Situação Fiscal</h1>
      </header>
      {toolbar}
      {corpo}
    </div>
  );
}
