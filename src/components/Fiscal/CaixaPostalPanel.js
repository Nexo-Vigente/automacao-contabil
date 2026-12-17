'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import contabilService from '@/services/contabilService';
import { useAuth } from '@/contexts/AuthContext';
import LoginPrompt from '@/components/LoginPrompt/LoginPrompt';
import { formatCnpj } from '@/hooks/useFiscalPage';
import SincronizarReceitaButton from '@/components/Fiscal/SincronizarReceitaButton';
import { useRegisterHubModuleStrip } from '@/components/EmpresaHub/HubFiscalChromeContext';
import { HubStripChipButton } from '@/components/EmpresaHub/HubStripControls';
import SerproFeedback, { criarFeedbackSerpro } from '@/components/Fiscal/SerproFeedback';
import '@/app/fiscal-modulos.css';
import './CaixaPostalHub.css';
import {
  FiscalToolbar,
} from '@/components/Fiscal/FiscalToolbar';

const FILTROS = [
  { id: 'todas', label: 'Todas' },
  { id: 'nao_lida', label: 'Pendentes' },
  { id: 'lida', label: 'Lidas' },
];

function ordenarMensagens(mensagens) {
  return [...mensagens].sort((a, b) => {
    if (a.pendente !== b.pendente) return a.pendente ? -1 : 1;
    const da = String(a.dataEnvioRaw || a.dataEnvio || '');
    const db = String(b.dataEnvioRaw || b.dataEnvio || '');
    return db.localeCompare(da);
  });
}

