'use client';

import ContinuarEstudo from './ContinuarEstudo';

/**
 * Coluna do meio — o texto da lei como ela é, só que legível.
 *
 * Cada inciso, § e alínea numa linha própria, com o marcador em destaque (é isso que
 * tira o "bloco grudado" do texto oficial). Nada é reescrito aqui: o que muda é a
 * quebra e o ritmo da página.
 */

const ROTULO_TIPO = {
  caput: 'Caput',
  paragrafo: 'Parágrafo',
  inciso: 'Inciso',
  alinea: 'Alínea',
  item: 'Item',
};

export default function TextoArtigo({ artigo, lei, lido, conexoes, continuarEstudo, onToggleLido }) {
  if (!artigo) return null;

  const caminho = (artigo.caminho || []).filter((c) => c.rotulo);

  return (
    <article className="llei-texto">
      <header className="llei-texto__head">
        {caminho.length > 0 && (
          <p className="llei-texto__caminho">
            {caminho.map((c, i) => (
              <span key={`${c.rotulo}-${i}`}>
                {i > 0 && <span className="llei-texto__sep"> · </span>}
                <span className="llei-texto__caminho-rotulo">{c.rotulo}</span>
                {c.titulo ? ` ${c.titulo}` : ''}
              </span>
            ))}
          </p>
        )}
        <h1 className="llei-texto__titulo">{artigo.rotulo}</h1>
        <div className="llei-texto__meta">
          <span className="llei-texto__lei">{lei?.titulo}</span>
          <label className="llei-lido">
            <input type="checkbox" checked={!!lido} onChange={onToggleLido} />
            <span>Li e entendi</span>
          </label>
        </div>
      </header>

      <div className="llei-texto__corpo">
        {artigo.blocos.map((bloco, i) => {
          if (bloco.tipo === 'omissao') {
            return <div key={i} className="llei-bloco__omissao" aria-label="trecho omitido no texto oficial" />;
          }
          return (
            <p
              key={i}
              className={`llei-bloco llei-bloco--${bloco.tipo}`}
              title={ROTULO_TIPO[bloco.tipo] || ''}
            >
              {bloco.marcador && <span className="llei-bloco__marcador">{bloco.marcador}</span>}
              <span className="llei-bloco__texto">{bloco.texto}</span>
              {(bloco.notas || []).map((nota, j) => (
                <span key={j} className="llei-bloco__nota">
                  {nota}
                </span>
              ))}
            </p>
          );
        })}
      </div>

      {lei?.url && (
        <footer className="llei-texto__fonte">
          Texto oficial ·{' '}
          <a href={lei.url} target="_blank" rel="noopener noreferrer">
            conferir na fonte oficial
          </a>
        </footer>
      )}

      <ContinuarEstudo conexoes={conexoes} estudo={continuarEstudo} />
    </article>
  );
}
