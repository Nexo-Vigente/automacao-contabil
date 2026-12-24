'use client';

import { useState, useEffect, useMemo, useRef, Suspense, useCallback } from 'react';
import dynamic from 'next/dynamic';
import { useSearchParams, useRouter } from 'next/navigation';
import contabilService from '@/services/contabilService';
import { competenciaReferencia } from '@/components/Fiscal/CarteiraRail';
import { useAuth } from '@/contexts/AuthContext';
import LoginPrompt from '@/components/LoginPrompt/LoginPrompt';
import { HUB_TAB_MODULO, tenantTemModulo } from '@/lib/entitlements';
import useTenantModulos from '@/hooks/useTenantModulos';
/* `HubRailCard` (o card de badges do rail) saiu de uso com o rail — a
   linha do explorer responde só «qual empresa abro». O arquivo fica no
   repositório: as badges dele são a base das abas de módulo da etapa 3. */
import HubExplorer from './HubExplorer';
import HubFileTabs from './HubFileTabs';
import { formatCnpj } from '@/hooks/useFiscalPage';
import { hubUrl } from '@/lib/hubRoutes';
import {
  filtrarCartoesPorMock,
  cartaoEhSandbox,
} from '@/lib/empresaSandbox';
import CaixaPostalGateModal from '@/components/Fiscal/CaixaPostalGateModal';
import EmpresasQuadroBoard from '@/components/EmpresasQuadro/EmpresasQuadroBoard';
import PipelineBoard from './PipelineBoard';
import { HubFiscalChromeProvider, useHubFiscalChromeState } from './HubFiscalChromeContext';
import { HubCompetenciaProvider, useHubCompetencia } from './HubCompetenciaContext';
import HubEmpresaBolinhasRail from './HubEmpresaBolinhasRail';
import HubLoadingCentro from './HubLoadingCentro';
import useReceitaConexao from '@/hooks/useReceitaConexao';
import EconomicIndicatorsPanel from '@/components/MarketTicker/EconomicIndicatorsPanel';
import BcbSourceMark from '@/components/MarketTicker/BcbSourceMark';
import CarteiraDashboard from '@/components/Dashboard/CarteiraDashboard';
import EmpresaVisaoGeral from './EmpresaVisaoGeral';
import '@/components/EmpresaCardDetail/EmpresaCardDetail.css';
import './EmpresaHub.css';

/** Fallback padronizado para dynamic() e Suspense no hub */
function hubLoading(text) {
  return function HubLoadingFallback() {
    return <HubLoadingCentro text={text} />;
  };
}

const EmpresaCardDetail = dynamic(
  () => import('@/components/EmpresaCardDetail/EmpresaCardDetail'),
  { ssr: false }
);

const SimplesNacionalPanel = dynamic(
  () => import('@/components/SimplesNacional/SimplesNacionalPanel'),
  { ssr: false, loading: hubLoading('Carregando Simples Nacional…') }
);

const LucroPresumidoPanel = dynamic(
  () => import('@/components/LucroPresumido/LucroPresumidoPanel'),
  { ssr: false, loading: hubLoading('Carregando Lucro Presumido…') }
);

const ContabilidadePanel = dynamic(
  () => import('@/components/Contabilidade/ContabilidadePanel'),
  { ssr: false, loading: hubLoading('Carregando Contabilidade…') }
);

const FaturamentoPanel = dynamic(
  () => import('@/components/Fiscal/FaturamentoPanel'),
  { ssr: false, loading: hubLoading('Carregando Faturamento…') }
);

const SituacaoFiscalPanel = dynamic(
  () => import('@/components/Fiscal/SituacaoFiscalPanel'),
  { ssr: false, loading: hubLoading('Carregando Situação fiscal…') }
);

const CaixaPostalPanel = dynamic(
  () => import('@/components/Fiscal/CaixaPostalPanel'),
  { ssr: false, loading: hubLoading('Carregando Caixa Postal…') }
);

const EsocialPanel = dynamic(
  () => import('@/app/esocial/EsocialPanel'),
  { ssr: false, loading: hubLoading('Carregando e-Social…') }
);

const EmissaoNotaPanel = dynamic(
  () => import('@/app/emissao-nota/EmissaoNotaPanel'),
  { ssr: false, loading: hubLoading('Carregando Emissor…') }
);

const MeiPanel = dynamic(
  () => import('@/components/Mei/MeiPanel'),
  { ssr: false, loading: hubLoading('Carregando MEI…') }
);

const AuditoriaHubPanel = dynamic(
  () => import('@/components/EmpresaHub/AuditoriaHubPanel'),
  { ssr: false, loading: hubLoading('Carregando Auditoria…') }
);

/**
 * Ponte dentro do HubCompetenciaProvider: sobe PDF na Auditoria →
 * invalida carteira + recarrega bolinhas (mesesStatus) sem F5.
 */
function AuditoriaHubComRefresh(props) {
  const hubComp = useHubCompetencia();
  const recarregar = hubComp?.recarregar;
  const onCarteiraRefresh = useCallback(() => {
    recarregar?.();
  }, [recarregar]);
  return <AuditoriaHubPanel {...props} onCarteiraRefresh={onCarteiraRefresh} />;
}

const ReformaPanel = dynamic(
  () => import('@/components/Reforma/ReformaPanel'),
  { ssr: false, loading: hubLoading('Carregando Reforma Tributária…') }
);

const ReformaMeiPanel = dynamic(
  () => import('@/components/Reforma/ReformaMeiPanel'),
  { ssr: false, loading: hubLoading('Carregando Comunicado MEI…') }
);

const AuditoriaFiscalPanel = dynamic(
  () => import('@/components/AuditoriaFiscal/AuditoriaFiscalPanel'),
  { ssr: false, loading: hubLoading('Carregando Auditoria Fiscal…') }
);

const ClassificacaoProdutosPanel = dynamic(
  () => import('@/components/ClassificacaoProdutos/ClassificacaoProdutosPanel'),
  { ssr: false, loading: hubLoading('Carregando Classificação de Produtos…') }
);

const ComunicadosPanel = dynamic(
  () => import('@/components/Comunicados/ComunicadosPanel'),
  { ssr: false, loading: hubLoading('Carregando Central de Comunicados…') }
);

const IconList = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" /></svg>
);
const IconKanban = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="3" width="6" height="18" rx="1" /><rect x="10" y="3" width="6" height="11" rx="1" /><rect x="17" y="3" width="4" height="7" rx="1" /></svg>
);

function HubRecorte() {
  const ctx = useHubCompetencia();
  if (!ctx?.setRecorte) return null;
  const itens = [
    ['mes', 'Mês'],
    ['tri', 'Trimestre'],
    ['sem', 'Semestre'],
    ['ano', 'Desde 2025'],
  ];
  return (
    <div className="eh-recorte" role="group" aria-label="Período da visão geral">
      {itens.map(([id, label]) => (
        <button key={id} type="button" className={ctx.recorte === id ? 'on' : ''} onClick={() => ctx.setRecorte(id)}>
          {label}
        </button>
      ))}
    </div>
  );
}

/** Toggle Lista | Quadro — a troca de ambiente vive no menu global `···`. */
function HubViewSeg({ view, onTrocarView }) {
  return (
    <div className="eh-seg" role="group" aria-label="Visão">
      <button type="button" className={view === 'lista' ? 'on' : ''} onClick={() => onTrocarView('lista')}>
        <IconList /> Lista
      </button>
      <button type="button" className={view === 'quadro' ? 'on' : ''} onClick={() => onTrocarView('quadro')}>
        <IconKanban /> Quadro
      </button>
    </div>
  );
}
const IconArrow = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" /></svg>
);
const IconPipeline = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12" /></svg>
);
/** Triângulo alerta outline — chip Desenvolvimento; herda currentColor do chip. */
const IconAlertTriangle = ({ size = 13 }) => (
  <svg
    className="eh-tab-dev__warn"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
    <line x1="12" y1="9" x2="12" y2="13" />
    <line x1="12" y1="17" x2="12.01" y2="17" />
  </svg>
);

