/**
 * Serviço de pesquisa CNAE (Classificação Nacional de Atividades Econômicas).
 * Busca por texto em subclasses (nível usado pela Administração Pública) com hierarquia completa.
 */
const { poolReferencia: pool } = require('../config/database'); // banco compartilhado (referência)

const PALAVRAS_VAZIAS = new Set([
  'a', 'as', 'atividade', 'atividades', 'com', 'da', 'das', 'de', 'do', 'dos', 'e',
  'em', 'empresa', 'empresas', 'na', 'nas', 'no', 'nos', 'o', 'os', 'para', 'por',
  'servico', 'servicos',
]);
const SINONIMOS_BUSCA = Object.freeze({
  advogado: ['advocacia', 'juridico'],
  contabilidade: ['contabil', 'contador'],
  contador: ['contabil', 'contabilidade'],
  dentista: ['odontologia', 'odontologico'],
  loja: ['comercio', 'varejista'],
  medico: ['medicina', 'saude'],
  restaurante: ['alimentacao', 'lanchonete'],
  software: ['programacao', 'tecnologia'],
  ti: ['tecnologia', 'informatica', 'software'],
});

function normalizarTexto(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function gruposDeBusca(valor) {
  const todos = normalizarTexto(valor).split(/\s+/).filter(Boolean);
  const relevantes = todos.filter((token) => !PALAVRAS_VAZIAS.has(token));
  const tokens = relevantes.length ? relevantes : todos;
  return tokens.map((token) => [...new Set([token, ...(SINONIMOS_BUSCA[token] || [])])]);
}

function sqlSemAcentos(expressao) {
  return `translate(lower(coalesce(${expressao}, '')), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc')`;
}

/**
 * Pesquisa subclasses CNAE por termo (descrição ou código).
 * Retorna subclasse com caminho completo: seção > divisão > grupo > classe > subclasse.
 * @param {string} q - Termo de busca (texto livre).
 * @param {number} limit - Máximo de resultados (default 50).
 * @returns {Promise<Array>} Lista de subclasses com hierarquia.
 */
async function pesquisar(q, limit = 50) {
  if (!q || typeof q !== 'string' || q.trim() === '') {
    return [];
  }
  
  const busca = q.trim();
  const buscaNormalizada = normalizarTexto(busca);
  const gruposBusca = gruposDeBusca(busca);
  const max = Math.min(Math.max(1, Number(limit) || 50), 200);
  
  // Normalizar código removendo TODOS os caracteres especiais (pontos, hífens, barras, espaços)
  const codigoNormalizado = busca.replace(/[.\-\/ ]/g, '');
  
  // Escape de caracteres especiais LIKE (%, _) para busca literal de texto
  const termoTexto = `%${busca.replace(/%/g, '\\%').replace(/_/g, '\\_')}%`;
  const termoCodigo = `%${codigoNormalizado.replace(/%/g, '\\%').replace(/_/g, '\\_')}%`;
  const descricaoNormalizada = sqlSemAcentos('sub.descricao');
  const textoNatural = sqlSemAcentos(`concat_ws(' ',
    sub.descricao, sub.observacoes, cl.descricao, gr.descricao, div.descricao, sec.descricao
  )`);

  const { rows } = await pool.query(
    `WITH base AS (
     SELECT
       sub.id AS subclasse_id,
       sub.codigo AS subclasse_codigo,
       sub.descricao AS subclasse_descricao,
       sub.observacoes AS subclasse_observacoes,
       cl.id AS classe_id,
       cl.codigo AS classe_codigo,
       cl.descricao AS classe_descricao,
       gr.id AS grupo_id,
       gr.codigo AS grupo_codigo,
       gr.descricao AS grupo_descricao,
       div.id AS divisao_id,
       div.codigo AS divisao_codigo,
       div.descricao AS divisao_descricao,
       sec.id AS secao_id,
       sec.codigo AS secao_codigo,
       sec.descricao AS secao_descricao,
       ${descricaoNormalizada} AS descricao_normalizada,
       ${textoNatural} AS texto_natural
     FROM cnae_subclasses sub
     JOIN cnae_classes cl ON cl.id = sub.classe_id
     JOIN cnae_grupos gr ON gr.id = cl.grupo_id
     JOIN cnae_divisoes div ON div.id = gr.divisao_id
     JOIN cnae_secoes sec ON sec.id = div.secao_id
    )
     SELECT base.*,
       CASE
         WHEN subclasse_codigo = $4 THEN 1
         WHEN subclasse_codigo::text LIKE $5 THEN 2
         WHEN descricao_normalizada = $6 THEN 3
         WHEN descricao_normalizada LIKE $7 THEN 4
         WHEN descricao_normalizada LIKE '%exceto ' || $6 || '%' THEN 7
         WHEN descricao_normalizada LIKE '%' || $6 || '%' THEN 4
         WHEN NOT EXISTS (
           SELECT 1 FROM jsonb_array_elements($8::jsonb) AS grupos(alternativas)
           WHERE NOT EXISTS (
             SELECT 1 FROM jsonb_array_elements_text(grupos.alternativas) AS alternativas(valor)
             WHERE descricao_normalizada LIKE '%' || alternativas.valor || '%'
           )
         ) THEN 5
         WHEN NOT EXISTS (
           SELECT 1 FROM jsonb_array_elements($8::jsonb) AS grupos(alternativas)
           WHERE NOT EXISTS (
             SELECT 1 FROM jsonb_array_elements_text(grupos.alternativas) AS alternativas(valor)
             WHERE texto_natural LIKE '%' || alternativas.valor || '%'
           )
         ) THEN 6
         ELSE 8
       END AS relevancia
     FROM base
     WHERE subclasse_descricao ILIKE $1
        OR subclasse_observacoes ILIKE $1
        OR subclasse_codigo::text ILIKE $2
        OR classe_descricao ILIKE $1
        OR classe_codigo::text ILIKE $2
        OR grupo_descricao ILIKE $1
        OR grupo_codigo::text ILIKE $2
        OR divisao_descricao ILIKE $1
        OR divisao_codigo::text ILIKE $2
        OR secao_descricao ILIKE $1
        OR NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements($8::jsonb) AS grupos(alternativas)
          WHERE NOT EXISTS (
            SELECT 1 FROM jsonb_array_elements_text(grupos.alternativas) AS alternativas(valor)
            WHERE texto_natural LIKE '%' || alternativas.valor || '%'
          )
        )
     ORDER BY relevancia ASC, subclasse_descricao ASC
     LIMIT $3`,
    [
      termoTexto, 
      termoCodigo, 
      max,
      codigoNormalizado,                           // $4 - código exato
      `${codigoNormalizado}%`,                     // $5 - código começa com
      buscaNormalizada,                            // $6 - descrição exata sem acento
      `${buscaNormalizada}%`,                      // $7 - descrição começa com
      JSON.stringify(gruposBusca),                 // $8 - palavras + sinônimos seguros
    ]
  );

  return rows.map((r) => ({
    subclasse: {
      id: r.subclasse_id,
      codigo: r.subclasse_codigo,
      descricao: r.subclasse_descricao,
      observacoes: r.subclasse_observacoes || undefined,
    },
    classe: { id: r.classe_id, codigo: r.classe_codigo, descricao: r.classe_descricao },
    grupo: { id: r.grupo_id, codigo: r.grupo_codigo, descricao: r.grupo_descricao },
    divisao: { id: r.divisao_id, codigo: r.divisao_codigo, descricao: r.divisao_descricao },
    secao: { id: r.secao_id, codigo: r.secao_codigo, descricao: r.secao_descricao },
  }));
}

/**
 * Catálogo completo e leve para o índice hierárquico do Leitor de CNAE.
 * A classificação visual acontece no front; aqui saem somente os fatos oficiais do IBGE.
 */
async function listarCatalogo() {
  const { rows } = await pool.query(
    `SELECT
       sub.id AS subclasse_id, sub.codigo AS subclasse_codigo, sub.descricao AS subclasse_descricao,
       cl.id AS classe_id, cl.codigo AS classe_codigo, cl.descricao AS classe_descricao,
       gr.id AS grupo_id, gr.codigo AS grupo_codigo, gr.descricao AS grupo_descricao,
       div.id AS divisao_id, div.codigo AS divisao_codigo, div.descricao AS divisao_descricao,
       sec.id AS secao_id, sec.codigo AS secao_codigo, sec.descricao AS secao_descricao
     FROM cnae_subclasses sub
     JOIN cnae_classes cl ON cl.id = sub.classe_id
     JOIN cnae_grupos gr ON gr.id = cl.grupo_id
     JOIN cnae_divisoes div ON div.id = gr.divisao_id
     JOIN cnae_secoes sec ON sec.id = div.secao_id
     ORDER BY sec.codigo, div.codigo, gr.codigo, cl.codigo, sub.codigo`
  );

  return rows.map((r) => ({
    subclasse: { id: r.subclasse_id, codigo: r.subclasse_codigo, descricao: r.subclasse_descricao },
    classe: { id: r.classe_id, codigo: r.classe_codigo, descricao: r.classe_descricao },
    grupo: { id: r.grupo_id, codigo: r.grupo_codigo, descricao: r.grupo_descricao },
    divisao: { id: r.divisao_id, codigo: r.divisao_codigo, descricao: r.divisao_descricao },
    secao: { id: r.secao_id, codigo: r.secao_codigo, descricao: r.secao_descricao },
  }));
}

/**
 * Retorna uma subclasse por código exato (para uso em cadastros).
 * @param {string} codigo - Código da subclasse (ex.: 62.01-5-00).
 * @returns {Promise<object|null>} Subclasse com hierarquia ou null.
 */
async function buscarPorCodigo(codigo) {
  if (!codigo || typeof codigo !== 'string') return null;
  
  // Normalizar código removendo TODOS os caracteres especiais (pontos, hífens, barras, espaços)
  const codigoNormalizado = codigo.trim().replace(/[.\-\/ ]/g, '');
  
  const { rows } = await pool.query(
    `SELECT
       sub.id AS subclasse_id, sub.codigo AS subclasse_codigo, sub.descricao AS subclasse_descricao, sub.observacoes AS subclasse_observacoes,
       cl.id AS classe_id, cl.codigo AS classe_codigo, cl.descricao AS classe_descricao,
       gr.id AS grupo_id, gr.codigo AS grupo_codigo, gr.descricao AS grupo_descricao,
       div.id AS divisao_id, div.codigo AS divisao_codigo, div.descricao AS divisao_descricao,
       sec.id AS secao_id, sec.codigo AS secao_codigo, sec.descricao AS secao_descricao
     FROM cnae_subclasses sub
     JOIN cnae_classes cl ON cl.id = sub.classe_id
     JOIN cnae_grupos gr ON gr.id = cl.grupo_id
     JOIN cnae_divisoes div ON div.id = gr.divisao_id
     JOIN cnae_secoes sec ON sec.id = div.secao_id
     WHERE sub.codigo = $1`,
    [codigoNormalizado]
  );
  if (rows.length === 0) return null;
  const r = rows[0];
  return {
    subclasse: { id: r.subclasse_id, codigo: r.subclasse_codigo, descricao: r.subclasse_descricao, observacoes: r.subclasse_observacoes || undefined },
    classe: { id: r.classe_id, codigo: r.classe_codigo, descricao: r.classe_descricao },
    grupo: { id: r.grupo_id, codigo: r.grupo_codigo, descricao: r.grupo_descricao },
    divisao: { id: r.divisao_id, codigo: r.divisao_codigo, descricao: r.divisao_descricao },
    secao: { id: r.secao_id, codigo: r.secao_codigo, descricao: r.secao_descricao },
  };
}

module.exports = { pesquisar, listarCatalogo, buscarPorCodigo };
