'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import ImpedimentoGuia from '@/components/Fiscal/ImpedimentoGuia';
import ParcelamentosAuditoria from '@/components/Fiscal/ParcelamentosAuditoria';
import contabilService from '@/services/contabilService';
import HubLoadingCentro from '@/components/EmpresaHub/HubLoadingCentro';
import { notificarToast } from '@/components/Toast/Toast';
import { formatCnpj } from '@/hooks/useFiscalPage';
import useReceitaConexao from '@/hooks/useReceitaConexao';

function formatMoeda(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

const DOCS_META = {
  mit: {
    hint: 'Recibo PDF do portal ou comprovante JSON via Sincronizar recibo (e-CAC)',
    accept: '.pdf,.png,.jpg,.jpeg,.json',
  },
  dctfweb: {
    hint: 'Recibo da declaração transmitida (com movimento no mês)',
    accept: '.pdf,.png,.jpg,.jpeg',
  },
  efd: {
    hint: 'Recibo de entrega do PVA',
    accept: '.pdf,.png,.jpg,.jpeg',
  },
  iss: {
    hint: 'Guia da prefeitura',
    accept: '.pdf,.png,.jpg,.jpeg',
  },
  esocial: {
    hint: 'Comprovante do pró-labore (quando houver)',
    accept: '.pdf,.png,.jpg,.jpeg',
  },
  parc_default: {
    hint: 'Guia do parcelamento (DAS, REFIS, PERT, etc.) — CNPJ e competência conferidos no PDF.',
    accept: '.pdf,.png,.jpg,.jpeg',
  },
};

function metaDocAuditoria(st) {
  if (st?.semCadastro) {
    return { accept: '', hint: st.hint || 'Não existe parcelamento cadastrado nesta empresa.' };
  }
  if (String(st?.tipo || '').startsWith('parc_')) {
    return { ...DOCS_META.parc_default, hint: st.hint || DOCS_META.parc_default.hint };
  }
  return DOCS_META[st?.tipo] || { accept: '.pdf,.png,.jpg,.jpeg', hint: st?.hint || '' };
}

function ehParcelamentoLp(tipo) {
  return tipo === 'parcelamento' || String(tipo || '').startsWith('parc_');
}

/** e-Social e parcelamentos — upload permitido mesmo com apuração fechada (backend reabre). */
function permiteUploadFechado(tipo) {
  return tipo === 'esocial' || ehParcelamentoLp(tipo);
}

function readFileBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Falha ao ler o arquivo.'));
    reader.readAsDataURL(file);
  });
}