const IconLock = ({ size = 16 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <rect x="5" y="10" width="14" height="10" rx="2" />
    <path d="M8 10V7a4 4 0 0 1 8 0v3" />
  </svg>
);

const MODULO_IMPLEMENTACAO_TEXTO = {
  simples: 'A apuração, a geração de DAS e as transmissões do Simples Nacional exigem configuração e validação da equipe.',
  lucro: 'As apurações e obrigações do Lucro Presumido ou Lucro Real exigem configuração e validação da equipe.',
  mei: 'A geração de guias e as obrigações do MEI exigem configuração e validação da equipe.',
  esocial: 'Folha, pró-labore e transmissões ao eSocial exigem configuração e validação da equipe.',
  notas: 'A emissão de notas fiscais exige configuração do município, certificado e validação da equipe.',
  situacao: 'As consultas governamentais exigem que a integração seja configurada e validada pela equipe.',
  'caixa-postal': 'O acesso à Caixa Postal da Receita exige configuração segura da integração pela equipe.',
};

function ModuloImplementacaoCard({ modulo, onSolicitar }) {
  return (
    <section className="eh-implementacao" aria-labelledby="eh-implementacao-titulo">
      <div className="eh-implementacao__icone"><IconLock size={20} /></div>
      <div className="eh-implementacao__conteudo">
        <span className="eh-implementacao__estado">Módulo protegido</span>
        <h2 id="eh-implementacao-titulo">Implementação necessária</h2>
        <p>
          {MODULO_IMPLEMENTACAO_TEXTO[modulo.id]
            || `O módulo ${modulo.label} precisa ser configurado e validado pela nossa equipe antes do primeiro acesso.`}
        </p>
        <p className="eh-implementacao__seguranca">
          Por segurança, certificados digitais, credenciais e integrações governamentais não podem ser configurados diretamente pelo usuário.
        </p>
        <button type="button" className="eh-implementacao__acao" onClick={onSolicitar}>
          Solicitar implementação
        </button>
      </div>
    </section>
  );
}

const VIEW_STORAGE_KEY = 'nexo-eh-view';
const QUADRO_SUB_STORAGE_KEY = 'nexo-eh-quadro-sub';
const QUADRO_LIVRE_TITULO_KEY = 'nexo-eh-quadro-livre-titulo';
const RAIL_STORAGE_KEY = 'nexo-eh-rail-expanded';
const ORDER_STORAGE_KEY = 'nexo-eh-rail-order';
const REGIME_STORAGE_KEY = 'nexo-eh-regime';


/** Filtros da carteira: status comercial, contadores e regime dos clientes ativos. */
const REGIMES = [
  { id: 'todos', label: 'Todos', title: 'Toda a carteira' },
  { id: 'ativo', label: 'Ativos' },
  { id: 'contadores', label: 'Contadores' },
  { id: 'inativo', label: 'Inativos' },
  { id: 'inadimplente', label: 'Inadimplentes' },
  { id: 'simples_nacional', label: 'Simples', title: 'Simples Nacional' },
  { id: 'lucro_presumido', label: 'Lucro Pres.', title: 'Lucro Presumido' },
  { id: 'mei', label: 'MEI', title: 'Microempreendedor Individual' },
  { id: 'lucro_real', label: 'Lucro Real' },
  { id: 'pessoa_fisica', label: 'Pessoas físicas' },
];

function cartaoMatchRegime(c, regimeId) {
  if (regimeId === 'todos') return true;
  if (regimeId === 'contadores') return c.cps_variant === 'cps_co';
  if (['ativo', 'inativo', 'inadimplente'].includes(regimeId)) return (c.status_cliente || 'ativo') === regimeId;
  if ((c.status_cliente || 'ativo') !== 'ativo' || c.cps_variant === 'cps_co') return false;
  const r = c.regime_tributario || 'lucro_presumido';
  return r === regimeId;
}

function filtrarPorRegime(lista, regimeId) {
  return lista.filter((c) => cartaoMatchRegime(c, regimeId));
}

/** Busca no rail: sem acento, case-insensitive. */
function textoBuscaRail(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/** Casa razão/fantasia (contains) ou nº pasta (165 ≡ 0165). */
function cartaoMatchBusca(c, qBruto) {
  const q = textoBuscaRail(qBruto);
  if (!q) return true;
  if (textoBuscaRail(c.razao_social).includes(q) || textoBuscaRail(c.nome_fantasia).includes(q)) {
    return true;
  }
  if (/^\d+$/.test(q)) {
    const numDigits = String(c?.numero_empresa ?? '').replace(/\D/g, '');
    if (!numDigits) return false;
    const nNorm = numDigits.replace(/^0+/, '') || '0';
    const qNorm = q.replace(/^0+/, '') || '0';
    return nNorm === qNorm;
  }
  return false;
}

function cartaoPorEmpresaId(lista, empresaId) {
  if (empresaId == null || empresaId === '') return null;
  return lista.find((c) => c.empresa_id && String(c.empresa_id) === String(empresaId)) || null;
}

function nomeEmpresa(c) {
  return c?.nome_fantasia || c?.razao_social || '—';
}

function nomeEmpresaComNumero(c) {
  const num = String(c?.numero_empresa || '').trim();
  const nome = nomeEmpresa(c);
  return num ? `${num}  ${nome}` : nome;
}

/** Inicial do nome (sem acento) — fallback do rail recolhido. */
function inicialEmpresa(c) {
  const bruto = String(c?.nome_fantasia || c?.razao_social || '').trim();
  if (!bruto) return '?';
  const limpo = bruto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]/g, '');
  return (limpo.charAt(0) || '?').toUpperCase();
}

/** Explorer recolhido: nº pasta (até 4 dígitos) ou inicial do nome. */
function rotuloRailIcon(c) {
  const num = String(c?.numero_empresa || '').replace(/\D/g, '');
  if (num) return num.length > 4 ? num.slice(-4) : num;
  return inicialEmpresa(c);
}
/* `railIconEhNumero` saiu com o rail: existia só para escolher
   entre duas classes de ícone; o explorer usa uma cápsula só, em mono. */

const REGIME_LABEL_BADGE = {
  simples_nacional: 'SIMPLES NACIONAL',
  lucro_presumido: 'LUCRO PRESUMIDO',
  mei: 'MEI',
  lucro_real: 'LUCRO REAL',
  pessoa_fisica: 'PESSOA FÍSICA',
};

/** Tag compacta no header Modelo C (uma linha). */
const REGIME_COMPACT = {
  simples_nacional: 'SN',
  lucro_presumido: 'LP',
  mei: 'MEI',
  lucro_real: 'LR',
  pessoa_fisica: 'PF',
};

const REGIME_COR_BADGE = {
  simples_nacional: 'verde',
  lucro_presumido: 'amarelo',
  mei: 'azul',
  lucro_real: 'amarelo',
  pessoa_fisica: 'azul',
};

/** Abas do card "Desenvolvimento" — saem da faixa principal; URL/`tab=` intactos. */
const HUB_TABS_DESENVOLVIMENTO = ['comunicados', 'auditoria-fiscal', 'classificacao-produtos', 'notas'];

/** Notas no card Desenvolvimento: visível, mas sem abrir. */
const HUB_TAB_NOTAS_BLOQUEADA = '__nenhum__';
const HUB_MODULOS_IMPLEMENTACAO = new Set(['simples', 'lucro', 'mei', 'esocial', 'notas', 'situacao', 'caixa-postal']);

/**
 * Abas candidatas do workspace — a visibilidade final vem de `filtrarTabsHub` (entitlements).
 * Pacote Cérebro: Configuração + Auditoria + Faturamento + Reforma (+ Financeiro/Consultor na sidebar).
 * Módulos extras (`simples`/`lucro`/`mei`/e-Social/…): só aparecem se o escritório tiver o módulo.
 * Contador (cps_co): só Configuração.
 * Auditoria Fiscal / Classificação / Notas: candidatas aqui; na UI ficam no card Desenvolvimento.
 */
function tabsParaEmpresa(cartao) {
  const overview = { id: 'overview', label: 'Visão geral' };
  const config = { id: 'config', label: 'Configuração do cliente' };
  if (['PF', 'PF_CEI'].includes(cartao?.tipo_pessoa)) {
    return [{ id: 'reforma', label: 'Reforma Tributária' }, config];
  }
  if (cartao?.cps_variant === 'cps_co') {
    return [overview, config];
  }
  const regime = cartao?.regime_tributario;
  const tabs = [overview];
  if (regime === 'mei') {
    tabs.push({ id: 'mei', label: 'MEI' });
  } else if (regime === 'simples_nacional') {
    tabs.push({ id: 'simples', label: 'Simples Nacional' });
  } else {
    tabs.push({ id: 'lucro', label: regime === 'lucro_real' ? 'Lucro Real' : 'Lucro Presumido' });
  }
  // Auditoria é aba própria (não depende de ter o módulo simples/LP/MEI no plano).
  tabs.push({ id: 'auditoria', label: 'Auditoria' });
  tabs.push({ id: 'reforma', label: 'Reforma Tributária' });
  if (regime !== 'mei') {
    tabs.push({ id: 'auditoria-fiscal', label: 'Auditoria Fiscal' });
    tabs.push({ id: 'classificacao-produtos', label: 'Classificação de Produtos' });
  }
  tabs.push(
    { id: 'contabilidade', label: 'Contabilidade' },
    { id: 'esocial', label: 'e-Social' },
    { id: 'faturamento', label: 'Faturamento' },
    { id: 'notas', label: 'Notas' },
    { id: 'situacao', label: 'Situação fiscal' },
    { id: 'caixa-postal', label: 'Caixa postal' },
    { id: 'comunicados', label: 'Comunicados' },
    config,
  );
  return tabs;
}

