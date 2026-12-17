/**
 * LeiFormatada — organiza o texto da lei pra LEITURA: títulos, capítulos, seções,
 * artigos, parágrafos, incisos e alíneas, cada um com recuo/destaque.
 *
 * O quê: faz REFLOW do texto (o .txt vem com quebras de linha no meio das frases) →
 *        junta as linhas de cada bloco, sem fragmentos nem espaços vazios. Cada artigo
 *        recebe uma ÂNCORA (id="lei-art-18") pra dar pra rolar até ele.
 * Por quê: leitura legal limpa e alinhada, padrão .md.
 * Como usar: <LeiFormatada texto={lei.conteudo_texto} />.
 */

/** id de âncora a partir do número do artigo: "18-A" → "lei-art-18-a" ("3º-B" → "lei-art-3-b"). */
function ancoraArtigo(num) {
  const m = String(num || '').replace(/[º°]/g, '').match(/(\d+)o?(?:\s*[-–]\s*([A-Za-z]))?/);
  if (!m) return undefined;
  return `lei-art-${m[1]}${m[2] ? '-' + m[2].toLowerCase() : ''}`;
}

/** chave do artigo p/ casar com o chip do chat: "18-A" → "art-18-A" ("3º-B" → "art-3-B"). */
function chaveArtigo(num) {
  const m = String(num || '').replace(/[º°]/g, '').match(/(\d+)o?(?:\s*[-–]\s*([A-Za-z]))?/);
  if (!m) return undefined;
  return `art-${m[1]}${m[2] ? '-' + m[2].toUpperCase() : ''}`;
}

const RE_SECAO = /^(t[íi]tulo|cap[íi]tulo|livro|se[çc][ãa]o|subse[çc][ãa]o)\b/i;
// Início de artigo de verdade: "Art." MAIÚSCULO (convenção do Planalto). Sem flag `i` de
// propósito — "art." minúsculo no início de linha é REFERÊNCIA cruzada (ex.: "art. 12 desta
// Lei Complementar") que a quebra do .txt jogou pro começo, NÃO um artigo novo.
const RE_ARTIGO = /^Art(?:igo)?\.?\s*(\d+(?:[ºo°])?(?:\s*[-–]\s*[A-Z])?)\s*[.\-–)]?\s*(.*)$/;
// Trava extra: mesmo com "Art." maiúsculo, se o que vem depois é citação a outro diploma
// ("Art. 12 desta Lei Complementar", "Art. 5º da Constituição"), não abre artigo.
const RE_CITA_DIPLOMA = /^(?:dest[ae]s?|daquel[ae]s?|d[oa]s?)\s+(?:Lei|Constitui|Decreto|C[óo]digo|Regulamento|Regimento|Medida|Anexo|Cap[íi]tulo)\b/i;
const RE_PARAG = /^(§|par[áa]grafo\s+único)/i;
const RE_INCISO = /^[IVXLCDM]+\s*[-–)]/;
const RE_ALINEA = /^[a-z]\)/;

/** Quebra o texto em blocos tipados, juntando continuações (reflow). */
function parsear(texto) {
  const linhas = String(texto || '').split('\n').map((l) => l.trim());
  const itens = [];
  let atual = null;
  const fechar = () => { if (atual) { atual.texto = (atual.texto || '').trim(); itens.push(atual); atual = null; } };

  for (const linha of linhas) {
    if (!linha) continue; // pula vazias (sem bloco vazio)
    let m;
    if (RE_SECAO.test(linha)) {
      fechar(); atual = { tipo: 'secao', texto: linha };
    } else if ((m = linha.match(RE_ARTIGO)) && !RE_CITA_DIPLOMA.test((m[2] || '').trim())) {
      fechar();
      const num = m[1].replace(/\s+/g, '');
      atual = { tipo: 'artigo', numero: `Art. ${num}`, ancora: ancoraArtigo(num), chave: chaveArtigo(num), texto: m[2] || '' };
    } else if (RE_PARAG.test(linha)) {
      fechar(); atual = { tipo: 'paragrafo', texto: linha };
    } else if (RE_INCISO.test(linha)) {
      fechar(); atual = { tipo: 'inciso', texto: linha };
    } else if (RE_ALINEA.test(linha)) {
      fechar(); atual = { tipo: 'alinea', texto: linha };
    } else if (atual) {
      atual.texto += ' ' + linha; // continuação → junta no bloco
    } else {
      atual = { tipo: 'texto', texto: linha };
    }
  }
  fechar();
  return itens;
}

export default function LeiFormatada({ texto, artigoAlvo }) {
  const itens = parsear(texto);

  if (itens.length === 0) {
    return (
      <p className="lei-fmt__vazio">
        Texto integral ainda não disponível nesta base. Peça ao Consultor para
        <strong> validar na web</strong> — ele traz a fonte oficial com o link.
      </p>
    );
  }

  const blocos = [];
  for (let i = 0; i < itens.length;) {
    const it = itens[i];
    if (it.tipo !== 'artigo') { blocos.push({ tipo: 'solto', item: it, indice: i }); i += 1; continue; }
    const filhos = [];
    let j = i + 1;
    while (j < itens.length && itens[j].tipo !== 'artigo' && itens[j].tipo !== 'secao') {
      filhos.push({ ...itens[j], indice: j }); j += 1;
    }
    blocos.push({ tipo: 'artigo', item: it, filhos, indice: i });
    i = j;
  }

  return (
    <div className="lei-fmt">
      {blocos.map((bloco) => {
        const it = bloco.item;
        if (bloco.tipo === 'solto') {
          if (it.tipo === 'secao') return <h4 key={bloco.indice} className="lei-fmt__secao">{it.texto}</h4>;
          return <p key={bloco.indice} className={`lei-fmt__${it.tipo}`}>{it.texto}</p>;
        }
        const alvo = artigoAlvo && it.chave === artigoAlvo;
        return (
          <section
            key={bloco.indice}
            id={it.ancora}
            data-artigo={it.chave}
            tabIndex={alvo ? -1 : undefined}
            className={`lei-fmt__bloco-artigo${alvo ? ' lei-fmt__bloco-artigo--alvo' : ''}`}
          >
            <div className="lei-fmt__artigo">
              <span className="lei-fmt__numero">{it.numero}</span>
              {it.texto && <span className="lei-fmt__caput"> {it.texto}</span>}
            </div>
            {bloco.filhos.map((filho) => <p key={filho.indice} className={`lei-fmt__${filho.tipo}`}>{filho.texto}</p>)}
          </section>
        );
      })}
    </div>
  );
}
