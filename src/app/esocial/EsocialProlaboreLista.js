'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import contabilService from '@/services/contabilService';
import { competenciaFromAnoMes } from '@/lib/esocialConstants';
import ConfirmModal from '@/components/ConfirmModal/ConfirmModal';
import { notificarToast } from '@/components/Toast/Toast';
import EsocialEmpresaCadastro from './EsocialEmpresaCadastro';
import EsocialGuiaFolha from './EsocialGuiaFolha';

function formatMoeda(valor) {
  const numero = Number(valor || 0);
  return numero.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function maskCpf(cpf) {
  const digitos = String(cpf || '').replace(/\D/g, '');
  return digitos.length === 11 ? `***.***.${digitos.slice(6, 9)}-**` : '***.***.***-**';
}

function iniciais(nome) {
  const partes = String(nome || '').trim().split(/\s+/).filter(Boolean);
  if (!partes.length) return '—';
  return `${partes[0][0] || ''}${partes[1]?.[0] || ''}`.toUpperCase();
}

function valorInicialSocio(socio) {
  return Number(socio?.prolaboreMes?.valor ?? socio?.proLaboreMensal ?? 0);
}

function IconePredio() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3 21h18M5 21V9l7-4 7 4v12M9 21v-7h6v7M8 10h.01M12 10h.01M16 10h.01" />
    </svg>
  );
}

function rotaAuditoria(regime) {
  const r = String(regime || '').toLowerCase();
  if (r.includes('mei')) return 'mei';
  if (r.includes('simples')) return 'sn';
  return 'lp';
}

