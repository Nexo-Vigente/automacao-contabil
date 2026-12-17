'use client';

import { useCallback, useEffect, useState } from 'react';
import contabilService from '@/services/contabilService';
import ConfirmModal from '@/components/ConfirmModal/ConfirmModal';
import HubLoadingCentro from '@/components/EmpresaHub/HubLoadingCentro';
import { FiscalToolbar, FiscalToolbarActions } from '@/components/Fiscal/FiscalToolbar';
import { notificarToast } from '@/components/Toast/Toast';

export default function EsocialSemMovimentoView({
  empresaId,
  competencia,
  modoOperacao,
  onVoltar,
}) {
  const [dados, setDados] = useState(null);
  const [loading, setLoading] = useState(true);
  const [executando, setExecutando] = useState(false);
  const [consultandoAutomatico, setConsultandoAutomatico] = useState(false);
  const [baixando, setBaixando] = useState('');
  const [erro, setErro] = useState('');
  const [confirmar, setConfirmar] = useState(false);

  const carregar = useCallback(async () => {
    if (!empresaId || !competencia) return;
    setLoading(true);
    setErro('');
    try {
      setDados(await contabilService.getEsocialSemMovimento(empresaId, competencia));
    } catch (e) {
      setErro(e.message || 'Não foi possível preparar o fechamento sem movimento.');
    } finally {
      setLoading(false);
    }
  }, [competencia, empresaId, modoOperacao]);

  useEffect(() => { carregar(); }, [carregar]);

  const aguardando = !!dados?.aguardando;
  const sandbox = modoOperacao === 'sandbox';

  useEffect(() => {
    if (!aguardando || sandbox || !empresaId || !competencia) return undefined;

    let cancelado = false;
    let timer = null;
    let tentativas = 0;
    const maxTentativas = 20;

    const consultar = async () => {
      if (cancelado) return;
      tentativas += 1;
      setConsultandoAutomatico(true);
      try {
        const resposta = await contabilService.transmitirEsocialSemMovimento(
          empresaId,
          competencia,
        );
        if (cancelado) return;
        setDados(resposta);
        if (resposta?.aguardando && tentativas < maxTentativas) {
          timer = window.setTimeout(consultar, 3000);
        }
      } catch (e) {
        if (!cancelado) setErro(e.message || 'Não foi possível atualizar o processamento.');
      } finally {
        if (!cancelado) setConsultandoAutomatico(false);
      }
    };

    timer = window.setTimeout(consultar, 3000);
    return () => {
      cancelado = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [aguardando, sandbox, empresaId, competencia, dados?.protocolo]);

  async function executarAcao() {
    setConfirmar(false);
    setExecutando(true);
    setErro('');
    try {
      const resposta = sandbox
        ? await contabilService.simularEsocialSemMovimento(empresaId, competencia)
        : await contabilService.transmitirEsocialSemMovimento(empresaId, competencia, {
            repetir: dados?.status === 'erro',
          });
      setDados(resposta);
    } catch (e) {
      const mensagem = e.message || (sandbox
        ? 'A simulação não pôde ser concluída.'
        : 'O fechamento não pôde ser transmitido.');
      await carregar();
      setErro(mensagem);
    } finally {
      setExecutando(false);
    }
  }

  async function baixarArquivo(tipo) {
    setBaixando(tipo);
    setErro('');
    try {
      const { blob, filename } = tipo === 'pdf'
        ? await contabilService.downloadEsocialSemMovimentoComprovante(empresaId, competencia)
        : await contabilService.downloadEsocialSemMovimentoRecibo(empresaId, competencia);
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      notificarToast(tipo === 'pdf'
        ? 'Comprovante em PDF baixado.'
        : 'XML original do eSocial baixado.');
    } catch (e) {
      const mensagem = e.message || 'Não foi possível baixar o comprovante.';
      setErro(mensagem);
      notificarToast(mensagem, 'erro');
    } finally {
      setBaixando('');
    }
  }

  const concluido = !!dados?.concluido;
  const bloqueado = !!dados && !dados.pronto;
  const acaoBloqueada = loading || executando || consultandoAutomatico
    || (bloqueado && !aguardando) || concluido;
  const erroAnterior = dados?.status === 'erro';
  const labelAcao = sandbox
    ? 'Simular fechamento'
    : aguardando ? 'Atualizar status'
      : erroAnterior ? 'Tentar novamente'
        : 'Enviar fechamento';

  return (
    <div className="eso-envio">
      <ConfirmModal
        open={confirmar}
        title={sandbox ? 'Simular fechamento sem movimento?' : 'Enviar fechamento sem movimento?'}
        message={sandbox
          ? `Competência ${competencia}. O sistema simulará o envio do S-1299.`
          : `Competência ${competencia}. O S-1299 será assinado e transmitido ao eSocial em Produção.`}
        detail={sandbox
          ? 'Nada será enviado e nenhum recibo oficial será gravado.'
          : 'A empresa será declarada sem remuneração e sem pagamento, com transmissão imediata da DCTFWeb.'}
        confirmLabel={labelAcao}
        cancelLabel="Cancelar"
        variant="primary"
        onConfirm={executarAcao}
        onCancel={() => setConfirmar(false)}
      />

      <div className="eso-envio__header">
        <FiscalToolbar className="eso-envio__toolbar eso-envio__toolbar--nav">
          <span className="eso-envio__title">Fechar sem movimento</span>
          <FiscalToolbarActions>
            <button type="button" className="fis-btn fis-btn--ghost" onClick={onVoltar}>Voltar</button>
          </FiscalToolbarActions>
        </FiscalToolbar>
      </div>

      {erro && <p className="eso-erro">{erro}</p>}
      {loading && !dados ? (
        <HubLoadingCentro text="Carregando fechamento…" compact />
      ) : dados && (
        <section className="eso-pipe eso-dom">
          <div className="eso-dom__fases">
            <section className={`eso-dom__fase ${concluido ? 'eso-dom__fase--ok' : ''}`}>
              <header className="eso-dom__fase-head">
                <h4>S-1299 · Fechamento sem movimento</h4>
                <div className="eso-dom__fase-head-actions">
                  {concluido ? (
                    <span className="ui-badge ui-badge--ok">
                      {dados.mock ? 'Simulado' : 'Enviado'}
                    </span>
                  ) : (
                    <>
                      <span className={`ui-badge ${bloqueado ? 'ui-badge--err' : 'ui-badge--warn'}`}>
                        {bloqueado ? 'Bloqueado' : 'Pendente'}
                      </span>
                      <button
                        type="button"
                        className="fis-btn fis-btn--primary"
                        disabled={acaoBloqueada}
                        onClick={() => (aguardando ? executarAcao() : setConfirmar(true))}
                      >
                        {consultandoAutomatico
                          ? 'Consultando…'
                          : executando ? (sandbox ? 'Simulando…' : 'Processando…') : labelAcao}
                      </button>
                    </>
                  )}
                </div>
              </header>

              {!!dados.bloqueios?.length && (
                <div className="eso-dom__erros" role="alert">
                  {dados.bloqueios.map((item) => <p key={item}>{item}</p>)}
                </div>
              )}

              {!!dados.erros?.length && (
                <div className="eso-dom__erros" role="alert">
                  {dados.erros.map((item, index) => (
                    <p key={`${item.msg || item}-${index}`}>
                      {item.msg || String(item)}
                      {item.oQueFazer ? <><br /><strong>O que fazer:</strong> {item.oQueFazer}</> : null}
                    </p>
                  ))}
                </div>
              )}

              <table className="eso-dom__pend-table">
                <thead>
                  <tr>
                    <th>Evento</th>
                    <th>Situação</th>
                    <th>Protocolo</th>
                    <th>Recibo</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td><strong>S-1299</strong></td>
                    <td>
                      <span className={`ui-badge ${concluido ? 'ui-badge--ok' : 'ui-badge--warn'}`}>
                        {concluido
                          ? (dados.mock ? 'Validado · MOCK' : 'Validado')
                          : aguardando ? 'Processando' : erroAnterior ? 'Erro' : 'Pendente'}
                      </span>
                    </td>
                    <td><code>{dados.protocolo || '—'}</code></td>
                    <td><code>{dados.recibo || '—'}</code></td>
                  </tr>
                </tbody>
              </table>

              <div className="eso-zero-simple__summary">
                <span>Sem remuneração e sem pagamento</span>
                <strong>DCTFWeb automática: Sim</strong>
              </div>

              <details className="eso-zero-simple__details">
                <summary>Ver informações enviadas</summary>
                <table className="eso-dom__pend-table">
                  <tbody>
                    {dados.declaracoes?.map((item) => (
                      <tr key={item.id}>
                        <td>{item.label}</td>
                        <td><strong>{item.resposta}</strong></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>

              {concluido && !dados.mock && dados.recibo && (
                <div className="eso-zero-receipt">
                  <div className="eso-zero-receipt__body">
                    <span className="eso-zero-receipt__eyebrow">Comprovante disponível</span>
                    <strong>PDF legível e XML oficial do eSocial</strong>
                    <span>Competência {competencia} · recibo {dados.recibo}</span>
                  </div>
                  <div className="eso-zero-receipt__actions">
                    <button
                      type="button"
                      className="fis-btn fis-btn--primary"
                      disabled={!!baixando}
                      onClick={() => baixarArquivo('pdf')}
                    >
                      {baixando === 'pdf' ? 'Gerando…' : 'Baixar comprovante PDF'}
                    </button>
                    <button
                      type="button"
                      className="fis-btn fis-btn--ghost"
                      disabled={!!baixando}
                      onClick={() => baixarArquivo('xml')}
                    >
                      {baixando === 'xml' ? 'Baixando…' : 'Baixar XML original'}
                    </button>
                  </div>
                </div>
              )}
            </section>

          </div>
        </section>
      )}
    </div>
  );
}
