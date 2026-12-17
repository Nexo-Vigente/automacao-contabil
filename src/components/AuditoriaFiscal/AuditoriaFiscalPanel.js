'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import contabilService from '@/services/contabilService';
import HubLoadingCentro from '@/components/EmpresaHub/HubLoadingCentro';
import './AuditoriaFiscal.css';

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const fmt = (n) => (n == null ? '—' : BRL.format(Number(n) || 0));

/** AAAAMM → MM/AAAA */
function fmtCompetencia(comp) {
  const d = String(comp == null ? '' : comp).replace(/\D/g, '');
  if (d.length === 6) return `${d.slice(4, 6)}/${d.slice(0, 4)}`;
  return comp ? String(comp) : '—';
}

const TIPO_META = {
  OK: { titulo: 'OK', hint: 'Código coerente com CNAE do cartão' },
  A: { titulo: 'A — Estrutural', hint: 'NCM/código inválido ou genérico de PDV' },
  B: { titulo: 'B — Descrição × código', hint: 'Texto da nota não combina com NCM/Item' },
  C: { titulo: 'C — Revisar', hint: 'Código ok, mas CNAE não explica — revisar (não é erro certo)' },
};

function statusItem(it) {
  return it?.tipagem?.tipo || 'OK';
}

function codigoResumo(it) {
  if (it.especie === 'servico') {
    const bits = [
      it.codigo_servico ? `Cód. ${it.codigo_servico}` : null,
      it.itemLc116 ? `LC ${it.itemLc116}` : null,
      it.cTribNac ? `cTrib ${it.cTribNac}` : null,
    ].filter(Boolean);
    return bits.join(' · ') || 'sem código';
  }
  const bits = [
    it.ncm ? `NCM ${it.ncm}` : null,
    it.cfop ? `CFOP ${it.cfop}` : null,
  ].filter(Boolean);
  return bits.join(' · ') || 'sem NCM';
}

function descricaoResumo(it) {
  if (it.especie === 'servico') {
    return it.discriminacao || '—';
  }
  return it.xProd || '—';
}

/** Rótulo do Anexo do Simples, já com Fator R decidido quando há folha. */
function anexoLabel(a) {
  if (!a) return null;
  if (a.permitido_simples === 'impeditivo') return { texto: 'Impeditivo no Simples', cls: 'imp' };
  if (!a.anexos || !a.anexos.length) return null;
  // Atividade Fator R com folha informada → anexo decidido (III ou V) + %.
  if (a.fator_r && a.anexoEfetivo) {
    return { texto: `Anexo ${a.anexoEfetivo} · Fator R ${a.fatorRPerc ?? '—'}%`, cls: 'fr' };
  }
  if (a.fator_r) {
    return { texto: `Anexo ${a.anexos.join('+')} · Fator R (informe a folha)`, cls: 'fr' };
  }
  return { texto: `Anexo ${a.anexos.join('+')}`, cls: 'ok' };
}

/** AAAAMM numérico p/ ordenar competência (mais recente primeiro). */
function competenciaKey(comp) {
  const d = String(comp == null ? '' : comp).replace(/\D/g, '');
  if (d.length >= 6) return d.slice(0, 6);
  if (d.length === 4) return `${d}00`;
  return '000000';
}

function sortListaAuditoria(a, b) {
  const dc = competenciaKey(b.competencia).localeCompare(competenciaKey(a.competencia));
  if (dc !== 0) return dc;
  const rank = { A: 0, B: 1, C: 2, OK: 3 };
  const dr = (rank[statusItem(a)] ?? 4) - (rank[statusItem(b)] ?? 4);
  if (dr !== 0) return dr;
  return (Number(b.valor) || 0) - (Number(a.valor) || 0);
}

function AnexoBadge({ anexo }) {
  const l = anexoLabel(anexo);
  if (!l) return null;
  return <small className={`af-anexo af-anexo--${l.cls}`}>{l.texto}</small>;
}