export default function EsocialProlaboreLista({
  empresaId,
  ano,
  mes,
  regime,
  modoOperacao = 'sandbox',
  onEnviar,
  onEditarSocio,
  onEditarEmpresa,
  onFecharSemMovimento,
  onLoadingChange,
}) {
  const [auditoria, setAuditoria] = useState(null);
  const [socios, setSocios] = useState([]);
  const [selecionados, setSelecionados] = useState({});
  const [valores, setValores] = useState({});
  const [loading, setLoading] = useState(false);
  const [erro, setErro] = useState('');
  const [cadastro, setCadastro] = useState(null);
  const [cadastroErro, setCadastroErro] = useState('');
  const [executando, setExecutando] = useState('');
  const [confirmar, setConfirmar] = useState(null);
  const [transDctfWeb, setTransDctfWeb] = useState(true);
  // evento do cadastro aberto e "versão" para recarregar o painel depois de enviar.
  const [eventoAberto, setEventoAberto] = useState(null);
  // estado do S-1299 sem movimento (serviço próprio /sem-movimento).
  const [semMov, setSemMov] = useState(null);
  const [baixandoSemMov, setBaixandoSemMov] = useState('');
  const [versaoEvento, setVersaoEvento] = useState(0);
  const sandbox = modoOperacao === 'sandbox';

  const competencia = competenciaFromAnoMes(ano, mes);
  const documentos = auditoria?.documentos || [];
  const docEsocial = documentos.find((item) => item.tipo === 'esocial');
  const docDctf = documentos.find((item) => item.tipo === 'dctfweb');
  const mesEnviado = !!(docEsocial && !docEsocial.dispensado && (docEsocial.ok || docEsocial.esocialRecibo));
  const dctfFechado = !!(docDctf?.ok || auditoria?.dctfTransmitido || docEsocial?.esocialFechamento);

  const carregar = useCallback(async () => {
    if (!empresaId || !ano || !mes) return;
    setLoading(true);
    onLoadingChange?.(true);
    setErro('');

    const destino = rotaAuditoria(regime);
    const q = `ano=${encodeURIComponent(ano)}&mes=${encodeURIComponent(mes)}`;
    const urlAuditoria = destino === 'sn'
      ? `/api/fiscal/auditoria/sn/${empresaId}?${q}&local=1`
      : `/api/fiscal/auditoria/${destino}/${empresaId}?${q}`;

    try {
      const [auditoriaResult, sociosResult, cadastroResult, semMovResult] = await Promise.allSettled([
        contabilService.makeRequest(urlAuditoria, { method: 'GET' }),
        contabilService.getEsocialSocios({ competencia }, { force: false }),
        contabilService.getEsocialCadastroEmpresa(empresaId, { competencia, modoOperacao }),
        contabilService.getEsocialSemMovimento(empresaId, competencia),
      ]);
      setSemMov(semMovResult.status === 'fulfilled' ? semMovResult.value : null);
      if (cadastroResult.status === 'fulfilled') {
        setCadastro(cadastroResult.value);
        setCadastroErro('');
      } else {
        setCadastro(null);
        setCadastroErro(cadastroResult.reason?.message || 'Não foi possível ler o cadastro da empresa no eSocial.');
      }

      if (auditoriaResult.status === 'rejected' && sociosResult.status === 'rejected') {
        throw sociosResult.reason || auditoriaResult.reason;
      }

      const auditoriaRes = auditoriaResult.status === 'fulfilled' ? auditoriaResult.value : null;
      const sociosRes = sociosResult.status === 'fulfilled' ? sociosResult.value : null;
      const sociosEmpresa = (sociosRes?.socios || sociosRes?.linhas || [])
        .filter((socio) => Number(socio.empresaId) === Number(empresaId));

      setAuditoria(auditoriaRes);
      setSocios(sociosEmpresa);
      // Quem já teve o pró-labore enviado na competência entra marcado.
      const jaEnviados = new Set(
        (cadastroResult.status === 'fulfilled' ? cadastroResult.value?.fechamento?.socios || [] : [])
          .filter((s) => s.enviado)
          .map((s) => Number(s.id))
      );
      setSelecionados(Object.fromEntries(
        sociosEmpresa.map((socio) => [socio.id, Boolean(socio.ativoEsocial) || jaEnviados.has(Number(socio.id))])
      ));
      setValores(Object.fromEntries(
        sociosEmpresa.map((socio) => [socio.id, valorInicialSocio(socio)])
      ));

      if (auditoriaResult.status === 'rejected') {
        setErro('Não foi possível ler a auditoria desta competência.');
      } else if (sociosResult.status === 'rejected') {
        setErro('A auditoria foi lida, mas não foi possível listar os sócios.');
      }
    } catch (e) {
      setAuditoria(null);
      setSocios([]);
      setErro(e.message || 'Não foi possível carregar os dados desta competência.');
    } finally {
      setLoading(false);
      onLoadingChange?.(false);
    }
  }, [ano, competencia, empresaId, mes, modoOperacao, onLoadingChange, regime]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  const sociosSelecionados = useMemo(
    () => socios.filter((socio) => selecionados[socio.id]),
    [selecionados, socios]
  );
  const totalProlabore = sociosSelecionados.reduce(
    (total, socio) => total + Number(valores[socio.id] || 0),
    0
  );
  const situacaoMes = !auditoria ? '—' : (mesEnviado ? 'Enviado' : 'Pendente');
  const dctfStatus = !auditoria ? '—' : (dctfFechado ? 'Fechado' : 'Aguardando fechamento');

  function alternarSocio(socioId) {
    setSelecionados((atual) => ({ ...atual, [socioId]: !atual[socioId] }));
  }

  function enviarProlabore(socio) {
    onEnviar?.({
      socioId: socio.id,
      competencia,
    });
  }

  const empresaPronta = !!cadastro?.cadastroConcluido;
  const fechamento = cadastro?.fechamento || null;
  const envioSocio = new Map((fechamento?.socios || []).map((item) => [item.id, item.enviado]));
  // o modo do mês segue a marcação da lista (inicia pelos ativos no eSocial). Sócio com
  // pró-labore já enviado na competência força "com movimento" — aí não cabe mais sem movimento.
  // competência já fechada sem movimento fica sem movimento (não cabe mais pró-labore).
  const semMovFechado = !!semMov?.concluido;
  const comMovimento = !semMovFechado
    && (fechamento?.socios || []).some((s) => s.enviado || selecionados[s.id]);

  async function baixarSemMovimento(tipo) {
    setBaixandoSemMov(tipo);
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
      notificarToast(tipo === 'pdf' ? 'Comprovante em PDF baixado.' : 'XML original do eSocial baixado.');
    } catch (e) {
      notificarToast(e.message || 'Não foi possível baixar o comprovante.', 'erro');
    } finally {
      setBaixandoSemMov('');
    }
  }

  async function executarEmpresa(acao, passoId = null) {
    setConfirmar(null);
    setExecutando(passoId ? `enviar:${passoId}` : acao);
    try {
      const opts = { competencia, modoOperacao };
      const res = acao === 'verificar'
        ? await contabilService.verificarEsocialEmpresa(empresaId, opts)
        : acao === 'enviar'
          ? await contabilService.enviarEsocialCadastroEmpresa(empresaId, {
            ...opts, semVerificacao: !!cadastro?.exigeConfirmacaoSemVerificacao, passoId,
          })
          : await contabilService.fecharEsocialCompetenciaEmpresa(empresaId, { ...opts, transDctfWeb });
      if (acao === 'enviar') setVersaoEvento((v) => v + 1);
      if (res?.cadastro) setCadastro(res.cadastro);
      const sufixo = sandbox ? ' (simulação)' : '';
      if (res?.erro) {
        notificarToast(res.erro, 'erro');
      } else if (acao === 'verificar') {
        const label = res?.cadastro?.consulta?.cenarioLabel;
        notificarToast(label ? `Verificado no eSocial${sufixo}: ${label}.` : `Verificação concluída${sufixo}.`);
      } else if (res?.aguardando) {
        notificarToast('Enviado. O eSocial ainda está processando — atualize em instantes.', 'serpro');
      } else if (acao === 'enviar') {
        notificarToast(res?.aviso || (passoId ? `Evento aceito pelo eSocial${sufixo}.` : `Cadastro da empresa enviado ao eSocial${sufixo}.`));
      } else {
        notificarToast(res?.aviso || `Competência ${competencia} fechada no eSocial${sufixo}.`);
      }
      if (acao === 'fechar') carregar();
    } catch (e) {
      notificarToast(e.message || 'Erro no eSocial da empresa.', 'erro');
    } finally {
      setExecutando('');
    }
  }

  function pedirEnvioEvento(passoId, nome) {
    const semVerificar = !sandbox && !!cadastro?.exigeConfirmacaoSemVerificacao;
    setConfirmar({
      acao: 'enviar',
      passoId,
      title: sandbox ? `Simular ${nome}?` : `Enviar ${nome} ao eSocial?`,
      message: sandbox
        ? 'Nada vai para o eSocial; o recibo fica marcado como simulação.'
        : `Só este evento será assinado com o certificado A1 e transmitido em Produção.${semVerificar ? ' A empresa não foi verificada no eSocial.' : ''}`,
      confirmLabel: sandbox ? 'Simular envio' : 'Enviar evento',
    });
  }

  function pedirConfirmacao(acao) {
    if (acao === 'verificar') {
      executarEmpresa('verificar');
      return;
    }
    if (acao === 'enviar') {
      const faltam = (cadastro?.tabelas || []).filter((t) => !t.concluido).map((t) => t.titulo);
      const semVerificar = !sandbox && !!cadastro?.exigeConfirmacaoSemVerificacao;
      setConfirmar({
        acao,
        title: sandbox
          ? 'Simular cadastro da empresa?'
          : semVerificar ? 'Enviar sem verificar no eSocial?' : 'Enviar cadastro da empresa ao eSocial?',
        message: sandbox
          ? 'Nada vai para o eSocial; os recibos ficam marcados como simulação.'
          : semVerificar
            ? 'A empresa não foi verificada no eSocial. Se ela já estiver cadastrada lá, o eSocial recusa o que já existe e a plataforma marca como “Já existe”, sem duplicar. Os eventos serão assinados com o certificado A1 e transmitidos em Produção.'
            : 'Os eventos serão assinados com o certificado A1 e transmitidos em Produção. Só vai o que ainda falta.',
        detail: faltam.length ? `Vai enviar: ${faltam.join(' · ')}` : undefined,
        confirmLabel: sandbox ? 'Simular envio' : 'Enviar cadastro',
      });
      return;
    }
    setConfirmar({
      acao,
      title: sandbox ? 'Simular fechamento da competência?' : `Fechar ${competencia} no eSocial?`,
      message: sandbox
        ? `Simula o S-1299 de ${competencia} para a empresa inteira.`
        : `Envia o S-1299 de ${competencia} para a empresa inteira (todos os sócios). Depois de fechado, mudar o pró-labore exige reabrir o mês.`,
      detail: transDctfWeb ? 'Com transDCTFWeb: a DCTFWeb é gerada junto com o fechamento.' : undefined,
      confirmLabel: sandbox ? 'Simular fechamento' : 'Fechar competência',
    });
  }

  return (
    <div className="eso-monthly">
      <ConfirmModal
        open={!!confirmar}
        title={confirmar?.title || ''}
        message={confirmar?.message}
        detail={confirmar?.detail}
        confirmLabel={confirmar?.confirmLabel || 'Confirmar'}
        cancelLabel="Cancelar"
        variant="primary"
        loading={!!executando}
        onConfirm={() => executarEmpresa(confirmar.acao, confirmar.passoId || null)}
        onCancel={() => setConfirmar(null)}
      />

      <EsocialEmpresaCadastro
        cadastro={cadastro}
        loading={loading}
        erro={cadastroErro}
        sandbox={sandbox}
        executando={executando}
        onEditar={onEditarEmpresa}
        onVerificar={() => pedirConfirmacao('verificar')}
        onEnviar={() => pedirConfirmacao('enviar')}
        empresaId={empresaId}
        competencia={competencia}
        modoOperacao={modoOperacao}
        eventoAberto={eventoAberto}
        versaoEvento={versaoEvento}
        onAbrirEvento={setEventoAberto}
        onEnviarEvento={pedirEnvioEvento}
        onEventoSalvo={carregar}
      />

      <section className="eso-monthly__card">
        <div className="eso-monthly__status">
          <div>
            <span className={`eso-monthly__dot${mesEnviado ? ' eso-monthly__dot--ok' : ''}`} />
            <small>Situação do mês</small>
            <strong>{situacaoMes}</strong>
          </div>
          <div>
            <small>Sócios incluídos</small>
            <strong>{sociosSelecionados.length} de {socios.length}</strong>
          </div>
          <div>
            <small>Pró-labore total</small>
            <strong>{formatMoeda(totalProlabore)}</strong>
          </div>
          <div>
            <small>DCTFWeb</small>
            <strong>{dctfStatus}</strong>
          </div>
        </div>

        <div className="eso-monthly__section-title">
          <div>
            <h4>Sócios da empresa</h4>
            <p>Marque somente quem receberá pró-labore nesta competência. Sem ninguém marcado, o mês fecha sem movimento.</p>
          </div>
          <span>
            {sociosSelecionados.length === 1
              ? '1 sócio selecionado'
              : `${sociosSelecionados.length} sócios selecionados`}
          </span>
        </div>

        {erro && <div className="eso-monthly__message eso-monthly__message--error">{erro}</div>}
        {loading && !socios.length && (
          <div className="eso-monthly__message">Carregando os sócios da empresa…</div>
        )}
        {!loading && !erro && !socios.length && (
          <div className="eso-monthly__message">Nenhum sócio cadastrado para esta empresa.</div>
        )}

        <div className="eso-monthly__partners" role="group" aria-label="Sócios que receberão pró-labore">
          {socios.map((socio) => {
            const selecionado = Boolean(selecionados[socio.id]);
            return (
              <div
                className={`eso-monthly__partner${selecionado ? ' eso-monthly__partner--selected' : ''}`}
                key={socio.id}
              >
                <input
                  type="checkbox"
                  aria-label={`Selecionar ${socio.nome}`}
                  checked={selecionado}
                  onChange={() => alternarSocio(socio.id)}
                />
                <span className="eso-monthly__avatar">{iniciais(socio.nome)}</span>
                <span className="eso-monthly__partner-name">
                  <strong>{socio.nome || 'Sócio sem nome'}</strong>
                  <small>{socio.qualificacao || 'Sócio'} · CPF {maskCpf(socio.cpf)}</small>
                </span>
                <span className="eso-monthly__register">
                  <small>Cadastro eSocial</small>
                  <strong className={socio.cadastroOk ? 'is-ok' : 'is-warning'}>
                    {socio.cadastroOk ? 'Pronto' : 'Completar dados'}
                  </strong>
                  {selecionado && envioSocio.has(socio.id) && (
                    <small className={envioSocio.get(socio.id) ? 'is-ok' : ''}>
                      {envioSocio.get(socio.id) ? `${competencia} enviado` : `${competencia} pendente`}
                    </small>
                  )}
                </span>
                <label className="eso-monthly__value">
                  <small>Pró-labore do mês</small>
                  <input
                    type="text"
                    className="ui-input"
                    value={formatMoeda(valores[socio.id])}
                    readOnly
                    disabled={!selecionado}
                    aria-label={`Pró-labore de ${socio.nome}`}
                  />
                </label>
                <div className="eso-monthly__actions">
                  <button
                    type="button"
                    className="fis-btn fis-btn--ghost"
                    onClick={() => onEditarSocio?.(socio.id)}
                  >
                    Editar dados
                  </button>
                  <button
                    type="button"
                    className="fis-btn"
                    onClick={() => enviarProlabore(socio)}
                    disabled={!empresaPronta}
                    title={empresaPronta ? '' : 'Envie primeiro o cadastro da empresa (card Empresa no eSocial).'}
                  >
                    {envioSocio.get(socio.id) ? 'Ver envio' : 'Enviar pró-labore'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* um só fechamento por empresa, em um de dois modos que nunca aparecem juntos.
            Com movimento = há sócio ativo com pró-labore no mês; sem movimento = nenhum. */}
        {fechamento && comMovimento && (
          <div className="eso-monthly__fechamento">
            <div className="eso-monthly__fechamento-head">
              <div className="eso-monthly__decision-copy">
                <span className="eso-monthly__icon"><IconePredio /></span>
                <div>
                  <h4>Fechamento {competencia} · com movimento (pró-labore)</h4>
                  <p>
                    {fechamento.concluido
                      ? `Fechada${fechamento.simulacao ? ' em simulação' : ''}${fechamento.nrRecibo ? ` · recibo ${fechamento.nrRecibo}` : ''}.`
                      : 'Um fechamento (S-1299) para a empresa toda. Libera quando o pró-labore de todos os sócios estiver enviado.'}
                  </p>
                </div>
              </div>
              {fechamento.concluido ? (
                <span className="ui-badge ui-badge--ok">Fechada</span>
              ) : (
                <div className="eso-monthly__decision-actions">
                  <label className="eso-pipe__check">
                    <input type="checkbox" checked={transDctfWeb} onChange={(e) => setTransDctfWeb(e.target.checked)} />
                    DCTFWeb junto
                  </label>
                  <button
                    type="button"
                    className="fis-btn fis-btn--primary"
                    disabled={!!executando || !fechamento.podeFechar}
                    title={fechamento.pendentes?.length ? `Falta: ${fechamento.pendentes.join(', ')}` : ''}
                    onClick={() => pedirConfirmacao('fechar')}
                  >
                    {executando === 'fechar' ? 'Fechando…' : 'Fechar competência'}
                  </button>
                </div>
              )}
            </div>

            <ul className="eso-monthly__checklist" aria-label="Pró-labore dos sócios nesta competência">
              {fechamento.socios.map((s) => (
                <li key={s.id} className={s.enviado ? 'is-ok' : 'is-pending'}>
                  <span aria-hidden="true">{s.enviado ? '✓' : '○'}</span>
                  <strong>{s.nome}</strong>
                  <small>{s.enviado ? 'pró-labore enviado' : 'falta enviar o pró-labore'}</small>
                </li>
              ))}
            </ul>

            <EsocialGuiaFolha empresaId={empresaId} competencia={competencia} fechada={!!fechamento.concluido} />
          </div>
        )}

        {cadastro && !comMovimento && (
          <div className="eso-monthly__decision">
            <div className="eso-monthly__decision-copy">
              <span className="eso-monthly__icon"><IconePredio /></span>
              <div>
                <h4>Fechamento {competencia} · sem movimento</h4>
                <p>
                  {semMovFechado
                    ? `Fechada sem movimento${semMov.recibo ? ` · recibo ${semMov.recibo}` : ''}. A DCTFWeb segue pela folha; sem pró-labore não há guia.`
                    : semMov?.aguardando
                      ? 'Enviado ao eSocial, aguardando o processamento. Abra o fechamento para consultar o resultado.'
                      : socios.length
                    ? 'Nenhum sócio marcado para receber pró-labore neste mês. A empresa fecha a competência informando que não houve folha.'
                    : 'Nenhum sócio recebe pró-labore neste mês. A empresa fecha a competência informando que não houve folha.'}
                </p>
              </div>
            </div>
            <div className="eso-monthly__decision-actions">
              {semMovFechado ? (
                <>
                  <span className="ui-badge ui-badge--ok">Fechada</span>
                  <button type="button" className="fis-btn fis-btn--ghost" disabled={!!baixandoSemMov} onClick={() => baixarSemMovimento('xml')}>
                    {baixandoSemMov === 'xml' ? 'Baixando…' : 'Recibo XML'}
                  </button>
                  <button type="button" className="fis-btn fis-btn--primary" disabled={!!baixandoSemMov} onClick={() => baixarSemMovimento('pdf')}>
                    {baixandoSemMov === 'pdf' ? 'Baixando…' : 'Comprovante PDF'}
                  </button>
                </>
              ) : (
                <button type="button" className="fis-btn fis-btn--ghost" onClick={onFecharSemMovimento}>
                  {semMov?.aguardando ? 'Ver processamento' : 'Fechar sem movimento'}
                </button>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
