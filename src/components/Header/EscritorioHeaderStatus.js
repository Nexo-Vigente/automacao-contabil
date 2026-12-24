'use client';

/**
 * Escritório e Ambiente no header — um botão só.
 * - Botão: bolinha do cadastro (verde completo · amarela falta algo · vermelha
 *   não configurado) + nome + etiqueta do Ambiente (SIMULADO / PRODUÇÃO).
 * - Painel: o que a bolinha significa, a chave Simulado | Produção (troca com
 *   confirmação e recarrega a página: cada ambiente é uma plataforma à parte)
 *   e a situação de Dados, Receita, Robô e Consultor.
 *
 * Pílulas usam GET /api/escritorio + marca (leve).
 * Detalhe robô/consultor só ao abrir o menu (evita /config pesado a cada foco).
 */
import { useState, useEffect, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import contabilService from '@/services/contabilService';
import useTenantModulos from '@/hooks/useTenantModulos';
import ConfirmModal from '@/components/ConfirmModal/ConfirmModal';
import { notificarToast } from '@/components/Toast/Toast';

function tenantSlugDoJwt(token) {
  try {
    const trecho = String(token || '').split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(atob(trecho.padEnd(Math.ceil(trecho.length / 4) * 4, '=')));
    return /^[a-z0-9-]{2,40}$/.test(payload?.tenantSlug || '') ? payload.tenantSlug : '';
  } catch (_) {
    return '';
  }
}

function Dot({ tone }) {
  const cls =
    tone === 'ok'
      ? 'app-header__serpro-dot--on'
      : tone === 'warn'
        ? 'app-header__serpro-dot--warn'
        : tone === 'neutro'
          ? 'app-header__serpro-dot--neutro'
          : tone === 'mock'
          ? 'app-header__serpro-dot--amb-mock'
          : tone === 'trial'
            ? 'app-header__serpro-dot--amb-trial'
            : tone === 'producao'
              ? 'app-header__serpro-dot--amb-producao'
              : 'app-header__serpro-dot--off';
  return <span className={`app-header__serpro-dot ${cls}`} aria-hidden="true" />;
}

function rotuloEscritorio(status, marca) {
  const nome = status?.nomeExibir || status?.nomeFantasia || 'Escritório';
  if (!status?.configurado) {
    return {
      texto: 'Escritório não configurado',
      tone: 'off',
      title: 'Cadastre os Dados do escritório em Config',
      ok: false,
    };
  }
  if (!marca?.marcaCompleta) {
    return {
      texto: nome,
      tone: 'warn',
      title: `${nome} — falta logo/marca dos PDFs`,
      ok: false,
    };
  }
  return {
    texto: nome,
    tone: 'ok',
    title: `${nome} — dados e marca OK`,
    ok: true,
  };
}

export default function EscritorioHeaderStatus() {
  const router = useRouter();
  const { modulos, slug, ambienteDemo } = useTenantModulos();
  const temTelegram = modulos.includes('telegram');
  const temConsultor = modulos.includes('consultor');

  const [status, setStatus] = useState(null);
  const [marca, setMarca] = useState(null);
  const [telegram, setTelegram] = useState(null);
  const [consultor, setConsultor] = useState(null);
  const [menuAberto, setMenuAberto] = useState(false);
  const [demoModal, setDemoModal] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);
  const [demoErro, setDemoErro] = useState('');
  const [demoDestinos, setDemoDestinos] = useState([]);
  const [trocaPara, setTrocaPara] = useState(null);
  const [trocaErro, setTrocaErro] = useState('');
  const [trocaLoading, setTrocaLoading] = useState(false);
  const trocaEmCurso = useRef(false);
  const wrapRef = useRef(null);

  const carregarPilulas = useCallback(async () => {
    try {
      const [st, mk] = await Promise.all([
        contabilService.getEscritorioStatus(),
        contabilService.getEscritorioMarca().catch(() => null),
      ]);
      contabilService.registrarAmbienteFiscal(st?.serpro?.ambiente);
      setStatus(st || { configurado: false, serpro: { ready: false } });
      setMarca(mk);
    } catch {
      setStatus({ configurado: false, serpro: { ready: false } });
    }
  }, []);

  const carregarDetalhesMenu = useCallback(async () => {
    try {
      const cfg = await contabilService.getEscritorioConfig();
      setTelegram(temTelegram ? (cfg?.telegram || null) : null);
      setConsultor(temConsultor ? (cfg?.consultor || null) : null);
      if (cfg?.contratante) setStatus(cfg.contratante);
    } catch {
      /* menu mostra fallback sem detalhe */
    }
  }, [temTelegram, temConsultor]);

  useEffect(() => {
    carregarPilulas();
    // Poll a cada 60s, pausado com a aba oculta; revalida ao voltar a ficar visível.
    const id = setInterval(() => {
      if (!document.hidden) carregarPilulas();
    }, 60000);
    const onFocus = () => carregarPilulas();
    const onStatus = () => carregarPilulas();
    const onVisibility = () => {
      if (!document.hidden) carregarPilulas();
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('escritorio-status-changed', onStatus);
    window.addEventListener('escritorio-dados-changed', onStatus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(id);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('escritorio-status-changed', onStatus);
      window.removeEventListener('escritorio-dados-changed', onStatus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [carregarPilulas]);

  useEffect(() => {
    if (!ambienteDemo) {
      if (slug) localStorage.setItem('ci-last-operational-tenant', slug);
      return;
    }
    const origem = new URLSearchParams(window.location.search).get('demo_origem');
    if (origem && /^[a-z0-9-]{2,40}$/.test(origem)) {
      sessionStorage.setItem('ci-demo-origem', origem);
    }
  }, [ambienteDemo, slug]);

  useEffect(() => {
    if (!menuAberto) return undefined;
    carregarDetalhesMenu();
    const fechar = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setMenuAberto(false);
    };
    const escapar = (e) => {
      if (e.key === 'Escape') {
        setMenuAberto(false);
        wrapRef.current?.querySelector('button')?.focus();
      }
    };
    document.addEventListener('mousedown', fechar);
    document.addEventListener('keydown', escapar);
    return () => {
      document.removeEventListener('mousedown', fechar);
      document.removeEventListener('keydown', escapar);
    };
  }, [menuAberto, carregarDetalhesMenu]);

  if (status === null) return null;

  const esc = rotuloEscritorio(status, marca);

  const telegramOk = !!(telegram?.tokenConfigurado || telegram?.botToken || telegram?.roboAtivo);
  const chatOk = !!(telegram?.chatId);
  const consultorChavePropria = !!(
    consultor?.chaves?.anthropicNoBanco || consultor?.chaves?.openaiNoBanco
  );

  const ambiente = status?.serpro?.ambiente;
  const amb = ambienteDemo
    ? { rotulo: 'Demonstração', tone: 'mock', cls: 'mock' }
    : ambiente === 'producao'
      ? { rotulo: 'Produção', tone: 'producao', cls: 'producao' }
      : ambiente === 'trial'
        ? { rotulo: 'Testes', tone: 'trial', cls: 'trial' }
        : ambiente === 'mock'
          ? { rotulo: 'Simulado', tone: 'mock', cls: 'mock' }
          : { rotulo: 'Indisponível', cls: 'neutro' };

  const explicaCadastro = esc.ok
    ? 'Bolinha verde: dados e marca dos PDFs completos.'
    : esc.tone === 'warn'
      ? 'Bolinha amarela: falta a marca (logo) dos PDFs.'
      : 'Bolinha vermelha: cadastre os dados do escritório.';

  const explicaAmbiente = ambienteDemo
    ? 'Escritório de demonstração: tudo é fictício.'
    : ambiente === 'producao'
      ? 'Tudo é real: transmissões vão à Receita e ao eSocial, e as consultas são cobradas.'
      : ambiente === 'trial'
        ? 'Conexão com o ambiente de testes da Receita.'
        : ambiente === 'mock'
          ? 'Nada sai para o governo e nada custa. As respostas são fictícias e ficam separadas das reais.'
          : 'Não foi possível confirmar o ambiente. Confira a configuração.';

  const ready = !!status?.serpro?.ready;
  const validada = !!status?.serpro?.conexaoValidada;
  const itensMenu = [
    {
      id: 'dados',
      label: 'Dados do escritório',
      detalhe: esc.ok ? 'Completos' : esc.tone === 'warn' ? 'Falta a marca dos PDFs' : 'Não configurados',
      tone: esc.tone === 'ok' ? 'ok' : esc.tone === 'warn' ? 'warn' : 'off',
    },
    {
      id: 'receita',
      label: 'Conexão Receita',
      detalhe: ambiente === 'mock'
        ? (ready ? 'Cadastrada · não é usada no Simulado' : 'Não cadastrada · só é preciso em Produção')
        : validada ? 'Validada' : ready ? 'Cadastrada · falta testar' : 'Não cadastrada',
      tone: ambiente === 'mock' ? (ready ? 'ok' : 'neutro') : validada ? 'ok' : ready ? 'warn' : 'off',
    },
  ];

  if (temTelegram) {
    itensMenu.push({
      id: 'telegram',
      label: 'Robô Telegram',
      detalhe: telegramOk && chatOk ? 'Ativo' : telegramOk ? 'Falta chat ID' : 'Não configurado',
      tone: telegramOk && chatOk ? 'ok' : telegramOk ? 'warn' : 'neutro',
    });
  }

  if (temConsultor) {
    itensMenu.push({
      id: 'consultor',
      label: 'Consultor IA',
      detalhe: consultorChavePropria ? 'Chave própria' : 'Chave da plataforma',
      tone: 'ok',
    });
  }

  const irConfig = () => {
    setMenuAberto(false);
    setTrocaPara(null);
    router.push('/config-escritorio');
  };

  const abrirModalDemo = () => {
    setMenuAberto(false);
    setDemoErro('');
    setDemoDestinos([]);
    setDemoModal(true);
  };

  const pedirTroca = (destino) => {
    if (ambienteDemo || !slug || !ambiente || destino === ambiente || trocaEmCurso.current) return;
    setMenuAberto(false);
    setTrocaErro('');
    setTrocaPara(destino);
  };

  const confirmarTroca = async () => {
    if (trocaErro) { irConfig(); return; }
    if (!trocaPara || trocaEmCurso.current) return;
    trocaEmCurso.current = true;
    setTrocaLoading(true);
    try {
      const resposta = await contabilService.salvarEscritorioAmbiente(trocaPara, false);
      if (resposta?.serpro?.ambiente !== trocaPara) throw new Error('Confira o ambiente em Configuração.');
      contabilService.clearTenantRuntimeCaches();
      notificarToast(trocaPara === 'producao' ? 'Ambiente: Produção.' : 'Ambiente: Simulado.');
      // Cada ambiente é uma plataforma à parte: recarrega para todas as telas
      // lerem o ambiente novo, sem nada da tela anterior em memória.
      window.location.reload();
    } catch (err) {
      setTrocaErro(err?.message || 'Não foi possível trocar o ambiente.');
      trocaEmCurso.current = false;
      setTrocaLoading(false);
      carregarPilulas();
    }
  };

  const trocarAmbiente = async (origemForcada = '') => {
    if (demoLoading) return;
    setDemoLoading(true);
    setDemoErro('');
    try {
      const local = /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname);
      const escolhaLocal = ambienteDemo && local;
      const origem = ambienteDemo
        ? (typeof origemForcada === 'string' ? origemForcada : '')
          || (escolhaLocal ? '' : sessionStorage.getItem('ci-demo-origem'))
          || (escolhaLocal ? '' : localStorage.getItem('ci-last-operational-tenant'))
          || (escolhaLocal ? '' : tenantSlugDoJwt(localStorage.getItem('ci-operational-auth-token')))
          || ''
        : '';
      const destino = await contabilService.getTenantDemoDestino(origem);
      contabilService.clearTenantRuntimeCaches();
      localStorage.removeItem('auth_token');
      localStorage.removeItem('auth_user');
      localStorage.removeItem('ci-operational-auth-token');
      if (destino?.slug && local) {
        sessionStorage.removeItem('ci-demo-origem');
        localStorage.setItem('ci-dev-tenant-slug', destino.slug);
        window.location.assign('/?fresh_login=1');
        return;
      }
      if (!destino?.url) throw new Error('O ambiente de destino não informou um endereço válido.');
      const urlDestino = new URL(destino.url);
      urlDestino.searchParams.set('fresh_login', '1');
      window.location.assign(urlDestino.toString());
    } catch (err) {
      const destinos = Array.isArray(err?.data?.destinos) ? err.data.destinos : [];
      setDemoDestinos(destinos);
      setDemoErro(err?.message || 'Não foi possível voltar ao escritório.');
      setDemoLoading(false);
    }
  };

  const nomeEscritorio = esc.tone === 'off' ? 'Escritório' : esc.texto;

  return (
    <div className="app-header__status" ref={wrapRef}>
      <button
        type="button"
        className={`app-header__escritorio${menuAberto ? ' app-header__escritorio--on' : ''}`}
        title={`${explicaCadastro} Ambiente: ${amb.rotulo}.`}
        aria-label={`${nomeEscritorio}. ${explicaCadastro} Ambiente: ${amb.rotulo}. Abrir painel do escritório.`}
        aria-expanded={menuAberto}
        onClick={() => setMenuAberto((v) => !v)}
      >
        <Dot tone={esc.tone} />
        <span className="app-header__escritorio-nome">{nomeEscritorio}</span>
        <span className={`app-header__amb-tag app-header__amb-tag--${amb.cls}`}>{amb.rotulo}</span>
        <span className="app-header__escritorio-seta" aria-hidden="true">▾</span>
      </button>

      {menuAberto && (
        <div className="app-header__mais-menu app-header__painel" role="dialog" aria-label="Escritório e ambiente">
          <div className="app-header__painel-topo">
            <Dot tone={esc.tone} />
            <span className="app-header__mais-item-txt">
              <strong>{nomeEscritorio}</strong>
              <span>{explicaCadastro}</span>
            </span>
          </div>

          <p className="app-header__mais-titulo">Ambiente</p>
          {ambienteDemo ? (
            <button type="button" className="app-header__mais-demo" onClick={abrirModalDemo}>
              <strong>Voltar ao escritório</strong>
              <span>Sair da demonstração e voltar aos dados reais</span>
            </button>
          ) : (
            <div className="app-header__amb-seg" role="radiogroup" aria-label="Ambiente do escritório">
              {[
                { v: 'mock', l: 'Simulado' },
                { v: 'producao', l: 'Produção' },
              ].map((op) => (
                <button
                  key={op.v}
                  type="button"
                  role="radio"
                  aria-checked={ambiente === op.v}
                  className={`app-header__amb-op app-header__amb-op--${op.v === 'mock' ? 'mock' : 'producao'}${ambiente === op.v ? ' app-header__amb-op--on' : ''}`}
                  onClick={() => pedirTroca(op.v)}
                >
                  {op.l}
                </button>
              ))}
            </div>
          )}
          <p className="app-header__amb-explica">{explicaAmbiente}</p>

          <p className="app-header__mais-titulo">Situação</p>
          <ul className="app-header__mais-lista">
            {itensMenu.map((item) => (
              <li key={item.id}>
                <button type="button" className="app-header__mais-item" onClick={irConfig}>
                  <Dot tone={item.tone === 'ok' ? 'ok' : item.tone === 'warn' ? 'warn' : item.tone === 'off' ? 'off' : 'neutro'} />
                  <span className="app-header__mais-item-txt">
                    <strong>{item.label}</strong>
                    <span>{item.detalhe}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="app-header__mais-link" onClick={irConfig}>
            Abrir configuração
          </button>
        </div>
      )}

      <ConfirmModal
        open={!!trocaPara}
        title={trocaPara === 'producao' ? 'Trocar para Produção?' : 'Trocar para Simulado?'}
        message={trocaErro || (trocaPara === 'producao'
          ? 'Em Produção tudo é real: transmissões vão à Receita e ao eSocial, e as consultas são cobradas.'
          : 'No Simulado nada sai para o governo e nada custa. As respostas são fictícias.')}
        detail={trocaErro
          ? 'Nada foi alterado. O ambiente continua como estava.'
          : trocaPara === 'producao'
            ? 'O que foi feito no Simulado fica guardado lá e não aparece em Produção.'
            : 'O que foi feito em Produção fica guardado lá e não aparece no Simulado.'}
        confirmLabel={trocaErro ? 'Abrir configuração' : trocaPara === 'producao' ? 'Trocar para Produção' : 'Trocar para Simulado'}
        cancelLabel="Cancelar"
        variant={trocaPara === 'producao' && !trocaErro ? 'danger' : 'primary'}
        loading={trocaLoading}
        onConfirm={confirmarTroca}
        onCancel={() => { if (!trocaLoading) { setTrocaPara(null); setTrocaErro(''); } }}
      />

      <ConfirmModal
        open={demoModal}
        title="Voltar ao escritório?"
        message={demoErro || 'Você sairá da demonstração, voltará ao escritório e fará login novamente.'}
        detail={demoErro
          ? 'Nada foi alterado.'
          : 'Nenhum dado da demonstração será misturado com o escritório.'}
        confirmLabel={demoErro ? 'Tentar novamente' : 'Voltar ao escritório'}
        cancelLabel="Cancelar"
        loading={demoLoading}
        showConfirm={!demoDestinos.length}
        onConfirm={() => trocarAmbiente()}
        onCancel={() => {
          if (!demoLoading) {
            setDemoModal(false);
            setDemoErro('');
            setDemoDestinos([]);
          }
        }}
      >
        {!!demoDestinos.length && (
          <div className="app-header__demo-destinos" aria-label="Escritórios autorizados">
            {demoDestinos.map((destino) => (
              <button key={destino.slug} type="button" onClick={() => trocarAmbiente(destino.slug)} disabled={demoLoading}>
                {destino.nome}
              </button>
            ))}
          </div>
        )}
      </ConfirmModal>
    </div>
  );
}
