'use client';

/**
 * ConsumoHeader - barra de contexto no composer + popover estilo Claude Code.
 * Credito IA: barra de % (sem valores em US$ para o usuario). Debug dev mostra valores.
 */

import { useState } from 'react';
import { IconeSeta } from './icones';

const DBG = process.env.NODE_ENV === 'development';

function MetricaBarra({ rotulo, detalhe, pct, alerta, esgotado }) {
  const p = Math.min(100, Math.max(0, pct || 0));
  const fillClass = esgotado
    ? ' cons-ctx-hdr__fill--limite'
    : alerta
      ? ' cons-ctx-hdr__fill--alerta'
      : '';

  return (
    <div className="cons-ctx-hdr__metrica">
      <div className="cons-ctx-hdr__metrica-linha">
        <span className="cons-ctx-hdr__metrica-dt">{rotulo}</span>
        <span className={`cons-ctx-hdr__metrica-dd${alerta || esgotado ? ' cons-ctx-hdr__metrica-dd--alerta' : ''}`}>
          {detalhe}
        </span>
      </div>
      <div className="cons-ctx-hdr__trilho cons-ctx-hdr__trilho--pop" aria-hidden>
        <div className={`cons-ctx-hdr__fill${fillClass}`} style={{ width: `${p}%` }} />
      </div>
    </div>
  );
}

export default function ConsumoHeader({
  contextoAtual,
  tokensAcumulados,
  pctContexto,
  contextoMax,
  modeloNome,
  modeloId,
  uso,
  resumosConversa,
  resumosUsuario,
  fmtTokens,
  fmtUsd,
}) {
  const [aberto, setAberto] = useState(false);
  const alertaCtx = pctContexto >= 80;

  const pctCredito = uso?.limiteUsd > 0
    ? Math.min(100, ((uso.mes?.custoUsd || 0) / uso.limiteUsd) * 100)
    : 0;
  const esgotadoCredito = pctCredito >= 100;
  const alertaCredito = pctCredito >= 80;

  const tituloCtx = contextoAtual
    ? `${contextoAtual.toLocaleString('pt-BR')} de ${contextoMax.toLocaleString('pt-BR')} tokens na ultima resposta`
    : 'Envie uma mensagem para medir o contexto';

  const detalheCtx = contextoAtual
    ? `${fmtTokens(contextoAtual)} / ${fmtTokens(contextoMax)} (${Math.round(pctContexto)}%)`
    : `- / ${fmtTokens(contextoMax)}`;

  return (
    <div className="cons-ctx-hdr">
      <div
        className={`cons-ctx-hdr__linha${alertaCtx ? ' cons-ctx-hdr__linha--alerta' : ''}`}
        title={tituloCtx}
      >
        <div className="cons-ctx-hdr__trilho" aria-hidden>
          <div
            className={`cons-ctx-hdr__fill${alertaCtx ? ' cons-ctx-hdr__fill--alerta' : ''}`}
            style={{ width: `${pctContexto}%` }}
          />
        </div>
        <span className="cons-ctx-hdr__valores">
          {contextoAtual ? (
            <>
              {fmtTokens(contextoAtual)} / {fmtTokens(contextoMax)}
            </>
          ) : (
            <>- / {fmtTokens(contextoMax)}</>
          )}
        </span>
        <button
          type="button"
          className={`cons-ctx-hdr__toggle ${aberto ? 'cons-ctx-hdr__toggle--on' : ''}`}
          onClick={() => setAberto((v) => !v)}
          aria-expanded={aberto}
          aria-label="Detalhes de consumo"
          title="Detalhes de consumo"
        >
          <IconeSeta size={12} />
        </button>
      </div>

      {aberto && (
        <>
          <div className="cons-ctx-hdr__backdrop" onClick={() => setAberto(false)} />
          <div className="cons-ctx-hdr__pop" role="dialog" aria-label="Consumo da IA">
            <p className="cons-ctx-hdr__pop-titulo">Consumo da IA</p>

            <MetricaBarra
              rotulo="Janela de contexto"
              detalhe={detalheCtx}
              pct={pctContexto}
              alerta={alertaCtx}
              esgotado={pctContexto >= 100}
            />

            {uso ? (
              <MetricaBarra
                rotulo="Credito IA (mes)"
                detalhe={`${Math.round(pctCredito)}%`}
                pct={pctCredito}
                alerta={alertaCredito}
                esgotado={esgotadoCredito}
              />
            ) : (
              <MetricaBarra rotulo="Credito IA (mes)" detalhe="..." pct={0} alerta={false} esgotado={false} />
            )}

            <dl className="cons-ctx-hdr__dl">
              <div>
                <dt>Modelo</dt>
                <dd>
                  {modeloNome}
                  {DBG && modeloId && (
                    <>
                      <br />
                      <code className="cons-ctx-hdr__modelo-id">{modeloId}</code>
                    </>
                  )}
                </dd>
              </div>
              {tokensAcumulados > 0 && (
                <div>
                  <dt>Total na conversa</dt>
                  <dd>{fmtTokens(tokensAcumulados)} tokens</dd>
                </div>
              )}
              {(resumosConversa > 0 || resumosUsuario > 0) && (
                <div>
                  <dt>Compactacoes</dt>
                  <dd>
                    {resumosConversa > 0 ? `${resumosConversa} nesta conversa` : 'Nenhuma'}
                    {resumosUsuario > 0 ? ` | ${resumosUsuario} no total` : ''}
                  </dd>
                </div>
              )}
              {alertaCtx && (
                <div>
                  <dt>Aviso</dt>
                  <dd className="cons-ctx-hdr__aviso">
                    Contexto alto - o motor pode resumir automaticamente na proxima pergunta.
                  </dd>
                </div>
              )}
              {uso && esgotadoCredito && (
                <div>
                  <dt>Aviso</dt>
                  <dd className="cons-ctx-hdr__aviso">
                    Credito do mes esgotado - entre em contato para liberar mais.
                  </dd>
                </div>
              )}
              {uso && (
                <div>
                  <dt>Buscas web (mes)</dt>
                  <dd>{uso.mes.buscas_web} busca(s)</dd>
                </div>
              )}
              {DBG && uso && (
                <div className="cons-ctx-hdr__debug">
                  <dt>Debug</dt>
                  <dd>
                    ~US$ {fmtUsd(uso.mes.custoUsd)} / {fmtUsd(uso.limiteUsd)}
                    {uso.chavePropria ? ' (chave propria)' : ''}
                    {uso.porModelo?.length ? (
                      <>
                        <br />
                        {uso.porModelo.map((pm) => (
                          <span key={pm.modelo}>
                            {pm.modelo}: {Math.round(pm.custoUsd * 100) / 100} US$
                            <br />
                          </span>
                        ))}
                      </>
                    ) : null}
                  </dd>
                </div>
              )}
            </dl>
          </div>
        </>
      )}
    </div>
  );
}
