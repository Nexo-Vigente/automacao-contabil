'use client';

import {
  forwardRef, useState, useEffect, useCallback, useRef, useImperativeHandle,
} from 'react';
import contabilService from '@/services/contabilService';
import ConfirmModal from '@/components/ConfirmModal/ConfirmModal';
import HubLoadingCentro from '@/components/EmpresaHub/HubLoadingCentro';
import { formatMoney } from '@/lib/esocialConstants';
import InputReais from './InputReais';
import { notificarToast } from '@/components/Toast/Toast';

const ACOES = {
  CONSULTA: 'consulta_nacional',
  CADASTRO: 'cadastramento_inicial',
  CALCULAR: 'calcular_prolabore',
  PERIODICOS: 'eventos_periodicos',
  FECHAMENTO: 'fechamento_mensal',
};

const SITUACAO_LABEL = {
  validado: 'Validado',
  advertencia: 'Validado (advertência)',
  processando: 'Em processamento',
  erro: 'Erro / Invalidado',
  pendente: 'Pendente',
};

const SITUACAO_CLASS = {
  validado: 'eso-dom__sit--ok',
  advertencia: 'eso-dom__sit--warn',
  processando: 'eso-dom__sit--wait',
  erro: 'eso-dom__sit--err',
  pendente: 'eso-dom__sit--pend',
};

function passoEhMockTeste(pend) {
  if (!pend) return false;
  const proto = String(pend.protocolo || '');
  const recibo = String(pend.nrRecibo || '');
  return proto.startsWith('MOCK') || recibo.startsWith('MOCK');
}

