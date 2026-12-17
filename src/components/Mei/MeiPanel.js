'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import contabilService from '@/services/contabilService';
import { useAuth } from '@/contexts/AuthContext';
import LoginPrompt from '@/components/LoginPrompt/LoginPrompt';
import CarteiraRail, {
  MESES_NOMES,
  competenciaReferencia,
  labelCompetencia,
  proximaPendente,
  tiposPendentes,
  vencimentoDas,
} from '@/components/Fiscal/CarteiraRail';
import {
  FiscalToolbar,
  FiscalToolbarField,
  FiscalToolbarSelect,
} from '@/components/Fiscal/FiscalToolbar';
import SerproFeedback, { criarFeedbackSerpro } from '@/components/Fiscal/SerproFeedback';
import MeiAuditoriaCard from '@/components/Mei/MeiAuditoriaCard';
import ConfirmarTransmissaoModal from '@/components/Fiscal/ConfirmarTransmissaoModal';
import HubLoadingCentro from '@/components/EmpresaHub/HubLoadingCentro';
import { buildAnosCalendario } from '@/utils/fiscalAnos';
import useTenantModulos from '@/hooks/useTenantModulos';
import { tenantTemModulo } from '@/lib/entitlements';
import useReceitaConexao from '@/hooks/useReceitaConexao';
import { useRegisterHubFiscalChrome } from '@/components/EmpresaHub/HubFiscalChromeContext';
import { HubStripPillSelect, HubStripSep } from '@/components/EmpresaHub/HubStripControls';
import '@/app/fiscal-modulos.css';
import './MeiPanel.css';

const ANOS = buildAnosCalendario();
const MESES = MESES_NOMES.map((l, i) => ({ v: i + 1, l }));

const MSG_SERPRO_CONFIG =
  'Configure e teste a Conexão Receita em Configuração do escritório.';

const MENU = [
  { id: 'guia', label: 'Guia mensal (PGMEI)' },
  { id: 'auditoria', label: 'Auditoria' },
  { id: 'anual', label: 'DASN-SIMEI' },
  { id: 'ccmei', label: 'CCMEI' },
];

function isMeiRegime(regime) {
  const r = String(regime || '').toLowerCase();
  return r === 'mei' || r.includes('microempreendedor');
}

