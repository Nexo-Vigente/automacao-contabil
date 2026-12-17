'use client';

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import contabilService from '@/services/contabilService';
import HubLoadingCentro from '@/components/EmpresaHub/HubLoadingCentro';
import DocumentPreviewFrame from '@/components/DocumentPreviewFrame';
import CnpjTechSimulator from './CnpjTechSimulator';
import './Reforma.css';

const ORDEM_ANEXO = { I: 1, II: 2, III: 3, IV: 4, V: 5 };
const VERSAO_ANALISE_INICIAL = 'v3';
const FORMATO_V3_INICIAL = 'normal';

function normalizarAnexo(v) {
  const s = String(v || '')
    .toUpperCase()
    .replace(/ANEXO\s*/g, '')
    .trim();
  return ORDEM_ANEXO[s] ? s : null;
}

/** Anexos cadastrados do cliente (rail/cartão) — não lista I–V genérica. */
function anexosDoCliente(cartao) {
  const raw = cartao?.anexos_simples_efetivos?.length
    ? cartao.anexos_simples_efetivos
    : (cartao?.anexos_simples_manual?.length
      ? cartao.anexos_simples_manual
      : (cartao?.anexos_simples || []));
  const uniq = [];
  for (const item of raw) {
    const a = normalizarAnexo(item);
    if (a && !uniq.includes(a)) uniq.push(a);
  }
  return uniq.sort((a, b) => ORDEM_ANEXO[a] - ORDEM_ANEXO[b]);
}

function normalizarBusca(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function raizCnpj(cnpj) {
  const d = String(cnpj || '').replace(/\D/g, '');
  return d.length >= 8 ? d.slice(0, 8) : '';
}

function ehSimplesNacional(cartao) {
  const r = String(cartao?.regime_tributario || '').toLowerCase();
  return r.includes('simples') && !r.includes('mei');
}

function aplicarRelatorio(rel, setHtml, setMesesRbt12) {
  setHtml(rel?.html || '');
  setMesesRbt12(Array.isArray(rel?.meses) ? rel.meses : []);
}

function extrairCorpoDocumento(html) {
  if (!html || typeof window === 'undefined') return '';
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script').forEach((node) => node.remove());
    return doc.body?.innerHTML || html;
  } catch {
    return html;
  }
}

function anexarAuditoriaAoDocumento(html, anexo) {
  let out = String(html || '');
  if (anexo?.styleHtml) out = out.includes('</head>')
    ? out.replace('</head>', `${anexo.styleHtml}</head>`)
    : `${anexo.styleHtml}${out}`;
  if (anexo?.pageHtml) out = out.includes('</body>')
    ? out.replace('</body>', `${anexo.pageHtml}</body>`)
    : `${out}${anexo.pageHtml}`;
  return out;
}