/** Mantém a aba ao trocar de empresa; mapeia Simples ↔ Lucro quando o regime muda. */
function resolverAbaAoTrocar(activeTab, cartao) {
  if (['PF', 'PF_CEI'].includes(cartao?.tipo_pessoa)) return 'reforma';
  if (activeTab === HUB_TAB_NOTAS_BLOQUEADA) return 'config';
  const tabs = tabsParaEmpresa(cartao);
  if (tabs.some((t) => t.id === activeTab)) return activeTab;
  if (activeTab === 'simples' && tabs.some((t) => t.id === 'lucro')) return 'lucro';
  if (activeTab === 'lucro' && tabs.some((t) => t.id === 'simples')) return 'simples';
  if (activeTab === 'mei' && tabs.some((t) => t.id === 'mei')) return 'mei';
  if (activeTab === 'simples' && tabs.some((t) => t.id === 'mei')) return 'mei';
  if (activeTab === 'auditoria' && tabs.some((t) => t.id === 'auditoria')) return 'auditoria';
  if (tabs.some((t) => t.id === 'overview')) return 'overview';
  return 'config';
}

function formatCpf(cpf) {
  const d = String(cpf || '').replace(/\D/g, '').slice(0, 11);
  if (d.length !== 11) return d || '—';
  return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
}

function iconeModulo(id) {
  const comum = {
    className: 'eh-tab__ico',
    width: 14,
    height: 14,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
  };
  const caminhos = {
    overview: <><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>,
    simples: <><path d="m12 2 10 5-10 5L2 7z" /><path d="m2 12 10 5 10-5" /><path d="m2 17 10 5 10-5" /></>,
    lucro: <><path d="M3 3v18h18" /><path d="m7 14 4-4 3 3 5-6" /></>,
    mei: <><path d="M3 21V8l9-5 9 5v13" /><path d="M9 21v-6h6v6" /></>,
    auditoria: <><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><path d="m9 12 2 2 4-4" /></>,
    reforma: <><path d="M12 3v18" /><path d="M4 8h16" /><path d="M7 8 5 14a3.5 3.5 0 0 0 7 0L10 8" /><path d="m17 8-2 6a3.5 3.5 0 0 0 7 0L20 8" /></>,
    contabilidade: <><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M8 7h8" /><path d="M8 12h.01M12 12h.01M16 12h.01M8 16h.01M12 16h.01M16 16h.01" /></>,
    esocial: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="3" /><path d="M22 21v-2a4 4 0 0 0-3-3.8" /><path d="M16 3.1a4 4 0 0 1 0 7.8" /></>,
    faturamento: <><path d="M5 3h11l3 3v15H5z" /><path d="M8 9h8M8 13h8M8 17h5" /></>,
    situacao: <><circle cx="12" cy="12" r="9" /><path d="m8.5 12.5 2.5 2.5 4.5-5" /></>,
    'caixa-postal': <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></>,
    config: <><circle cx="12" cy="12" r="3" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
    'auditoria-fiscal': <><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M14 3v6h6" /><path d="m9 15 2 2 4-4" /></>,
    'classificacao-produtos': <><path d="M20 12v8H4v-8" /><path d="M2 7h20v5H2z" /><path d="M12 7v13" /></>,
    notas: <><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M14 3v6h6M8 13h8M8 17h5" /></>,
    comunicados: <><path d="M4 10v4a2 2 0 0 0 2 2h2l5 4V4L8 8H6a2 2 0 0 0-2 2z" /><path d="M16 9a4 4 0 0 1 0 6" /></>,
  };
  return <svg {...comum}>{caminhos[id] || caminhos.overview}</svg>;
}

