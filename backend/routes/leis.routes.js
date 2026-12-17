/**
 * 📚 ROTAS DE LEIS E DOCUMENTOS JURÍDICOS
 * Pública (sem autenticação) — base para consulta de usuários
 */
const express = require('express');
const router = express.Router();
const { poolReferencia } = require('../config/database');

/**
 * GET /api/leis
 * Lista apenas leis federais (categoria FEDERAL - Planalto)
 */
router.get('/', async (req, res) => {
  try {
    const result = await poolReferencia.query(`
      SELECT 
        id, categoria, tipo, numero, ano, orgao, titulo, descricao, icone,
        url_origem, regimes_aplicaveis, created_at,
        (conteudo_texto IS NOT NULL AND length(trim(conteudo_texto)) > 0) AS tem_texto
      FROM legal_documents
      WHERE categoria = 'FEDERAL'
      ORDER BY ano DESC NULLS LAST, numero DESC NULLS LAST, titulo
    `);

    res.json({
      total: result.rows.length,
      categorias: { FEDERAL: result.rows }
    });
  } catch (error) {
    console.error('❌ Erro ao listar leis:', error);
    res.status(500).json({ 
      error: 'Erro ao carregar documentos jurídicos',
      detalhe: error.message 
    });
  }
});

/**
 * GET /api/leis/:id
 * Retorna documento completo (com conteúdo texto ou JSON)
 */
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    
    const result = await poolReferencia.query(`
      SELECT * FROM legal_documents WHERE id = $1
    `, [id]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Documento não encontrado' });
    }

    res.json(result.rows[0]);
  } catch (error) {
    console.error('❌ Erro ao buscar documento:', error);
    res.status(500).json({ 
      error: 'Erro ao carregar documento',
      detalhe: error.message 
    });
  }
});

/**
 * GET /api/leis/buscar?q=simples
 * Busca textual em títulos e descrições
 */
router.get('/buscar', async (req, res) => {
  try {
    const { q } = req.query;
    
    if (!q || q.trim().length < 2) {
      return res.status(400).json({ 
        error: 'Termo de busca deve ter pelo menos 2 caracteres' 
      });
    }

    const busca = `%${q.trim().toLowerCase()}%`;
    
    const result = await poolReferencia.query(`
      SELECT 
        id, categoria, tipo, numero, ano, orgao, titulo, descricao, icone,
        url_origem, regimes_aplicaveis, created_at
      FROM legal_documents
      WHERE 
        LOWER(titulo) LIKE $1
        OR LOWER(descricao) LIKE $1
        OR LOWER(tipo) LIKE $1
      ORDER BY
        CASE categoria
          WHEN 'FEDERAL' THEN 1
          WHEN 'NORMAS_RFB' THEN 2
          WHEN 'REGIMES' THEN 3
          WHEN 'REFORMA' THEN 4
          ELSE 5
        END,
        ano DESC NULLS LAST
      LIMIT 50
    `, [busca]);

    res.json({
      total: result.rows.length,
      resultados: result.rows,
      termo: q.trim()
    });
  } catch (error) {
    console.error('❌ Erro ao buscar documentos:', error);
    res.status(500).json({ 
      error: 'Erro na busca',
      detalhe: error.message 
    });
  }
});

module.exports = router;
