'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import ImpedimentoGuia from '@/components/Fiscal/ImpedimentoGuia';
import ParcelamentosAuditoria from '@/components/Fiscal/ParcelamentosAuditoria';
import contabilService from '@/services/contabilService';
import ConfirmModal from '@/components/ConfirmModal/ConfirmModal';
import { notificarToast } from '@/components/Toast/Toast';
import HubLoadingCentro from '@/components/EmpresaHub/HubLoadingCentro';
import useReceitaConexao from '@/hooks/useReceitaConexao';
import { PGDAS_ANO_MINIMO } from '@/utils/fiscalAnos';

function formatMoeda(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

const DOCS = [
  {
    tipo: 'pgdas_recibo',
    label: 'PGDAS — Recibo',
    hint: 'Recibo da declaração — sincronize com a Receita ou envie PDF',
    accept: '.pdf',
    pgdas: true,
  },
  {
    tipo: 'pgdas_declaracao',
    label: 'PGDAS — Declaração',
    hint: 'PDF da declaração PGDAS-D',
    accept: '.pdf',
    pgdas: true,
  },
  {
    tipo: 'das_guia',
    label: 'DAS (guia)',
    hint: 'Guia de pagamento quando houver tributo — se o mês não teve faturamento, use Sem faturamento',
    accept: '.pdf',
    pgdas: true,
  },
  {
    tipo: 'esocial',
    label: 'e-Social',
    hint: 'Comprovante do pró-labore (quando houver)',
    accept: '.pdf',
  },
  {
    tipo: 'parcelamento',
    label: 'Parcelamento',
    hint: 'Guia do parcelamento DAS ou REFIS/PERT — obrigação quando houver débito parcelado',
    accept: '.pdf',
  },
];

function readFileBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Falha ao ler o arquivo.'));
    reader.readAsDataURL(file);
  });
}