export default function MeiPanel({
  embedded = false,
  empresaIdFixo = null,
  cartao = null,
  onIrConfiguracao = null,
}) {
  const { token, loading: authLoading } = useAuth();
  const router = useRouter();
  const { modulos: tenantModulos } = useTenantModulos();
  const temAuditoria = tenantTemModulo(tenantModulos, 'auditoria');
  const { pronta: receitaPronta, loading: receitaLoading } = useReceitaConexao();
  const searchParams = useSearchParams();
  const refInicial = competenciaReferencia();

  const [empresaId, setEmpresaId] = useState(empresaIdFixo || null);
  const [ano, setAno] = useState(Number(searchParams.get('ano')) || refInicial.ano);
  const [mes, setMes] = useState(Number(searchParams.get('mes')) || refInicial.mes);
  const [aba, setAba] = useState(searchParams.get('aba') || 'guia');
  const [feedbacks, setFeedbacks] = useState([]);
  const [gerando, setGerando] = useState(false);
  const [refreshAuditoria, setRefreshAuditoria] = useState(0);
  const [carteiraRefresh, setCarteiraRefresh] = useState(0);
  const [dasnAno, setDasnAno] = useState(new Date().getFullYear() - 1);
  const [dasnInfo, setDasnInfo] = useState(null);
  const [dasnLoading, setDasnLoading] = useState(false);
  const [confirmDasn, setConfirmDasn] = useState(false);
  const [ccmeiLoading, setCcmeiLoading] = useState(false);

  const menuVisivel = useMemo(
    () => MENU.filter((item) => item.id !== 'auditoria' || temAuditoria),
    [temAuditoria],
  );

  const syncBloqueado = !receitaPronta || receitaLoading;

  function pushFeedback(item) {
    setFeedbacks((prev) => [...prev, item]);
  }

  function dismissFeedback(id) {
    setFeedbacks((prev) => prev.filter((f) => f.id !== id));
  }

  function avisarSerproConfigurado() {
    pushFeedback(
      criarFeedbackSerpro(MSG_SERPRO_CONFIG, {
        tipo: 'error',
        titulo: 'Serpro',
        autoCloseMs: 0,
      }),
    );
  }

  /** Gate: sem Conexão Receita pronta → toast padrão e bloqueia ação. */
  function exigirReceita() {
    if (receitaLoading) return false;
    if (receitaPronta) return true;
    avisarSerproConfigurado();
    return false;
  }

  function abrirConfigReceita() {
    if (typeof onIrConfiguracao === 'function') onIrConfiguracao();
    else router.push('/config-escritorio');
  }

  useEffect(() => {
    if (aba === 'auditoria' && !temAuditoria) setAba('guia');
  }, [aba, temAuditoria]);

  useEffect(() => {
    if (empresaIdFixo) setEmpresaId(empresaIdFixo);
  }, [empresaIdFixo]);

  const empresaSel = cartao;
  const foraMei = empresaSel && !isMeiRegime(empresaSel.regime_tributario);

  const carregarDasn = useCallback(async () => {
    if (!empresaId || !dasnAno) return;
    if (!receitaPronta) {
      setDasnInfo(null);
      return;
    }
    setDasnLoading(true);
    try {
      const data = await contabilService.getMeiDasn(empresaId, dasnAno);
      setDasnInfo(data);
    } catch (e) {
      const msg = e.message || 'Erro ao consultar DASN.';
      if (/serpro|não configurad|certificado/i.test(msg)) {
        pushFeedback(
          criarFeedbackSerpro(MSG_SERPRO_CONFIG, { tipo: 'error', titulo: 'Serpro', autoCloseMs: 0 }),
        );
      } else {
        pushFeedback(criarFeedbackSerpro(msg, { tipo: 'error', titulo: 'DASN-SIMEI' }));
      }
    } finally {
      setDasnLoading(false);
    }
  }, [empresaId, dasnAno, receitaPronta]);

  useEffect(() => {
    if (aba === 'anual' && empresaId) carregarDasn();
  }, [aba, empresaId, carregarDasn]);

  async function handleGerarGuia() {
    if (!empresaId) return;
    if (!exigirReceita()) return;
    setGerando(true);
    try {
      const data = await contabilService.gerarMeiGuia(empresaId, { ano, mes });
      pushFeedback(criarFeedbackSerpro(
        data.mock
          ? `Guia simulada gerada para ${labelCompetencia({ ano, mes })}.`
          : `Guia DAS gerada para ${labelCompetencia({ ano, mes })}.`,
        { tipo: data.mock ? 'info' : 'success', titulo: 'PGMEI' },
      ));
      setRefreshAuditoria((k) => k + 1);
      setCarteiraRefresh((k) => k + 1);
    } catch (e) {
      const msg = e.message || 'Falha ao gerar guia.';
      if (/serpro|não configurad|certificado/i.test(msg)) {
        avisarSerproConfigurado();
      } else {
        pushFeedback(criarFeedbackSerpro(msg, { tipo: 'error', titulo: 'PGMEI' }));
      }
    } finally {
      setGerando(false);
    }
  }

  async function handleTransmitirDasn() {
    if (!empresaId) return;
    if (!exigirReceita()) return;
    setDasnLoading(true);
    try {
      const data = await contabilService.transmitirMeiDasn(empresaId, { ano: dasnAno, payload: {} });
      pushFeedback(criarFeedbackSerpro(
        data.mock ? `Declaração anual ${dasnAno} simulada.` : `DASN-SIMEI ${dasnAno} transmitida.`,
        { tipo: data.mock ? 'info' : 'success', titulo: 'DASN-SIMEI' },
      ));
      await carregarDasn();
    } catch (e) {
      const msg = e.message || 'Falha na transmissão.';
      if (/serpro|não configurad|certificado/i.test(msg)) {
        avisarSerproConfigurado();
      } else {
        pushFeedback(criarFeedbackSerpro(msg, { tipo: 'error', titulo: 'DASN-SIMEI' }));
      }
    } finally {
      setDasnLoading(false);
    }
  }

  async function handleCcmei() {
    if (!empresaId) return;
    if (!exigirReceita()) return;
    setCcmeiLoading(true);
    try {
      const data = await contabilService.emitirMeiCcmei(empresaId);
      if (data.pdfBase64) {
        const blob = await fetch(`data:application/pdf;base64,${data.pdfBase64}`).then((r) => r.blob());
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = data.filename || 'ccmei.pdf';
        a.click();
        URL.revokeObjectURL(url);
      }
      pushFeedback(criarFeedbackSerpro(
        data.mock ? 'Certificado simulado baixado.' : 'CCMEI emitido.',
        { tipo: data.mock ? 'info' : 'success', titulo: 'CCMEI' },
      ));
    } catch (e) {
      const msg = e.message || 'Falha ao emitir CCMEI.';
      if (/serpro|não configurad|certificado/i.test(msg)) {
        avisarSerproConfigurado();
      } else {
        pushFeedback(criarFeedbackSerpro(msg, { tipo: 'error', titulo: 'CCMEI' }));
      }
    } finally {
      setCcmeiLoading(false);
    }
  }

  const meiTabsNav = useMemo(
    () => (
      <nav className="sn-tabs mei-tabs" aria-label="Módulo MEI">
        {menuVisivel.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`sn-tab${aba === item.id ? ' sn-tab--ativo' : ''}`}
            onClick={() => setAba(item.id)}
          >
            {item.label}
          </button>
        ))}
      </nav>
    ),
    [menuVisivel, aba],
  );

  const stripTrailing = useMemo(() => {
    if (!embedded || !empresaId) return null;
    if (aba === 'anual') {
      return (
        <HubStripPillSelect
          label="Ano-calendário"
          id="mei-hub-dasn-ano"
          value={dasnAno}
          onChange={(e) => setDasnAno(Number(e.target.value))}
        >
          {ANOS.map((y) => (
            <option key={y} value={y}>{y}</option>
          ))}
        </HubStripPillSelect>
      );
    }
    if (aba === 'ccmei') return null;
    return (
      <>
        <HubStripPillSelect
          label="Competência"
          id="mei-hub-mes"
          value={mes}
          onChange={(e) => setMes(Number(e.target.value))}
        >
          {MESES.map((m) => (
            <option key={m.v} value={m.v}>{m.l}</option>
          ))}
        </HubStripPillSelect>
        <HubStripSep />
        <HubStripPillSelect
          label="Ano"
          id="mei-hub-ano"
          value={ano}
          onChange={(e) => setAno(Number(e.target.value))}
        >
          {ANOS.map((y) => (
            <option key={y} value={y}>{y}</option>
          ))}
        </HubStripPillSelect>
      </>
    );
  }, [embedded, empresaId, aba, mes, ano, dasnAno]);

  useRegisterHubFiscalChrome(
    embedded && !!empresaId && !foraMei,
    null,
    meiTabsNav,
    stripTrailing,
  );

  if (authLoading) {
    return embedded
      ? <HubLoadingCentro text="Carregando…" />
      : <HubLoadingCentro text="Carregando MEI…" />;
  }
  if (!token) return <LoginPrompt />;

  if (foraMei) {
    return (
      <div className="mei-panel">
        <p className="mei-erro">Esta empresa não é MEI. Use o módulo Simples Nacional ou Lucro Presumido.</p>
      </div>
    );
  }

  const ref = { ano, mes };

  const toolbarFiltros = !embedded ? (
    <FiscalToolbar>
      <FiscalToolbarField label="Competência">
        <FiscalToolbarSelect value={mes} onChange={(e) => setMes(Number(e.target.value))}>
          {MESES.map((m) => (
            <option key={m.v} value={m.v}>{m.l}</option>
          ))}
        </FiscalToolbarSelect>
        <FiscalToolbarSelect value={ano} onChange={(e) => setAno(Number(e.target.value))}>
          {ANOS.map((y) => (
            <option key={y} value={y}>{y}</option>
          ))}
        </FiscalToolbarSelect>
      </FiscalToolbarField>
    </FiscalToolbar>
  ) : null;

  const hintSerpro = syncBloqueado && !receitaLoading ? (
    <p className="mei-hint mei-hint--warn">
      Ações via Receita exigem Conexão configurada e testada.
      {' '}
      <button type="button" className="fis-link-btn" onClick={abrirConfigReceita}>
        Abrir Config. escritório →
      </button>
    </p>
  ) : null;

  return (
    <div className={`mei-panel${embedded ? ' mei-panel--embedded' : ''}`}>
      {!embedded ? (
        <CarteiraRail
          regime="mei"
          selectedId={empresaId}
          onSelect={(row) => setEmpresaId(row.empresaId)}
          refreshKey={carteiraRefresh}
          proximaPendente={proximaPendente}
          tiposPendentes={tiposPendentes}
        />
      ) : null}

      <div className="mei-panel__main">
        {!embedded ? (
          <nav className="mei-menu" aria-label="Módulo MEI">
            {menuVisivel.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`mei-menu__item${aba === item.id ? ' on' : ''}`}
                onClick={() => setAba(item.id)}
              >
                {item.label}
              </button>
            ))}
          </nav>
        ) : null}

        {!empresaId ? (
          <p className="mei-msg">Selecione uma empresa MEI na carteira.</p>
        ) : (
          <>
            {toolbarFiltros}
            <SerproFeedback items={feedbacks} onDismiss={dismissFeedback} />
            {hintSerpro}

            {aba === 'guia' ? (
              <section className="mei-secao">
                <h2>Guia DAS — PGMEI</h2>
                <p className="mei-hint">
                  Competência {labelCompetencia(ref)} · vencimento {vencimentoDas(ref)}.
                  O MEI não utiliza PGDAS-D — apenas a guia fixa mensal via PGMEI.
                </p>
                <div className="mei-acoes-linha">
                  <button
                    type="button"
                    className="fis-btn"
                    onClick={handleGerarGuia}
                    disabled={gerando || receitaLoading}
                    title={syncBloqueado ? MSG_SERPRO_CONFIG : undefined}
                  >
                    {gerando ? 'Gerando…' : 'Gerar guia DAS (Serpro)'}
                  </button>
                </div>
              </section>
            ) : null}

            {aba === 'auditoria' ? (
              <MeiAuditoriaCard
                empresaId={empresaId}
                ano={ano}
                mes={mes}
                refreshKey={refreshAuditoria}
                onCarteiraRefresh={() => setCarteiraRefresh((k) => k + 1)}
                onIrConfiguracao={onIrConfiguracao || (() => router.push('/config-escritorio'))}
              />
            ) : null}

            {aba === 'anual' ? (
              <section className="mei-secao">
                <h2>DASN-SIMEI (anual)</h2>
                <p className="mei-hint">
                  Declaração anual do MEI — distinta da DEFIS do Simples Nacional.
                </p>
                {!embedded ? (
                  <FiscalToolbar>
                    <FiscalToolbarField label="Ano-calendário">
                      <FiscalToolbarSelect value={dasnAno} onChange={(e) => setDasnAno(Number(e.target.value))}>
                        {ANOS.map((y) => (
                          <option key={y} value={y}>{y}</option>
                        ))}
                      </FiscalToolbarSelect>
                    </FiscalToolbarField>
                  </FiscalToolbar>
                ) : null}
                {dasnLoading ? <p className="mei-msg">Consultando…</p> : null}
                {dasnInfo && receitaPronta ? (
                  <div className="mei-dasn-resumo">
                    <p>
                      Situação Serpro:{' '}
                      <strong>{dasnInfo.serpro?.situacao || dasnInfo.arquivado ? 'Arquivada' : '—'}</strong>
                    </p>
                    {dasnInfo.serpro?.numeroDeclaracao ? (
                      <p>Nº declaração: {dasnInfo.serpro.numeroDeclaracao}</p>
                    ) : null}
                  </div>
                ) : null}
                <div className="mei-acoes-linha">
                  <button
                    type="button"
                    className="fis-btn fis-btn--ghost"
                    onClick={() => {
                      if (!exigirReceita()) return;
                      carregarDasn();
                    }}
                    disabled={dasnLoading || receitaLoading}
                    title={syncBloqueado ? MSG_SERPRO_CONFIG : undefined}
                  >
                    Atualizar consulta
                  </button>
                  <button
                    type="button"
                    className="fis-btn"
                    onClick={() => {
                      if (!exigirReceita()) return;
                      setConfirmDasn(true);
                    }}
                    disabled={dasnLoading || receitaLoading}
                    title={syncBloqueado ? MSG_SERPRO_CONFIG : undefined}
                  >
                    {dasnLoading ? 'Processando…' : 'Transmitir DASN-SIMEI'}
                  </button>
                </div>
              </section>
            ) : null}

            {aba === 'ccmei' ? (
              <section className="mei-secao">
                <h2>Certificado da Condição de MEI (CCMEI)</h2>
                <p className="mei-hint">Emissão sob demanda — não confundir com a declaração anual.</p>
                <div className="mei-acoes-linha">
                  <button
                    type="button"
                    className="fis-btn"
                    onClick={handleCcmei}
                    disabled={ccmeiLoading || receitaLoading}
                    title={syncBloqueado ? MSG_SERPRO_CONFIG : undefined}
                  >
                    {ccmeiLoading ? 'Emitindo…' : 'Emitir CCMEI (PDF)'}
                  </button>
                </div>
              </section>
            ) : null}
          </>
        )}
      </div>
      <ConfirmarTransmissaoModal
        open={confirmDasn}
        title="Transmitir DASN-SIMEI à Receita?"
        empresa={empresaSel?.razao_social || empresaSel?.nome_fantasia || 'Empresa'}
        competencia={`Ano-calendário ${dasnAno}`}
        itens={[]}
        obs={`Declaração Anual do Simples Nacional (MEI) do ano ${dasnAno}${dasnInfo?.serpro?.situacao ? ` · situação atual: ${dasnInfo.serpro.situacao}` : ''}. Confira o ano antes de enviar — a transmissão é definitiva.`}
        confirmLabel="Transmitir DASN"
        loading={dasnLoading}
        onConfirm={() => { setConfirmDasn(false); handleTransmitirDasn(); }}
        onCancel={() => setConfirmDasn(false)}
      />
    </div>
  );
}
