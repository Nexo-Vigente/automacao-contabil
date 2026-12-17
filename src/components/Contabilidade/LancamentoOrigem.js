/**
 * Painel de auditoria de um lançamento — de onde a linha do razão veio.
 *
 * Vive em módulo próprio porque duas telas mostram o mesmo lançamento e
 * precisam mostrá-lo igual: a lista de Lançamentos e o Razão dos Relatórios.
 * Enquanto era função privada do `ContabilidadePanel`, o Razão não tinha como
 * abrir o detalhe — e a mesma linha contábil aparecia de dois jeitos
 * diferentes conforme a aba, que é o oposto de auditável.
 *
 * Só leitura: nada aqui altera lançamento.
 *
 * @module components/Contabilidade/LancamentoOrigem
 */
'use client';

import { useState, useCallback } from 'react';
import contabilService from '@/services/contabilService';

export function formatMoeda(v) {
  const n = Number(v);
  if (Number.isNaN(n)) return '—';
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export function formatDataHora(valor) {
  if (!valor) return '—';
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return String(valor).slice(0, 16);
  return d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

export function formatDataBr(iso) {
  const s = String(iso || '').slice(0, 10);
  const p = s.split('-');
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : (s || '—');
}

export function formatDoc(valor) {
  const d = String(valor || '').replace(/\D/g, '');
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  return valor || '—';
}

export function formatQtd(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('pt-BR', { maximumFractionDigits: 4 });
}

const ORIGEM_EVENTO_LABEL = {
  criacao: 'Criação',
  alteracao: 'Alteração',
  postagem: 'Postagem',
  estorno: 'Estorno',
  reversao: 'Reversão',
  vinculo: 'Vínculo',
};

function OrigemLinha({ rotulo, children }) {
  if (children == null || children === '' || children === '—') return null;
  return (
    <div className="ctb-origem-linha">
      <span className="ctb-origem-linha__rotulo">{rotulo}</span>
      <span className="ctb-origem-linha__valor">{children}</span>
    </div>
  );
}

function OrigemBloco({ titulo, selo, children }) {
  return (
    <section className="ctb-origem-bloco">
      <header className="ctb-origem-bloco__head">
        <h4 className="ctb-origem-bloco__titulo">{titulo}</h4>
        {selo}
      </header>
      {children}
    </section>
  );
}

/** Subtítulo dentro de uma aba — separa dados de tabela sem virar outro card. */
function OrigemSecao({ titulo, selo, children }) {
  return (
    <div className="ctb-origem-secao">
      <div className="ctb-origem-secao__head">
        <h5 className="ctb-origem-secao__titulo">{titulo}</h5>
        {selo}
      </div>
      {children}
    </div>
  );
}

/**
 * Painel de auditoria que abre abaixo do lançamento: mostra de onde a linha do
 * razão veio (documento fiscal ou extrato), como foi postada e o que ficou
 * vinculado. Só leitura — nada aqui altera lançamento.
 */
/** `202607` → `07/2026`. Código de banco não é data. */
export function competenciaBr(valor) {
  const d = String(valor || '').replace(/\D/g, '');
  return d.length === 6 ? `${d.slice(4, 6)}/${d.slice(0, 4)}` : (valor || '—');
}

/** Selo. Cinco dados que ocupavam cinco linhas de rótulo cabem numa fileira. */
function Selo({ tom = 'neutro', children }) {
  if (children == null || children === '') return null;
  return <span className={`ctb-selo ctb-selo--${tom}`}>{children}</span>;
}

/** Data em caixa própria — sempre na mesma ordem e no mesmo formato. */
function CaixaData({ rotulo, children }) {
  if (!children) return null;
  return (
    <div className="ctb-datacx">
      <span className="ctb-datacx__rotulo">{rotulo}</span>
      <span className="ctb-datacx__valor">{children}</span>
    </div>
  );
}

/**
 * Estado de "qual linha está aberta" + cache do que já foi buscado.
 *
 * O detalhe é caro (documento, itens, títulos, trilha) e não muda enquanto a
 * tela está aberta: buscar uma vez por lançamento e reaproveitar evita uma
 * ida ao servidor a cada vez que o contador fecha e reabre a mesma linha
 * conferindo.
 */
export function useLancamentoOrigem(empresaId) {
  const [abertaId, setAbertaId] = useState(null);
  const [porLancamento, setPorLancamento] = useState({});
  const [carregandoId, setCarregandoId] = useState(null);
  const [erro, setErro] = useState('');

  const alternar = useCallback(async (lancamentoId) => {
    if (!lancamentoId) return;
    if (abertaId === lancamentoId) {
      setAbertaId(null);
      return;
    }
    setAbertaId(lancamentoId);
    setErro('');
    if (porLancamento[lancamentoId]) return;
    setCarregandoId(lancamentoId);
    try {
      const data = await contabilService.getContabilidadeLancamentoOrigem(Number(empresaId), lancamentoId);
      setPorLancamento((prev) => ({ ...prev, [lancamentoId]: data }));
    } catch (err) {
      setErro(err?.message || 'Não foi possível carregar a origem deste lançamento.');
    } finally {
      setCarregandoId(null);
    }
  }, [empresaId, abertaId, porLancamento]);

  return { abertaId, porLancamento, carregandoId, erro, alternar };
}

export default function LancamentoOrigemPanel({ dados, carregando, erro }) {
  // Aba ativa. O painel só existe enquanto a linha está aberta, então trocar
  // de lançamento remonta o componente e volta sozinho para «Lançamento».
  const [aba, setAba] = useState('lancamento');

  if (carregando) {
    return <div className="ctb-origem"><p className="ctb-origem__estado">Carregando origem…</p></div>;
  }
  if (erro) {
    return <div className="ctb-origem"><p className="ctb-origem__estado ctb-origem__estado--erro">{erro}</p></div>;
  }
  if (!dados) return null;

  const { lancamento, partidas, nota, extrato, lote, eventos, titulos, baixa, avisos } = dados;

  // As abas nascem do que o lançamento realmente tem: nota fiscal e extrato
  // são excludentes, e título só aparece quando existe. Aba vazia é ruído —
  // quem audita precisa ver de cara se há documento por trás da linha.
  const abas = [
    { id: 'lancamento', rotulo: 'Lançamento', contagem: partidas.length },
    nota && { id: 'documento', rotulo: 'Documento', contagem: nota.totalItens || null },
    extrato && { id: 'extrato', rotulo: 'Extrato', contagem: null },
    titulos.length > 0 && { id: 'titulos', rotulo: 'Títulos', contagem: titulos.length },
    { id: 'auditoria', rotulo: 'Auditoria', contagem: eventos.length || null },
  ].filter(Boolean);

  const ativa = abas.some((a) => a.id === aba) ? aba : 'lancamento';

  // A conferência aparece no cabeçalho das partidas: se um dia não fechar,
  // quem audita vê na hora, sem somar de cabeça.
  const somaDebito = partidas.reduce((a, p) => a + (Number(p.debito) || 0), 0);
  const somaCredito = partidas.reduce((a, p) => a + (Number(p.credito) || 0), 0);
  const fechaPartidas = Math.abs(somaDebito - somaCredito) < 0.005;
  const baixaDebito = baixa?.partidas?.reduce((a, p) => a + (Number(p.debito) || 0), 0) || 0;
  const baixaCredito = baixa?.partidas?.reduce((a, p) => a + (Number(p.credito) || 0), 0) || 0;
  // O canal (SIEG/OFX) já aparece na procedência do cartão; aqui o selo útil
  // é o tipo do documento por trás do lançamento.
  const tipoDoc = nota ? (nota.layout || nota.origemArquivo || null) : (extrato ? 'extrato' : null);

  return (
    <div className="ctb-origem">
      {/* Aviso fica fora das abas: esconder inconsistência atrás de um clique
          é o oposto do que este painel serve para fazer. */}
      {avisos.length > 0 && (
        <div className="ctb-origem-avisos">
          {avisos.map((a, i) => (
            <p key={`av-${i}`} className={`ctb-origem-aviso ctb-origem-aviso--${a.nivel}`}>
              {a.texto}
            </p>
          ))}
        </div>
      )}

      <div className="ctb-origem-abas" role="tablist" aria-label="Detalhe do lançamento">
        {abas.map((a) => (
          <button
            key={a.id}
            type="button"
            role="tab"
            aria-selected={ativa === a.id}
            className={`ctb-origem-aba${ativa === a.id ? ' ctb-origem-aba--ativa' : ''}`}
            onClick={(e) => { e.stopPropagation(); setAba(a.id); }}
          >
            {a.rotulo}
            {a.contagem ? <span className="ctb-origem-aba__n">{a.contagem}</span> : null}
          </button>
        ))}
        <span className="ctb-origem-abas__selo">
          <span className={`ctb-origem-badge ctb-origem-badge--${lancamento.status}`}>{lancamento.status}</span>
        </span>
      </div>

      <div className="ctb-origem-painel" role="tabpanel">
        {ativa === 'lancamento' && (
          <>
            <div className="ctb-selos">
              <Selo tom={lancamento.status === 'postado' ? 'ok' : 'neutro'}>
                {String(lancamento.status || '').toUpperCase()}
              </Selo>
              <Selo>COMP. {competenciaBr(lancamento.competencia)}</Selo>
              {lancamento.documento && <Selo>DOC. {lancamento.documento}</Selo>}
              {lancamento.versao && <Selo>V{lancamento.versao}</Selo>}
              {tipoDoc && <Selo tom="acento">{String(tipoDoc).toUpperCase()}</Selo>}
            </div>

            <OrigemSecao titulo="Datas">
              <div className="ctb-datas">
                <CaixaData rotulo="Emissão">{nota ? formatDataBr(nota.dataEmissao) : null}</CaixaData>
                <CaixaData rotulo="Lançamento">{formatDataBr(lancamento.data)}</CaixaData>
                <CaixaData rotulo="Criado em">{formatDataHora(lancamento.criadoEm)}</CaixaData>
                <CaixaData rotulo="Postado em">{lote ? formatDataHora(lote.postadoEm) : null}</CaixaData>
              </div>
            </OrigemSecao>

            <OrigemSecao titulo="Histórico">
              <p className="ctb-origem-historico">{lancamento.historico}</p>
              <div className="ctb-origem-dados">
                <OrigemLinha rotulo="Valor">{formatMoeda(lancamento.valor)}</OrigemLinha>
                <OrigemLinha rotulo="Origem">
                  {lancamento.origemRotulo}
                  {lancamento.origemId ? ` · id ${lancamento.origemId}` : ''}
                </OrigemLinha>
              </div>
            </OrigemSecao>

            {baixa && (
              <OrigemSecao
                titulo="Pagamento"
                selo={<Selo tom="ok">PAGO EM {formatDataBr(baixa.data)}</Selo>}
              >
                <div className="ctb-origem-baixa-resumo">
                  <div>
                    <span className="ctb-origem-baixa-resumo__rotulo">Data do pagamento</span>
                    <strong>{formatDataBr(baixa.data)}</strong>
                  </div>
                  <div>
                    <span className="ctb-origem-baixa-resumo__rotulo">Origem financeira</span>
                    <strong>{baixa.contaFinanceira?.descricao || 'Conta financeira não identificada'}</strong>
                  </div>
                  <div>
                    <span className="ctb-origem-baixa-resumo__rotulo">Conciliação</span>
                    <strong>
                      {baixa.conciliacao === 'pendente'
                        ? 'Pendente — banco não informado'
                        : baixa.conciliacao === 'conciliado'
                          ? 'Conciliado pelo extrato'
                          : 'Banco informado'}
                    </strong>
                  </div>
                </div>
                <div className="ctb-origem-partidas-scroll">
                  <table className="ctb-origem-tabela ctb-origem-tabela--partidas">
                    <colgroup><col /><col className="ctb-origem-col-valor" /><col className="ctb-origem-col-valor" /></colgroup>
                    <thead>
                      <tr><th>Conta</th><th className="ctb-origem-num">Débito</th><th className="ctb-origem-num">Crédito</th></tr>
                    </thead>
                    <tbody>
                      {baixa.partidas.map((p, i) => (
                        <tr key={`bx-pt-${i}`}>
                          <td>
                            <span className="ctb-origem-conta__nome">{p.contaDescricao}</span>
                            <span className="ctb-origem-conta__cod">{p.contaCodigo}</span>
                          </td>
                          <td className="ctb-origem-num">{p.debito ? formatMoeda(p.debito) : '—'}</td>
                          <td className="ctb-origem-num">{p.credito ? formatMoeda(p.credito) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td>Total da baixa</td>
                        <td className="ctb-origem-num">{formatMoeda(baixaDebito)}</td>
                        <td className="ctb-origem-num">{formatMoeda(baixaCredito)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </OrigemSecao>
            )}

            <OrigemSecao
              titulo={`Contabilização original · ${partidas.length} partidas`}
              selo={(
                <span className={`ctb-partidas-check ctb-partidas-check--${fechaPartidas ? 'ok' : 'erro'}`}>
                  {fechaPartidas
                    ? 'confere · D = C'
                    : `não fecha · diferença ${formatMoeda(Math.abs(somaDebito - somaCredito))}`}
                </span>
              )}
            >
              <div className="ctb-origem-partidas-scroll">
                <table className="ctb-origem-tabela ctb-origem-tabela--partidas">
                  <colgroup><col /><col className="ctb-origem-col-valor" /><col className="ctb-origem-col-valor" /></colgroup>
                  <thead>
                    <tr><th>Conta</th><th className="ctb-origem-num">Débito</th><th className="ctb-origem-num">Crédito</th></tr>
                  </thead>
                  <tbody>
                    {partidas.map((p, i) => (
                      <tr key={`pt-${i}`}>
                        <td>
                          <span className="ctb-origem-conta__nome">{p.contaDescricao}</span>
                          <span className="ctb-origem-conta__cod">{p.contaCodigo}</span>
                        </td>
                        <td className="ctb-origem-num">{p.debito ? formatMoeda(p.debito) : '—'}</td>
                        <td className="ctb-origem-num">{p.credito ? formatMoeda(p.credito) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td>Total</td>
                      <td className="ctb-origem-num">{formatMoeda(somaDebito)}</td>
                      <td className="ctb-origem-num">{formatMoeda(somaCredito)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </OrigemSecao>
          </>
        )}

        {ativa === 'documento' && nota && (
          <>
            <div className="ctb-origem-dados">
              <OrigemLinha rotulo="Tipo">
                {`${(nota.layout || nota.origemArquivo || 'doc').toUpperCase()} · ${nota.sentido}`}
              </OrigemLinha>
              <OrigemLinha rotulo="Número">{nota.numero}</OrigemLinha>
              <OrigemLinha rotulo="Emissão">{formatDataBr(nota.dataEmissao)}</OrigemLinha>
              <OrigemLinha rotulo="Natureza">{nota.naturezaOperacao}</OrigemLinha>
              <OrigemLinha rotulo="Emitente">
                {nota.prestador.nome ? `${nota.prestador.nome} · ${formatDoc(nota.prestador.documento)}` : null}
              </OrigemLinha>
              <OrigemLinha rotulo="Destinatário">
                {nota.tomador.nome ? `${nota.tomador.nome} · ${formatDoc(nota.tomador.documento)}` : null}
              </OrigemLinha>
              <OrigemLinha rotulo="Total do doc.">{nota.valores.total != null ? formatMoeda(nota.valores.total) : null}</OrigemLinha>
              {/* "Receita" só faz sentido em nota emitida. Em nota tomada o campo
                  vem preenchido pelo parser fiscal, mas o fato é compra. */}
              <OrigemLinha rotulo={nota.sentido === 'tomada' ? 'Valor da compra' : 'Valor receita'}>
                {nota.valores.receita != null ? formatMoeda(nota.valores.receita) : null}
              </OrigemLinha>
              <OrigemLinha rotulo="CFOP">{nota.cfops.length ? nota.cfops.join(' · ') : null}</OrigemLinha>
              <OrigemLinha rotulo="Situação">{nota.situacao !== 'ativa' ? nota.situacao : null}</OrigemLinha>
              <OrigemLinha rotulo="Chave">
                {nota.chaveAcesso ? <code className="ctb-origem-chave">{nota.chaveAcesso}</code> : null}
              </OrigemLinha>
            </div>

            {nota.itens.length > 0 ? (
              <OrigemSecao titulo={`Itens do documento (${nota.totalItens})`}>
                <div className="ctb-origem-itens-scroll">
                  <table className="ctb-origem-tabela ctb-origem-tabela--itens">
                    <thead>
                      <tr>
                        <th>#</th><th>Descrição</th><th>NCM</th><th>CFOP</th><th>Un.</th>
                        <th className="ctb-origem-num">Qtd</th>
                        <th className="ctb-origem-num">Unitário</th>
                        <th className="ctb-origem-num">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {nota.itens.map((it, i) => (
                        <tr key={`it-${i}`}>
                          <td>{it.sequencia}</td>
                          <td className="ctb-origem-item__desc" title={it.descricao || ''}>{it.descricao || '—'}</td>
                          <td>{it.ncm || '—'}</td>
                          <td>{it.cfop || '—'}</td>
                          <td>{it.unidade || '—'}</td>
                          <td className="ctb-origem-num">{formatQtd(it.quantidade)}</td>
                          <td className="ctb-origem-num">{it.valorUnitario != null ? formatMoeda(it.valorUnitario) : '—'}</td>
                          <td className="ctb-origem-num">{it.valorTotal != null ? formatMoeda(it.valorTotal) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </OrigemSecao>
            ) : (
              <p className="ctb-origem__estado">Este documento não trouxe itens no XML.</p>
            )}
          </>
        )}

        {ativa === 'extrato' && extrato && (
          <div className="ctb-origem-dados">
            <OrigemLinha rotulo="Tipo">{extrato.tipo}</OrigemLinha>
            <OrigemLinha rotulo="Data">{formatDataBr(extrato.data)}</OrigemLinha>
            <OrigemLinha rotulo="Descrição">{extrato.descricao}</OrigemLinha>
            <OrigemLinha rotulo="Simplificada">{extrato.descricaoSimples}</OrigemLinha>
            <OrigemLinha rotulo="Valor">{formatMoeda(extrato.valor)}</OrigemLinha>
            <OrigemLinha rotulo="Status">{extrato.status}</OrigemLinha>
            <OrigemLinha rotulo="Arquivo">{extrato.arquivoOrigem}</OrigemLinha>
            <OrigemLinha rotulo="Motivo">{extrato.motivo}</OrigemLinha>
          </div>
        )}

        {ativa === 'titulos' && (
          <div className="ctb-origem-titulos">
            {titulos.map((t) => (
              <div key={`tt-${t.id}`} className="ctb-origem-titulo">
                <div className="ctb-origem-titulo__topo">
                  <span className="ctb-origem-badge ctb-origem-badge--neutro">{t.tipo}</span>
                  <strong>{t.numero}{t.parcela && t.parcela !== '1' ? `/${t.parcela}` : ''}</strong>
                  <span className={`ctb-origem-badge ctb-origem-badge--${t.status}`}>{t.status}</span>
                </div>
                <div className="ctb-origem-titulo__detalhe">
                  <span>Venc. {formatDataBr(t.vencimento)}</span>
                  <span>Original {formatMoeda(t.valorOriginal)}</span>
                  <span>Aberto {formatMoeda(t.valorAberto)}</span>
                </div>
                {t.baixas.length > 0 && (
                  <div className="ctb-origem-titulo__baixas">
                    {t.baixas.map((b, i) => (
                      <span key={`bx-${i}`}>Baixa {formatDataBr(b.data)} · {formatMoeda(b.valor)}</span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {ativa === 'auditoria' && (
          <>
            {lote ? (
              <div className="ctb-origem-dados">
                <OrigemLinha rotulo="Lote">{lote.codigo}</OrigemLinha>
                <OrigemLinha rotulo="Tipo">{lote.tipo}</OrigemLinha>
                <OrigemLinha rotulo="Status">{lote.status}</OrigemLinha>
                <OrigemLinha rotulo="Postado em">{formatDataHora(lote.postadoEm)}</OrigemLinha>
              </div>
            ) : (
              <p className="ctb-origem__estado">Lançamento sem lote de integração — foi criado à mão.</p>
            )}
            {eventos.length > 0 && (
              <OrigemSecao titulo={`Trilha (${eventos.length})`}>
                <ol className="ctb-origem-eventos">
                  {eventos.map((e, i) => (
                    <li key={`ev-${i}`} className={`ctb-origem-evento ctb-origem-evento--${e.tipo}`}>
                      <span className="ctb-origem-evento__tipo">{ORIGEM_EVENTO_LABEL[e.tipo] || e.tipo}</span>
                      <span className="ctb-origem-evento__quando">{formatDataHora(e.ocorridoEm)}</span>
                      {e.descricao && <span className="ctb-origem-evento__desc">{e.descricao}</span>}
                    </li>
                  ))}
                </ol>
              </OrigemSecao>
            )}
          </>
        )}
      </div>
    </div>
  );
}

