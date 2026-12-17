/**
 * Sub-header da Contabilidade — faixa de sub-modo, uma por view.
 *
 * **Modelo: a Reforma Tributária.** Não há nada inventado aqui. A estrutura
 * espelha `ReformaPanel` / `.rt-toolbar` item a item:
 *
 * | Reforma | Aqui |
 * |---|---|
 * | `.rt-toolbar` | `.ctb-subhead` |
 * | `.rt-toolbar__lab` | `.ctb-subhead__lab` |
 * | `.rt-seg` + `button.on` | `.ctb-seg` + `button.on` |
 * | `.rt-sep--block` | `.ctb-subhead__sep` |
 * | `.rt-toolbar__acoes` | `.ctb-subhead__acoes` |
 *
 * Fonte, espaçamento e altura saem dos mesmos tokens de faixa
 * (`--strip-*`, `--ctrl-*`, `--fs-strip*`) do DESIGN §0.5 — os que a
 * `.rt-toolbar` consome. Componente nunca escreve px de faixa.
 *
 * **A diferença legítima em relação à Reforma:** aqui existe fundo
 * (`--strip-bg-nav`). A Reforma tem UMA faixa só; a Contabilidade tem a
 * faixa ③ do hub em cima e esta como recorte dentro dela — e o DESIGN §0.5
 * define `--strip-bg-nav` justamente para sub-modo.
 *
 * **O título do módulo não aparece.** Quem diz onde você está é a aba acesa
 * na faixa ③. Repetir era o que dava a sensação de header em várias linhas.
 *
 * @module components/Contabilidade/CtbSubHeader
 */
'use client';

/**
 * Cápsula segmentada — o `.rt-seg` da Reforma.
 * @param {Array<{id: string, label: React.ReactNode, n?: number, title?: string, disabled?: boolean}>} p.itens
 * @param {string} p.ativo
 * @param {(id: string) => void} p.onEscolher
 * @param {boolean} [p.nu] Sem o contorno externo — para grupos com muitos itens,
 *   onde a cápsula viraria uma caixa em volta da faixa inteira.
 */
export function CtbSeg({ itens, ativo, onEscolher, aria, nu = false }) {
  return (
    <div className={`ctb-seg${nu ? ' ctb-seg--nu' : ''}`} role="group" aria-label={aria}>
      {itens.map((it) => (
        <button
          key={it.id}
          type="button"
          className={ativo === it.id ? 'on' : ''}
          title={it.title}
          disabled={it.disabled}
          onClick={() => onEscolher(it.id)}
        >
          {it.label}
          {it.n != null && <span className="ctb-seg__n">{it.n}</span>}
        </button>
      ))}
    </div>
  );
}

/**
 * @param {object} p
 * @param {Array<{rotulo?: string, conteudo: React.ReactNode} | false>} p.grupos
 *   Grupos da esquerda, na ordem de leitura. Entrada falsa é ignorada.
 * @param {React.ReactNode} [p.acao] Ações — vão para a direita
 */
export default function CtbSubHeader({ grupos = [], acao }) {
  const visiveis = grupos.filter((g) => g && g.conteudo);
  if (!visiveis.length && !acao) return null;
  return (
    <div className="ctb-subhead sn-view-toolbar">
      {visiveis.map((g, i) => (
        <Grupo key={g.rotulo || `g-${i}`} grupo={g} primeiro={i === 0} />
      ))}
      {acao && <div className="ctb-subhead__acoes">{acao}</div>}
    </div>
  );
}

function Grupo({ grupo, primeiro }) {
  return (
    <>
      {!primeiro && <span className="ctb-subhead__sep" aria-hidden="true">|</span>}
      {grupo.rotulo && <span className="ctb-subhead__lab">{grupo.rotulo}</span>}
      {grupo.conteudo}
    </>
  );
}

/** Contexto curto à esquerda — período, contagem. Não é título de módulo. */
export function SubHeaderInfo({ children }) {
  if (!children) return null;
  return <span className="ctb-subhead__info">{children}</span>;
}