export default function ReformaPanel({ embedded = false, empresaIdFixo = null, cartao = null, carteira = [] }) {
  const ehClientePf = ['PF', 'PF_CEI'].includes(cartao?.tipo_pessoa);
  const anexosCliente = useMemo(() => anexosDoCliente(cartao), [cartao]);

  const [documento, setDocumento] = useState({ fonte: null, html: '' });
  const [mesesRbt12, setMesesRbt12] = useState([]);
  const [previewEpoch, setPreviewEpoch] = useState(0);
  const [tipoPdf, setTipoPdf] = useState('analise');
  const [versaoAnalise, setVersaoAnalise] = useState(VERSAO_ANALISE_INICIAL);
  const [formatoV3, setFormatoV3] = useState(FORMATO_V3_INICIAL);
  const [visualizacao, setVisualizacao] = useState('tela');
  const [carregando, setCarregando] = useState(() => {
    if (!empresaIdFixo || ['PF', 'PF_CEI'].includes(cartao?.tipo_pessoa)) return false;
    return !contabilService.getReformaDocumentoV3HtmlCache(empresaIdFixo, 'tela', null, FORMATO_V3_INICIAL);
  });
  const [gerandoPdf, setGerandoPdf] = useState(false);
  const [erro, setErro] = useState('');
  const [anexoRelatorioAuto, setAnexoRelatorioAuto] = useState(true);
  const [anexosRelatorioSel, setAnexosRelatorioSel] = useState([]);
  const [mesReferenciaAuto, setMesReferenciaAuto] = useState(true);
  const [mesReferencia, setMesReferencia] = useState('');
  const [includeAuditoria, setIncludeAuditoria] = useState(false);
  const [includeLucroPresumido, setIncludeLucroPresumido] = useState(false);
  const [auditoriaCarregando, setAuditoriaCarregando] = useState(false);
  const [opcoesAbertas, setOpcoesAbertas] = useState(false);
  const [filialId, setFilialId] = useState(null);
  const [filialAberta, setFilialAberta] = useState(false);
  const [buscaFilial, setBuscaFilial] = useState('');
  const [tributosManuais, setTributosManuais] = useState({ issPercentual: '', icmsValor: '', ipiValor: '' });
  const [aplicandoOpcoes, setAplicandoOpcoes] = useState(false);
  const [, setSimulacaoLp] = useState(null);
  const htmlBase = useRef('');
  const seq = useRef(0);
  const opcoesRef = useRef(null);
  const filialRef = useRef(null);

  const quantidadeTributosManuais = Object.values(tributosManuais)
    .filter((valor) => String(valor || '').trim() !== '').length;

  useEffect(() => {
    setAnexosRelatorioSel((prev) => prev.filter((a) => anexosCliente.includes(a)));
  }, [anexosCliente]);

  useEffect(() => {
    if (!opcoesAbertas) return undefined;
    const fecharFora = (event) => {
      if (!opcoesRef.current?.contains(event.target)) setOpcoesAbertas(false);
    };
    const fecharEscape = (event) => {
      if (event.key === 'Escape') setOpcoesAbertas(false);
    };
    document.addEventListener('pointerdown', fecharFora);
    document.addEventListener('keydown', fecharEscape);
    return () => {
      document.removeEventListener('pointerdown', fecharFora);
      document.removeEventListener('keydown', fecharEscape);
    };
  }, [opcoesAbertas]);

  useEffect(() => {
    if (!filialAberta) return undefined;
    const fecharFora = (event) => {
      if (!filialRef.current?.contains(event.target)) setFilialAberta(false);
    };
    const fecharEscape = (event) => {
      if (event.key === 'Escape') setFilialAberta(false);
    };
    document.addEventListener('pointerdown', fecharFora);
    document.addEventListener('keydown', fecharEscape);
    return () => {
      document.removeEventListener('pointerdown', fecharFora);
      document.removeEventListener('keydown', fecharEscape);
    };
  }, [filialAberta]);

  useEffect(() => {
    setOpcoesAbertas(false);
    setTributosManuais({ issPercentual: '', icmsValor: '', ipiValor: '' });
    setSimulacaoLp(null);
    setFilialId(null);
    setFilialAberta(false);
    setBuscaFilial('');
    setIncludeLucroPresumido(false);
    setIncludeAuditoria(false);
  }, [empresaIdFixo]);

  const paramRelatorio = anexoRelatorioAuto
    ? 'auto'
    : (anexosRelatorioSel.length ? anexosRelatorioSel.join(',') : 'auto');
  const mesPayload = mesReferenciaAuto ? null : (mesReferencia || null);
  const isAnaliseV3 = tipoPdf === 'analise' && versaoAnalise === 'v3';
  const podeAdicionarLp = isAnaliseV3 && ehSimplesNacional(cartao);
  const lpNoRelatorio = podeAdicionarLp && includeLucroPresumido;
  const filialSel = useMemo(
    () => (carteira || []).find((c) => Number(c.empresa_id) === Number(filialId)) || null,
    [carteira, filialId]
  );
  const candidatosFilial = useMemo(() => {
    const base = (carteira || []).filter((c) => Number(c.empresa_id) !== Number(empresaIdFixo));
    const raiz = raizCnpj(cartao?.cnpj);
    const mesmaRaiz = raiz ? base.filter((c) => raizCnpj(c.cnpj) === raiz) : base;
    const lista = mesmaRaiz.length ? mesmaRaiz : base;
    const q = normalizarBusca(buscaFilial);
    if (!q) return lista.slice(0, 40);
    return lista.filter((c) => {
      if (normalizarBusca(c.nome_fantasia).includes(q) || normalizarBusca(c.razao_social).includes(q)) return true;
      const n = String(c.numero_empresa || '').replace(/\D/g, '');
      return n && (n.replace(/^0+/, '') || '0') === (q.replace(/^0+/, '') || '0');
    }).slice(0, 40);
  }, [carteira, empresaIdFixo, cartao, buscaFilial]);
  // A 3.001 tem um documento por modo: a Tela recebe fragmento e o Preview
  // recebe o documento do PDF. Quem decide é o servidor — o painel só pede.
  const modoV3 = visualizacao === 'preview' ? 'pdf' : 'tela';
  // Só a 3.001 troca de documento ao mudar de visualização. Manter isto fora
  // das dependências na 2.001 evita rebuscar o mesmo HTML a cada clique.
  const fonteV3 = isAnaliseV3 ? modoV3 : null;
  // Nunca interpretar o documento anterior com o modo/filtros da próxima consulta.
  // A v2 compartilha HTML entre Tela e PDF; a v3 não compartilha esse contrato.
  const fonteDocumento = JSON.stringify([
    empresaIdFixo, tipoPdf, versaoAnalise, fonteV3, formatoV3, paramRelatorio, mesPayload, filialId,
    lpNoRelatorio,
  ]);
  const html = documento.fonte === fonteDocumento ? documento.html : '';
  const setHtml = useCallback((conteudo) => {
    setDocumento({ fonte: fonteDocumento, html: conteudo });
  }, [fonteDocumento]);

  const carregar = useCallback(async ({ force = false } = {}) => {
    if (!empresaIdFixo || ehClientePf) return;
    const n = ++seq.current;
    const isComunicado = tipoPdf === 'comunicado';
    if (force) {
      if (isAnaliseV3) contabilService.invalidateReformaDocumentoV3Html(empresaIdFixo);
      else contabilService.invalidateReformaDocumentoHtml(empresaIdFixo);
      setPreviewEpoch((e) => e + 1);
      setHtml('');
    }
    const cached = force
      ? null
      : (isComunicado
        ? contabilService.getReformaComunicadoHtmlCache(empresaIdFixo)
        : (isAnaliseV3
          ? contabilService.getReformaDocumentoV3HtmlCache(empresaIdFixo, modoV3, mesPayload, formatoV3, filialId, lpNoRelatorio)
          : contabilService.getReformaDocumentoHtmlCache(empresaIdFixo, paramRelatorio, mesPayload, false)));
    if (cached) {
      aplicarRelatorio(cached, setHtml, setMesesRbt12);
      setCarregando(false);
    } else {
      setHtml('');
      setCarregando(true);
    }
    setErro('');
    try {
      const rel = isComunicado
        ? await contabilService.getReformaComunicadoHtml(empresaIdFixo, {
          force,
          onRevalidate: (fresh) => {
            if (n !== seq.current) return;
            aplicarRelatorio(fresh, setHtml, setMesesRbt12);
          },
        })
        : isAnaliseV3
          ? await contabilService.getReformaDocumentoV3Html(empresaIdFixo, {
            modo: modoV3,
            formato: formatoV3,
            mesReferencia: mesPayload,
            empresaFilialId: filialId,
            includeLucroPresumido: lpNoRelatorio,
            force,
            onRevalidate: (fresh) => {
              if (n !== seq.current) return;
              aplicarRelatorio(fresh, setHtml, setMesesRbt12);
            },
          })
          : await contabilService.getReformaDocumentoHtml(
          empresaIdFixo,
          paramRelatorio,
          {
            mesReferencia: mesPayload,
            force,
            onRevalidate: (fresh) => {
              if (n !== seq.current) return;
              aplicarRelatorio(fresh, setHtml, setMesesRbt12);
            },
          }
        );
      if (n !== seq.current) return;
      aplicarRelatorio(rel, setHtml, setMesesRbt12);
      if (!isComunicado && !isAnaliseV3) htmlBase.current = rel?.html || '';
    } catch (e) {
      if (n !== seq.current) return;
      if (!cached) {
        setHtml('');
        setErro(e?.message || (isComunicado ? 'Falha ao montar o comunicado' : 'Falha ao montar o relatório'));
      }
    } finally {
      if (n === seq.current) setCarregando(false);
    }
  }, [empresaIdFixo, ehClientePf, paramRelatorio, mesPayload, tipoPdf, isAnaliseV3, fonteV3, formatoV3, filialId, lpNoRelatorio, setHtml]);

  useEffect(() => {
    if (!empresaIdFixo || ehClientePf) {
      setCarregando(false);
      return undefined;
    }
    carregar();
    return () => { seq.current += 1; };
  }, [carregar, empresaIdFixo, ehClientePf]);

  const toggleAnexoRelatorio = (a) => {
    setAnexoRelatorioAuto(false);
    setAnexosRelatorioSel((prev) => {
      const next = prev.includes(a)
        ? prev.filter((x) => x !== a)
        : [...prev, a].sort((x, y) => ORDEM_ANEXO[x] - ORDEM_ANEXO[y]);
      if (next.length === 0) setAnexoRelatorioAuto(true);
      return next;
    });
  };

  const aplicarOpcoes = useCallback(async () => {
    if (!isAnaliseV3 || !empresaIdFixo || aplicandoOpcoes) {
      setOpcoesAbertas(false);
      return;
    }
    if (!quantidadeTributosManuais) {
      setSimulacaoLp(null);
      setOpcoesAbertas(false);
      return;
    }
    setAplicandoOpcoes(true);
    setErro('');
    try {
      const resultado = await contabilService.simularReformaLucroPresumido(empresaIdFixo, {
        mesReferencia: mesPayload,
        ...tributosManuais,
      });
      setSimulacaoLp(resultado);
      setOpcoesAbertas(false);
    } catch (e) {
      setErro(e?.message || 'Falha ao validar os tributos do Lucro Presumido.');
    } finally {
      setAplicandoOpcoes(false);
    }
  }, [aplicandoOpcoes, empresaIdFixo, isAnaliseV3, mesPayload,
    quantidadeTributosManuais, tributosManuais]);

  const gerarPdf = useCallback(async () => {
    if (!empresaIdFixo || gerandoPdf) return;
    setGerandoPdf(true);
    setErro('');
    try {
      const { blob, filename } = tipoPdf === 'comunicado'
        ? await contabilService.baixarReformaComunicado(empresaIdFixo)
        : isAnaliseV3
          ? await contabilService.baixarReformaDocumentoV3(empresaIdFixo, {
            mesReferencia: mesPayload, formato: formatoV3, empresaFilialId: filialId,
            includeLucroPresumido: lpNoRelatorio,
          })
          : await contabilService.baixarReformaDocumento(
          empresaIdFixo,
          paramRelatorio,
          { mesReferencia: mesPayload, includeAuditoria }
        );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || (tipoPdf === 'comunicado' ? 'reforma-comunicado.pdf' : 'reforma.pdf');
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErro(e?.message || 'Falha ao gerar PDF');
    } finally {
      setGerandoPdf(false);
    }
  }, [empresaIdFixo, gerandoPdf, paramRelatorio, mesPayload, tipoPdf, includeAuditoria, isAnaliseV3, formatoV3, filialId, lpNoRelatorio]);

  const busy = carregando || gerandoPdf || auditoriaCarregando || aplicandoOpcoes;
  // A 3.001 já chega como fragmento pronto do servidor. Só a 2.001, que devolve
  // documento completo, precisa ter o corpo extraído aqui.
  const htmlTela = useMemo(
    () => (isAnaliseV3 ? html : extrairCorpoDocumento(html)),
    [html, isAnaliseV3]
  );

  const trocarTipo = (next) => {
    if (next === tipoPdf || busy) return;
    setTipoPdf(next);
    setHtml('');
    setErro('');
  };

  const alternarDetalhamentoFiscal = useCallback((event) => {
    const botao = event.target.closest?.('[data-c0d-toggle]');
    if (!botao) return;
    const tabela = botao.closest('tbody');
    const grupo = botao.getAttribute('data-c0d-toggle');
    const extras = tabela && grupo
      ? [...tabela.querySelectorAll(`.c0d-extra[data-c0d-group="${grupo}"]`)]
      : [];
    const expandido = botao.getAttribute('aria-expanded') === 'true';
    extras.forEach((linha) => { linha.hidden = expandido; });
    botao.setAttribute('aria-expanded', String(!expandido));
    botao.textContent = expandido
      ? `Mostrar mais ${extras.length} código(s)`
      : 'Mostrar somente os 10 principais';
  }, []);

  const trocarVersaoAnalise = (next) => {
    if (busy || (tipoPdf === 'analise' && next === versaoAnalise)) return;
    seq.current += 1;
    setTipoPdf('analise');
    setVersaoAnalise(next);
    setIncludeAuditoria(false);
    setMesesRbt12([]);
    setHtml('');
    setErro('');
  };

  const trocarFormatoV3 = (next) => {
    if (busy || next === formatoV3) return;
    seq.current += 1;
    setFormatoV3(next);
    setHtml('');
    setErro('');
  };

  const toggleAuditoria = async (on) => {
    if (!on) {
      setIncludeAuditoria(false);
      if (htmlBase.current) setHtml(htmlBase.current);
      return;
    }
    setIncludeAuditoria(true);
    setAuditoriaCarregando(true);
    setErro('');
    try {
      let preparar = true;
      for (;;) {
        const r = await contabilService.getReformaAuditoriaResumo(empresaIdFixo, {
          mesReferencia: mesPayload,
          preparar,
        });
        preparar = false;
        if (r?.status === 'pronto' && r.anexo) {
          setHtml(anexarAuditoriaAoDocumento(htmlBase.current || html, r.anexo));
          break;
        }
        if (r?.status === 'erro') throw new Error(r.erro || 'Falha ao preparar a auditoria.');
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    } catch (e) {
      setIncludeAuditoria(false);
      setErro(e?.message || 'Falha ao preparar a auditoria fiscal.');
    } finally {
      setAuditoriaCarregando(false);
    }
  };

  return (
    <div className={`rt-wrap${embedded ? ' rt-wrap--embedded' : ''}`}>
      <div className="rt-sticky">
        <div
          className="rt-toolbar"
          aria-busy={ehClientePf ? false : carregando}
          aria-label={ehClientePf ? 'Simulador CNPJ Técnico' : 'Tipo de PDF, anexos e mês'}
        >
          <div className="rt-toolbar__principal">
            {ehClientePf ? (
              <div className="rt-toolbar__grupo">
                <span className="rt-toolbar__lab">Simulador</span>
                <div className="rt-seg" role="group" aria-label="Simulador para pessoa física">
                  <button type="button" className="on">CNPJ Técnico</button>
                </div>
              </div>
            ) : <>
            <div className="rt-toolbar__grupo">
              <span className="rt-toolbar__lab">Documento</span>
              <div className="rt-seg rt-tipo-pdf" role="group" aria-label="Tipo de PDF">
                <div className="rt-analysis-picker">
                  <button
                    type="button"
                    className={tipoPdf === 'analise' ? 'on' : ''}
                    disabled={busy}
                    onClick={() => trocarTipo('analise')}
                    aria-haspopup="menu"
                  >
                    Análise
                    <span className="rt-analysis-picker__version">{versaoAnalise === 'v3' ? '3.001' : '2.001'} ▾</span>
                  </button>
                  <div className="rt-analysis-menu" role="menu" aria-label="Versão do estudo">
                    <button
                      type="button"
                      role="menuitemradio"
                      aria-checked={versaoAnalise === 'atual'}
                      className={versaoAnalise === 'atual' ? 'is-selected' : ''}
                      disabled={busy}
                      onClick={() => trocarVersaoAnalise('atual')}
                    >
                      <strong>Versão 2.001</strong>
                      <span>Motor anterior preservado</span>
                    </button>
                    <button
                      type="button"
                      role="menuitemradio"
                      aria-checked={versaoAnalise === 'v3'}
                      className={versaoAnalise === 'v3' ? 'is-selected' : ''}
                      disabled={busy}
                      onClick={() => trocarVersaoAnalise('v3')}
                    >
                      <strong>Versão 3.001</strong>
                      <span>Novo motor com base legal auditada</span>
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  className={tipoPdf === 'comunicado' ? 'on' : ''}
                  disabled={busy}
                  onClick={() => trocarTipo('comunicado')}
                >
                  Comunicado
                </button>
              </div>
            </div>

            {isAnaliseV3 ? (
              <div className="rt-toolbar__grupo">
                <span className="rt-toolbar__lab">Relatório</span>
                <div className="rt-seg" role="group" aria-label="Detalhamento do relatório">
                  <button type="button" className={formatoV3 === 'normal' ? 'on' : ''} disabled={busy}
                    onClick={() => trocarFormatoV3('normal')}>Normal</button>
                  <button type="button" className={formatoV3 === 'detalhado' ? 'on' : ''} disabled={busy}
                    onClick={() => trocarFormatoV3('detalhado')}>Detalhado</button>
                </div>
              </div>
            ) : null}

            <div className="rt-toolbar__grupo">
              <span className="rt-toolbar__lab">Visualização</span>
              <div className="rt-seg" role="group" aria-label="Formato de visualização">
                <button
                  type="button"
                  className={visualizacao === 'tela' ? 'on' : ''}
                  disabled={busy}
                  onClick={() => setVisualizacao('tela')}
                >
                  Tela
                </button>
                <button
                  type="button"
                  className={visualizacao === 'preview' ? 'on' : ''}
                  disabled={busy}
                  onClick={() => setVisualizacao('preview')}
                >
                  Preview PDF
                </button>
              </div>
            </div>
            </>}
          </div>

          <div className="rt-toolbar__acoes">
            {!ehClientePf ? <>
            {tipoPdf === 'analise' ? (
              <div className="rt-opcoes" ref={opcoesRef}>
                <button
                  type="button"
                  className={`ui-btn-ghost rt-opcoes__botao${opcoesAbertas ? ' is-open' : ''}`}
                  aria-haspopup="dialog"
                  aria-expanded={opcoesAbertas}
                  onClick={() => setOpcoesAbertas((aberto) => !aberto)}
                >
                  Opções da análise
                  {quantidadeTributosManuais ? (
                    <span className="rt-opcoes__badge" aria-label={`${quantidadeTributosManuais} ajuste(s) manual(is)`}>
                      {quantidadeTributosManuais}
                    </span>
                  ) : null}
                  <span className="rt-opcoes__seta" aria-hidden>⌄</span>
                </button>

                {opcoesAbertas ? (
                  <div className="rt-opcoes__painel" role="dialog" aria-label="Opções da análise">
                    <div className="rt-opcoes__cabecalho">
                      <strong>Opções da análise</strong>
                      <span>Configuração da Tela e do PDF</span>
                    </div>

                    <section className="rt-opcoes__secao">
                      <h3>Período e relatório</h3>
                      <div className="rt-opcoes__linha">
                        <span>Mês</span>
                        <div className="rt-opcoes__controle-duplo">
                          <label className="rt-anexo-chk rt-anexo-chk--auto">
                            <input
                              type="checkbox"
                              checked={mesReferenciaAuto}
                              disabled={busy}
                              onChange={(e) => {
                                const on = e.target.checked;
                                setMesReferenciaAuto(on);
                                if (on) setMesReferencia('');
                              }}
                            />
                            Automático
                          </label>
                          <select
                            className="rt-mes-ref__select ui-input"
                            value={mesReferenciaAuto ? '' : mesReferencia}
                            disabled={busy || mesReferenciaAuto}
                            onChange={(e) => {
                              const v = e.target.value;
                              if (!v) {
                                setMesReferenciaAuto(true);
                                setMesReferencia('');
                              } else {
                                setMesReferenciaAuto(false);
                                setMesReferencia(v);
                              }
                            }}
                          >
                            <option value="">
                              {mesReferenciaAuto ? 'Último mês com faturamento' : 'Escolher mês…'}
                            </option>
                            {[...mesesRbt12]
                              .slice()
                              .sort((a, b) => String(b.competencia || b).localeCompare(String(a.competencia || a)))
                              .map((m) => {
                                const comp = String(m.competencia || m || '');
                                if (!/^\d{6}$/.test(comp)) return null;
                                const lab = m.label || `${comp.slice(4, 6)}/${comp.slice(0, 4)}`;
                                return <option key={comp} value={comp}>{lab}</option>;
                              })}
                          </select>
                        </div>
                      </div>

                      <div className="rt-opcoes__linha">
                        <span>Anexos</span>
                        <div className="rt-opcoes__checks" role="group" aria-label="Anexos no relatório">
                          <label className="rt-anexo-chk rt-anexo-chk--auto">
                            <input
                              type="checkbox"
                              checked={anexoRelatorioAuto}
                              disabled={busy}
                              onChange={(e) => {
                                const on = e.target.checked;
                                setAnexoRelatorioAuto(on);
                                if (on) setAnexosRelatorioSel([]);
                              }}
                            />
                            Automático
                          </label>
                          {anexosCliente.length === 0 ? (
                            <span className="rt-anexo-vazio">Sem anexo cadastrado</span>
                          ) : anexosCliente.map((a) => (
                            <label key={a} className="rt-anexo-chk">
                              <input
                                type="checkbox"
                                checked={!anexoRelatorioAuto && anexosRelatorioSel.includes(a)}
                                disabled={busy}
                                onChange={() => toggleAnexoRelatorio(a)}
                              />
                              {a}
                            </label>
                          ))}
                        </div>
                      </div>

                      <div className="rt-opcoes__linha">
                        <span>Complemento</span>
                        <div className="rt-opcoes__complementos">
                          <label className="rt-anexo-chk rt-auditoria-toggle" title="A auditoria é processada separadamente e só entra quando solicitada.">
                            <input
                              type="checkbox"
                              checked={includeAuditoria}
                              disabled={busy}
                              onChange={(e) => toggleAuditoria(e.target.checked)}
                            />
                            {auditoriaCarregando ? 'Preparando Auditoria Fiscal…' : 'Adicionar Auditoria Fiscal'}
                          </label>
                          {podeAdicionarLp ? (
                            <label className="rt-anexo-chk rt-auditoria-toggle" title="A simulação do Lucro Presumido só entra no relatório quando solicitada.">
                              <input
                                type="checkbox"
                                checked={includeLucroPresumido}
                                disabled={busy}
                                onChange={(e) => {
                                  seq.current += 1;
                                  setIncludeLucroPresumido(e.target.checked);
                                  setHtml('');
                                  setErro('');
                                }}
                              />
                              Adicionar Lucro Presumido
                            </label>
                          ) : null}
                        </div>
                      </div>
                    </section>

                    {isAnaliseV3 ? (
                      <section className="rt-opcoes__secao">
                        <h3>Tributos manuais do Lucro Presumido</h3>
                        <div className="rt-opcoes__tributo">
                          <strong>ISS</strong>
                          <span>Se não vier nas notas</span>
                          <label className="rt-opcoes__campo rt-opcoes__campo--percentual">
                            <input type="number" min="2" max="5" step="0.01" inputMode="decimal" disabled={aplicandoOpcoes}
                              value={tributosManuais.issPercentual}
                              onChange={(e) => setTributosManuais((atual) => ({ ...atual, issPercentual: e.target.value }))}
                              placeholder="2,00 a 5,00" aria-label="Alíquota manual de ISS" />
                            <span>%</span>
                          </label>
                        </div>
                        <div className="rt-opcoes__tributo">
                          <strong>ICMS</strong>
                          <span>Se não vier nas notas</span>
                          <label className="rt-opcoes__campo">
                            <span>R$</span>
                            <input type="number" min="0" step="0.01" inputMode="decimal" disabled={aplicandoOpcoes}
                              value={tributosManuais.icmsValor}
                              onChange={(e) => setTributosManuais((atual) => ({ ...atual, icmsValor: e.target.value }))}
                              placeholder="0,00" aria-label="Valor manual mensal de ICMS" />
                          </label>
                        </div>
                        <div className="rt-opcoes__tributo">
                          <strong>IPI</strong>
                          <span>Se não vier nas notas</span>
                          <label className="rt-opcoes__campo">
                            <span>R$</span>
                            <input type="number" min="0" step="0.01" inputMode="decimal" disabled={aplicandoOpcoes}
                              value={tributosManuais.ipiValor}
                              onChange={(e) => setTributosManuais((atual) => ({ ...atual, ipiValor: e.target.value }))}
                              placeholder="0,00" aria-label="Valor manual mensal de IPI" />
                          </label>
                        </div>
                        <p className="rt-opcoes__nota">
                          A nota terá prioridade. Estes campos serão usados pela Calculadora LP somente quando o valor documental estiver ausente.
                        </p>
                      </section>
                    ) : null}

                    <div className="rt-opcoes__rodape">
                      <button type="button" className="rt-opcoes__limpar"
                        onClick={() => setTributosManuais({ issPercentual: '', icmsValor: '', ipiValor: '' })}>
                        Limpar valores manuais
                      </button>
                      <button type="button" className="ui-btn-primary rt-opcoes__aplicar"
                        disabled={aplicandoOpcoes}
                        onClick={aplicarOpcoes}>
                        {aplicandoOpcoes ? 'Validando…' : 'Aplicar opções'}
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
            {isAnaliseV3 ? (
              <div className="rt-filial" ref={filialRef}>
                {filialSel ? (
                  <span className="rt-filial__chip">
                    <span className="rt-filial__lab">Filial</span>
                    <span className="rt-filial__num">{filialSel.numero_empresa || '—'}</span>
                    <span className="rt-filial__nome">{filialSel.nome_fantasia || filialSel.razao_social}</span>
                    <button
                      type="button"
                      className="rt-filial__x"
                      aria-label="Remover filial"
                      disabled={busy}
                      onClick={() => setFilialId(null)}
                    >
                      ×
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className={`ui-btn-ghost rt-filial__botao${filialAberta ? ' is-open' : ''}`}
                    aria-haspopup="menu"
                    aria-expanded={filialAberta}
                    disabled={busy}
                    onClick={() => setFilialAberta((v) => !v)}
                  >
                    + Filial
                  </button>
                )}
                {filialAberta && !filialSel ? (
                  <div className="rt-filial__menu" role="menu">
                    <input
                      type="search"
                      className="ui-input rt-filial__busca"
                      placeholder="buscar empresa…"
                      value={buscaFilial}
                      onChange={(e) => setBuscaFilial(e.target.value)}
                      aria-label="Buscar filial"
                      autoComplete="off"
                      autoFocus
                    />
                    <div className="rt-filial__lista ui-scroll-y">
                      {candidatosFilial.length === 0 ? (
                        <p className="rt-filial__vazio">Nenhuma empresa.</p>
                      ) : candidatosFilial.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          role="menuitem"
                          className="rt-filial__item"
                          onClick={() => {
                            setFilialId(c.empresa_id);
                            setFilialAberta(false);
                            setBuscaFilial('');
                          }}
                        >
                          <span className="rt-filial__num">{c.numero_empresa || '—'}</span>
                          <span className="rt-filial__nome">{c.nome_fantasia || c.razao_social || '—'}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
            <button
              type="button"
              className="ui-btn-ghost rt-recarregar"
              onClick={() => carregar({ force: true })}
              disabled={busy}
            >
              Recarregar
            </button>
            <button
              type="button"
              className="ui-btn-primary rt-pdf"
              onClick={gerarPdf}
              disabled={!html || busy}
            >
              {gerandoPdf ? 'Gerando PDF…' : 'Gerar PDF'}
            </button>
            </> : null}
          </div>
        </div>

        {erro ? <div className="rt-erro" role="alert">{erro}</div> : null}
      </div>

      <div className={`rt-scroll ui-scroll-y${embedded ? ' sn-view-card' : ''}`} aria-busy={ehClientePf ? false : carregando}>
        {ehClientePf ? (
          <CnpjTechSimulator empresaId={empresaIdFixo} cliente={cartao} />
        ) : carregando && !html ? (
          <HubLoadingCentro text={tipoPdf === 'comunicado' ? 'Carregando comunicado…' : (isAnaliseV3
            ? 'Processando análise em segundo plano…' : 'Carregando reforma…')} />
        ) : html ? (
          visualizacao === 'preview' ? (
            <DocumentPreviewFrame
              fitToWidth
              html={html}
              remountKey={previewEpoch}
              className="rt-pdf-frame"
              title={tipoPdf === 'comunicado' ? 'Preview do comunicado' : `Preview do PDF da Reforma (${versaoAnalise})`}
            />
          ) : (
            <article
              className="rt-doc rt-doc--tela doc-compact"
              onClick={alternarDetalhamentoFiscal}
              dangerouslySetInnerHTML={{ __html: htmlTela }}
            />
          )
        ) : (
          <p className="rt-hint">
            {empresaIdFixo
              ? (tipoPdf === 'comunicado'
                ? 'Não foi possível montar o comunicado. Recarregue.'
                : 'Não foi possível montar o relatório. Ajuste os filtros ou recarregue.')
              : 'Selecione uma empresa.'}
          </p>
        )}
      </div>
    </div>
  );
}
