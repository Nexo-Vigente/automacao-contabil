'use client';

/**
 * API NFS-e embutida no Faturamento (sem modal) — mesmo fluxo ADN de antes.
 * Passos: escolher período → Buscar no ADN → selecionar → Importar.
 */
import { HubStripChipButton } from '@/components/EmpresaHub/HubStripControls';
import HubLoadingCentro from '@/components/EmpresaHub/HubLoadingCentro';
import './FaturamentoEmbed.css';

const MESES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

function moeda(valor) {
  return Number(valor || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function dataBr(valor) {
  if (!valor) return 'Data não informada';
  const [ano, mes, dia] = String(valor).slice(0, 10).split('-');
  return ano && mes && dia ? `${dia}/${mes}/${ano}` : String(valor);
}

function documentoBr(valor) {
  const doc = String(valor || '').replace(/\D/g, '');
  if (doc.length === 14) return doc.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  if (doc.length === 11) return doc.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
  return doc || 'Documento não informado';
}

export default function FaturamentoApiNfseView({
  empresaNome,
  apiCarregando,
  apiErro,
  apiPreview,
  apiResultado,
  apiEscopo,
  setApiEscopo,
  apiMesEsp,
  setApiMesEsp,
  apiAnoEsp,
  setApiAnoEsp,
  apiSelecionadas,
  setApiSelecionadas,
  importandoApi,
  onBuscar,
  onConfirmar,
  onToggleComp,
  onVoltarPeriodo,
  onVoltar,
}) {
  const periodoLabel = apiPreview
    ? (apiEscopo === 'ano'
      ? `Ano ${String(apiAnoEsp).replace(/\D/g, '').slice(0, 4)}`
      : `${MESES[Number(apiMesEsp) - 1]} / ${String(apiAnoEsp).replace(/\D/g, '').slice(0, 4)}`)
    : null;

  return (
    <div className="fat-embed">
      <div className="fatsieg-chrome fatsieg-chrome--nav fat-embed__nav" role="banner">
        <div className="eh-l3-chips" style={{ width: '100%' }}>
          <span className="fat-embed__titulo">API NFS-e</span>
          <span className="fat-embed__meta">{empresaNome || 'Empresa'}</span>
          <span className="fat-api__source">Portal Nacional</span>
          <span className="fatsieg-sub__spacer" />
          {periodoLabel && (
            <>
              <span className="fat-api__periodo">{periodoLabel}</span>
              <HubStripChipButton onClick={onVoltarPeriodo} disabled={importandoApi || apiCarregando}>
                Trocar período
              </HubStripChipButton>
            </>
          )}
          <HubStripChipButton onClick={onVoltar} disabled={importandoApi || apiCarregando}>
            Voltar
          </HubStripChipButton>
        </div>
      </div>

      <div className="fat-embed__body ui-scroll-y">
        <p className="fat-embed__hint">
          Fonte: Portal Nacional da NFS-e. Nada é gravado até você confirmar a importação.
        </p>

        {apiCarregando && (
          <div className="fat-api__loading">
            <HubLoadingCentro text="Consultando o Portal Nacional da NFS-e…" />
            <p>Aguarde enquanto localizamos e organizamos as notas do período selecionado.</p>
          </div>
        )}

        {!apiCarregando && !apiResultado && !apiPreview && (
          <div className="fat-api__start">
            <div className="fat-api__intro">
              <span className="fat-embed__label">CONSULTA AO PORTAL NACIONAL DA NFS-E</span>
              <h2>Escolha o período que deseja conferir</h2>
              <p>A consulta organiza as NFS-e antes de qualquer gravação. Você verá cada nota, os cancelamentos e o total por competência.</p>
            </div>
            <div className="fat-api__scope" role="group" aria-label="Escopo da consulta">
              <button
                type="button"
                className={`fis-btn ${apiEscopo === 'mes' ? 'fis-btn--primary' : 'fis-btn--ghost'}`}
                onClick={() => setApiEscopo('mes')}
              >
                Um mês específico
              </button>
              <button
                type="button"
                className={`fis-btn ${apiEscopo === 'ano' ? 'fis-btn--primary' : 'fis-btn--ghost'}`}
                onClick={() => setApiEscopo('ano')}
              >
                Ano todo
              </button>
            </div>
            <div className="fat-api__fields">
              {apiEscopo === 'mes' && (
                <select
                  className="ui-input"
                  style={{ maxWidth: 140 }}
                  value={apiMesEsp}
                  onChange={(e) => setApiMesEsp(e.target.value)}
                >
                  {MESES.map((m, i) => (
                    <option key={i + 1} value={String(i + 1)}>{m}</option>
                  ))}
                </select>
              )}
              <input
                className="ui-input"
                style={{ maxWidth: 100 }}
                value={apiAnoEsp}
                onChange={(e) => setApiAnoEsp(e.target.value)}
                placeholder="AAAA"
              />
            </div>
            <div className="fat-api__what">
              <div><strong>Notas emitidas</strong><span>Número, emissão, tomador e valor.</span></div>
              <div><strong>Cancelamentos</strong><span>Separados e fora do faturamento ativo.</span></div>
              <div><strong>Competências</strong><span>Resumo mensal para escolher o que importar.</span></div>
            </div>
            <p className="fat-embed__hint fat-embed__hint--muted fat-api__notice">
              {apiEscopo === 'mes'
                ? 'Se o mês não tiver nota no Portal Nacional, ele é registrado ZERADO (a consulta prova a ausência de faturamento) e fica apurável.'
                : 'Traz as competências do ano disponíveis no Portal Nacional — você seleciona quais importar.'}
            </p>
            {apiErro && <p className="fat-embed__erro">{apiErro}</p>}
          </div>
        )}

        {!apiCarregando && apiResultado && (
          <div className="fat-api__result">
            <div className="fat-api__result-head">
              <span className="fat-api__result-icon" aria-hidden="true">✓</span>
              <div>
                <h2>Importação concluída</h2>
                <p>As NFS-e selecionadas foram processadas e o faturamento já está atualizado.</p>
              </div>
            </div>
            <div className="fat-api__result-grid">
              <div className="fat-api__result-stat fat-api__result-stat--primary">
                <strong>{apiResultado.importadas || 0}</strong><span>Notas importadas</span>
              </div>
              <div className="fat-api__result-stat">
                <strong>{apiResultado.canceladas || 0}</strong><span>Canceladas</span>
              </div>
              <div className="fat-api__result-stat">
                <strong>{apiResultado.duplicadas || 0}</strong><span>Já existentes</span>
              </div>
              <div className={`fat-api__result-stat${apiResultado.erros ? ' fat-api__result-stat--error' : ''}`}>
                <strong>{apiResultado.erros || 0}</strong><span>Erros reais</span>
              </div>
            </div>
            {apiResultado.zeradas ? (
              <p className="fat-api__result-note">{apiResultado.zeradas} competência(s) sem nota foram registradas como zeradas e ficaram apuráveis.</p>
            ) : null}
            {(apiResultado.naoZeradas || []).length ? (
              <p className="fat-api__result-note fat-api__result-note--muted">
                {apiResultado.naoZeradas.length} competência(s) sem nota não foram marcadas como zeradas: a consulta ao Portal Nacional não foi completa. Consulte de novo.
              </p>
            ) : null}
            {apiResultado.tomadas ? (
              <p className="fat-api__result-note">{apiResultado.tomadas} nota(s) tomada(s) foram mantidas como despesa, fora do faturamento.</p>
            ) : null}
            {apiResultado.documentosIgnorados ? (
              <p className="fat-api__result-note fat-api__result-note--muted">
                {apiResultado.documentosIgnorados} documento(s) auxiliar(es) do Portal Nacional foram ignorados; isso não representa falha nas notas importadas.
              </p>
            ) : null}
          </div>
        )}

        {!apiCarregando && !apiResultado && apiErro && !apiPreview && (
          <p className="fis-empty" style={{ color: 'var(--error)' }}>{apiErro}</p>
        )}

        {!apiCarregando && !apiResultado && apiPreview && (
          <div className="fat-api__preview">
            <section className="fat-api__bloco fat-api__bloco--saida">
              <header className="fat-api__bloco-head">
                <strong>Saídas</strong>
                <span>Notas emitidas pela empresa. Entram no faturamento.</span>
              </header>
              {(apiPreview.competencias || []).length > 0 && (
                <>
                  {apiEscopo === 'ano' && (
                    <div className="fat-embed__row fat-embed__row--end">
                      <button
                        type="button"
                        className="fis-link-btn"
                        onClick={() => {
                          if (apiSelecionadas.size) { setApiSelecionadas(new Set()); return; }
                          const yyyy = String(apiAnoEsp).replace(/\D/g, '').slice(0, 4);
                          const anoNum = Number(yyyy);
                          const agora = new Date();
                          const ultimoMes = anoNum < agora.getFullYear() ? 12 : (agora.getMonth() + 1);
                          const alvo = [];
                          for (let m = 1; m <= ultimoMes; m += 1) alvo.push(`${yyyy}${String(m).padStart(2, '0')}`);
                          setApiSelecionadas(new Set(alvo));
                        }}
                      >
                        {apiSelecionadas.size ? 'Limpar' : 'Selecionar ano todo'}
                      </button>
                    </div>
                  )}
                  {(apiPreview.competencias || []).map((c) => {
                    const label = `${String(c.competencia).slice(4, 6)}/${String(c.competencia).slice(0, 4)}`;
                    return (
                      <section key={c.competencia} className="fat-api__competencia">
                        <label className={`fat-embed__comp${c.ativas === 0 ? ' fat-embed__comp--disabled' : ''}`}>
                          <input
                            type="checkbox"
                            checked={apiSelecionadas.has(c.competencia)}
                            disabled={c.ativas === 0}
                            onChange={() => onToggleComp(c.competencia)}
                          />
                          <span className="fat-embed__comp-label">{label}</span>
                          <span className="fat-embed__comp-val">{c.ativas} ativa(s) · {moeda(c.valor)}</span>
                          {c.canceladas ? <span className="fat-api__badge fat-api__badge--cancelada">{c.canceladas} cancelada(s)</span> : null}
                          {c.jaImportadas ? <span className="fat-api__badge">{c.jaImportadas} já na plataforma</span> : null}
                        </label>
                        <div className="fat-api__notes">
                          {(c.notas || []).map((nota) => (
                            <article key={nota.chave || `${c.competencia}-${nota.numero}`} className="fat-api__note">
                              <div className="fat-api__note-main">
                                <strong>NFS-e {nota.numero || 'sem número'}</strong>
                                <span>{dataBr(nota.dataEmissao)}</span>
                              </div>
                              <div className="fat-api__note-tomador">
                                <span className="fat-api__papel">Tomador</span>
                                <strong>{nota.tomadorNome || 'Tomador não informado'}</strong>
                                <span>{documentoBr(nota.tomadorDoc)}</span>
                              </div>
                              <span className={`fat-api__badge ${nota.situacao === 'cancelada' ? 'fat-api__badge--cancelada' : 'fat-api__badge--ativa'}`}>
                                {nota.situacao === 'cancelada' ? 'Cancelada' : (nota.jaImportada ? 'Já importada' : 'Saída')}
                              </span>
                              <strong className="fat-api__note-value">{moeda(nota.valor)}</strong>
                            </article>
                          ))}
                        </div>
                      </section>
                    );
                  })}
                </>
              )}

              {[...apiSelecionadas]
                .filter((c) => !(apiPreview.competencias || []).some((x) => x.competencia === c))
                .sort((a, b) => String(b).localeCompare(String(a)))
                .map((c) => (
                  <div key={c} className="fat-embed__comp fat-embed__comp--zerado">
                    <span className="fat-embed__comp-label">{String(c).slice(4, 6)}/{String(c).slice(0, 4)}</span>
                    <span className="fat-embed__comp-val" style={{ color: apiPreview.podeZerar === false ? 'var(--error)' : 'var(--accent-text)' }}>
                      {apiPreview.podeZerar === false
                        ? 'sem nota emitida, mas a consulta ao Portal Nacional não foi completa — NÃO será marcado zerado'
                        : 'sem nota emitida no histórico completo do Portal Nacional — será marcado ZERADO (apurável)'}
                    </span>
                    <button type="button" className="fis-link-btn" onClick={() => onToggleComp(c)}>remover</button>
                  </div>
                ))}

              {(apiPreview.competencias || []).length === 0 && apiEscopo === 'ano' && (
                <p className="fis-empty" style={{ marginBottom: 8 }}>
                  {apiPreview.aviso || 'Nenhuma nota emitida encontrada no Portal Nacional nesse ano.'}
                </p>
              )}
            </section>

            <section className="fat-api__bloco fat-api__bloco--tomada">
              <header className="fat-api__bloco-head">
                <strong>Tomadas</strong>
                <span>
                  {(apiPreview.tomadasNotas || []).length
                    ? `${apiPreview.tomadasNotas.length} neste período · ${moeda(apiPreview.tomadasNotas.reduce((s, n) => s + (Number(n.valor) || 0), 0))}. A empresa é a cliente. Ficam fora do faturamento.`
                    : 'Nenhuma nota tomada neste período.'}
                </span>
              </header>
              {(apiPreview.tomadasNotas || []).length > 0 && (
                <div className="fat-api__notes">
                  {apiPreview.tomadasNotas.map((nota) => (
                    <article key={nota.chave || `${nota.competencia}-${nota.numero}`} className="fat-api__note">
                      <div className="fat-api__note-main">
                        <strong>NFS-e {nota.numero || 'sem número'}</strong>
                        <span>{dataBr(nota.dataEmissao)}</span>
                      </div>
                      <div className="fat-api__note-tomador">
                        <span className="fat-api__papel">Prestador</span>
                        <strong>{nota.prestadorNome || 'Prestador não informado'}</strong>
                        <span>{documentoBr(nota.prestadorDoc)}</span>
                        {nota.descricao ? <span className="fat-api__note-desc">{nota.descricao}</span> : null}
                      </div>
                      <span className={`fat-api__badge ${nota.situacao === 'cancelada' ? 'fat-api__badge--cancelada' : 'fat-api__badge--ativa'}`}>
                        {nota.situacao === 'cancelada' ? 'Cancelada' : 'Tomada'}
                      </span>
                      <strong className="fat-api__note-value">{moeda(nota.valor)}</strong>
                    </article>
                  ))}
                </div>
              )}
              {apiPreview.tomadasFora ? (
                <p className="fat-embed__hint fat-embed__hint--muted">
                  Há {apiPreview.tomadasFora} nota(s) tomada(s) em outros meses. Troque o período para vê-las.
                </p>
              ) : null}
            </section>

            {apiErro && <p className="fat-embed__erro">{apiErro}</p>}
          </div>
        )}
      </div>

      <div className="fat-embed__footer">
        <button
          type="button"
          className="fis-btn fis-btn--ghost"
          onClick={onVoltar}
          disabled={importandoApi || apiCarregando}
        >
          {apiResultado ? 'Fechar' : 'Cancelar'}
        </button>
        {!apiResultado && !apiPreview && !apiCarregando && (
          <button type="button" className="fis-btn fis-btn--primary" onClick={onBuscar}>
            Buscar no Portal Nacional
          </button>
        )}
        {!apiResultado && apiPreview && (
          <button
            type="button"
            className="fis-btn fis-btn--primary"
            onClick={onConfirmar}
            disabled={importandoApi || apiSelecionadas.size === 0}
          >
            {importandoApi ? 'Importando…' : `Importar selecionadas (${apiSelecionadas.size})`}
          </button>
        )}
      </div>
    </div>
  );
}
