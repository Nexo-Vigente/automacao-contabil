'use client';

/**
 * Auditoria MEI — guia DAS (PGMEI) + parcelamentos.
 * Validação de PDF (CNPJ/competência) no backend; UI alinhada ao SN.
 */
import { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import ImpedimentoGuia from '@/components/Fiscal/ImpedimentoGuia';
import ParcelamentosAuditoria from '@/components/Fiscal/ParcelamentosAuditoria';
import contabilService from '@/services/contabilService';
import { notificarToast } from '@/components/Toast/Toast';
import HubLoadingCentro from '@/components/EmpresaHub/HubLoadingCentro';
import useReceitaConexao from '@/hooks/useReceitaConexao';
import '@/app/apuracao/apuracao.css';
import '@/app/fiscal-modulos.css';

function readFileBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Falha ao ler o arquivo.'));
    reader.readAsDataURL(file);
  });
}

function formatMoeda(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export default function MeiAuditoriaCard({
  empresaId,
  ano,
  mes,
  refreshKey = 0,
  onAtualizado = null,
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
  const [baixando, setBaixando] = useState(null);
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState('');
  const [errosUpload, setErrosUpload] = useState({});

  const carregar = useCallback(async () => {
    if (!empresaId || !ano || !mes) return;
    setLoading(true);
    setErro('');
    try {
      const data = await contabilService.getMeiAuditoria(empresaId, ano, mes);
      setStatus(data);
      onAtualizado?.(data);
    } catch (e) {
      setErro(e.message || 'Erro ao carregar auditoria MEI.');
    } finally {
      setLoading(false);
    }
  }, [empresaId, ano, mes, onAtualizado]);

  useEffect(() => {
    carregar();
  }, [carregar, refreshKey]);

  async function handleUpload(tipo, file) {
    if (!file) return;
    setUploading(tipo);
    setErro('');
    setErrosUpload((prev) => {
      const next = { ...prev };
      delete next[tipo];
      return next;
    });
    try {
      const contentBase64 = await readFileBase64(file);
      const data = await contabilService.uploadMeiDoc(empresaId, {
        ano,
        mes,
        tipo,
        filename: file.name,
        contentBase64,
      });
      setStatus(data);
      onAtualizado?.(data);
      notificarToast('Documento validado e arquivado.');
      onCarteiraRefresh?.();
    } catch (err) {
      const msg = err.message || 'Falha no upload.';
      setErrosUpload((prev) => ({ ...prev, [tipo]: msg }));
      setErro(msg);
      notificarToast(msg, 'erro');
    } finally {
      setUploading(null);
    }
  }

  async function handleDownload(tipo) {
    setBaixando(tipo);
    setErro('');
    try {
      const { blob, filename } = await contabilService.downloadMeiAuditoria(
        empresaId,
        ano,
        mes,
        tipo
      );
      await contabilService.triggerDownloadBlob({
        blob,
        filename,
        fallback: `mei-${tipo}-${mes}-${ano}.pdf`,
      });
    } catch (err) {
      setErro(err.message || 'Falha no download.');
      notificarToast(err.message || 'Falha no download.', 'erro');
    } finally {
      setBaixando(null);
    }
  }

  async function handleGerarGuia() {
    if (!receitaPronta) return;
    setGerando(true);
    setErro('');
    try {
      const data = await contabilService.gerarMeiGuiaAuditoria(empresaId, { ano, mes });
      notificarToast(
        data?.mock
          ? 'Guia DAS MEI gerada (simulado).'
          : 'Guia DAS MEI gerada via PGMEI.'
      );
      if (data?.auditoria) {
        setStatus(data.auditoria);
        onAtualizado?.(data.auditoria);
      } else {
        await carregar();
      }
      onCarteiraRefresh?.();
    } catch (err) {
      const msg = err.message || 'Não foi possível gerar a guia DAS MEI.';
      setErro(msg);
      notificarToast(msg, 'erro');
    } finally {
      setGerando(false);
    }
  }

  const documentos = status?.documentos || [];
  const okGeral = !!status?.podeFechar;
  const ocupado = loading || !!uploading || !!baixando || gerando;
  const syncBloqueado = !receitaPronta || receitaLoading;
  const titleGerarBloqueado =
    'Configure e teste a Conexão Receita em Configuração do escritório para gerar a guia.';

  const toolbar = (
    <div className="apu-auditoria-baixar-todos sn-hub-aud-actions">
      <button
        type="button"
        className={`fis-btn fis-btn--sm${!okGeral && !syncBloqueado ? ' fis-btn--warn' : ' fis-btn--ghost'}`}
        disabled={ocupado || !empresaId || syncBloqueado}
        title={syncBloqueado ? titleGerarBloqueado : 'Gera a guia DAS do MEI (PGMEI) e arquiva na auditoria'}
        onClick={handleGerarGuia}
      >
        {gerando ? 'Gerando…' : 'Gerar guia DAS'}
      </button>
      <button
        type="button"
        className="fis-btn fis-btn--sm fis-btn--ghost"
        onClick={() => router.push('/config-escritorio')}
        title="Abrir configuração do escritório (Receita)"
      >
        Config. Receita
      </button>
    </div>
  );

  return (
    <div className="sn-view-card apu-auditoria-card mei-auditoria">
      {syncBloqueado && !receitaLoading ? (
        <p className="apu-hint apu-hint--warn apu-auditoria-hint-sync">
          Gerar guia exige Conexão Receita configurada e testada.
          {' '}
          <button
            type="button"
            className="fis-link-btn"
            onClick={() => router.push('/config-escritorio')}
          >
            Abrir Config. escritório →
          </button>
          {' '}Ou envie o PDF manualmente (CNPJ e competência são validados).
        </p>
      ) : null}
      {!okGeral && !loading && !syncBloqueado ? (
        <p className="apu-hint apu-hint--warn apu-auditoria-hint-sync">
          Há itens pendentes — gere/envie a guia DAS ou a guia do parcelamento.
          Cadastre parcelamentos em <strong>Configuração</strong> da empresa.
        </p>
      ) : null}

      {toolbarInHead && toolbarHost
        ? createPortal(toolbar, toolbarHost)
        : !toolbarInHead
          ? toolbar
          : null}

      {loading && !status ? (
        <HubLoadingCentro text="Carregando auditoria…" />
      ) : (
        <ul className="apu-auditoria-lista">
          {documentos
            .filter((st) => st && (st.aplica || st.semCadastro || st.foraVigencia))
            .map((st) => {
              const tipo = st.tipo;
              const semCadastro = !!st.semCadastro;
              const foraVigencia = !!st.foraVigencia;
              const ok = !!st.ok || foraVigencia;
              const itemWarn = !ok && !semCadastro;
              const podeBaixar = !!st.downloadDisponivel;
              const enviando = uploading === tipo;
              const ehParc = String(tipo).startsWith('parc_');
              const ehGuia = tipo === 'das_guia';
              const temErroUpload = !!errosUpload[tipo];

              return (
                <li
                  key={tipo}
                  className={[
                    'apu-auditoria-item',
                    semCadastro || foraVigencia ? 'apu-auditoria-item--muted' : '',
                    ok && !itemWarn ? 'apu-auditoria-item--ok' : '',
                    itemWarn ? 'apu-auditoria-item--warn' : '',
                    temErroUpload ? 'apu-auditoria-item--erro' : '',
                  ].filter(Boolean).join(' ')}
                >
                  <div className="apu-auditoria-item__head">
                    <span
                      className={`apu-auditoria-check${ok && !itemWarn ? ' apu-auditoria-check--ok' : itemWarn || temErroUpload ? ' apu-auditoria-check--warn' : ''}`}
                    >
                      {semCadastro ? '—' : ok && !itemWarn ? '✓' : '!'}
                    </span>
                    <div className="apu-auditoria-item__conteudo">

                      <strong>
                        {st.label}
                        {itemWarn ? (
                          <span className="apu-auditoria-opcional apu-auditoria-opcional--warn"> — pendente</span>
                        ) : null}
                        {foraVigencia ? (
                          <span className="apu-auditoria-opcional"> — fora da vigência</span>
                        ) : null}
                      </strong>
                      <ImpedimentoGuia key={`${empresaId}:${ano}:${mes}:${tipo}`} documento={st} regime="mei"
                        empresaId={empresaId} empresaNome={status?.empresa?.razaoSocial} ano={ano} mes={mes}
                        disabled={!!uploading}
                        onAtualizado={(data) => { setStatus(data); onCarteiraRefresh?.(data); }} />
                      <p className="apu-hint">{st.hint || st.observacao || ''}</p>
                      {(semCadastro || ehParc) ? (
                        <ParcelamentosAuditoria
                          empresaId={empresaId}
                          regime="mei"
                          temCadastro={!semCadastro}
                          onSalvo={carregar}
                        />
                      ) : null}
                      {st.valorEsperado != null && ehParc ? (
                        <p className="apu-auditoria-validado">
                          Parcela cadastrada: {formatMoeda(st.valorEsperado)}
                        </p>
                      ) : null}
                      {st.feitoEm && ok ? (
                        <p className="apu-auditoria-validado">
                          Arquivada em {new Date(st.feitoEm).toLocaleString('pt-BR')}
                          {st.origem || st.validacao?.metodo
                            ? ` · ${st.origem || st.validacao.metodo}`
                            : ''}
                        </p>
                      ) : null}
                      {st.nomeOriginal && ok ? (
                        <p className="apu-auditoria-arquivo">{st.nomeOriginal}</p>
                      ) : null}
                      {temErroUpload ? (
                        <p className="apu-hint apu-hint--warn">{errosUpload[tipo]}</p>
                      ) : null}
                    </div>
                  </div>
                  <div className="apu-auditoria-item__direita">
                    {ok && !itemWarn && !semCadastro ? (
                      <span className="apu-auditoria-badge">{st.justificado ? 'Feito com justificativa' : 'Feito'}</span>
                    ) : itemWarn ? (
                      <span className="apu-auditoria-badge apu-auditoria-badge--warn">Pendente</span>
                    ) : null}
                    {!semCadastro && !foraVigencia ? (
                      <div className="apu-auditoria-item__acoes">
                        {podeBaixar ? (
                          <button
                            type="button"
                            className="fis-btn fis-btn--sm fis-btn--ghost"
                            disabled={!!baixando}
                            onClick={() => handleDownload(tipo)}
                          >
                            {baixando === tipo ? 'Baixando…' : 'Baixar'}
                          </button>
                        ) : null}
                        {(ehGuia || ehParc) ? (
                          <label className="apu-auditoria-upload">
                            <input
                              type="file"
                              accept=".pdf"
                              disabled={!!enviando}
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                e.target.value = '';
                                if (f) handleUpload(tipo, f);
                              }}
                            />
                            <span className="fis-btn fis-btn--sm">
                              {enviando ? 'Enviando…' : ok && !st.justificado ? 'Substituir' : 'Enviar arquivo'}
                            </span>
                          </label>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </li>
              );
            })}
        </ul>
      )}

      {erro && !Object.keys(errosUpload).length ? (
        <p className="apu-hint apu-hint--warn apu-auditoria-erro" role="alert">
          {erro}
        </p>
      ) : null}

      {okGeral ? (
        <div className="fis-alert fis-alert--ok apu-auditoria-fechado">
          Auditoria MEI completa — guia DAS e parcelamentos do mês estão ok.
        </div>
      ) : null}
    </div>
  );
}