export default function CaixaPostalPanel({
  embedded = false,
  empresaIdFixo = null,
  cartao = null,
  onResumoChange = null,
}) {
  const { token, loading: authLoading } = useAuth();
  const [empresaId, setEmpresaId] = useState(
    embedded && empresaIdFixo ? String(empresaIdFixo) : ''
  );
  const [filtro, setFiltro] = useState('todas');
  const [carregando, setCarregando] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [erro, setErro] = useState('');
  const [lista, setLista] = useState(null);
  const [isnAtivo, setIsnAtivo] = useState('');
  const [detalhe, setDetalhe] = useState(null);
  const [carregandoDetalhe, setCarregandoDetalhe] = useState(false);
  const [resumoLocal, setResumoLocal] = useState(null);
  const [ultimaSync, setUltimaSync] = useState(null);
  const [feedbacks, setFeedbacks] = useState([]);

  useEffect(() => {
    if (embedded && empresaIdFixo) setEmpresaId(String(empresaIdFixo));
  }, [embedded, empresaIdFixo]);

  const notificarResumo = useCallback(async (sync = false) => {
    if (!empresaId) return null;
    try {
      const resumo = await contabilService.getCaixaPostalResumo(empresaId, { sync });
      setResumoLocal(resumo);
      if (onResumoChange) onResumoChange(resumo);
      return resumo;
    } catch (_) {
      return null;
    }
  }, [empresaId, onResumoChange]);

  const carregarLista = useCallback(async (f = filtro, { force = false, sync = false } = {}) => {
    if (!empresaId) return;
    setCarregando(true);
    setErro('');
    try {
      if (force || sync) contabilService.invalidateCaixaPostal(empresaId);
      const data = await contabilService.getCaixaPostalMensagens(empresaId, f, { force, sync });
      setLista(data);
      if (data?.mensagens?.length) {
        const ordenadas = ordenarMensagens(data.mensagens);
        const first = ordenadas.find((m) => m.pendente) || ordenadas[0];
        if (first?.isn) setIsnAtivo(first.isn);
      }
      // Resumo de pendências SEM 2ª chamada paga: deriva da própria lista quando ela já revela o total.
      // ('todas' e 'nao_lida' contêm todas as pendências; só 'lida' precisa do /resumo.)
      if (f === 'todas' || f === 'nao_lida') {
        const totalNaoLidas = data?.totalPendentes || 0;
        // Sem sincronização real / lista vazia por falta de Serpro: não deriva gate
        const resumoDerivado = {
          totalNaoLidas,
          bloqueado: data?.demonstracao ? false : totalNaoLidas > 0,
          sincronizado: true,
          demonstracao: data?.demonstracao === true,
        };
        setResumoLocal(resumoDerivado);
        if (onResumoChange) onResumoChange(resumoDerivado);
      } else {
        await notificarResumo(false);
      }
      if (sync) {
        const agora = new Date().toISOString();
        setUltimaSync(agora);
        try {
          localStorage.setItem(`caixa-sync-${empresaId}`, agora);
        } catch {
          /* ignore */
        }
        const n = data?.mensagens?.length || 0;
        setFeedbacks((prev) => [
          ...prev,
          criarFeedbackSerpro(`Sincronizado com a Receita — ${n} mensagem(ns) na caixa postal.`, {
            tipo: 'info',
            titulo: 'Serpro',
            autoCloseMs: 8000,
          }),
        ]);
      }
    } catch (err) {
      setErro(err.message || 'Erro ao carregar mensagens.');
      setLista(null);
      // 503 Sem Serpro / falha: não deixar gate do Hub travado com resumo antigo
      const limpo = {
        totalNaoLidas: 0,
        bloqueado: false,
        sincronizado: false,
        serproNaoConfigurado: /serpro|não configurad/i.test(err.message || ''),
      };
      setResumoLocal(limpo);
      if (onResumoChange) onResumoChange(limpo);
    } finally {
      setCarregando(false);
    }
  }, [empresaId, filtro, notificarResumo, onResumoChange]);

  const carregarDetalhe = useCallback(async (isn, { force = true } = {}) => {
    if (!empresaId || !isn) return;
    setIsnAtivo(isn);
    setCarregandoDetalhe(true);
    setErro('');
    try {
      const data = await contabilService.getCaixaPostalDetalhe(empresaId, isn, { force });
      setDetalhe(data);
    } catch (err) {
      setDetalhe(null);
      setErro(err.message || 'Erro ao abrir mensagem.');
    } finally {
      setCarregandoDetalhe(false);
    }
  }, [empresaId]);

  useEffect(() => {
    if (!embedded || !empresaId || authLoading || !token) return;
    carregarLista('todas'); // abre do cache/banco — não chama o Serpro
  }, [embedded, empresaId, authLoading, token]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!empresaId) {
      setUltimaSync(null);
      return;
    }
    try {
      setUltimaSync(localStorage.getItem(`caixa-sync-${empresaId}`) || null);
    } catch {
      setUltimaSync(null);
    }
  }, [empresaId]);

  useEffect(() => {
    if (isnAtivo) carregarDetalhe(isnAtivo);
  }, [isnAtivo, carregarDetalhe]);

  async function trocarFiltro(next) {
    setFiltro(next);
    setDetalhe(null);
    setIsnAtivo('');
    await carregarLista(next); // troca de filtro lê do cache — não chama o Serpro
  }

  async function confirmarLeitura() {
    if (!detalhe?.mensagem?.isn || !empresaId) return;
    setConfirmando(true);
    setErro('');
    try {
      const res = await contabilService.confirmarCaixaPostalLeitura(empresaId, detalhe.mensagem.isn);
      if (res?.resumo && onResumoChange) onResumoChange(res.resumo);
      setDetalhe(null);
      setIsnAtivo('');
      await carregarLista(filtro, { sync: true });
    } catch (err) {
      setErro(err.message || 'Não foi possível confirmar a leitura.');
    } finally {
      setConfirmando(false);
    }
  }

  const mensagens = ordenarMensagens(lista?.mensagens || []);
  const pendentes = resumoLocal?.totalNaoLidas ?? lista?.totalPendentes ?? mensagens.filter((m) => m.pendente).length;

  const stripLeading = useMemo(() => {
    if (!embedded || !empresaId) return null;
    return (
      <div className="eh-l3-chips caixa-filtros" role="tablist" aria-label="Filtro de mensagens">
        {FILTROS.map((f) => (
          <HubStripChipButton
            key={f.id}
            role="tab"
            active={filtro === f.id}
            onClick={() => trocarFiltro(f.id)}
          >
            {f.label}
            {f.id === 'nao_lida' && pendentes > 0 ? ` (${pendentes})` : ''}
          </HubStripChipButton>
        ))}
      </div>
    );
  }, [embedded, empresaId, filtro, pendentes, trocarFiltro]);

  const stripTrailing = useMemo(() => {
    if (!embedded || !empresaId) return null;
    return (
      <SincronizarReceitaButton
        compact
        onSync={() => carregarLista(filtro, { sync: true })}
        loading={carregando}
        disabled={!empresaId}
        ultimaSincronizacao={ultimaSync}
      />
    );
  }, [embedded, empresaId, filtro, carregando, ultimaSync, carregarLista]);

  useRegisterHubModuleStrip(embedded && !!empresaId, stripLeading, stripTrailing);

  if (!embedded && !authLoading && !token) {
    return <LoginPrompt />;
  }

  const textoHtml = detalhe?.mensagem?.texto?.includes('<');

  return (
    <div className="caixa-page--hub">
      {embedded && pendentes > 0 && (
        <div className="caixa-hub-alert caixa-hub-alert--body">
          {resumoLocal?.demonstracao
            ? `${pendentes} mensagem${pendentes !== 1 ? 'ns' : ''} fictícia${pendentes !== 1 ? 's' : ''} pendente${pendentes !== 1 ? 's' : ''} para demonstrar o fluxo.`
            : `${pendentes} mensagem${pendentes !== 1 ? 'ns' : ''} pendente${pendentes !== 1 ? 's' : ''} — confirme a leitura de cada uma para liberar os outros módulos.`}
        </div>
      )}

      {embedded && (
        <FiscalToolbar className="sn-view-toolbar">
          <span className="sn-view-toolbar__title">Caixa postal</span>
        </FiscalToolbar>
      )}

      <div className="caixa-hub-body">
        <div className="sn-view-card caixa-split">
        {erro && <div className="sn-view-aviso sitfis-erro" role="alert">{erro}</div>}
          <div className="caixa-lista ui-scroll-y" aria-label="Lista de mensagens">
            {carregando && !mensagens.length && (
              <p className="fis-empty" style={{ padding: 16 }}>Carregando mensagens…</p>
            )}
            {!carregando && !mensagens.length && (
              <p className="fis-empty" style={{ padding: 16 }}>
                {filtro === 'nao_lida'
                  ? 'Nenhuma mensagem pendente no Serpro. Use a aba Todas para ver o histórico (mensagens já lidas no e-CAC).'
                  : 'Nenhuma mensagem neste filtro.'}
              </p>
            )}
            {mensagens.map((m) => (
              <button
                key={m.isn}
                type="button"
                className={`caixa-lista__item${isnAtivo === m.isn ? ' on' : ''}${m.pendente ? ' caixa-lista__item--pendente' : ''}`}
                onClick={() => carregarDetalhe(m.isn, { force: true })}
              >
                <div className="caixa-lista__row">
                  {m.pendente && <span className="caixa-lista__dot" aria-hidden="true" />}
                  <div className="caixa-lista__conteudo">
                    <div className="caixa-lista__assunto">{m.assunto}</div>
                    <div className="caixa-lista__meta">
                      {m.dataEnvio && <span>{m.dataEnvio}</span>}
                      {m.descricaoOrigem && <span>{m.descricaoOrigem}</span>}
                    </div>
                  </div>
                  {m.pendente ? (
                    <span className="caixa-badge caixa-badge--pendente">Pendente</span>
                  ) : (
                    <span className="caixa-badge caixa-badge--lida">Lida</span>
                  )}
                </div>
              </button>
            ))}
          </div>

          <div className="caixa-detalhe ui-scroll-y">
            {!isnAtivo && (
              <div className="caixa-detalhe__vazio">
                <span className="caixa-detalhe__vazio-icon" aria-hidden="true">✉</span>
                <p>Selecione uma mensagem na lista para ler o conteúdo.</p>
              </div>
            )}
            {isnAtivo && carregandoDetalhe && (
              <div className="caixa-detalhe__vazio">
                <p>Abrindo mensagem…</p>
              </div>
            )}
            {detalhe?.mensagem && !carregandoDetalhe && (
              <article className="caixa-detalhe__artigo">
                {detalhe.mensagem.pendente && (
                  <div className="caixa-detalhe__banner caixa-detalhe__banner--pendente">
                    {detalhe.demonstracao
                      ? 'Mensagem fictícia pendente — confirme a leitura para demonstrar o fluxo local.'
                      : 'Mensagem pendente — leia o conteúdo e confirme a leitura para liberar os demais módulos.'}
                  </div>
                )}

                <header className="caixa-detalhe__header">
                  <div className="caixa-detalhe__chips">
                    {detalhe.mensagem.pendente ? (
                      <span className="caixa-badge caixa-badge--pendente">Pendente</span>
                    ) : (
                      <span className="caixa-badge caixa-badge--lida">Lida</span>
                    )}
                    {detalhe.mensagem.descricaoOrigem && (
                      <span className="caixa-detalhe__chip">{detalhe.mensagem.descricaoOrigem}</span>
                    )}
                    {detalhe.mensagem.dataEnvio && (
                      <span className="caixa-detalhe__chip">{detalhe.mensagem.dataEnvio}</span>
                    )}
                    {detalhe.mensagem.numeroControle?.trim() && (
                      <span className="caixa-detalhe__chip">{detalhe.mensagem.numeroControle.trim()}</span>
                    )}
                  </div>
                  <h3 className="caixa-detalhe__titulo">{detalhe.mensagem.assunto}</h3>
                </header>

                <div
                  className={`caixa-detalhe__corpo${textoHtml ? ' caixa-detalhe__corpo--html' : ''}`}
                  {...(textoHtml
                    ? { dangerouslySetInnerHTML: { __html: detalhe.mensagem.texto } }
                    : {})}
                >
                  {!textoHtml
                    ? (detalhe.mensagem.texto || 'Conteúdo indisponível na resposta Serpro.')
                    : null}
                </div>

                {detalhe.mensagem.pendente ? (
                  <footer className="caixa-detalhe__acoes">
                    <button
                      type="button"
                      className="fis-btn caixa-detalhe__btn-confirmar"
                      disabled={confirmando}
                      onClick={confirmarLeitura}
                    >
                      {confirmando ? 'Confirmando…' : 'Confirmar leitura desta mensagem'}
                    </button>
                  </footer>
                ) : (
                  <footer className="caixa-detalhe__rodape-lida">
                    Esta mensagem já foi lida no e-CAC / Serpro.
                  </footer>
                )}
              </article>
            )}
          </div>
        </div>
      </div>
      <SerproFeedback
        items={feedbacks}
        onDismiss={(id) => setFeedbacks((prev) => prev.filter((f) => f.id !== id))}
      />
    </div>
  );
}