export default function ApuracaoAuditoriaCard({
  empresaId,
  ano,
  mes,
  refreshKey = 0,
  portalIss = null,
  onFechado = null,
  onCarteiraRefresh = null,
  toolbarHost = null,
  toolbarInHead = false,
  onIrConfiguracao = null,
}) {
  const router = useRouter();
  const { pronta: receitaPronta, loading: receitaLoading } = useReceitaConexao();
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(null);
  const [fechando, setFechando] = useState(false);
  const [dispensandoEsocial, setDispensandoEsocial] = useState(false);
  const [sincronizandoMit, setSincronizandoMit] = useState(false);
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
    setErrosUpload({});
    try {
      const data = await contabilService.getAuditoriaLp(empresaId, ano, mes, { force: true });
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
    setErrosUpload((prev) => {
      const next = { ...prev };
      delete next[tipo];
      return next;
    });
    try {
      const contentBase64 = await readFileBase64(file);
      const data = await contabilService.uploadDocLp(empresaId, {
        ano,
        mes,
        tipo,
        filename: file.name,
        contentBase64,
      });
      setStatus(data);
      if (typeof onCarteiraRefresh === 'function') onCarteiraRefresh(data);
      setErrosUpload((prev) => {
        const next = { ...prev };
        delete next[tipo];
        return next;
      });
      notificarToast(`«${file.name}» validado com sucesso.`);
    } catch (e) {
      const mensagens = [
        ...(e.validacao?.avisos || []),
        ...(e.validacao?.erros?.length
          ? e.validacao.erros
          : [e.message || 'Erro ao enviar arquivo.']),
      ];
      setErrosUpload((prev) => ({
        ...prev,
        [tipo]: mensagens,
      }));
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
      const data = await contabilService.dispensarEsocialLp(empresaId, ano, mes);
      setStatus(data);
    } catch (e) {
      setErro(e.message || 'Erro ao dispensar e-Social.');
    } finally {
      setDispensandoEsocial(false);
    }
  }

  async function handleBaixar(tipo) {
    if (!empresaId || baixando) return;
    setBaixando(tipo);
    setErro('');
    try {
      const { blob, filename } = await contabilService.downloadAuditoriaLp(empresaId, ano, mes, tipo);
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
        const { blob, filename } = await contabilService.downloadAuditoriaLp(empresaId, ano, mes, tipo);
        await contabilService.triggerDownloadBlob({ blob, filename, fallback: `${tipo}-${mes}-${ano}.pdf` });
      }
    } catch (e) {
      setErro(e.message || 'Erro ao baixar comprovantes.');
    } finally {
      setBaixando(null);
    }
  }

  async function handleSincronizarMit() {
    if (!empresaId || sincronizandoMit || !receitaPronta) return;
    setSincronizandoMit(true);
    setErro('');
    setErrosUpload((prev) => {
      const next = { ...prev };
      delete next.mit;
      return next;
    });
    try {
      const data = await contabilService.sincronizarReciboMitLp(empresaId, ano, mes);
      setStatus(data.auditoria || data);
      onFechado?.(data.auditoria || data);
    } catch (e) {
      setErro(e.message || 'Erro ao sincronizar recibo MIT.');
    } finally {
      setSincronizandoMit(false);
    }
  }

  async function handleFechar() {
    if (!empresaId || !status?.podeFechar) return;
    setFechando(true);
    setErro('');
    try {
      const data = await contabilService.fecharApuracaoLp(empresaId, ano, mes);
      setStatus(data);
      onFechado?.(data);
    } catch (e) {
      setErro(e.message || 'Erro ao fechar apuração.');
    } finally {
      setFechando(false);
    }
  }

  if (!empresaId) return null;

  const listaDocs = (status?.documentos || []).filter((d) => {
    if (d.tipo === 'dctfweb') return d.aplica || d.feito;
    return true;
  });
  const docMap = new Map((status?.documentos || []).map((d) => [d.tipo, d]));
  const docsBaixaveis = (status?.documentos || []).filter((d) => d.downloadDisponivel);
  const mitSt = docMap.get('mit');
  const mitPrecisaSync = !!(mitSt?.precisaSincronizar || (mitSt?.aplica && !mitSt?.downloadDisponivel && !mitSt?.ok));
  const syncBloqueado = !receitaPronta || receitaLoading;

  const auditoriaToolbar = docsBaixaveis.length > 0 ? (
    <div className="apu-auditoria-baixar-todos lp-hub-aud-actions">
      <button
        type="button"
        className="fis-btn fis-btn--sm fis-btn--ghost"
        disabled={!!baixando}
        onClick={handleBaixarTodos}
      >
        {baixando === 'todos' ? 'Baixando…' : `Baixar todos (${docsBaixaveis.length})`}
      </button>
    </div>
  ) : null;

  return (
    <div className="sn-view-card apu-auditoria-card">
      {syncBloqueado && !receitaLoading ? (
        <p className="apu-hint apu-hint--warn apu-auditoria-hint-sync">
          Sincronizar com a Receita exige conexão configurada e testada.
          {' '}
          <button
            type="button"
            className="fis-link-btn"
            onClick={() => router.push('/config-escritorio')}
          >
            Abrir Config. escritório →
          </button>
          {' '}Envie os PDFs manualmente enquanto isso.
        </p>
      ) : null}
      {mitPrecisaSync && !syncBloqueado && (
        <p className="apu-hint apu-hint--warn apu-auditoria-hint-sync">
          MIT encerrado no e-CAC, mas o comprovante ainda não está salvo aqui — clique em{' '}
          <strong>Sincronizar recibo</strong> (amarelo). Depois de salvo, use <strong>Baixar</strong>.
        </p>
      )}

      {toolbarInHead && toolbarHost && auditoriaToolbar
        ? createPortal(auditoriaToolbar, toolbarHost)
        : !toolbarInHead
          ? auditoriaToolbar
          : null}

      {loading && !status ? (
        <HubLoadingCentro text="Carregando comprovantes…" />
      ) : (
        <ul className="apu-auditoria-lista">
          {listaDocs.map((st) => {
            const docMeta = metaDocAuditoria(st);
            const tipo = st.tipo;
            const semCadastro = !!st.semCadastro;
            const foraVigencia = !!st.foraVigencia;
            const opcionalEsocial = tipo === 'esocial' && status && !status.esocialAplica;
            const issIsento = tipo === 'iss' && status && !status.issAplica;
            const esocialDispensado = tipo === 'esocial' && !st?.esocialAuto
              && (st?.validacao?.metodo === 'sem_prolabore' || !!st?.dispensado);
            const esocialAuto = tipo === 'esocial' && !!st?.esocialAuto;
            const esocialSemMovimento = esocialAuto && st?.esocialTipoEvento === 'S-1299';
            // DCTFWeb transmitida pelo sistema (com recibo real ou automática do MIT sem movimento)
            // conta como concluída — verde — mesmo quando "não se aplica" (sem movimento).
            const dctfAutomatica = tipo === 'dctfweb'
              && (st?.validacao?.metodo === 'transmissao_serpro_dctfweb'
                || st?.validacao?.metodo === 'transmissao_automatica_mit');
            const validado = st?.validado || st?.validacao?.valido || issIsento || esocialDispensado || esocialAuto || dctfAutomatica;
            const ok = st?.ok || issIsento || esocialDispensado || esocialAuto || foraVigencia || dctfAutomatica;
            const precisaSyncMit = tipo === 'mit' && (st?.precisaSincronizar || (st?.aplica && !st?.downloadDisponivel && !ok));
            const precisaAuditoriaNova = ['mit', 'efd', 'iss'].includes(tipo)
              && !issIsento
              && !st?.justificado
              && !!st?.feito
              && st?.validacao?.extraido?.debitosConferidos !== true
              && st?.validacao?.metodo !== 'transmissao_serpro'
              && st?.validacao?.metodo !== 'sincronizacao_serpro';
            const precisaReenviar = (st?.feito && !validado && !issIsento && !st?.justificado) || precisaAuditoriaNova;
            const itemOk = ok && !precisaSyncMit && !precisaReenviar;
            const itemWarn = precisaSyncMit || precisaReenviar;
            const podeEnviar = !semCadastro && !foraVigencia && st?.aplica !== false
              && (!status?.fechado || precisaReenviar || permiteUploadFechado(tipo) || st?.justificado);
            const enviando = uploading === tipo;
            const errosItem = errosUpload[tipo];
            const temErroUpload = !!errosItem?.length;
            const podeBaixar = !!st?.downloadDisponivel;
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
                    className={`apu-auditoria-check${itemOk ? ' apu-auditoria-check--ok' : itemWarn || temErroUpload ? ' apu-auditoria-check--warn' : ''}`}
                  >
                    {semCadastro ? '—' : itemOk ? '✓' : itemWarn || temErroUpload ? '!' : '○'}
                  </span>
                  <div className="apu-auditoria-item__conteudo">

                    <strong>

                      {st.label}
                      {precisaSyncMit && (
                        <span className="apu-auditoria-opcional apu-auditoria-opcional--warn"> — sincronizar</span>
                      )}
                      {esocialDispensado && (
                        <span className="apu-auditoria-opcional"> — sem pró-labore</span>
                      )}
                      {esocialAuto && (
                        <span className="apu-auditoria-opcional">
                          {esocialSemMovimento
                            ? ' — fechamento sem movimento'
                            : ' — transmitido no e-Social'}
                        </span>
                      )}
                      {issIsento && (
                        <span className="apu-auditoria-opcional"> — sem faturamento</span>
                      )}
                      {foraVigencia && (
                        <span className="apu-auditoria-opcional"> — fora da vigência</span>
                      )}
                    
                    </strong>
                      <ImpedimentoGuia key={`${empresaId}:${ano}:${mes}:${tipo}`} documento={st} regime="lp"
                        empresaId={empresaId} empresaNome={status?.empresa?.razaoSocial} ano={ano} mes={mes}
                        disabled={!!uploading}
                        onAtualizado={(data) => { setStatus(data); onCarteiraRefresh?.(data); }} />
                    <p className="apu-hint">

                      {precisaSyncMit
                        ? 'Apuração no e-CAC — falta salvar o comprovante.'
                        : issIsento
                          ? 'Sem ISS a recolher neste mês.'
                          : esocialDispensado
                            ? 'Sem pró-labore nesta competência.'
                            : esocialAuto
                              ? esocialSemMovimento
                                ? 'Recibo oficial do fechamento sem movimento.'
                                : 'Comprovante do pró-labore (quando houver)'
                              : foraVigencia || semCadastro
                                ? (st.hint || docMeta.hint)
                                : tipo === 'esocial' && opcionalEsocial
                                  ? 'Confirme se não houve pró-labore no mês.'
                                  : docMeta.hint}
                    
                    </p>

                    {ehParcelamentoLp(tipo) && (
                      <ParcelamentosAuditoria
                        empresaId={empresaId}
                        regime="lp"
                        temCadastro={!semCadastro}
                        onSalvo={carregar}
                      />
                    )}
                    {tipo === 'iss' && !issIsento && portalIss?.links?.length > 0 && (
                      <p className="apu-auditoria-portal-iss">
                        <a
                          href={portalIss.links.find((l) => l.destaque)?.url || portalIss.links[0].url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="fis-link-btn"
                        >
                          Abrir portal ISS — {portalIss.municipio || 'prefeitura'} ↗
                        </a>
                      </p>
                    )}
                    {(st?.nomeDownload || st?.nomeOriginal) && (
                      <p className="apu-auditoria-arquivo">{st.nomeDownload || st.nomeOriginal}</p>
                    )}
                    {esocialAuto && st?.esocialRecibo && (
                      <p className="apu-auditoria-validado">
                        {esocialSemMovimento
                          ? 'Fechamento sem movimento transmitido no e-Social'
                          : 'Pró-labore transmitido no e-Social'}{' '}
                        · recibo {st.esocialRecibo}
                      </p>
                    )}
                    {st?.validacao?.metodo === 'transmissao_serpro' && (
                      <p className="apu-auditoria-validado">
                        Transmitido pelo sistema (Serpro) — comprovante salvo automaticamente.
                      </p>
                    )}
                    {st?.validacao?.metodo === 'sincronizacao_serpro' && (
                      <p className="apu-auditoria-validado">
                        Sincronizado do e-CAC (Serpro) — comprovante JSON
                        {st?.validacao?.extraido?.protocolo
                          ? ` · protocolo ${st.validacao.extraido.protocolo}`
                          : ''}
                        {st?.validacao?.extraido?.semMovimento ? ' · sem movimento' : ''}.
                        Use <strong>Baixar</strong> para salvar o arquivo (.json).
                      </p>
                    )}
                    {(st?.validacao?.metodo === 'transmissao_serpro_dctfweb'
                      || st?.validacao?.metodo === 'transmissao_automatica_mit') && (
                      <p className="apu-auditoria-validado">
                        {st?.validacao?.extraido?.protocolo
                          && !/^auto$/i.test(String(st.validacao.extraido.protocolo))
                          ? `DCTFWeb transmitida pelo sistema — recibo #${st.validacao.extraido.protocolo}.`
                          : 'DCTFWeb declarada automaticamente pelo sistema — apuração sem faturamento no mês.'}
                      </p>
                    )}
                    {tipo === 'dctfweb' && st?.guiaAcumulada?.texto && (
                      <p className="apu-auditoria-validado">{st.guiaAcumulada.texto}</p>
                    )}
                    {precisaReenviar && (
                      <p className="apu-hint apu-hint--warn">
                        Arquivo antigo sem validação — envie novamente o recibo correto.
                      </p>
                    )}
                    {st?.validacao?.valido && st?.validacao?.extraido?.auditoriaEstrita && st?.validacao?.extraido?.cnpj && (
                      <p className="apu-auditoria-validado">
                        Auditado: CNPJ {formatCnpj(st.validacao.extraido.cnpj)} · competência{' '}
                        {st.validacao.extraido.competencia.slice(4, 6)}/
                        {st.validacao.extraido.competencia.slice(0, 4)}
                        {tipo === 'iss' && st.validacao.extraido.valorIss != null && (
                          <>
                            {' '}· ISS {formatMoeda(st.validacao.extraido.valorIss)} confere (
                            {formatMoeda(st.validacao.extraido.valorIssEsperado)})
                            {st.validacao.extraido.metodoExtracao === 'ocr-tesseract' && ' · via OCR'}
                          </>
                        )}
                        {tipo === 'mit' && st.validacao.extraido.debitosEsperados && (
                          <>
                            {' '}· MIT{' '}
                            {st.validacao.extraido.debitosEsperados.semMovimento
                              ? 'sem movimento conferido'
                              : `PIS ${formatMoeda(st.validacao.extraido.debitosEsperados.pis)} · COFINS ${formatMoeda(st.validacao.extraido.debitosEsperados.cofins)}${st.validacao.extraido.debitosEsperados.irpj > 0 ? ` · IRPJ ${formatMoeda(st.validacao.extraido.debitosEsperados.irpj)}` : ''}${st.validacao.extraido.debitosEsperados.csll > 0 ? ` · CSLL ${formatMoeda(st.validacao.extraido.debitosEsperados.csll)}` : ''}`}
                          </>
                        )}
                        {tipo === 'efd' && st.validacao.extraido.debitosEsperados && (
                          <>
                            {' '}· EFD PIS {formatMoeda(st.validacao.extraido.debitosEsperados.pis)} · COFINS{' '}
                            {formatMoeda(st.validacao.extraido.debitosEsperados.cofins)}
                          </>
                        )}
                      </p>
                    )}
                    {st?.validacao?.valido && ehParcelamentoLp(tipo) && st?.validacao?.extraido?.competencia && (
                      <p className="apu-auditoria-validado">
                        Guia validada: CNPJ {formatCnpj(st.validacao.extraido.cnpj)} · competência{' '}
                        {st.validacao.extraido.competencia.slice(4, 6)}/
                        {st.validacao.extraido.competencia.slice(0, 4)}
                        {st.validacao.extraido.valorParcela != null && (
                          <> · {formatMoeda(st.validacao.extraido.valorParcela)}</>
                        )}
                        {st.validacao.extraido.referenciaSispar && (
                          <> · SISPAR {st.validacao.extraido.referenciaSispar}</>
                        )}
                        {st.validacao.extraido.numeroDocumento && (
                          <> · doc {st.validacao.extraido.numeroDocumento}</>
                        )}
                      </p>
                    )}
                    {st?.validacao?.valido && !st?.validacao?.extraido?.auditoriaEstrita && st?.validacao?.extraido?.competencia && !ehParcelamentoLp(tipo) && (
                      <p className="apu-auditoria-validado">
                        Validado: competência {st.validacao.extraido.competencia.slice(4, 6)}/
                        {st.validacao.extraido.competencia.slice(0, 4)} conferida.
                      </p>
                    )}
                    {temErroUpload && (
                      <div className="apu-auditoria-item__erro">
                        {errosItem.filter((msg) => msg.startsWith('Identificado no PDF')).map((msg) => (
                          <p key={msg} className="apu-auditoria-validado">{msg}</p>
                        ))}
                        {errosItem.filter((msg) => !msg.startsWith('Identificado no PDF')).map((msg) => (
                          <p key={msg}>{msg}</p>
                        ))}
                      </div>
                    )}
                  
                  </div>
                </div>
                <div className="apu-auditoria-item__direita">
                  {itemOk && <span className="apu-auditoria-badge">{st.justificado ? 'Feito com justificativa' : 'Feito'}</span>}
                  {itemWarn && !itemOk && (
                    <span className="apu-auditoria-badge apu-auditoria-badge--warn">Pendente</span>
                  )}
                  {!semCadastro && !issIsento && !esocialDispensado && !foraVigencia && (
                    <div className="apu-auditoria-item__acoes">

                {tipo === 'mit' && precisaSyncMit && (
                  <button
                    type="button"
                    className="fis-btn fis-btn--sm fis-btn--warn"
                    disabled={sincronizandoMit || syncBloqueado}
                    title={
                      syncBloqueado
                        ? 'Configure e teste a Conexão Receita em Configuração do escritório.'
                        : 'Consulta apuração encerrada no e-CAC e salva o comprovante na auditoria'
                    }
                    onClick={handleSincronizarMit}
                  >
                    {sincronizandoMit ? 'Sincronizando…' : 'Sincronizar recibo'}
                  </button>
                )}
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
                <label className="apu-auditoria-upload">
                  <input
                    ref={(el) => { inputRefs.current[tipo] = el; }}
                    type="file"
                    accept={docMeta.accept}
                    disabled={!podeEnviar || enviando}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleUpload(tipo, f);
                    }}
                  />
                  <span className="fis-btn fis-btn--sm">
                    {enviando
                      ? 'Enviando…'
                      : precisaReenviar && status?.fechado
                        ? 'Reenviar auditoria'
                        : ok && !st.justificado
                          ? 'Substituir'
                          : 'Enviar arquivo'}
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

      {status?.fechado ? (
        <div className={`fis-alert apu-auditoria-fechado${
          status.documentos?.some((d) => d.aplica && (!d.ok || (d.feito && !d.validado && !d.justificado)))
            ? ' fis-alert--warn'
            : ' fis-alert--ok'
        }`}>
          {status.documentos?.some((d) => d.aplica && d.feito && !d.validado && !d.justificado)
            ? 'Apuração fechada, mas há comprovantes sem auditoria completa — use Reenviar auditoria nos itens marcados. O fechamento será reaberto automaticamente.'
            : status.documentos?.some((d) => d.aplica && !d.ok)
              ? 'Apuração fechada, mas há itens pendentes (ex.: parcelamento) — envie o arquivo ou marque “Sem parcelamento”. O fechamento será reaberto automaticamente.'
              : status.documentos?.some((d) => d.justificado)
                ? 'Apuração fechada com justificativa de guia não emitida. O histórico está disponível no item.'
                : 'Apuração fechada — documentos prontos para envio por e-mail.'}
        </div>
      ) : (
        <div className="apu-auditoria-footer">
          {status?.pendentes?.length > 0 && (
            <p className="apu-hint apu-hint--warn">
              Pendente: {status.pendentes.join(', ')}
            </p>
          )}
          <button
            type="button"
            className="fis-btn fis-btn--primary apu-auditoria-fechar"
            disabled={!status?.podeFechar || fechando}
            onClick={handleFechar}
          >
            {fechando ? 'Fechando…' : 'Fechar apuração da empresa'}
          </button>
        </div>
      )}
    </div>
  );
}