function TabelaItensAf({ itens, titulo, vazioMsg }) {
  return (
    <section className="af-esp-sec">
      <h3 className="af-esp-sec__title">{titulo} · {itens.length}</h3>
      {!itens.length ? (
        <p className="af-hint af-hint--inline">{vazioMsg}</p>
      ) : (
        <table className="af-table">
          <thead>
            <tr>
              <th>Status</th>
              <th>Código / NCM</th>
              <th>CNAE</th>
              <th>Descrição</th>
              <th>Valor</th>
              <th>Comp.</th>
              <th>Leitura</th>
            </tr>
          </thead>
          <tbody>
            {itens.map((it, i) => {
              const st = statusItem(it);
              return (
                <tr key={`${it.notaId}-${i}-${st}`}>
                  <td>
                    <span className={`af-badge af-badge--${st.toLowerCase()}`}>{st}</span>
                  </td>
                  <td>{codigoResumo(it)}</td>
                  <td>
                    {it.cnaeResolvido ? (
                      <span className="af-cnae" title={it.cnaeResolvidoDesc || ''}>
                        <b>{it.cnaeResolvido}</b>
                        {it.cnaeResolvidoDesc ? (
                          <small className="af-cnae__desc">{it.cnaeResolvidoDesc}</small>
                        ) : null}
                        <AnexoBadge anexo={it.anexoSimples} />
                      </span>
                    ) : (
                      <span className="af-muted">
                        {st === 'C' ? 'sem match' : '—'}
                      </span>
                    )}
                  </td>
                  <td className="af-frase">{descricaoResumo(it)}</td>
                  <td className="af-num">{fmt(it.valor)}</td>
                  <td>{fmtCompetencia(it.competencia)}</td>
                  <td className="af-frase">
                    {it.tipagem?.frase || (st === 'OK' ? 'Código coerente com o cartão' : '—')}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

export default function AuditoriaFiscalPanel({
  embedded = false,
  empresaIdFixo = null,
  cartao = null,
}) {
  const [dados, setDados] = useState(null);
  const [carregando, setCarregando] = useState(false);
  const [gerandoPdf, setGerandoPdf] = useState(false);
  const [erro, setErro] = useState('');
  const [filtro, setFiltro] = useState('todos');
  const [aba, setAba] = useState('itens');

  const carregar = useCallback(async () => {
    if (!empresaIdFixo) return;
    setCarregando(true);
    setErro('');
    try {
      const d = await contabilService.getAuditoriaFiscal(empresaIdFixo);
      setDados(d);
    } catch (e) {
      setErro(e?.message || 'Falha ao auditar');
      setDados(null);
    } finally {
      setCarregando(false);
    }
  }, [empresaIdFixo]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  const gerarPdf = useCallback(async () => {
    if (!empresaIdFixo || gerandoPdf) return;
    setGerandoPdf(true);
    setErro('');
    try {
      const { blob, filename } = await contabilService.baixarAuditoriaFiscalDocumento(empresaIdFixo);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || 'auditoria-fiscal.pdf';
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErro(e?.message || 'Falha ao gerar PDF');
    } finally {
      setGerandoPdf(false);
    }
  }, [empresaIdFixo, gerandoPdf]);

  const cards = dados?.cards || {};
  const { itensServico, itensComercio } = useMemo(() => {
    const lista = dados?.itens || [];
    const filtrados = lista.filter((it) => {
      if (filtro === 'todos') return true;
      if (filtro === 'servico') return it.especie === 'servico';
      if (filtro === 'mercadoria') return it.especie === 'mercadoria';
      return statusItem(it) === filtro;
    });
    const serv = filtrados.filter((it) => it.especie === 'servico').sort(sortListaAuditoria);
    const merc = filtrados.filter((it) => it.especie !== 'servico').sort(sortListaAuditoria);
    return { itensServico: serv, itensComercio: merc };
  }, [dados?.itens, filtro]);

  const totalItens = itensServico.length + itensComercio.length;
  const mostrarServico = filtro !== 'mercadoria';
  const mostrarComercio = filtro !== 'servico';

  const porCodigo = dados?.porCodigo || { servico: [], mercadoria: [] };
  const nome = cartao?.nome_fantasia || cartao?.razao_social || dados?.empresa?.razao || 'Empresa';
  const toggleFiltro = (f) => setFiltro((cur) => (cur === f ? 'todos' : f));

  return (
    <div className={`af-wrap${embedded ? ' af-wrap--embedded' : ''}`}>
      <div className="af-sticky">
        <header className="af-head">
          <h2 className="af-title">Auditoria Fiscal</h2>
        </header>

        <div className="af-fonte">
          <span>
            <b>{nome}</b>
            {dados?.pa ? ` · PA ${dados.pa}` : ''}
            {dados?.notasLidas != null ? ` · ${dados.notasLidas} notas` : ''}
            {dados?.resumo?.qtdItens != null ? ` · ${dados.resumo.qtdItens} itens tipados` : ''}
            {dados?.cnaePrincipal ? (
              <span title={dados.cnaePrincipalDesc || ''}>
                {' · CNAE '}{dados.cnaePrincipal}
                {dados.cnaePrincipalDesc ? ` — ${dados.cnaePrincipalDesc}` : ''}
              </span>
            ) : ''}
            {dados?.fatorR?.temFolha ? (
              <span className="af-fatorr" title={`Folha 12m ${fmt(dados.fatorR.fs12)} ÷ receita ${fmt(dados.fatorR.rbt12)}`}>
                {` · Fator R ${dados.fatorR.perc}% → Anexo ${dados.fatorR.anexo}`}
              </span>
            ) : ''}
          </span>
          <div className="af-fonte__acoes">
            <button
              type="button"
              className="ui-btn-ghost af-recarregar"
              onClick={carregar}
              disabled={carregando || gerandoPdf}
            >
              {carregando ? 'Auditando…' : 'Recarregar'}
            </button>
            <button
              type="button"
              className="ui-btn-primary af-pdf"
              onClick={gerarPdf}
              disabled={!dados || carregando || gerandoPdf}
            >
              {gerandoPdf ? 'Gerando PDF…' : 'Gerar PDF'}
            </button>
          </div>
        </div>

        {erro ? <div className="af-erro" role="alert">{erro}</div> : null}

        {carregando && !dados ? (
          <HubLoadingCentro text="Carregando tipagem…" />
        ) : dados ? (
          <>
            <div className="af-cards">
              {['OK', 'A', 'B', 'C'].map((t) => {
                const key = t === 'OK' ? 'ok' : t;
                const meta = TIPO_META[t];
                return (
                  <button
                    key={t}
                    type="button"
                    className={`af-card af-card--${t.toLowerCase()}${filtro === t ? ' af-card--ativo' : ''}`}
                    onClick={() => toggleFiltro(t)}
                  >
                    <span className="af-card__k">{meta.titulo}</span>
                    <strong>{fmt(cards[key]?.valor)}</strong>
                    <small>
                      {cards[key]?.perc ?? 0}% · {cards[key]?.qtd ?? 0}
                      {t !== 'OK' ? ` · ${meta.hint}` : ' itens'}
                    </small>
                  </button>
                );
              })}
            </div>

            <div className="af-filtros">
              <button
                type="button"
                className={`af-chip${filtro === 'todos' ? ' af-chip--ativo' : ''}`}
                onClick={() => setFiltro('todos')}
              >
                Todos
              </button>
              <button
                type="button"
                className={`af-chip${filtro === 'servico' ? ' af-chip--ativo' : ''}`}
                onClick={() => toggleFiltro('servico')}
              >
                Serviço
              </button>
              <button
                type="button"
                className={`af-chip${filtro === 'mercadoria' ? ' af-chip--ativo' : ''}`}
                onClick={() => toggleFiltro('mercadoria')}
              >
                Comércio
              </button>
              <span className="af-filtros__sep" aria-hidden />
              <button
                type="button"
                className={`af-chip${aba === 'itens' ? ' af-chip--ativo' : ''}`}
                onClick={() => setAba('itens')}
              >
                Lista de itens
              </button>
              <button
                type="button"
                className={`af-chip${aba === 'porCodigo' ? ' af-chip--ativo' : ''}`}
                onClick={() => setAba('porCodigo')}
              >
                Por código / NCM
              </button>
            </div>

            <div className="af-lista-head">
              <h3>
                {aba === 'porCodigo'
                  ? 'Agregado por código / NCM'
                  : filtro === 'todos'
                    ? 'Notas tipadas'
                    : filtro === 'servico' || filtro === 'mercadoria'
                      ? `Notas — ${filtro === 'servico' ? 'serviço' : 'comércio'}`
                      : filtro === 'C'
                        ? 'Notas para revisar (C)'
                        : `Notas — tipo ${filtro}`}
              </h3>
              {filtro !== 'todos' ? (
                <button type="button" className="ui-btn-ghost" onClick={() => setFiltro('todos')}>
                  Limpar filtro
                </button>
              ) : null}
            </div>
          </>
        ) : null}
      </div>

      {dados ? (
        <div className="af-scroll ui-scroll-y">
          {dados.inconsistencias?.length ? (
            <section className="af-incons" role="alert">
              <h4>
                ⚠️ Mesma descrição, códigos diferentes
                <span className="af-incons__cont">{dados.inconsistencias.length}</span>
              </h4>
              <p className="af-incons__sub">
                O mesmo serviço saiu com itens LC 116 diferentes na janela — sinal forte de erro de emissão. Revisar.
              </p>
              <ul className="af-incons__lista">
                {dados.inconsistencias.map((c, i) => (
                  <li key={`inc-${i}`}>
                    <span className="af-incons__desc">{c.descricao}</span>
                    <span className="af-incons__cods">
                      {c.codigos.map((cd) => (
                        <span key={cd.codigo} className="af-incons__cod">
                          <b>LC {cd.codigo}</b> · {cd.qtd}× · {fmt(cd.valor)}
                        </span>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {aba === 'porCodigo' ? (
            <div className="af-agg">
              {(filtro === 'todos' || filtro === 'servico' || ['OK', 'A', 'B', 'C'].includes(filtro)) && (
                <section className="af-agg__sec">
                  <h4>Serviço</h4>
                  {!porCodigo.servico?.length ? (
                    <p className="af-hint">Nenhum item de serviço na janela.</p>
                  ) : (
                    <table className="af-table">
                      <thead>
                        <tr>
                          <th>Código</th>
                          <th>LC 116 / cTrib</th>
                          <th>CNAE</th>
                          <th>Qtd</th>
                          <th>Tipagem</th>
                          <th>Valor</th>
                        </tr>
                      </thead>
                      <tbody>
                        {porCodigo.servico
                          .filter((g) => {
                            if (['OK', 'A', 'B', 'C'].includes(filtro)) {
                              return (g.tipados?.[filtro] || 0) > 0;
                            }
                            return true;
                          })
                          .map((g) => (
                            <tr key={`s-${g.codigo}`}>
                              <td><b>{g.codigo}</b></td>
                              <td>
                                {[g.itemLc116, g.cTribNac].filter(Boolean).join(' · ') || '—'}
                              </td>
                              <td title={g.cnaeResolvidoDesc || ''}>
                                {g.cnaeResolvido ? (
                                  <span className="af-cnae">
                                    <b>{g.cnaeResolvido}</b>
                                    {g.cnaeResolvidoDesc ? (
                                      <small className="af-cnae__desc">{g.cnaeResolvidoDesc}</small>
                                    ) : null}
                                  </span>
                                ) : '—'}
                              </td>
                              <td className="af-num">{g.qtd}</td>
                              <td className="af-tipados">
                                {Object.entries(g.tipados || {})
                                  .filter(([, n]) => n > 0)
                                  .map(([t, n]) => (
                                    <span key={t} className={`af-badge af-badge--${t.toLowerCase()}`}>
                                      {t} {n}
                                    </span>
                                  ))}
                              </td>
                              <td className="af-num">{fmt(g.valor)}</td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  )}
                </section>
              )}

              {(filtro === 'todos' || filtro === 'mercadoria' || ['OK', 'A', 'B', 'C'].includes(filtro)) && (
                <section className="af-agg__sec">
                  <h4>Comércio / mercadoria</h4>
                  {!porCodigo.mercadoria?.length ? (
                    <p className="af-hint">Nenhum item de mercadoria na janela.</p>
                  ) : (
                    <table className="af-table">
                      <thead>
                        <tr>
                          <th>NCM</th>
                          <th>CFOP</th>
                          <th>Descrição</th>
                          <th>CNAE</th>
                          <th>Qtd</th>
                          <th>Tipagem</th>
                          <th>Valor</th>
                        </tr>
                      </thead>
                      <tbody>
                        {porCodigo.mercadoria
                          .filter((g) => {
                            if (['OK', 'A', 'B', 'C'].includes(filtro)) {
                              return (g.tipados?.[filtro] || 0) > 0;
                            }
                            return true;
                          })
                          .map((g, i) => (
                            <tr key={`m-${g.ncm}-${g.cfop}-${i}`}>
                              <td><b>{g.ncm || '—'}</b></td>
                              <td>{g.cfop || '—'}</td>
                              <td className="af-frase">{g.xProd || '—'}</td>
                              <td title={g.cnaeResolvidoDesc || ''}>
                                {g.cnaeResolvido ? (
                                  <span className="af-cnae">
                                    <b>{g.cnaeResolvido}</b>
                                    {g.cnaeResolvidoDesc ? (
                                      <small className="af-cnae__desc">{g.cnaeResolvidoDesc}</small>
                                    ) : null}
                                  </span>
                                ) : '—'}
                              </td>
                              <td className="af-num">{g.qtd}</td>
                              <td className="af-tipados">
                                {Object.entries(g.tipados || {})
                                  .filter(([, n]) => n > 0)
                                  .map(([t, n]) => (
                                    <span key={t} className={`af-badge af-badge--${t.toLowerCase()}`}>
                                      {t} {n}
                                    </span>
                                  ))}
                              </td>
                              <td className="af-num">{fmt(g.valor)}</td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  )}
                </section>
              )}
            </div>
          ) : !totalItens ? (
            <p className="af-hint">
              {dados?.notasLidas === 0
                ? 'Nenhuma nota na janela. Importe faturamento antes.'
                : filtro === 'todos'
                  ? 'Nenhum item tipado na janela.'
                  : `Nenhum item no filtro atual (${filtro}).`}
            </p>
          ) : (
            <div className="af-lista">
              {mostrarServico ? (
                <TabelaItensAf
                  itens={itensServico}
                  titulo="Serviço"
                  vazioMsg="Nenhuma nota de serviço neste filtro."
                />
              ) : null}
              {mostrarComercio ? (
                <TabelaItensAf
                  itens={itensComercio}
                  titulo="Comércio"
                  vazioMsg="Nenhuma nota de comércio neste filtro."
                />
              ) : null}
            </div>
          )}

        </div>
      ) : null}
    </div>
  );
}