export default function PgdasAuditoriaCard({
  empresaId,
  ano,
  mes,
  refreshKey = 0,
  onAtualizado = null,
  onCarteiraRefresh = null,
  onSyncLoteConcluido = null,
  toolbarHost = null,
  toolbarInHead = false,
  onIrConfiguracao = null,
}) {
  const router = useRouter();
  const { pronta: receitaPronta, loading: receitaLoading } = useReceitaConexao();
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(null);
  const [dispensandoEsocial, setDispensandoEsocial] = useState(false);
  const [dispensandoDas, setDispensandoDas] = useState(false);
  const [sincronizando, setSincronizando] = useState(false);
  const [sincronizandoLote, setSincronizandoLote] = useState(null);
  const [confirmLoteModo, setConfirmLoteModo] = useState(null);
  const [resumoLote, setResumoLote] = useState(null);
  const [baixando, setBaixando] = useState(null);
  const [erro, setErro] = useState('');
  const [errosUpload, setErrosUpload] = useState({});
  const inputRefs = useRef({});

  const carregar = useCallback(async () => {
    if (!empresaId || !ano || !mes) {
      setStatus(null);
      return;
    }
    setLoading(true);
    setErro('');
    try {
      const data = await contabilService.getAuditoriaSn(empresaId, ano, mes, { force: true });
      setStatus(data);
    } catch (e) {
      setStatus(null);
      setErro(e.message || 'Erro ao carregar auditoria.');
    } finally {
      setLoading(false);
    }
  }, [empresaId, ano, mes]);

  useEffect(() => {
    carregar();
  }, [carregar, refreshKey]);

  async function handleUpload(tipo, file) {
    if (!file || !empresaId) return;
    setUploading(tipo);
    setErro('');
    setErrosUpload((prev) => {
      const next = { ...prev };
      delete next[tipo];
      return next;
    });
    try {
      const contentBase64 = await readFileBase64(file);
      const data = await contabilService.uploadDocSn(empresaId, {
        ano,
        mes,
        tipo,
        filename: file.name,
        contentBase64,
      });
      setStatus(data);
      onAtualizado?.(data);
      if (typeof onCarteiraRefresh === 'function') onCarteiraRefresh(data);
      notificarToast(`«${file.name}» validado com sucesso.`);
    } catch (e) {
      const mensagens = [
        ...(e.validacao?.avisos || []),
        ...(e.validacao?.erros?.length
          ? e.validacao.erros
          : [e.message || 'Erro ao enviar arquivo.']),
      ];
      setErrosUpload((prev) => ({ ...prev, [tipo]: mensagens }));
      notificarToast(mensagens[0] || 'Erro ao enviar arquivo.', 'erro');
    } finally {
      setUploading(null);
      const ref = inputRefs.current[tipo];
      if (ref) ref.value = '';
    }
  }

  async function handleSemProlabore() {
    if (!empresaId || dispensandoEsocial) return;
    setDispensandoEsocial(true);
    setErro('');
    try {
      const data = await contabilService.dispensarEsocialSn(empresaId, ano, mes);
      setStatus(data);
      onAtualizado?.(data);
      if (typeof onCarteiraRefresh === 'function') onCarteiraRefresh(data);
    } catch (e) {
      setErro(e.message || 'Erro ao dispensar e-Social.');
    } finally {
      setDispensandoEsocial(false);
    }
  }

  async function handleSemFaturamento() {
    if (!empresaId || dispensandoDas) return;
    setDispensandoDas(true);
    setErro('');
    try {
      const data = await contabilService.dispensarDasSemFaturamentoSn(empresaId, ano, mes);
      setStatus(data);
      onAtualizado?.(data);
      if (typeof onCarteiraRefresh === 'function') onCarteiraRefresh(data);
      notificarToast('DAS dispensado — mês sem faturamento.', 'sucesso');
    } catch (e) {
      setErro(e.message || 'Erro ao marcar sem faturamento.');
      notificarToast(e.message || 'Erro ao marcar sem faturamento.', 'erro');
    } finally {
      setDispensandoDas(false);
    }
  }

  async function handleBaixar(tipo) {
    if (!empresaId || baixando) return;
    setBaixando(tipo);
    setErro('');
    try {
      const { blob, filename } = await contabilService.downloadAuditoriaSn(empresaId, ano, mes, tipo);
      await contabilService.triggerDownloadBlob({ blob, filename, fallback: `${tipo}-${mes}-${ano}.pdf` });
    } catch (e) {
      setErro(e.message || 'Erro ao baixar comprovante.');
    } finally {
      setBaixando(null);
    }
  }

  async function handleBaixarTodos() {
    const tipos = (status?.documentos || [])
      .filter((d) => d.downloadDisponivel)
      .map((d) => d.tipo);
    if (!tipos.length) return;
    setBaixando('todos');
    setErro('');
    try {
      for (const tipo of tipos) {
        const { blob, filename } = await contabilService.downloadAuditoriaSn(empresaId, ano, mes, tipo);
        await contabilService.triggerDownloadBlob({ blob, filename, fallback: `${tipo}-${mes}-${ano}.pdf` });
      }
    } catch (e) {
      setErro(e.message || 'Erro ao baixar comprovantes.');
    } finally {
      setBaixando(null);
    }
  }

  async function handleSincronizarPgdas() {
    if (!empresaId || sincronizando || sincronizandoLote || !receitaPronta) return;
    setSincronizando(true);
    setErro('');
    setResumoLote(null);
    try {
      const data = await contabilService.sincronizarPgdasSn(empresaId, ano, mes);
      setStatus(data.auditoria || data);
      onAtualizado?.(data.auditoria || data);
      if (typeof onCarteiraRefresh === 'function') onCarteiraRefresh(data.auditoria || data);
    } catch (e) {
      setErro(e.message || 'Erro ao sincronizar PGDAS/DAS.');
    } finally {
      setSincronizando(false);
    }
  }

  async function executarSincronizarLote(modo) {
    if (!ano || !empresaId || sincronizando || sincronizandoLote || !receitaPronta) return;
    const historicoCompleto = modo === 'historico';

    setConfirmLoteModo(null);
    setSincronizandoLote(modo);
    setErro('');
    setResumoLote(null);
    try {
      const data = await contabilService.sincronizarPgdasLoteSn({
        ano: historicoCompleto ? new Date().getFullYear() : ano,
        empresaId,
        historicoCompleto,
      });
      setResumoLote(data);
      onSyncLoteConcluido?.(data);
      const audit = await contabilService.getAuditoriaSn(empresaId, ano, mes, { force: true });
      setStatus(audit);
      onAtualizado?.(audit);
      if (typeof onCarteiraRefresh === 'function') onCarteiraRefresh(audit);
    } catch (e) {
      setErro(e.message || 'Erro ao sincronizar PGDAS em lote.');
    } finally {
      setSincronizandoLote(null);
    }
  }

  function handleSincronizarLote(modo) {
    if (!ano || !empresaId || sincronizando || sincronizandoLote || !receitaPronta) return;
    setConfirmLoteModo(modo);
  }

  function textoConfirmLote() {
    if (confirmLoteModo === 'historico') {
      return {
        title: 'Sincronizar histórico',
        message: `Sincronizar todos os períodos declarados na Receita Federal para esta empresa (${PGDAS_ANO_MINIMO}–${new Date().getFullYear()})?`,
      };
    }
    return {
      title: 'Sincronizar ano',
      message: `Sincronizar todos os meses declarados na Receita Federal para esta empresa em ${ano}?`,
    };
  }

  if (!empresaId) return null;

  const docMap = new Map((status?.documentos || []).map((d) => [d.tipo, d]));
  const docsBaixaveis = (status?.documentos || []).filter((d) => d.downloadDisponivel);
  const precisaSync = !!status?.precisaSyncPgdas;
  const syncBloqueado = !receitaPronta || receitaLoading;
  const titleSyncBloqueado =
    'Configure e teste a Conexão Receita em Configuração do escritório para sincronizar.';

  const auditoriaToolbar = (
    <div className="apu-auditoria-baixar-todos sn-hub-aud-actions">
      <button
        type="button"
        className={`fis-btn fis-btn--sm${precisaSync && !syncBloqueado ? ' fis-btn--warn' : ' fis-btn--ghost'}`}
        disabled={!!sincronizando || !!sincronizandoLote || syncBloqueado}
        title={syncBloqueado ? titleSyncBloqueado : 'Consulta a Receita e grava recibo, declaração e guia DAS desta competência'}
        onClick={handleSincronizarPgdas}
      >
        {sincronizando ? 'Sincronizando…' : 'Sincronizar mês'}
      </button>
      <button
        type="button"
        className="fis-btn fis-btn--sm fis-btn--ghost"
        disabled={!!sincronizando || !!sincronizandoLote || !empresaId || syncBloqueado}
        title={syncBloqueado ? titleSyncBloqueado : 'Puxa da Receita todos os meses declarados desta empresa no ano selecionado'}
        onClick={() => handleSincronizarLote('empresa')}
      >
        {sincronizandoLote === 'empresa' ? 'Sincronizando ano…' : 'Sincronizar ano'}
      </button>
      <button
        type="button"
        className="fis-btn fis-btn--sm fis-btn--primary"
        disabled={!!sincronizando || !!sincronizandoLote || !empresaId || syncBloqueado}
        title={
          syncBloqueado
            ? titleSyncBloqueado
            : `Puxa da Receita todos os períodos declarados (${PGDAS_ANO_MINIMO} até hoje)`
        }
        onClick={() => handleSincronizarLote('historico')}
      >
        {sincronizandoLote === 'historico' ? 'Sincronizando histórico…' : 'Sincronizar histórico'}
      </button>
      {docsBaixaveis.length > 0 && (
        <button
          type="button"
          className="fis-btn fis-btn--sm fis-btn--ghost"
          disabled={!!baixando}
          onClick={handleBaixarTodos}
        >
          {baixando === 'todos' ? 'Baixando…' : `Baixar todos (${docsBaixaveis.length})`}
        </button>
      )}
    </div>
  );

  return (
    <div className="sn-view-card apu-auditoria-card">
      {syncBloqueado && !receitaLoading ? (
        <p className="apu-hint apu-hint--warn apu-auditoria-hint-sync">
          Sincronizar exige Conexão Receita configurada e testada.
          {' '}
          <button
            type="button"
            className="fis-link-btn"
            onClick={() => router.push('/config-escritorio')}
          >
            Abrir Config. escritório →
          </button>
          {' '}Enquanto isso, envie os PDFs manualmente.
        </p>
      ) : null}
      {precisaSync && !syncBloqueado && (
        <p className="apu-hint apu-hint--warn apu-auditoria-hint-sync">
          Falta salvar os PDFs desta competência — clique em <strong>Sincronizar mês</strong> (manual).
        </p>
      )}

      {toolbarInHead && toolbarHost
        ? createPortal(auditoriaToolbar, toolbarHost)
        : !toolbarInHead
          ? auditoriaToolbar
          : null}

      {resumoLote?.resumo && (
        <p className="apu-hint apu-auditoria-hint-ok">
          Lote
          {resumoLote.historicoCompleto
            ? ` ${resumoLote.anoInicio}–${resumoLote.anoFim}`
            : ` ${resumoLote.ano}`}
          : {resumoLote.resumo.sincronizadas}/{resumoLote.resumo.competencias}{' '}
          competência(s) sincronizada(s)
          {resumoLote.resumo.erros > 0 ? ` · ${resumoLote.resumo.erros} erro(s)` : ''}.
        </p>
      )}

      {loading && !status ? (
        <HubLoadingCentro text="Carregando auditoria…" />
      ) : (
        <ul className="apu-auditoria-lista">
          {(status?.documentos || [])
            .filter((st) => st && (st.aplica || st.semCadastro || st.foraVigencia))
            .map((st) => {
            const tipo = st.tipo;
            const semCadastro = !!st.semCadastro;
            const foraVigencia = !!st.foraVigencia;
            const docMeta = DOCS.find((d) => d.tipo === tipo)
              || (String(tipo).startsWith('parc_') ? DOCS.find((d) => d.tipo === 'parcelamento') : null)
              || { hint: st.hint || '', accept: '.pdf', pgdas: false };

            const ok = !!st?.ok || foraVigencia;
            const itemWarn = !!st?.precisaSincronizar;
            const itemOk = ok && !itemWarn;
            const podeBaixar = !!st?.downloadDisponivel;
            const enviando = uploading === tipo;
            const esocialDispensado = tipo === 'esocial' && !!st?.dispensado;
            const esocialSemMovimento = tipo === 'esocial'
              && st?.esocialAuto
              && st?.esocialTipoEvento === 'S-1299';
            const guiaDispensada = tipo === 'das_guia' && !!st?.dispensado;
            const mensagensUpload = errosUpload[tipo] || [];
            const temErroUpload = mensagensUpload.length > 0;

            return (
              <li
                key={tipo}
                className={[
                  'apu-auditoria-item',
                  semCadastro || foraVigencia ? 'apu-auditoria-item--muted' : '',
                  itemOk ? 'apu-auditoria-item--ok' : '',
                  itemWarn && !itemOk ? 'apu-auditoria-item--warn' : '',
                  temErroUpload ? 'apu-auditoria-item--erro' : '',
                ].filter(Boolean).join(' ')}
              >
                <div className="apu-auditoria-item__head">
                  <span
                    className={`apu-auditoria-check${itemOk ? ' apu-auditoria-check--ok' : itemWarn ? ' apu-auditoria-check--warn' : ''}`}
                  >
                    {semCadastro ? '—' : itemOk ? '✓' : itemWarn ? '!' : '○'}
                  </span>
                  <div className="apu-auditoria-item__conteudo">

                    <strong>
                      {st.label}
                      {itemWarn && (
                        <span className="apu-auditoria-opcional apu-auditoria-opcional--warn"> — sincronizar</span>
                      )}
                      {esocialDispensado && (
                        <span className="apu-auditoria-opcional"> — sem pró-labore</span>
                      )}
                      {st?.esocialAuto && tipo === 'esocial' && (
                        <span className="apu-auditoria-opcional">
                          {esocialSemMovimento
                            ? ' — fechamento sem movimento'
                            : ' — transmitido no e-Social'}
                        </span>
                      )}
                      {guiaDispensada && (
                        <span className="apu-auditoria-opcional">
                          {/sem faturamento/i.test(String(st?.observacao || ''))
                            ? ' — sem faturamento'
                            : (st?.semMovimento || /sem movimento/i.test(String(st?.observacao || '')))
                              ? ' — sem movimento'
                              : ' — DAS dispensado'}
                        </span>
                      )}
                      {foraVigencia && (
                        <span className="apu-auditoria-opcional"> — fora da vigência</span>
                      )}
                    </strong>
                      <ImpedimentoGuia key={`${empresaId}:${ano}:${mes}:${tipo}`} documento={st} regime="sn"
                        empresaId={empresaId} empresaNome={status?.empresa?.razaoSocial} ano={ano} mes={mes}
                        disabled={!!uploading}
                        onAtualizado={(data) => { setStatus(data); onCarteiraRefresh?.(data); }} />
                    <p className="apu-hint">
                      {semCadastro ? (st.hint || docMeta.hint) : (st.hint || docMeta.hint)}
                    </p>
                    {(tipo === 'parcelamento' || String(tipo).startsWith('parc_')) && (
                      <ParcelamentosAuditoria
                        empresaId={empresaId}
                        regime="sn"
                        temCadastro={!semCadastro}
                        onSalvo={carregar}
                      />
                    )}
                    {st?.numeroDeclaracao && tipo === 'pgdas_recibo' && (
                      <p className="apu-auditoria-validado">Declaração nº {st.numeroDeclaracao}</p>
                    )}
                    {tipo === 'pgdas_recibo' && Number(st?.receitaPa) > 0 && (
                      <p className="apu-auditoria-validado">
                        Receita PA: {formatMoeda(st.receitaPa)}
                        {Number(st?.totalDevido) > 0
                          ? ` · tributo ${formatMoeda(st.totalDevido)}`
                          : ''}
                      </p>
                    )}
                    {st?.semMovimento && tipo === 'pgdas_recibo' && (
                      <p className="apu-auditoria-validado">Sem movimento no mês</p>
                    )}
                    {st?.numeroDas && tipo === 'das_guia' && (
                      <p className="apu-auditoria-validado">DAS nº {st.numeroDas}</p>
                    )}
                    {tipo === 'das_guia' && st?.dasStatusLabel && (
                      <p
                        className={`apu-auditoria-validado${
                          st.dasPago ? '' : st.dasStatus === 'vencido' ? ' apu-hint--warn' : ''
                        }`}
                      >
                        {st.dasPago ? 'DAS pago' : st.dasStatusLabel}
                        {Number(st?.totalDevido) > 0 && !st.dasPago
                          ? ` · ${formatMoeda(st.totalDevido)}`
                          : ''}
                      </p>
                    )}
                    {st?.esocialAuto && tipo === 'esocial' && st?.esocialRecibo && (
                      <p className="apu-auditoria-validado">
                        {esocialSemMovimento
                          ? 'Fechamento sem movimento transmitido no e-Social'
                          : 'Pró-labore transmitido no e-Social'}{' '}
                        · recibo {st.esocialRecibo}
                      </p>
                    )}
                    {st?.nomeOriginal && itemOk && (
                      <p className="apu-auditoria-arquivo">{st.nomeDownload || st.nomeOriginal}</p>
                    )}
                    {st?.observacao && tipo === 'das_guia' && !ok && !guiaDispensada && (
                      <p className="apu-hint apu-hint--warn">{st.observacao}</p>
                    )}
                    {st?.observacao && tipo === 'das_guia' && guiaDispensada && (
                      <p className="apu-auditoria-validado">{st.observacao}</p>
                    )}
                    {temErroUpload && mensagensUpload.map((mensagem, index) => (
                      <p key={`${tipo}-erro-${index}`} className="apu-hint apu-hint--warn">
                        {mensagem}
                      </p>
                    ))}
                    {st?.validacao?.valido && String(tipo).startsWith('parc_') && st?.validacao?.extraido?.competencia && (
                      <p className="apu-auditoria-validado">
                        Guia validada · competência {st.validacao.extraido.competencia.slice(4, 6)}/
                        {st.validacao.extraido.competencia.slice(0, 4)}
                        {st.validacao.extraido.valorParcela != null && (
                          <> · {formatMoeda(st.validacao.extraido.valorParcela)}</>
                        )}
                      </p>
                    )}
                  </div>
                </div>
                <div className="apu-auditoria-item__direita">
                  {itemOk && <span className="apu-auditoria-badge">{st.justificado ? 'Feito com justificativa' : 'Feito'}</span>}
                  {itemWarn && !itemOk && (
                    <span className="apu-auditoria-badge apu-auditoria-badge--warn">Pendente</span>
                  )}
                  {!semCadastro && !esocialDispensado && !guiaDispensada && !foraVigencia && (
                    <div className="apu-auditoria-item__acoes">
                      {podeBaixar && (
                        <button
                          type="button"
                          className="fis-btn fis-btn--sm fis-btn--ghost"
                          disabled={!!baixando}
                          onClick={() => handleBaixar(tipo)}
                        >
                          {baixando === tipo ? 'Baixando…' : 'Baixar'}
                        </button>
                      )}
                      {tipo === 'esocial' && !ok && (
                        <button
                          type="button"
                          className="fis-btn fis-btn--sm fis-btn--ghost"
                          disabled={dispensandoEsocial}
                          onClick={handleSemProlabore}
                        >
                          {dispensandoEsocial ? 'Salvando…' : 'Sem pró-labore'}
                        </button>
                      )}
                      {tipo === 'das_guia' && !ok && (
                        <button
                          type="button"
                          className="fis-btn fis-btn--sm fis-btn--ghost"
                          disabled={dispensandoDas}
                          onClick={handleSemFaturamento}
                        >
                          {dispensandoDas ? 'Salvando…' : 'Sem faturamento'}
                        </button>
                      )}
                      <label className="apu-auditoria-upload">
                        <input
                          ref={(el) => { inputRefs.current[tipo] = el; }}
                          type="file"
                          accept={docMeta.accept}
                          disabled={enviando}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleUpload(tipo, f);
                          }}
                        />
                        <span className="fis-btn fis-btn--sm">
                          {enviando ? 'Enviando…' : ok && !st.justificado ? 'Substituir' : 'Enviar arquivo'}
                        </span>
                      </label>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {erro && (
        <div className="fis-alert fis-alert--error apu-auditoria-erro">
          <p>{erro}</p>
        </div>
      )}

      {status?.podeFechar && (
        <div className="fis-alert fis-alert--ok apu-auditoria-fechado">
          Auditoria completa — todos os comprovantes do mês estão ok.
        </div>
      )}

      {status?.pendentes?.length > 0 && (
        <p className="apu-hint apu-hint--warn">
          Pendente: {status.pendentes.join(', ')}
        </p>
      )}

      <ConfirmModal
        open={!!confirmLoteModo && receitaPronta}
        title={textoConfirmLote().title}
        message={textoConfirmLote().message}
        detail={`Consulta a Receita Federal mês a mês (recibo, declaração, guia DAS e pagamento). PGDAS-D disponível a partir de ${PGDAS_ANO_MINIMO}. Pode levar vários minutos.`}
        confirmLabel="Sincronizar"
        cancelLabel="Cancelar"
        variant="primary"
        loading={!!sincronizandoLote}
        onConfirm={() => executarSincronizarLote(confirmLoteModo)}
        onCancel={() => setConfirmLoteModo(null)}
      />
    </div>
  );
}
