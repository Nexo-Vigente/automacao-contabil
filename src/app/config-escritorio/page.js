'use client';

import { useState, useEffect, useCallback } from 'react';
import FiscalModulePage from '@/components/Fiscal/FiscalModulePage';
import contabilService from '@/services/contabilService';
import { tenantTemModulo, labelModulo } from '@/lib/entitlements';
import { notificarToast } from '@/components/Toast/Toast';
import { useAuth } from '@/contexts/AuthContext';
import useTenantModulos from '@/hooks/useTenantModulos';
import DadosEscritorioCard from '@/components/ConfigEscritorio/DadosEscritorioCard';
import EscritorioContratanteCard from '@/components/ConfigEscritorio/EscritorioContratanteCard';
import TelegramRoboCard from '@/components/ConfigEscritorio/TelegramRoboCard';
import TelegramIndisponivelCard from '@/components/ConfigEscritorio/TelegramIndisponivelCard';
import ConsultorIACard from '@/components/ConfigEscritorio/ConsultorIACard';
import SiegIntegracaoCard from '@/components/ConfigEscritorio/SiegIntegracaoCard';
import '@/components/ConfigEscritorio/config-escritorio.css';

/**
 * Config do escritório — módulos/robô vêm de /api/tenant/info (rápido).
 * Payload telegram/consultor vem de /api/escritorio/config (pode falhar sem travar a UI).
 */
export default function ConfigEscritorioPage() {
  const { token } = useAuth();
  const {
    modulos: modulosTenant,
    pacote: pacoteTenant,
    loading: carregandoModulos,
  } = useTenantModulos();

  const [config, setConfig] = useState(null);
  const [carregandoConfig, setCarregandoConfig] = useState(true);
  const [testeOk, setTesteOk] = useState(false);
  const [dadosKey, setDadosKey] = useState(0);

  const recarregar = useCallback(async () => {
    if (!token) {
      setCarregandoConfig(false);
      return;
    }
    setCarregandoConfig(true);
    try {
      const data = await contabilService.getEscritorioConfig();
      setConfig(data);
      setTesteOk(!!data?.contratante?.serpro?.conexaoValidada);
    } catch (e) {
      notificarToast(e.message || 'Erro ao carregar configuração.', 'erro');
    } finally {
      setCarregandoConfig(false);
    }
  }, [token]);

  useEffect(() => {
    recarregar();
  }, [recarregar]);

  function handleDadosSalvos() {
    setDadosKey((k) => k + 1);
    recarregar();
  }

  function handleContratanteSalvo(res) {
    setConfig((prev) => ({ ...(prev || {}), contratante: res }));
    setTesteOk(!!res?.serpro?.conexaoValidada || !!res?.teste?.ok);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('escritorio-status-changed'));
    }
    recarregar();
  }

  const handleStatusChange = useCallback(({ conexaoValidada }) => {
    setTesteOk(!!conexaoValidada);
  }, []);

  function handleTelegramSalvo(data) {
    setConfig((prev) => ({ ...(prev || {}), telegram: data }));
  }

  function handleConsultorSalvo(data) {
    setConfig((prev) => ({
      ...(prev || {}),
      consultor: data,
      tenant: {
        ...(prev?.tenant || {}),
        consultorModelo: data.consultorModelo,
        consultorLimiteUsd: data.consultorLimiteUsd,
      },
    }));
  }

  // Entitlements: tenant/info (fonte rápida). Fallback: config.tenant se info ainda carrega.
  const modulos =
    modulosTenant?.length
      ? modulosTenant
      : (config?.tenant?.modulos || []);
  const pacote = pacoteTenant || config?.tenant?.pacote || '';
  const temTelegram = tenantTemModulo(modulos, 'telegram');
  const ambiente = config?.tenant?.serproAmbiente || config?.contratante?.serpro?.ambiente || 'mock';
  const ambienteLabel =
    ambiente === 'mock'
      ? 'simulado (mock)'
      : ambiente === 'trial'
        ? 'testes (trial Receita)'
        : 'produção';
  const aguardandoEntitlements = carregandoModulos && modulos.length === 0;

  return (
    <FiscalModulePage
      title="Configuração do escritório"
      subtitle="1) Dados do escritório · 2) Conexão Receita (se usar) · 3) Robô e consultor."
    >
      <div className="cfg-page">
        <div id="usuarios">
        <DadosEscritorioCard onSaved={handleDadosSalvos} />
      </div>

        <EscritorioContratanteCard
          key={dadosKey}
          onSaved={handleContratanteSalvo}
          onStatusChange={handleStatusChange}
        />

        <div className={`cfg-bloco-secundario${testeOk ? '' : ' cfg-bloco-secundario--aguardando'}`} id="integracoes">
          <p className="cfg-bloco-secundario__label">
            {testeOk
              ? 'Conexão validada — configure o restante abaixo.'
              : 'Robô, consultor e módulos (podem ser configurados a qualquer momento).'}
          </p>

          {aguardandoEntitlements ? (
            <p className="esc-form__msg">Carregando módulos…</p>
          ) : temTelegram ? (
            <TelegramRoboCard
              initialTelegram={config?.telegram}
              aguardandoConfig={carregandoConfig}
              onSaved={handleTelegramSalvo}
            />
          ) : (
            <TelegramIndisponivelCard />
          )}

          <ConsultorIACard
            initialConsultor={config?.consultor}
            aguardandoConfig={carregandoConfig}
            onSaved={handleConsultorSalvo}
          />

          <SiegIntegracaoCard />

          <section className="cfg-card" aria-labelledby="cfg-modulos-title">
            <header className="cfg-card__head">
              <h2 id="cfg-modulos-title" className="cfg-card__title">
                Módulos do plano
              </h2>
              <p className="cfg-card__sub">
                Liberados neste escritório
                {pacote ? ` · pacote ${pacote}` : ''}
                {` · ambiente ${ambienteLabel}`}.
              </p>
            </header>
            <div className="cfg-card__body">
              {aguardandoEntitlements ? (
                <p className="esc-form__msg">Carregando…</p>
              ) : modulos.length === 0 ? (
                <p className="cfg-serpro-meta">Nenhum módulo listado.</p>
              ) : (
                <div className="cfg-chips">
                  {modulos.map((id) => (
                    <span key={id} className="cfg-chip">
                      {labelModulo(id)}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </FiscalModulePage>
  );
}