export default function EmpresaHub() {
  const { token, loading: authLoading } = useAuth();
  const {
    modulos: tenantModulos,
    ambienteDemo,
    loading: modulosLoading,
  } = useTenantModulos();
  const searchParams = useSearchParams();
  const router = useRouter();
  const urlApplied = useRef(false);
  const [navegacaoInicialPronta, setNavegacaoInicialPronta] = useState(false);
  const railListRef = useRef(null);
  const [view, setView] = useState('lista');
  const [quadroSub, setQuadroSub] = useState(() => {
    if (typeof window === 'undefined') return 'simples';
    try {
      const v = localStorage.getItem(QUADRO_SUB_STORAGE_KEY);
      if (v === 'simples' || v === 'pipeline') return v;
    } catch (_) {}
    return 'simples';
  });
  const [quadroLivreTitulo, setQuadroLivreTitulo] = useState(() => {
    if (typeof window === 'undefined') return 'Quadro Livre';
    try {
      const v = localStorage.getItem(QUADRO_LIVRE_TITULO_KEY);
      return (v && v.trim()) || 'Quadro Livre';
    } catch (_) { return 'Quadro Livre'; }
  });
  const [editandoTituloQuadro, setEditandoTituloQuadro] = useState(false);
  const [tituloQuadroRascunho, setTituloQuadroRascunho] = useState('');
  const [quadro, setQuadro] = useState(() => {
    if (typeof window === 'undefined') return null;
    const c = contabilService.getQuadroCache();
    return c != null ? (Array.isArray(c) ? c : []) : null;
  });
  const [quadroErro, setQuadroErro] = useState(false);
  const [carteiraConfirmada, setCarteiraConfirmada] = useState(false);
  const [pipelineProg, setPipelineProg] = useState(null); // progresso da carteira no mês (Pipeline)
  const [selectedId, setSelectedId] = useState(null);
  const [modulosEmpresa, setModulosEmpresa] = useState({});
  const [modulosEmpresaLoading, setModulosEmpresaLoading] = useState(false);
  const [activeTab, setActiveTab] = useState(() => {
    const tabUrl = searchParams.get('tab');
    return tabUrl && tabUrl !== HUB_TAB_NOTAS_BLOQUEADA ? tabUrl : 'overview';
  });
  const [faturamentoPreset, setFaturamentoPreset] = useState(null);
  const [caixaResumo, setCaixaResumo] = useState(null);
  const [caixaResumoLoading, setCaixaResumoLoading] = useState(false);
  const [railExpanded, setRailExpanded] = useState(true);
  /* Drawer da carteira — só tem efeito no layout B e no mobile, onde o
     explorer sai da grade e entra sobreposto (DESIGN §11.4). Nos layouts A e
     C a coluna está sempre lá e este estado é ignorado pelo CSS. */
  const [drawerAberto, setDrawerAberto] = useState(false);

  /* Empresas abertas — só os ids, na ordem em que foram visitadas. A faixa
     de abas responde «em quais empresas estou trabalhando»; os MÓDULOS
     seguem nos chips da faixa ②, em todos os layouts. Vive só na sessão. */
  const [empresasAbertas, setEmpresasAbertas] = useState([]);
  const mostrarMock = ambienteDemo;
  const { pronta: receitaPronta, loading: receitaLoading } = useReceitaConexao();
  const [regimeAtivo, setRegimeAtivo] = useState(() => {
    if (typeof window === 'undefined') return 'todos';
    try {
      const v = localStorage.getItem(REGIME_STORAGE_KEY);
      return REGIMES.some((r) => r.id === v) ? v : 'todos';
    } catch (_) { return 'todos'; }
  });
  /** Busca nome ou nº pasta no rail expandido. */
  const [buscaRail, setBuscaRail] = useState('');
  /** Card Desenvolvimento. */
  const [devMenuAberto, setDevMenuAberto] = useState(false);
  const [devMenuPos, setDevMenuPos] = useState(null);
  const devMenuRef = useRef(null);
  const [ordem, setOrdem] = useState(() => {
    if (typeof window === 'undefined') return [];
    try { return JSON.parse(localStorage.getItem(ORDER_STORAGE_KEY) || '[]'); } catch (_) { return []; }
  });

  function selecionarRegime(id) {
    setRegimeAtivo(id);
    try { localStorage.setItem(REGIME_STORAGE_KEY, id); } catch (_) {}
  }

  function trocarView(v) {
    setView(v);
    try { localStorage.setItem(VIEW_STORAGE_KEY, v); } catch (_) {}
  }

  function voltarCarteira() {
    setView('lista');
    setSelectedId(null);
    setDrawerAberto(false);
    router.replace('/empresas-hub?overview=1', { scroll: false });
  }

  function trocarQuadroSub(v) {
    setQuadroSub(v);
    setEditandoTituloQuadro(false);
    try { localStorage.setItem(QUADRO_SUB_STORAGE_KEY, v); } catch (_) {}
  }

  function salvarTituloQuadroLivre() {
    const t = tituloQuadroRascunho.trim() || 'Quadro Livre';
    setQuadroLivreTitulo(t);
    setEditandoTituloQuadro(false);
    try { localStorage.setItem(QUADRO_LIVRE_TITULO_KEY, t); } catch (_) {}
  }

  function iniciarEdicaoTituloQuadro(e) {
    e.stopPropagation();
    e.preventDefault();
    setTituloQuadroRascunho(quadroLivreTitulo);
    setEditandoTituloQuadro(true);
  }

  useEffect(() => {
    try {
      const stored = localStorage.getItem(RAIL_STORAGE_KEY);
      if (stored !== null) setRailExpanded(stored === 'true');
    } catch (_) {}
  }, []);

  // 📱 mobile: sempre começa no modo LISTA (master-detail) — evita abrir preso no detalhe
  useEffect(() => {
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 640px)').matches) {
      setRailExpanded(true);
    }
  }, []);

  /**
   * O explorer está sobreposto? Vale no layout B e em qualquer layout no
   * mobile — é onde a coluna sai da grade e vira drawer.
   *
   * Ler `data-layout` aqui não fere a regra do DOM único (DESIGN §11.4): a
   * regra proíbe *renderizar* diferente por layout, não proíbe o mesmo botão
   * saber se fecha um drawer ou recolhe uma coluna.
   */
  function explorerEhDrawer() {
    if (typeof window === 'undefined') return false;
    const layout = document.documentElement.getAttribute('data-layout') || 'a';
    return layout === 'b' || window.matchMedia('(max-width: 640px)').matches;
  }

  function toggleRail() {
    // Sobreposto: o chevron fecha o drawer em vez de recolher a coluna —
    // recolher deixaria a faixa de ícones flutuando por cima do conteúdo.
    if (explorerEhDrawer()) {
      setDrawerAberto(false);
      return;
    }
    setRailExpanded((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(RAIL_STORAGE_KEY, String(next));
      } catch (_) {}
      return next;
    });
  }

  async function recarregarQuadro() {
    try {
      const q = await contabilService.getQuadro();
      setQuadro(Array.isArray(q) ? q : []);
      return q;
    } catch (_) {
      setQuadro([]);
      return [];
    }
  }

  async function handleEmpresaExcluida() {
    await recarregarQuadro();
    setSelectedId(null);
    setActiveTab('overview');
    setCaixaResumo(null);
    router.replace('/empresas-hub?overview=1', { scroll: false });
  }

  // Carrega a carteira usando o cache SWR (stale-while-revalidate de 45s), com retry.
  // Só marca "Nenhuma empresa" depois de confirmar no servidor; erro vira estado próprio.
  const carregarCarteira = useCallback(async () => {
    setQuadroErro(false);
    for (let i = 0; i < 3; i++) {
      try {
        const q = await contabilService.getQuadro();
        setQuadro(Array.isArray(q) ? q : []);
        setQuadroErro(false);
        setCarteiraConfirmada(true);
        return;
      } catch (err) {
        if (err?.isAuthError) { setCarteiraConfirmada(true); return; }
        if (i < 2) await new Promise((r) => setTimeout(r, 700 * (i + 1)));
      }
    }
    setQuadro((prev) => (prev == null ? [] : prev));
    setQuadroErro(true);
    setCarteiraConfirmada(true);
  }, []);

  useEffect(() => {
    if (authLoading || !token) return;
    setCarteiraConfirmada(false);
    carregarCarteira();
  }, [token, authLoading, carregarCarteira]);

  // Todos os cartões (sem filtro de carteira) — usado pra contar nas abas e pra busca por URL.
  const cartoesTodosBruto = useMemo(() => {
    const base = (quadro || []).flatMap((c) => c.cartoes || []).filter((c) => c.empresa_id);
    if (!ordem.length) return base;
    const pos = new Map(ordem.map((id, i) => [String(id), i]));
    return base
      .map((c, i) => ({ c, i }))
      .sort((a, b) => {
        const pa = pos.has(String(a.c.id)) ? pos.get(String(a.c.id)) : Infinity;
        const pb = pos.has(String(b.c.id)) ? pos.get(String(b.c.id)) : Infinity;
        return pa - pb || a.i - b.i;
      })
      .map((x) => x.c);
  }, [quadro, ordem]);

  const cartoesTodos = useMemo(
    () => filtrarCartoesPorMock(cartoesTodosBruto, mostrarMock)
      .filter((c) => (c.status_cliente || 'ativo') !== 'inativo'),
    [cartoesTodosBruto, mostrarMock],
  );

  // Cartões visíveis no rail: regime ∩ busca (contagem do select ignora a busca).
  const cartoes = useMemo(() => {
    const porRegime = filtrarPorRegime(cartoesTodos, regimeAtivo);
    const q = buscaRail.trim();
    if (!q) return porRegime;
    return porRegime.filter((c) => cartaoMatchBusca(c, q));
  }, [cartoesTodos, regimeAtivo, buscaRail]);

  const contagemPorRegime = useMemo(() => {
    const m = Object.fromEntries(REGIMES.map((reg) => [reg.id, cartoesTodos.filter((c) => cartaoMatchRegime(c, reg.id)).length]));
    return m;
  }, [cartoesTodos]);

  // move uma empresa para cima (-1) ou para baixo (+1) e persiste a ordem no navegador.
  // Usa cartoesTodos pra preservar a ordem global (não só a carteira filtrada).
  const moverEmpresa = useCallback((id, dir) => {
    const ids = cartoesTodos.map((c) => String(c.id));
    const i = ids.indexOf(String(id));
    const j = i + dir;
    if (i < 0 || j < 0 || j >= ids.length) return;
    const next = [...ids];
    [next[i], next[j]] = [next[j], next[i]];
    setOrdem(next);
    try { localStorage.setItem(ORDER_STORAGE_KEY, JSON.stringify(next)); } catch (_) { /* ignore */ }
  }, [cartoesTodos]);

  useEffect(() => {
    if (!cartoesTodos.length || urlApplied.current) return;
    const emp = searchParams.get('empresa');
    const tab = searchParams.get('tab');

    // Empresa da URL pode aplicar já; a aba espera entitlements (evita rejeitar ?tab=simples antes dos módulos).
    if (emp) {
      const found = cartaoPorEmpresaId(cartoesTodos, emp);
      if (found) {
        setSelectedId(found.id);
        if (regimeAtivo !== 'todos' && !cartaoMatchRegime(found, regimeAtivo)) {
          selecionarRegime('todos');
        }
        if (!modulosLoading) {
          if (tab) {
            const tabNorm = tab === HUB_TAB_NOTAS_BLOQUEADA ? 'config' : tab;
            const permitidas = tabsParaEmpresa(found);
            setActiveTab(
              permitidas.some((t) => t.id === tabNorm)
                ? tabNorm
                : resolverAbaAoTrocar(tabNorm, found),
            );
          }
          urlApplied.current = true;
          setNavegacaoInicialPronta(true);
        }
        return;
      }
    }

    // Sem empresa na URL, a entrada é o dashboard da carteira. Nenhum cliente
    // é escolhido implicitamente: seleção passa a ser uma ação consciente.
    setSelectedId(null);
    if (modulosLoading) return;
    urlApplied.current = true;
    setNavegacaoInicialPronta(true);
  }, [cartoesTodos, searchParams, regimeAtivo, tenantModulos, modulosLoading]);

  useEffect(() => {
    if (searchParams.get('overview') !== '1') return;
    setView('lista');
    setSelectedId(null);
    setDrawerAberto(false);
  }, [searchParams]);

  useEffect(() => {
    if (!cartoes.length || !selectedId) return;
    const stillVisible = cartoes.some((c) => String(c.id) === String(selectedId));
    if (stillVisible) return;
    // Empresa existe na carteira mas está oculta pelo filtro — não troca (ex.: abriu pelo Pipeline).
    const existsGlobal = cartoesTodos.some((c) => String(c.id) === String(selectedId));
    if (existsGlobal) return;
    setSelectedId(cartoes[0].id);
  }, [cartoes, cartoesTodos, selectedId]);

  // Após F5 / troca de empresa: centraliza o card ativo no scroll do rail esquerdo.
  const railIdsKey = useMemo(() => cartoes.map((c) => c.id).join(','), [cartoes]);
  useEffect(() => {
    if (!selectedId || !railExpanded || !carteiraConfirmada || !railIdsKey) return;

    let cancelled = false;
    let raf1 = 0;
    let raf2 = 0;
    const centralizar = () => {
      if (cancelled) return;
      const container = railListRef.current;
      if (!container) return;
      const row = container.querySelector(`[data-rail-id="${CSS.escape(String(selectedId))}"]`);
      if (!row) return;
      const cRect = container.getBoundingClientRect();
      const rRect = row.getBoundingClientRect();
      const delta =
        rRect.top - cRect.top + container.scrollTop
        - container.clientHeight / 2
        + rRect.height / 2;
      container.scrollTo({ top: Math.max(0, delta), behavior: 'smooth' });
    };

    // Espera o DOM pintar a lista (carteira / URL) antes de medir.
    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(centralizar);
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
    };
  }, [selectedId, railIdsKey, carteiraConfirmada, railExpanded, regimeAtivo]);

  useEffect(() => {
    if (!selectedId || mostrarMock) return;
    const sel = cartoesTodosBruto.find((c) => String(c.id) === String(selectedId));
    if (sel && cartaoEhSandbox(sel)) {
      setSelectedId(cartoesTodos[0]?.id ?? null);
      setActiveTab('config');
    }
  }, [mostrarMock, selectedId, cartoesTodosBruto, cartoesTodos]);

  const selected = useMemo(
    () => cartoesTodos.find((c) => String(c.id) === String(selectedId)) || null,
    [cartoesTodos, selectedId]
  );

  useEffect(() => {
    const atual = selected ? nomeEmpresaComNumero(selected) : 'Visão geral';
    window.dispatchEvent(new CustomEvent('ci-breadcrumb', {
      detail: { section: 'Meus clientes', current: atual },
    }));
  }, [selected]);
  useEffect(() => {
    const empresaId = selected?.empresa_id;
    if (!empresaId || mostrarMock) {
      setModulosEmpresa({});
      // A consulta anterior pode ter sido cancelada ao identificar o demo.
      // Nesse caso seu finally não atualiza mais o estado deste efeito.
      setModulosEmpresaLoading(false);
      return undefined;
    }
    let ativo = true;
    setModulosEmpresaLoading(true);
    setModulosEmpresa({});
    contabilService.getModulosImplementacaoEmpresa(empresaId)
      .then((res) => { if (ativo) setModulosEmpresa(res?.modulos || {}); })
      .catch(() => { if (ativo) setModulosEmpresa({}); })
      .finally(() => { if (ativo) setModulosEmpresaLoading(false); });
    return () => { ativo = false; };
  }, [selected?.empresa_id, mostrarMock]);
  const tabs = useMemo(
    () => tabsParaEmpresa(selected).map((tab) => ({
      ...tab,
      bloqueado: HUB_MODULOS_IMPLEMENTACAO.has(tab.id)
        ? (!ambienteDemo && modulosEmpresa[tab.id] !== 'ATIVO')
        : (HUB_TAB_MODULO[tab.id] ? !tenantTemModulo(tenantModulos, HUB_TAB_MODULO[tab.id]) : false),
    })),
    [selected, tenantModulos, modulosEmpresa, ambienteDemo]
  );
  const tabsPrincipais = useMemo(
    () => tabs.filter((t) => !HUB_TABS_DESENVOLVIMENTO.includes(t.id)),
    [tabs]
  );
  const tabsDev = useMemo(
    () => tabs.filter((t) => HUB_TABS_DESENVOLVIMENTO.includes(t.id)),
    [tabs]
  );
  /** Aba efetiva pode apontar para módulo sem entitlement, mas nesse caso renderiza somente o gate. */
  const moduloInicializando = modulosLoading || modulosEmpresaLoading || !navegacaoInicialPronta;
  const abaRaw = moduloInicializando
    ? activeTab
    : tabs.some((t) => t.id === activeTab) ? activeTab : (tabs.some((t) => t.id === 'overview') ? 'overview' : 'config');
  /** Notas bloqueada no card Desenvolvimento — não renderiza painel. */
  const abaEfetiva = abaRaw === HUB_TAB_NOTAS_BLOQUEADA ? 'config' : abaRaw;
  const moduloAtual = tabs.find((t) => t.id === abaEfetiva) || null;
  const moduloBloqueado = Boolean(moduloAtual?.bloqueado);
  const devAbaAtiva = tabsDev.some((t) => t.id === abaEfetiva);

  /* Empresa visitada entra na faixa de abas e continua ali a um clique. */
  useEffect(() => {
    if (!selectedId) return;
    setEmpresasAbertas((prev) =>
      prev.some((id) => String(id) === String(selectedId)) ? prev : [...prev, selectedId],
    );
  }, [selectedId]);

  /** Abas de empresa com o rótulo resolvido. */
  const empresasAbertasRender = useMemo(
    () =>
      empresasAbertas
        .map((id) => {
          const cartao = cartoesTodos.find((c) => String(c.id) === String(id));
          if (!cartao) return null;
          return {
            cartaoId: id,
            numero: cartao.numero_empresa || null,
            nome: cartao.nome_fantasia || cartao.razao_social || '—',
            titulo: nomeEmpresaComNumero(cartao),
          };
        })
        .filter(Boolean),
    [empresasAbertas, cartoesTodos],
  );

  /** «+» do dropdown: abre a empresa já no módulo escolhido. */
  function abrirEmpresaNoModulo(cartaoId, tabId) {
    const cartao = cartoesTodos.find((c) => String(c.id) === String(cartaoId));
    if (!cartao) return;
    setSelectedId(cartaoId);
    setActiveTab(tabId);
    setDrawerAberto(false);
    router.replace(hubUrl({ tab: tabId, empresa: cartao.empresa_id }), { scroll: false });
  }

  function fecharEmpresaAba(cartaoId) {
    const resto = empresasAbertas.filter((id) => String(id) !== String(cartaoId));
    const fechouEmpresaAtiva = String(cartaoId) === String(selectedId);

    // O updater de estado precisa ser puro: navegar daqui de dentro fazia o
    // Router atualizar enquanto o React ainda renderizava EmpresaHub.
    setEmpresasAbertas(resto);

    // Fechou a que estava aberta? A navegação acontece depois do cálculo do
    // próximo estado, ainda no evento do usuário — nunca durante render.
    if (fechouEmpresaAtiva && resto.length) {
      trocarEmpresa(resto[resto.length - 1]);
    }
  }

  // Deep link ?tab=notas → Configuração (estado + reescreve URL).
  useEffect(() => {
    const tabUrl = searchParams.get('tab');
    if (activeTab !== HUB_TAB_NOTAS_BLOQUEADA && tabUrl !== HUB_TAB_NOTAS_BLOQUEADA) return;
    if (activeTab === HUB_TAB_NOTAS_BLOQUEADA) setActiveTab('config');
    if (!selected || tabUrl !== HUB_TAB_NOTAS_BLOQUEADA) return;
    const ano = searchParams.get('ano');
    const mes = searchParams.get('mes');
    router.replace(
      hubUrl({
        tab: 'config',
        empresa: selected.empresa_id,
        ...(ano ? { ano } : {}),
        ...(mes ? { mes } : {}),
      }),
      { scroll: false },
    );
  }, [activeTab, selected, searchParams, router]);

  useEffect(() => {
    if (!devMenuAberto) return;
    function onPointerDown(e) {
      if (devMenuRef.current && !devMenuRef.current.contains(e.target)) {
        setDevMenuAberto(false);
      }
    }
    function onKey(e) {
      if (e.key === 'Escape') setDevMenuAberto(false);
    }
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [devMenuAberto]);

  useEffect(() => {
    setDevMenuAberto(false);
  }, [selectedId]);

  // Gate e-CAC só com Receita pronta + mensagens reais. Sem Serpro / empresa MOCK / não sincronizado
  // → não trava as outras abas (Caraguá sem contrato ficava presa na caixa postal).
  const caixaBloqueado = useMemo(() => {
    if (cartaoEhSandbox(selected)) return false;
    if (receitaLoading || !receitaPronta) return false;
    if (caixaResumo?.serproNaoConfigurado) return false;
    if (caixaResumo?.sincronizado === false) return false;
    return !!caixaResumo?.bloqueado && (caixaResumo?.totalNaoLidas || 0) > 0;
  }, [selected, receitaPronta, receitaLoading, caixaResumo]);

  const carregarCaixaResumo = useCallback(async (empresaId, { force = false } = {}) => {
    if (!empresaId || !token) return;
    // Sem módulo caixa_postal: não chama API (evita 403) e não bloqueia outras abas.
    if (!tenantTemModulo(tenantModulos, 'caixa_postal')) {
      setCaixaResumo(null);
      return;
    }
    setCaixaResumoLoading(true);
    try {
      const resumo = await contabilService.getCaixaPostalResumo(empresaId, { force });
      setCaixaResumo(resumo);
    } catch (_) {
      setCaixaResumo(null);
    } finally {
      setCaixaResumoLoading(false);
    }
  }, [token, tenantModulos]);

  useEffect(() => {
    if (!selected?.empresa_id || !token || authLoading) return;
    // Load automático ao trocar de empresa: usa o cache SWR (sem force).
    carregarCaixaResumo(selected.empresa_id);
    // Agregador: 1 request prima o cache (empresa+cert+apuração+dctf+auditoria+mit) na
    // competência default (mês anterior, = o load inicial dos cards) → os cards leem do cache
    // quente em vez de disparar ~6 requests. Best-effort: não trava e cai no fetch individual.
    const ref = competenciaReferencia();
    contabilService.getEmpresaHubBootstrap(selected.empresa_id, String(ref.ano), String(ref.mes));
  }, [selected?.empresa_id, token, authLoading, carregarCaixaResumo]);

  function irParaCaixaPostal() {
    if (!selected) return;
    setActiveTab('caixa-postal');
    router.replace(
      hubUrl({ tab: 'caixa-postal', empresa: selected.empresa_id }),
      { scroll: false }
    );
  }

  function selecionarTab(tabId) {
    if (tabId === HUB_TAB_NOTAS_BLOQUEADA) return;
    if (caixaBloqueado && tabId !== 'caixa-postal') return;
    setActiveTab(tabId);
    if (selected) {
      const ano = searchParams.get('ano');
      const mes = searchParams.get('mes');
      router.replace(
        hubUrl({
          tab: tabId,
          empresa: selected.empresa_id,
          ...(ano ? { ano } : {}),
          ...(mes ? { mes } : {}),
        }),
        { scroll: false }
      );
    }
  }

  useEffect(() => {
    if (selected && !tabs.some((t) => t.id === activeTab)) {
      setActiveTab(resolverAbaAoTrocar(activeTab, selected));
    }
  }, [selected, tabs, activeTab, tenantModulos]);

  function trocarEmpresa(nextId) {
    if (nextId == null || nextId === '') return;
    // Escolheu a empresa: o drawer cumpriu o papel e sai da frente (layout B
    // e mobile). Nos layouts com coluna fixa isto é inócuo.
    setDrawerAberto(false);
    // 📱 mobile: tocar numa empresa abre o detalhe em tela cheia (master-detail)
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 640px)').matches) {
      setRailExpanded(false);
    }
    if (String(nextId) === String(selectedId)) return;
    const next = cartoes.find((c) => String(c.id) === String(nextId));
    if (!next) return;
    const nextTab = resolverAbaAoTrocar(activeTab, next);
    setSelectedId(next.id);
    setCaixaResumo(null);
    setActiveTab(nextTab);
    router.replace(
      hubUrl({ tab: nextTab, empresa: next.empresa_id }),
      { scroll: false }
    );
  }

  // Clique num card do Pipeline → abre a empresa no modo LISTA (usa cartoesTodos p/ achar
  // mesmo que ela esteja filtrada fora do rail; empresaId do pipeline = empresas.id).
  function abrirEmpresaLista(empresaId) {
    const alvo = cartaoPorEmpresaId(cartoesTodos, empresaId);
    if (!alvo) return;

    // Garante que o cartão apareça no rail (mesma lógica da URL ?empresa=).
    if (regimeAtivo !== 'todos' && !cartaoMatchRegime(alvo, regimeAtivo)) {
      selecionarRegime('todos');
    }

    const nextTab = resolverAbaAoTrocar(activeTab, alvo);
    setView('lista');
    try { localStorage.setItem(VIEW_STORAGE_KEY, 'lista'); } catch (_) { /* ignore */ }
    setSelectedId(alvo.id);
    setCaixaResumo(null);
    setActiveTab(nextTab);
    router.replace(hubUrl({ tab: nextTab, empresa: alvo.empresa_id }), { scroll: false });
  }

  const regimeKey = selected?.regime_tributario || 'lucro_presumido';
  const loading = quadro === null;

  if (authLoading) {
    return (
      <div className="eh-wrap">
        <HubLoadingCentro text="Carregando…" />
      </div>
    );
  }

  if (!token) {
    return <LoginPrompt />;
  }

  const viewSeg = (
    <HubViewSeg
      view={view}
      onTrocarView={trocarView}
    />
  );

  return (
    <div className="eh-wrap">
      {view === 'lista' ? (
        <HubCompetenciaProvider empresaId={selected?.empresa_id} regimeKey={regimeKey} cartoes={cartoesTodos}>
        <div
          className={`eh-split${railExpanded ? '' : ' eh-split--explorer-recolhido'}${
            drawerAberto ? ' eh-split--drawer' : ''
          }`}
        >
          <HubExplorer
            cartoes={cartoes}
            cartoesTodos={cartoesTodos}
            selectedId={selectedId}
            /* Drawer aberto sempre mostra a lista completa — nome, regime e
               semáforo. Abrir a carteira sobreposta só para ver uma coluna de
               números não serve para escolher empresa. */
            expandido={railExpanded || drawerAberto}
            onToggle={toggleRail}
            onSelect={trocarEmpresa}
            onMover={moverEmpresa}
            regimes={REGIMES}
            regimeAtivo={regimeAtivo}
            contagemPorRegime={contagemPorRegime}
            onTrocarRegime={selecionarRegime}
            busca={buscaRail}
            onBuscar={setBuscaRail}
            listRef={railListRef}
            carregando={loading || (!carteiraConfirmada && !cartoes.length)}
            erro={carteiraConfirmada && !!quadroErro}
            onRecarregar={carregarCarteira}
            rotuloIcone={rotuloRailIcon}
          />

          {/* Véu do drawer: no DOM sempre, visível só quando o layout põe o
              explorer sobreposto E ele está aberto (CSS decide, não o React). */}
          <button
            type="button"
            className="eh-hub-scrim"
            aria-label="Fechar carteira"
            tabIndex={drawerAberto ? 0 : -1}
            onClick={() => setDrawerAberto(false)}
          />

          <section className="eh-panel">
            {!selected ? (
              <CarteiraDashboard
                clientes={cartoesTodos}
                loading={loading}
                erro={carteiraConfirmada && quadroErro}
                onRetry={carregarCarteira}
                onSelect={trocarEmpresa}
                onOpenQuadro={() => trocarView('quadro')}
              />
            ) : (
              <HubFiscalChromeProvider>
                <button
                  type="button"
                  className="eh-emp__voltar-mobile"
                  onClick={() => setRailExpanded(true)}
                  aria-label="Voltar para a lista de empresas"
                >
                  ← Empresas
                </button>
                <header className="eh-hero">
                  <div className="eh-hero__id">
                    <span className="eh-hero__icon" aria-hidden="true">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="3" y="7" width="18" height="13" rx="2" /><path d="M8 7V5h8v2" /></svg>
                    </span>
                    <div className="eh-hero__copy">
                      <h1>{selected.razao_social || selected.nome_fantasia || nomeEmpresa(selected)}</h1>
                      {['PF', 'PF_CEI'].includes(selected.tipo_pessoa) ? (
                        <p>CPF <b>{formatCpf(selected.cpf)}</b></p>
                      ) : (
                        <p>CNPJ <b>{formatCnpj(selected.cnpj)}</b></p>
                      )}
                    </div>
                  </div>
                  {!['PF', 'PF_CEI'].includes(selected.tipo_pessoa) ? (
                    <>
                      <HubEmpresaBolinhasRail empresaId={selected.empresa_id} />
                      <HubRecorte />
                    </>
                  ) : null}
                  <button type="button" className="eh-hero__voltar" onClick={voltarCarteira}>
                    ← Voltar à carteira
                  </button>
                </header>

                {/* Faixa de EMPRESAS abertas. A grade do painel a posiciona
                    depois da navegação interna do módulo, imediatamente antes
                    do conteúdo, em todos os layouts. */}
                <HubFileTabs
                  empresas={empresasAbertasRender}
                  cartaoAtivoId={selectedId}
                  onAtivar={trocarEmpresa}
                  onFechar={fecharEmpresaAba}
                  carteira={cartoes}
                  modulos={tabsPrincipais}
                  moduloAtivo={abaEfetiva}
                  onEscolher={abrirEmpresaNoModulo}
                />

                <nav className="eh-tabs ui-scroll-x" aria-label="Módulos da empresa">
                  {/* Abre a carteira quando ela está sobreposta (layout B e
                      mobile). O CSS esconde nos layouts com coluna fixa. */}
                  <button
                    type="button"
                    className="eh-drawer-btn"
                    onClick={() => setDrawerAberto((v) => !v)}
                    aria-expanded={drawerAberto}
                    aria-label="Abrir carteira de empresas"
                    title="Carteira de empresas"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <line x1="3" y1="6" x2="21" y2="6" />
                      <line x1="3" y1="12" x2="21" y2="12" />
                      <line x1="3" y1="18" x2="21" y2="18" />
                    </svg>
                  </button>
                  {tabsPrincipais.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className={`eh-tab${t.id === abaEfetiva ? ' on' : ''}${t.preview ? ' eh-tab--preview' : ''}${t.bloqueado ? ' eh-tab--implementacao' : ''}${caixaBloqueado && t.id !== 'caixa-postal' ? ' eh-tab--bloqueada' : ''}`}
                      onClick={() => selecionarTab(t.id)}
                      title={
                        caixaBloqueado && t.id !== 'caixa-postal'
                          ? 'Leia as mensagens da Caixa Postal RFB antes de continuar'
                          : undefined
                      }
                    >
                      {iconeModulo(t.id)}
                      {t.label}
                      {t.bloqueado ? <span className="eh-tab__lock" title="Implementação necessária"><IconLock size={12} /></span> : null}
                      {t.id === 'caixa-postal' && (caixaResumo?.totalNaoLidas || 0) > 0 ? (
                        <span className="eh-tab__badge-caixa">{caixaResumo.totalNaoLidas}</span>
                      ) : null}
                      {t.simulacao ? (
                        <span className="eh-tab__badge-sim" title="ESOCIAL_MOCK=true — nenhum lote vai à Receita">mock</span>
                      ) : null}
                      {t.preview ? <span className="eh-tab__badge">em validação</span> : null}
                    </button>
                  ))}
                  {tabsDev.length > 0 ? (
                    <div className="eh-tab-dev" ref={devMenuRef}>
                      <button
                        type="button"
                        className={`eh-tab eh-tab--dev${devAbaAtiva ? ' on' : ''}${caixaBloqueado ? ' eh-tab--bloqueada' : ''}`}
                        aria-expanded={devMenuAberto}
                        aria-haspopup="menu"
                        aria-controls="eh-tab-dev-menu"
                        onClick={(evento) => {
                          if (caixaBloqueado) return;
                          const rect = evento.currentTarget.getBoundingClientRect();
                          setDevMenuPos({ top: rect.bottom + 4, left: rect.left });
                          setDevMenuAberto((v) => !v);
                        }}
                        title={
                          caixaBloqueado
                            ? 'Leia as mensagens da Caixa Postal RFB antes de continuar'
                            : 'Módulos em desenvolvimento'
                        }
                      >
                        <IconAlertTriangle />
                        Desenvolvimento
                        <span className="eh-tab-dev__chev" aria-hidden="true">▾</span>
                      </button>
                      {devMenuAberto ? (
                        <div
                          id="eh-tab-dev-menu"
                          className="eh-tab-dev__card"
                          role="menu"
                          aria-label="Módulos em desenvolvimento"
                          style={devMenuPos ? { position: 'fixed', top: devMenuPos.top, left: devMenuPos.left } : undefined}
                        >
                          {tabsDev.map((t) => {
                            const notasBloqueada = t.id === HUB_TAB_NOTAS_BLOQUEADA;
                            return (
                              <button
                                key={t.id}
                                type="button"
                                role="menuitem"
                                disabled={notasBloqueada}
                                aria-disabled={notasBloqueada || undefined}
                                title={
                                  notasBloqueada
                                    ? 'Em desenvolvimento — acesso bloqueado'
                                    : undefined
                                }
                                className={`eh-tab-dev__item${t.id === abaEfetiva ? ' on' : ''}${t.preview ? ' eh-tab--preview' : ''}${notasBloqueada ? ' eh-tab-dev__item--disabled' : ''}`}
                                onClick={() => {
                                  if (notasBloqueada) return;
                                  setDevMenuAberto(false);
                                  selecionarTab(t.id);
                                }}
                              >
                                <span className="eh-tab-dev__item-label">{t.label}</span>
                                {t.preview ? (
                                  <span className="eh-tab__badge">em validação</span>
                                ) : null}
                              </button>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </nav>

                <HubFiscalModuleStrip />

                <CaixaPostalGateModal
                  aberto={caixaBloqueado && abaEfetiva !== 'caixa-postal' && !caixaResumoLoading}
                  totalNaoLidas={caixaResumo?.totalNaoLidas || 0}
                  mensagens={caixaResumo?.mensagens || []}
                  razaoSocial={selected?.razao_social || selected?.nome_fantasia || ''}
                  onAbrirCaixaPostal={irParaCaixaPostal}
                />

                <div
                  className={`eh-body${
                    abaEfetiva === 'config'
                      ? ' eh-body--embed'
                      : abaEfetiva === 'mei'
                        ? ' eh-body--mei'
                        : abaEfetiva === 'simples'
                        ? ' eh-body--simples'
                        : abaEfetiva === 'lucro'
                          ? ' eh-body--lucro'
                          : abaEfetiva === 'auditoria'
                            ? ' eh-body--auditoria'
                          : abaEfetiva === 'auditoria-fiscal'
                            ? ' eh-body--auditoria-fiscal'
                          : abaEfetiva === 'classificacao-produtos'
                            ? ' eh-body--classificacao-produtos'
                          : abaEfetiva === 'comunicados'
                            ? ' eh-body--comunicados'
                          : abaEfetiva === 'contabilidade'
                            ? ' eh-body--contabilidade'
                            : abaEfetiva === 'faturamento'
                              ? ' eh-body--faturamento'
                              : abaEfetiva === 'reforma'
                                ? ' eh-body--reforma'
                              : abaEfetiva === 'situacao'
                                ? ' eh-body--situacao'
                                : abaEfetiva === 'caixa-postal'
                                  ? ' eh-body--caixa-postal'
                                  : abaEfetiva === 'esocial'
                                  ? ' eh-body--esocial'
                                  : abaEfetiva === 'notas'
                                    ? ' eh-body--notas'
                                    : ''
                  }`}
                >
                  {moduloInicializando ? (
                    <HubLoadingCentro text="Carregando módulo…" />
                  ) : moduloBloqueado ? (
                    <ModuloImplementacaoCard
                      modulo={moduloAtual}
                      onSolicitar={() => router.push('/suporte')}
                    />
                  ) : abaEfetiva === 'overview' ? (
                    <EmpresaVisaoGeral
                      key={selected.empresa_id || selected.id}
                      cartao={selected}
                      onNavigate={selecionarTab}
                    />
                  ) : abaEfetiva === 'config' ? (
                    <EmpresaCardDetail
                      key={selected.id}
                      cartao={selected}
                      embedded
                      apenasComentarios
                      onEtiquetasChange={recarregarQuadro}
                      onEmpresaExcluida={handleEmpresaExcluida}
                      abrirQsaAoCarregar={searchParams.get('foco') === 'qsa' && String(selected.empresa_id) === searchParams.get('empresa')}
                      onClose={() => { setSelectedId(null); recarregarQuadro(); }}
                    />
                  ) : abaEfetiva === 'mei' ? (
                    <Suspense fallback={<HubLoadingCentro text="Carregando MEI…" />}>
                      <MeiPanel
                        key={selected.empresa_id}
                        embedded
                        empresaIdFixo={selected.empresa_id}
                        cartao={selected}
                        onIrConfiguracao={() => setActiveTab('config')}
                      />
                    </Suspense>
                  ) : abaEfetiva === 'simples' ? (
                    <Suspense fallback={<HubLoadingCentro text="Carregando Simples Nacional…" />}>
                      <SimplesNacionalPanel
                        key={selected.empresa_id}
                        embedded
                        empresaIdFixo={selected.empresa_id}
                        cartao={selected}
                        onIrConfiguracao={() => setActiveTab('config')}
                      />
                    </Suspense>
                  ) : abaEfetiva === 'lucro' ? (
                    <Suspense fallback={<HubLoadingCentro text="Carregando Lucro Presumido…" />}>
                      <LucroPresumidoPanel
                        key={selected.empresa_id}
                        embedded
                        empresaIdFixo={selected.empresa_id}
                        cartao={selected}
                        onIrConfiguracao={() => setActiveTab('config')}
                        onIrFaturamento={(preset) => {
                          setFaturamentoPreset(preset || null);
                          setActiveTab('faturamento');
                        }}
                      />
                    </Suspense>
                  ) : abaEfetiva === 'auditoria' ? (
                    <Suspense fallback={<HubLoadingCentro text="Carregando Auditoria…" />}>
                      <AuditoriaHubComRefresh
                        key={`${selected.empresa_id}-aud`}
                        empresaId={selected.empresa_id}
                        cartao={selected}
                        onIrConfiguracao={() => setActiveTab('config')}
                        onIrFaturamento={(preset) => {
                          setFaturamentoPreset(preset || null);
                          setActiveTab('faturamento');
                        }}
                      />
                    </Suspense>
                  ) : abaEfetiva === 'reforma' ? (
                    <Suspense fallback={<HubLoadingCentro text="Carregando Reforma Tributária…" />}>
                      {selected?.regime_tributario === 'mei' ? (
                        <ReformaMeiPanel
                          key={`mei-${selected.empresa_id}`}
                          embedded
                          empresaIdFixo={selected.empresa_id}
                        />
                      ) : (
                        <ReformaPanel
                          key={selected.empresa_id}
                          embedded
                          empresaIdFixo={selected.empresa_id}
                          cartao={selected}
                          carteira={cartoesTodos}
                        />
                      )}
                    </Suspense>
                  ) : abaEfetiva === 'auditoria-fiscal' ? (
                    <Suspense fallback={<HubLoadingCentro text="Carregando Auditoria Fiscal…" />}>
                      <AuditoriaFiscalPanel
                        key={selected.empresa_id}
                        embedded
                        empresaIdFixo={selected.empresa_id}
                        cartao={selected}
                      />
                    </Suspense>
                  ) : abaEfetiva === 'classificacao-produtos' ? (
                    <Suspense fallback={<HubLoadingCentro text="Carregando Classificação de Produtos…" />}>
                      <ClassificacaoProdutosPanel
                        key={selected.empresa_id}
                        embedded
                        empresaIdFixo={selected.empresa_id}
                        cartao={selected}
                      />
                    </Suspense>
                  ) : abaEfetiva === 'comunicados' ? (
                    <Suspense fallback={<HubLoadingCentro text="Carregando Central de Comunicados…" />}>
                      <ComunicadosPanel
                        key={`comunicados-${selected.empresa_id}`}
                        embedded
                        empresaIdFixo={selected.empresa_id}
                        cartao={selected}
                      />
                    </Suspense>
                  ) : abaEfetiva === 'contabilidade' ? (
                    <Suspense fallback={<HubLoadingCentro text="Carregando Contabilidade…" />}>
                      <ContabilidadePanel
                        key={selected.empresa_id}
                        embedded
                        empresaIdFixo={selected.empresa_id}
                        cartao={selected}
                      />
                    </Suspense>
                  ) : abaEfetiva === 'faturamento' ? (
                    <Suspense fallback={<HubLoadingCentro text="Carregando Faturamento…" />}>
                      <FaturamentoPanel
                        key={selected.empresa_id}
                        embedded
                        empresaIdFixo={selected.empresa_id}
                        cartao={selected}
                        competenciaPreset={faturamentoPreset}
                        onCompetenciaPresetConsumido={() => setFaturamentoPreset(null)}
                      />
                    </Suspense>
                  ) : abaEfetiva === 'situacao' ? (
                    <Suspense fallback={<HubLoadingCentro text="Carregando Situação fiscal…" />}>
                      <SituacaoFiscalPanel
                        key={selected.empresa_id}
                        embedded
                        empresaIdFixo={selected.empresa_id}
                        cartao={selected}
                      />
                    </Suspense>
                  ) : abaEfetiva === 'caixa-postal' ? (
                    <Suspense fallback={<HubLoadingCentro text="Carregando Caixa Postal…" />}>
                      <CaixaPostalPanel
                        key={selected.empresa_id}
                        embedded
                        empresaIdFixo={selected.empresa_id}
                        cartao={selected}
                        onResumoChange={setCaixaResumo}
                      />
                    </Suspense>
                  ) : abaEfetiva === 'esocial' ? (
                    <Suspense fallback={<HubLoadingCentro text="Carregando e-Social…" />}>
                      <EsocialPanel
                        key={selected.empresa_id}
                        embedded
                        empresaIdFixo={selected.empresa_id}
                        cartao={selected}
                      />
                    </Suspense>
                  ) : abaEfetiva === 'notas' ? (
                    <Suspense fallback={<HubLoadingCentro text="Carregando Emissor…" />}>
                      <EmissaoNotaPanel
                        key={selected.empresa_id}
                        embedded
                        empresaIdFixo={selected.empresa_id}
                        cartao={selected}
                      />
                    </Suspense>
                  ) : (
                    <p className="eh-msg eh-msg--center">Módulo indisponível para esta aba.</p>
                  )}
                </div>
              </HubFiscalChromeProvider>
            )}
          </section>

          {/* Painel do mês — região `asi` da casca. Fica no DOM sempre; só o
              layout C a exibe (DESIGN §11.4: layout reposiciona, não remonta).
              Conteúdo por módulo entra na etapa 5; hoje mostra o que a casca
              já sabe da empresa e da competência. */}
          <aside className="eh-hub-aside" aria-label="Resumo da competência">
            <div className="eh-hub-aside__head">
              <span className="eh-hub-aside__titulo">
                Radar econômico
              </span>
              <BcbSourceMark compacto />
            </div>
            <div className="eh-hub-aside__body ui-scroll-y">
              <EconomicIndicatorsPanel />
            </div>
          </aside>
        </div>
        </HubCompetenciaProvider>
      ) : (
        <div className="eh-quadro-view">
          <div className="eh-view-strip">{viewSeg}</div>
          <div className="eh-quadro-topbar">
            <div className="eh-quadro-sub-toggle" role="group" aria-label="Modo do quadro">
              <button
                type="button"
                className={`eh-quadro-sub-btn ${quadroSub === 'simples' ? 'on' : ''}`}
                onClick={() => trocarQuadroSub('simples')}
                onDoubleClick={iniciarEdicaoTituloQuadro}
                title="Duplo clique para renomear o quadro"
              >
                <IconKanban size={14} />
                {editandoTituloQuadro && quadroSub === 'simples' ? (
                  <input
                    type="text"
                    className="eh-quadro-sub-titulo-input"
                    value={tituloQuadroRascunho}
                    onChange={(e) => setTituloQuadroRascunho(e.target.value)}
                    onBlur={salvarTituloQuadroLivre}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur();
                      if (e.key === 'Escape') setEditandoTituloQuadro(false);
                    }}
                    onClick={(e) => e.stopPropagation()}
                    autoFocus
                  />
                ) : (
                  <span>{quadroLivreTitulo}</span>
                )}
              </button>
              <button
                type="button"
                className={quadroSub === 'pipeline' ? 'on' : ''}
                onClick={() => trocarQuadroSub('pipeline')}
              >
                <IconPipeline size={14} /> Pipeline Execução
              </button>
            </div>

            {quadroSub === 'pipeline' && pipelineProg && (
              <div
                className="eh-quadro-progress"
                title={`${pipelineProg.concluidas} de ${pipelineProg.empresas} empresas concluídas em ${pipelineProg.mesLabel}`}
              >
                <span className="eh-quadro-progress__label">
                  Carteira {pipelineProg.mesLabel}
                </span>
                <div className="eh-quadro-progress__track">
                  <div
                    className="eh-quadro-progress__fill"
                    style={{ width: `${pipelineProg.pct}%` }}
                  />
                </div>
                <span className="eh-quadro-progress__pct">{pipelineProg.pct}%</span>
                <span className="eh-quadro-progress__meta">
                  {pipelineProg.concluidas}/{pipelineProg.empresas} ✓
                </span>
              </div>
            )}
          </div>

          {quadroSub === 'simples' ? (
            <div className="eh-quadro-embed">
              <EmpresasQuadroBoard embedded onAbrirEmpresa={abrirEmpresaLista} mostrarMock={mostrarMock} />
            </div>
          ) : (
            <PipelineBoard onProgresso={setPipelineProg} onAbrirEmpresa={abrirEmpresaLista} mostrarMock={mostrarMock} />
          )}
        </div>
      )}

    </div>
  );
}

/** ③ Faixa única: sub-abas/chips à esquerda + Ano/Mês/sync à direita (V4). */
function HubFiscalModuleStrip() {
  const { subTabs, stripLeading, stripTrailing } = useHubFiscalChromeState() || {};
  const leading = stripLeading || subTabs;
  if (!leading && !stripTrailing) return null;
  return (
    <div className={`eh-l3-strip${leading ? '' : ' eh-l3-strip--no-leading'}`}>
      {leading ? (
        <nav className="eh-l3-leading eh-subtabs" aria-label="Sub-menu do módulo">
          {leading}
        </nav>
      ) : null}
      {stripTrailing ? <div className="eh-l3-trailing">{stripTrailing}</div> : null}
    </div>
  );
}
