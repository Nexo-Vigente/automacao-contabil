'use client';

/** Anexo como unidade de leitura: tabela organizada + transcrição oficial sem cortes. */
export default function TextoAnexo({ anexo, lei, onVoltarArtigo }) {
  if (!anexo) return null;
  const temItens = (anexo.itens || []).length > 0;

  return (
    <article className="llei-texto llei-anexo">
      <header className="llei-texto__head">
        <p className="llei-texto__caminho">Unidade integrante da lei</p>
        <h1 className="llei-texto__titulo">{anexo.rotulo}</h1>
        {anexo.titulo && <p className="llei-anexo__titulo">{anexo.titulo}</p>}
        <div className="llei-texto__meta">
          <span className="llei-texto__lei">{lei?.titulo}</span>
          {onVoltarArtigo && (
            <button type="button" className="ui-btn-ghost" onClick={onVoltarArtigo}>
              ← Voltar ao artigo
            </button>
          )}
        </div>
      </header>

      {temItens && (
        <section className="llei-anexo__itens" aria-label={`Itens do ${anexo.rotulo}`}>
          <div className="llei-anexo__cabecalho">
            <span>Item</span>
            <span>Descrição completa</span>
            {(anexo.colunas || []).some((coluna) => coluna === 'NBS') && <span>NBS</span>}
          </div>
          {anexo.itens.map((item) => (
            <div className="llei-anexo__item" key={item.numero}>
              <strong>{item.numero}</strong>
              <p>{item.descricao}</p>
              {item.classificacao && <code>{item.classificacao}</code>}
            </div>
          ))}
        </section>
      )}

      <details className="llei-anexo__integral" open={!temItens}>
        <summary>Transcrição integral do texto oficial — sem cortes</summary>
        <pre>{anexo.texto}</pre>
      </details>

      {lei?.url && (
        <footer className="llei-texto__fonte">
          Texto oficial · <a href={lei.url} target="_blank" rel="noopener noreferrer">conferir na fonte oficial</a>
        </footer>
      )}
    </article>
  );
}