function PendenciasTable({ pendencias, sandbox }) {
  if (!pendencias?.length) return null;
  return (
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
        {pendencias.map((p, i) => (
          <tr
            key={`${p.passoId || ''}-${p.evento || ''}-${i}`}
            className={
              p.situacao === 'erro' ? 'eso-dom__pend-row--err'
                : p.situacao === 'advertencia' ? 'eso-dom__pend-row--warn' : ''
            }
          >
            <td>
              <strong>{p.evento}</strong>
              {p.dispensadoMotivo && (
                <span className="eso-dom__dispensado"> — {p.dispensadoMotivo}</span>
              )}
            </td>
            <td>
              <span
                className={`ui-badge ${
                  p.situacao === 'validado' || p.situacao === 'advertencia' ? 'ui-badge--ok'
                    : p.situacao === 'erro' ? 'ui-badge--err'
                      : p.situacao === 'processando' ? 'ui-badge--warn'
                        : ''
                }`}
                title={[
                  p.descRespostaEvento,
                  p.cdRespostaEvento != null ? `cdResposta ${p.cdRespostaEvento}` : null,
                ].filter(Boolean).join(' · ') || undefined}
              >
                {SITUACAO_LABEL[p.situacao] || p.situacao}
                {passoEhMockTeste(p) && sandbox ? ' · MOCK' : ''}
              </span>
            </td>
            <td><code>{p.protocolo || '—'}</code></td>
            <td>
              {p.recibos?.length > 1 ? (
                p.recibos.map((r) => (
                  <div key={r.nrRecibo}><code>{r.tipo}: {r.nrRecibo}</code></div>
                ))
              ) : (
                <code>{p.nrRecibo || '—'}</code>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ErrosPendencia({ pendencias }) {
  const erros = (pendencias || [])
    .flatMap((p) => (p.erros || []).map((e) => ({ ...e, evento: p.evento })));
  if (!erros.length) return null;
  return (
    <div className="eso-dom__erros" role="alert">
      <strong className="eso-dom__erros-title">Erros da Receita</strong>
      {erros.map((e, i) => (
        <p key={i}>
          <strong>{e.evento || 'Evento'}:</strong>{' '}
          {e.codigo ? `[${e.codigo}] ` : ''}{e.msg || e.detalhe || JSON.stringify(e)}
        </p>
      ))}
    </div>
  );
}

function AdvertenciasPendencia({ pendencias }) {
  const adv = (pendencias || [])
    .flatMap((p) => (p.advertencias || []).map((e) => ({ ...e, evento: p.evento })));
  if (!adv.length) return null;
  return (
    <div className="eso-dom__advertencias" role="status">
      <strong className="eso-dom__advertencias-title">Advertências da Receita</strong>
      {adv.map((e, i) => (
        <p key={i}>
          {e.codigo ? `[${e.codigo}] ` : ''}{e.msg || e.detalhe}
        </p>
      ))}
    </div>
  );
}

const EsocialPipelinePanel = forwardRef(function EsocialPipelinePanel({
  socioId,
  competencia,
  socioDraft,
  onSocioUpdated,
  modoEnvio = false,
  modoOperacao = 'sandbox',
  onTemRecibosSandboxChange,
  onPipelineMetaChange,
  onIrPainelMensal,
}, ref) {
  const [pipeline, setPipeline] = useState(null);
  const [loading, setLoading] = useState(true);
  const [executando, setExecutando] = useState(null);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [valorMes, setValorMes] = useState(null);
  const [resetando, setResetando] = useState(false);
  const [confirmModal, setConfirmModal] = useState(null);

  const onSocioUpdatedRef = useRef(onSocioUpdated);
  onSocioUpdatedRef.current = onSocioUpdated;

  const aplicarPipeline = useCallback((data, { syncParent = false } = {}) => {
    if (!data) return;
    setPipeline(data);
    if (syncParent && data.socio) onSocioUpdatedRef.current?.(data.socio);
    if (data.prolabore?.valor != null) setValorMes(Number(data.prolabore.valor));
  }, []);

  const carregar = useCallback(async ({ silencioso = false } = {}) => {
    if (!socioId) return;
    if (!silencioso) setLoading(true);
    try {
      const data = await contabilService.getEsocialPipeline(socioId, competencia, { modoOperacao, force: true });
      aplicarPipeline(data);
    } catch (e) {
      setErro(e.message || 'Erro ao carregar pipeline.');
    } finally {
      if (!silencioso) setLoading(false);
    }
  }, [socioId, competencia, modoOperacao, aplicarPipeline]);

  useEffect(() => {
    carregar();
  }, [socioId, competencia, modoOperacao]);

  async function executarInterno(passoId, extras = {}) {
    setExecutando(passoId);
    setErro('');
    setAviso('');
    try {
      const res = await contabilService.executarEsocialPipeline(socioId, {
        passoId,
        competencia,
        modoOperacao,
        ...extras,
      });
      if (res.aviso) setAviso(res.aviso);
      if (res.erro) notificarToast(res.erro, 'erro');
      else if (res.ok && [ACOES.CADASTRO, ACOES.PERIODICOS, ACOES.FECHAMENTO].includes(passoId)) {
        notificarToast('Enviado e processado pelo eSocial.');
      }
      if (res.pipeline) aplicarPipeline(res.pipeline, { syncParent: true });
      else await carregar({ silencioso: true });
    } catch (e) {
      notificarToast(e.message || 'Erro ao executar.', 'erro');
      await carregar({ silencioso: true });
    } finally {
      setExecutando(null);
    }
  }

  function executar(passoId, extras = {}) {
    const enviaReceita = [
      ACOES.CADASTRO, ACOES.PERIODICOS, ACOES.FECHAMENTO,
    ].includes(passoId);
    if (enviaReceita && modoOperacao === 'producao') {
      const titulos = {
        [ACOES.CADASTRO]: 'Enviar Cadastramento Inicial à Receita?',
        [ACOES.PERIODICOS]: 'Enviar S-1200 + S-1210 à Receita?',
        [ACOES.FECHAMENTO]: 'Enviar S-1299 (fechamento) à Receita?',
      };
      setConfirmModal({
        type: 'transmitir',
        passoId,
        extras,
        title: titulos[passoId] || 'Envio real à Receita',
        message: 'O sistema enviará e consultará automaticamente (lote a lote).',
        detail: 'Confirme apenas se os dados estão corretos.',
        confirmLabel: 'Enviar',
        variant: 'primary',
      });
      return;
    }
    executarInterno(passoId, extras);
  }

  async function resetarPipelineInterno(incluirCadastro) {
    setResetando(true);
    setErro('');
    try {
      const res = await contabilService.resetEsocialPipelineCompetencia(socioId, {
        competencia,
        incluirCadastro,
        modoOperacao,
      });
      if (res.aviso) setAviso(res.aviso);
      if (res.pipeline) aplicarPipeline(res.pipeline, { syncParent: true });
      else await carregar({ silencioso: true });
    } catch (e) {
      notificarToast(e.message || 'Erro ao resetar.', 'erro');
    } finally {
      setResetando(false);
    }
  }

  function resetarPipeline(incluirCadastro) {
    setConfirmModal({
      type: 'reset',
      incluirCadastro,
      title: incluirCadastro ? 'Resetar cadastro e mensal?' : 'Resetar passos mensais?',
      message: incluirCadastro
        ? 'Apaga cadastro + mensal desta competência.'
        : 'Apaga S-1200/S-1210/S-1299. Mantém cadastro.',
      confirmLabel: incluirCadastro ? 'Reset tudo' : 'Reset mensal',
      variant: 'danger',
    });
  }

  function aoConfirmarModal() {
    if (!confirmModal) return;
    const { type, passoId, extras, incluirCadastro } = confirmModal;
    setConfirmModal(null);
    if (type === 'transmitir') executarInterno(passoId, extras);
    else if (type === 'reset') resetarPipelineInterno(incluirCadastro);
  }

  const sandbox = modoOperacao === 'sandbox';
  const fases = pipeline?.fasesDominio;
  const empresaId = pipeline?.socio?.empresaId || socioDraft?.empresaId;
  const fechamentoOk = fases?.fechamento?.concluida;
  const sociosPendentes = fases?.fechamento?.sociosPendentes || [];
  const temProcessando = (pendencias) => pendencias?.some((p) => p.situacao === 'processando');
  const temRecibosSandbox = fases?.cadastramentoInicial?.pendencias?.some(passoEhMockTeste)
    || fases?.eventosPeriodicos?.pendencias?.some(passoEhMockTeste);

  useEffect(() => {
    onTemRecibosSandboxChange?.(!!temRecibosSandbox);
  }, [temRecibosSandbox, onTemRecibosSandboxChange]);

  useEffect(() => {
    if (!modoEnvio) return;
    onPipelineMetaChange?.({
      certificadoOk: pipeline?.certificadoOk,
      certificadoValidoAte: pipeline?.certificado?.validoAte || null,
      cenarioLabel: pipeline?.cenarioLabel || null,
      resetando,
      temRecibosSandbox: !!temRecibosSandbox,
    });
  }, [
    modoEnvio,
    onPipelineMetaChange,
    pipeline,
    resetando,
    temRecibosSandbox,
  ]);

  useImperativeHandle(ref, () => ({
    resetMensal: () => resetarPipeline(false),
    resetTudo: () => resetarPipeline(true),
  }));

  if (!socioId) return null;

  function renderFase({ titulo, pendencias, concluida, liberado, acao, acaoLabel, extra }) {
    const proc = temProcessando(pendencias);
    const temAdv = pendencias?.some((p) => p.situacao === 'advertencia');
    return (
      <section className={`eso-dom__fase ${concluida ? 'eso-dom__fase--ok' : ''} ${!liberado ? 'eso-dom__fase--lock' : ''}`}>
        <header className="eso-dom__fase-head">
          <h4>{titulo}</h4>
          <div className="eso-dom__fase-head-actions">
            {concluida && (
              <span className={`ui-badge ${temAdv ? 'ui-badge--warn' : 'ui-badge--ok'}`}>
                {temAdv ? 'Advertência' : 'Concluído'}
              </span>
            )}
            {!liberado && !concluida && (
              <span className="ui-badge">Aguardando</span>
            )}
            {liberado && !concluida && (
              <>
                <span className="ui-badge ui-badge--warn">Pendente</span>
                {acao && (
                  <button
                    type="button"
                    className="fis-btn fis-btn--primary"
                    disabled={!!executando || (!sandbox && acao !== ACOES.CONSULTA && !pipeline?.certificadoOk)}
                    onClick={() => executar(acao)}
                  >
                    {executando === acao ? 'Enviando…' : acaoLabel}
                  </button>
                )}
                {proc && (
                  <button
                    type="button"
                    className="fis-btn fis-btn--ghost"
                    disabled={!!executando}
                    onClick={() => executarInterno(acao)}
                  >
                    Atualizar
                  </button>
                )}
              </>
            )}
          </div>
        </header>
        {extra}
        <PendenciasTable pendencias={pendencias} sandbox={sandbox} />
        <AdvertenciasPendencia pendencias={pendencias} />
        {pendencias?.some((p) => p.situacao === 'erro') && (
          <ErrosPendencia pendencias={pendencias} />
        )}
      </section>
    );
  }

  return (
    <section className="eso-pipe eso-dom">
      {aviso && <p className="eso-aviso">{aviso}</p>}
      {erro && <p className="eso-erro">{erro}</p>}

      {loading && !pipeline ? (
        <HubLoadingCentro text="Carregando pipeline…" compact />
      ) : fases && (
        <div className="eso-dom__fases">
          <section className={`eso-dom__fase ${fases.consultaNacional.concluida ? 'eso-dom__fase--ok' : ''}`}>
            <header className="eso-dom__fase-head">
              <h4>0 · {fases.consultaNacional.titulo}</h4>
              <div className="eso-dom__fase-head-actions">
                {fases.consultaNacional.concluida ? (
                  <span className="ui-badge ui-badge--ok">Feita</span>
                ) : (
                  <>
                    <span className="ui-badge ui-badge--warn">Pendente</span>
                    <button
                      type="button"
                      className="fis-btn fis-btn--primary"
                      disabled={!!executando}
                      onClick={() => executar(ACOES.CONSULTA)}
                    >
                      {executando === ACOES.CONSULTA ? 'Consultando…' : 'Consultar'}
                    </button>
                  </>
                )}
              </div>
            </header>
          </section>

          {renderFase({
            titulo: '1 · Cadastramento Inicial',
            pendencias: fases.cadastramentoInicial.pendencias,
            concluida: fases.cadastramentoInicial.concluida,
            liberado: fases.cadastramentoInicial.liberado,
            acao: ACOES.CADASTRO,
            acaoLabel: 'Enviar cadastro',
          })}

          {!modoEnvio && (
            <section className={`eso-dom__fase ${pipeline?.preparacaoMensal?.prontoParaL1 ? 'eso-dom__fase--ok' : ''}`}>
              <header className="eso-dom__fase-head">
                <h4>2 · Calcular pró-labore</h4>
                <div className="eso-dom__fase-head-actions">
                  {fases.cadastramentoInicial.concluida && !pipeline?.preparacaoMensal?.calculado && (
                    <>
                      <InputReais
                        className="eso-input eso-input--money eso-calc-panel__valor"
                        value={valorMes}
                        onChange={setValorMes}
                        aria-label="Valor pró-labore em reais"
                      />
                      <button
                        type="button"
                        className="fis-btn fis-btn--primary"
                        disabled={!!executando}
                        onClick={() => executar(ACOES.CALCULAR, { valor: valorMes })}
                      >
                        {executando === ACOES.CALCULAR ? 'Calculando…' : 'Calcular'}
                      </button>
                    </>
                  )}
                  {pipeline?.preparacaoMensal?.calculado && (
                    <span className="ui-badge ui-badge--ok">Calculado</span>
                  )}
                </div>
              </header>
              {pipeline?.preparacaoMensal?.calculado && pipeline?.prolabore && (
                <div className="eso-calc-panel__grid">
                  <div>
                    <span>Bruto</span>
                    <strong>{formatMoney(pipeline.prolabore.valor)}</strong>
                  </div>
                  <div>
                    <span>INSS</span>
                    <strong>{formatMoney(pipeline.prolabore.inssSocio)}</strong>
                  </div>
                  <div>
                    <span>IRRF</span>
                    <strong>{formatMoney(pipeline.prolabore.irrf)}</strong>
                  </div>
                  <div className="eso-calc-panel__destaque">
                    <span>Líquido</span>
                    <strong>{formatMoney(pipeline.prolabore.liquido)}</strong>
                  </div>
                </div>
              )}
            </section>
          )}

          {renderFase({
            titulo: modoEnvio ? '2 · Eventos Periódicos' : '3 · Eventos Periódicos',
            pendencias: fases.eventosPeriodicos.pendencias,
            concluida: fases.eventosPeriodicos.concluida,
            liberado: fases.eventosPeriodicos.liberado,
            acao: ACOES.PERIODICOS,
            acaoLabel: 'Enviar S-1200 + S-1210',
          })}

          {/* S-1299 e guia são da EMPRESA — ficam no card de fechamento do painel mensal. */}
          <section className={`eso-dom__fase ${fechamentoOk ? 'eso-dom__fase--ok' : ''}`}>
            <header className="eso-dom__fase-head">
              <h4>{modoEnvio ? '3' : '4'} · Fechamento e guia</h4>
              <div className="eso-dom__fase-head-actions">
                {fechamentoOk ? (
                  <span className="ui-badge ui-badge--ok">Empresa fechada</span>
                ) : !onIrPainelMensal ? (
                  <span className="ui-badge">No painel da empresa</span>
                ) : null}
                {onIrPainelMensal ? (
                  <button
                    type="button"
                    className={`fis-btn fis-btn--sm${!fechamentoOk && !sociosPendentes.length ? '' : ' fis-btn--ghost'}`}
                    onClick={onIrPainelMensal}
                  >
                    {fechamentoOk ? 'Ver no painel mensal' : 'Ir ao painel mensal'}
                  </button>
                ) : null}
              </div>
            </header>
            <p className="eso-dom__nota">
              {fechamentoOk
                ? 'A competência já foi fechada para a empresa toda. A guia da folha está no painel mensal da empresa.'
                : sociosPendentes.length
                  ? `O fechamento é feito no painel mensal da empresa, depois de todos os sócios. Falta: ${sociosPendentes.join(', ')}.`
                  : 'Todos os sócios já foram enviados. Vá ao painel mensal da empresa para fechar a competência e gerar a guia.'}
            </p>
          </section>
        </div>
      )}

      <ConfirmModal
        open={!!confirmModal}
        title={confirmModal?.title || ''}
        message={confirmModal?.message}
        detail={confirmModal?.detail}
        confirmLabel={confirmModal?.confirmLabel || 'Confirmar'}
        cancelLabel="Cancelar"
        variant={confirmModal?.variant || 'primary'}
        loading={resetando || !!executando}
        onConfirm={aoConfirmarModal}
        onCancel={() => setConfirmModal(null)}
      />
    </section>
  );
});

export default EsocialPipelinePanel;
