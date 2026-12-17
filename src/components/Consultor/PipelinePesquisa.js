'use client';

/**
 * Atividade do Consultor no padrão dos chats atuais:
 * - enquanto pensa: uma linha só, com brilho correndo no texto ("Consultando a carteira…");
 * - quando a resposta começa a chegar, a linha sai e o texto se escreve;
 * - no fim: "Consultou N fontes", recolhido. Aberto, cada fonte tem "Ver", que abre
 *   o painel da direita (Dados ou Leis). O painel nunca abre sozinho.
 */

/** Nome da fonte em português comum (sem o nome técnico da ferramenta). */
const FONTE = {
  listar_empresas: 'Carteira de empresas',
  buscar_socio: 'Sócios da carteira',
  dados_empresa: 'Cadastro da empresa',
  consultar_cnpj: 'CNPJ na Receita',
  faturamento: 'Faturamento',
  financeiro_carteira: 'Financeiro da carteira',
  obrigacoes_pendentes: 'Obrigações da empresa',
  auditoria_mes: 'Auditoria da carteira',
  auditoria_empresa: 'Auditoria da empresa',
  buscar_lei: 'Base legal',
  ler_lei: 'Texto da lei',
  grep_lei: 'Artigo da lei',
  buscar_cnae: 'Tabela CNAE',
  tabela_simples: 'Tabela do Simples',
  calcular_simples: 'Cálculo do DAS',
  simular_regime: 'Simulação da Reforma',
  agenda: 'Agenda fiscal',
  buscar_web: 'Pesquisa na web',
  web_search: 'Pesquisa na web',
  gerar_documento: 'Documento',
  gerar_estudo: 'Estudo em PDF',
  gerar_cps: 'Contrato de honorários',
  listar_documentos: 'Documentos gerados',
};

/** Fontes que têm o que mostrar no painel da direita. */
const PAINEL_DADOS = new Set(['listar_empresas', 'dados_empresa', 'faturamento']);
const PAINEL_LEIS = new Set(['buscar_lei', 'ler_lei', 'grep_lei']);

function ferramentas(passos) {
  return (passos || []).filter((p) => p.tipo === 'ferramenta');
}

function primeiraMaiuscula(t) {
  const s = String(t || '').trim();
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

/** 202611 → 11/2026 (competência como o contador lê). */
function competencia(c) {
  const m = String(c || '').match(/^(\d{4})(\d{2})$/);
  return m ? `${m[2]}/${m[1]}` : c;
}

function detalheFonte(passo) {
  const i = passo?.input || {};
  if (passo.nome === 'grep_lei' || passo.nome === 'ler_lei') {
    return [i.diploma, i.artigo && `art. ${i.artigo}`].filter(Boolean).join(' · ');
  }
  if (passo.nome === 'buscar_lei' || passo.nome === 'buscar_cnae') return i.termo || '';
  if (passo.nome === 'buscar_web' || passo.nome === 'web_search') return i.query || '';
  if (passo.nome === 'listar_empresas') {
    const total = String(passo.saida || '').match(/de (\d+) empresa/);
    const filtro = i.busca ? `“${i.busca}”` : '';
    return [filtro, total && `${total[1]} ${Number(total[1]) === 1 ? 'empresa' : 'empresas'}`].filter(Boolean).join(' · ');
  }
  if (i.empresa) return [i.empresa, competencia(i.competencia)].filter(Boolean).join(' · ');
  if (i.busca) return i.busca;
  if (i.termo) return i.termo;
  return '';
}

function fraseAoVivo(passos) {
  const tools = ferramentas(passos);
  const ativa = [...tools].reverse().find((p) => p.saida == null);
  if (ativa) return `${primeiraMaiuscula(ativa.rotulo || `Consultando ${FONTE[ativa.nome] || 'dados'}`)}…`;
  if (tools.length) return 'Analisando os resultados…';
  return 'Pensando…';
}


function abrirFonte(passo) {
  window.dispatchEvent(new CustomEvent('ci-consultor-fonte', { detail: passo }));
}

export default function PipelinePesquisa({ passos = [], streaming = false, respostaNaTela = false }) {
  const tools = ferramentas(passos);

  if (streaming) {
    // Sai no mesmo instante em que a resposta passa a aparecer na tela
    // (quem decide é o Transcript, que desenha a resposta).
    if (respostaNaTela) return null;
    return (
      <div className="cons-pensando" role="status" aria-live="polite">
        <span className="cons-pensando__texto">{fraseAoVivo(passos)}</span>
      </div>
    );
  }

  if (!tools.length) return null;

  // Mesma fonte consultada mais de uma vez (ex.: páginas) aparece uma vez só.
  const vistas = new Set();
  const fontes = tools.filter((p) => {
    const chave = `${p.nome}:${detalheFonte(p)}`;
    if (vistas.has(chave)) return false;
    vistas.add(chave);
    return true;
  });

  return (
    <details className="cons-fontes">
      <summary className="cons-fontes__resumo">
        <span className="cons-fontes__icone" aria-hidden="true">✓</span>
        <span>
          Consultou {fontes.length} {fontes.length === 1 ? 'fonte' : 'fontes'}
          <span className="cons-fontes__nomes">
            {' · '}
            {[...new Set(fontes.map((p) => FONTE[p.nome] || primeiraMaiuscula(p.rotulo) || 'Dados'))].join(', ')}
          </span>
        </span>
        <span className="cons-fontes__seta" aria-hidden="true">›</span>
      </summary>
      <ul className="cons-fontes__lista">
        {fontes.map((p, i) => {
          const detalhe = detalheFonte(p);
          const temPainel = PAINEL_DADOS.has(p.nome) || PAINEL_LEIS.has(p.nome);
          return (
            <li key={`${p.nome}-${i}`} className="cons-fontes__item">
              <span className="cons-fontes__ponto" aria-hidden="true" />
              <span className="cons-fontes__txt">
                <strong>{FONTE[p.nome] || primeiraMaiuscula(p.rotulo) || 'Dados'}</strong>
                {detalhe && <small>{detalhe}</small>}
              </span>
              {temPainel && (
                <button type="button" className="cons-fontes__ver" onClick={() => abrirFonte(p)}>
                  Ver
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </details>
  );
}
