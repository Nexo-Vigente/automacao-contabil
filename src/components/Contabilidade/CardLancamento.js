/**
 * O cartão de lançamento — a unidade visual única de toda a Contabilidade.
 *
 * **Por que existe.** Antes cada tela desenhava o mesmo fato de um jeito: a
 * linha do razão numa `<tr>`, a procedência numa `<tr>` solta abaixo e o
 * detalhe numa terceira `<tr>` com `colSpan`. Três irmãs no DOM, nenhuma borda
 * dizendo onde um lançamento termina e o próximo começa — e cada tela com um
 * arranjo diferente. Custava atenção só para saber o que pertence a quê.
 *
 * Aqui o lançamento é **um elemento só**, com borda arredondada fechada. A
 * procedência é subtítulo da descrição, não faixa; o detalhe cresce **dentro
 * da mesma borda**, sem caixa nova por cima. Fechado ou aberto, o contorno é
 * o mesmo — é isso que responde «onde começa e onde termina».
 *
 * **Por que não é mais tabela.** `<tr>`/`<td>` não fecham borda em volta de um
 * grupo de linhas, e a célula com `colSpan` casava com
 * `.ctb-lanc-table td:last-child`, herdando `text-align: right` e `nowrap` —
 * armadilha que já custou três correções. Grid CSS resolve as duas coisas: o
 * cartão é um bloco e as colunas continuam alinhadas entre cartões porque a
 * medida vive num único `grid-template-columns`.
 *
 * @module components/Contabilidade/CardLancamento
 */
'use client';

/** Colunas do cartão. Uma medida só, para todos os cartões alinharem. */
export const COLUNAS_CARD = {
  padrao: '62px minmax(0,1fr) 150px 96px 24px',
  // O Razão já mostra a conta no título do bloco: no lugar dela vai a
  // competência e o saldo corrente, que é o que se confere ali.
  razao: '62px 64px minmax(0,1fr) 96px 96px 24px',
};

function Caret({ aberto }) {
  return (
    <span className="ctb-card__caret" aria-hidden="true">
      {aberto ? '▾' : '▸'}
    </span>
  );
}

/**
 * @param {object} p
 * @param {string} p.data Etiqueta curta da data (`31/07`)
 * @param {string} [p.dataTitulo] Data completa, no `title`
 * @param {React.ReactNode} p.titulo Descrição principal
 * @param {React.ReactNode} [p.subtitulo] Procedência — emitente, documento, canal
 * @param {React.ReactNode} [p.selo] Pill à direita do subtítulo (ex.: ESTIMATIVA)
 * @param {Array<React.ReactNode>} [p.colunas] Células do meio, na ordem
 * @param {React.ReactNode} p.valor
 * @param {'entrada'|'saida'|'neutro'} [p.natureza] Cor do valor
 * @param {boolean} [p.clicavel] Sem lançamento por trás, não abre
 * @param {boolean} p.aberto
 * @param {() => void} p.onToggle
 * @param {React.ReactNode} [p.acao] Botão que não deve disparar o toggle
 * @param {React.ReactNode} [p.children] Conteúdo do detalhe, dentro da borda
 */
export default function CardLancamento({
  data, dataTitulo, titulo, subtitulo, selo, colunas = [], valor,
  natureza = 'neutro', clicavel = true, aberto = false, onToggle,
  acao, gridColunas = COLUNAS_CARD.padrao, children,
}) {
  const abrir = () => { if (clicavel && onToggle) onToggle(); };
  return (
    <article
      className={`ctb-card ctb-card--${natureza}${aberto ? ' ctb-card--aberto' : ''}${clicavel ? ' ctb-card--clicavel' : ''}`}
    >
      <div
        className="ctb-card__linha"
        style={{ gridTemplateColumns: gridColunas }}
        onClick={abrir}
        role={clicavel ? 'button' : undefined}
        tabIndex={clicavel ? 0 : undefined}
        aria-expanded={clicavel ? aberto : undefined}
        onKeyDown={(e) => {
          if (!clicavel) return;
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrir(); }
        }}
      >
        <span className="ctb-card__data" title={dataTitulo || undefined}>{data}</span>

        <span className="ctb-card__desc">
          <span className="ctb-card__titulo">{titulo}</span>
          {(subtitulo || selo) && (
            <span className="ctb-card__sub">
              {subtitulo}
              {selo}
            </span>
          )}
        </span>

        {colunas.map((c, i) => (
          <span key={`col-${i}`} className="ctb-card__col">{c}</span>
        ))}

        <span className={`ctb-card__valor ctb-card__valor--${natureza}`}>{valor}</span>

        {acao ? (
          <span className="ctb-card__acao" onClick={(e) => e.stopPropagation()}>{acao}</span>
        ) : (
          <span className="ctb-card__toggle">{clicavel ? <Caret aberto={aberto} /> : null}</span>
        )}
      </div>

      {aberto && children && (
        <div className="ctb-card__detalhe">{children}</div>
      )}
    </article>
  );
}

/** Procedência como subtítulo — mesma gramática em todas as telas. */
export function SubProcedencia({ procedencia, formatDoc }) {
  if (!procedencia?.nome) return null;
  const classe = procedencia.nomeGenerico
    ? ' ctb-card__sub-nome--rotulo'
    : procedencia.nomeInferido ? ' ctb-card__sub-nome--inferido' : '';
  const titulo = procedencia.nomeGenerico
    ? 'Documento sem nome no XML — nota de consumidor final.'
    : procedencia.nomeInferido
      ? 'Nome recuperado de outra nota da mesma empresa com este mesmo documento.'
      : undefined;
  return (
    <>
      {procedencia.papel && <span className="ctb-card__sub-papel">{procedencia.papel}</span>}
      <span className={`ctb-card__sub-nome${classe}`} title={titulo}>{procedencia.nome}</span>
      {procedencia.documento && (
        <span className="ctb-card__sub-doc">{formatDoc(procedencia.documento)}</span>
      )}
      {procedencia.canal && <span className="ctb-card__sub-canal">{procedencia.canal}</span>}
    </>
  );
}

/** Conta em duas linhas: nome legível em cima, código do plano abaixo. */
export function ContaCard({ nome, codigo }) {
  if (!nome && !codigo) return <span className="ctb-card__vazio">—</span>;
  return (
    <span className="ctb-card__conta">
      <span className="ctb-card__conta-nome">{nome || codigo}</span>
      {codigo && nome !== codigo && <span className="ctb-card__conta-cod">{codigo}</span>}
    </span>
  );
}

/** Cabeçalho de colunas da lista — alinha com `gridColunas` dos cartões. */
export function CabecalhoCards({ colunas, gridColunas = COLUNAS_CARD.padrao }) {
  return (
    <div className="ctb-cards__cabecalho" style={{ gridTemplateColumns: gridColunas }}>
      {colunas.map((c, i) => <span key={`h-${i}`}>{c}</span>)}
    </div>
  );
}
