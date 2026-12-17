'use client';

/**
 * Coluna da direita — o que o artigo quer dizer e como isso aparece no dia a dia.
 *
 * Mesma estrutura do PDF de estudo: resumo → ponto a ponto (item a item) → na prática
 * → exemplo → palavras difíceis → referências. Se o artigo ainda não tem ficha, mostra
 * o convite pra gerar (a geração é o único ponto do módulo que custa dinheiro).
 */

export default function FichaArtigo({
  ficha,
  artigo,
  gerando,
  erro,
  onGerar,
  onRegerar,
}) {
  if (!artigo) return null;

  if (!ficha) {
    return (
      <div className="llei-ficha llei-ficha--vazia">
        <div className="llei-ficha__convite">
          <span className="llei-ficha__convite-icone" aria-hidden="true">
            💡
          </span>
          <h2 className="llei-ficha__convite-titulo">Sem tradução ainda</h2>
          <p className="llei-ficha__convite-texto">
            Gere a leitura do {artigo.rotulo}: o que cada inciso e parágrafo quer dizer,
            um exemplo prático e as palavras difíceis explicadas.
          </p>
          <button type="button" className="ui-btn-primary" onClick={onGerar} disabled={gerando}>
            {gerando ? 'Traduzindo o artigo…' : 'Explicar este artigo'}
          </button>
          <p className="llei-ficha__convite-hint">
            {gerando
              ? 'Lendo o artigo inteiro, item a item — leva até um minuto.'
              : 'Fica salvo — na próxima vez abre na hora.'}
          </p>
          {erro && <p className="llei-ficha__erro">{erro}</p>}
        </div>
      </div>
    );
  }

  return (
    <div className="llei-ficha">
      <header className="llei-ficha__head">
        <span className="llei-ficha__label">Tradução</span>
        {ficha.tema && <h2 className="llei-ficha__tema">{ficha.tema}</h2>}
      </header>

      {ficha.resumo && <p className="llei-ficha__resumo">{ficha.resumo}</p>}

      {ficha.pontos?.length > 0 && (
        <section className="llei-ficha__secao">
          <h3 className="llei-ficha__secao-titulo">Ponto a ponto</h3>
          <ul className="llei-pontos">
            {ficha.pontos.map((p, i) => (
              <li key={i} className="llei-pontos__item">
                {p.marcador && <strong className="llei-pontos__marcador">{p.marcador}:</strong>}{' '}
                <span>{p.texto}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {ficha.naPratica && (
        <section className="llei-caixa llei-caixa--pratica">
          <h3 className="llei-caixa__titulo">Na prática</h3>
          <p>{ficha.naPratica}</p>
        </section>
      )}

      {ficha.exemplo && (
        <section className="llei-caixa llei-caixa--exemplo">
          <h3 className="llei-caixa__titulo">🔎 Exemplo</h3>
          <p>{ficha.exemplo}</p>
        </section>
      )}

      {ficha.palavras?.length > 0 && (
        <section className="llei-caixa llei-caixa--palavras">
          <h3 className="llei-caixa__titulo">📘 Palavras difíceis</h3>
          <dl className="llei-palavras">
            {ficha.palavras.map((p, i) => (
              <div key={i} className="llei-palavras__par">
                <dt>{p.termo}</dt>
                <dd>{p.definicao}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {ficha.referencias?.length > 0 && (
        <section className="llei-caixa llei-caixa--refs">
          <h3 className="llei-caixa__titulo">🔗 Referências</h3>
          <ul className="llei-refs">
            {ficha.referencias.map((r, i) => (
              <li key={i}>
                <strong>{r.norma}</strong>
                {r.explicacao ? ` — ${r.explicacao}` : ''}
              </li>
            ))}
          </ul>
        </section>
      )}

      <footer className="llei-ficha__pe">
        {ficha.gerado?.modelo && (
          <span className="llei-ficha__assinatura">
            Tradução gerada por {ficha.gerado.modelo}
            {ficha.gerado.em ? ` · ${new Date(ficha.gerado.em).toLocaleDateString('pt-BR')}` : ''} ·
            confira sempre o texto oficial ao lado
            {ficha.gerado.reserva && (
              <> · o modelo {ficha.gerado.reserva.modelo} não respondeu ({ficha.gerado.reserva.motivo})</>
            )}
          </span>
        )}
        <button type="button" className="ui-btn-ghost" onClick={onRegerar} disabled={gerando}>
          {gerando ? 'Refazendo…' : 'Refazer tradução'}
        </button>
        {erro && <p className="llei-ficha__erro">{erro}</p>}
      </footer>
    </div>
  );
}
