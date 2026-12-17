/**
 * Popula a tabela cnae_simples_nacional a partir dos 6 arquivos JSON.
 * Executar após a migration 006: node scripts/popular-cnae-simples.js
 * Arquivos: anexo_I a V (permitidos) + cnaes_impedidos (não permitidos)
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { poolReferencia: pool } = require('../config/database');
const fs = require('fs');
const path = require('path');

const PASTA_DADOS = path.join(__dirname, '..', 'data', 'cnaes_permitidos_sn');

// Lista de arquivos a processar
const ARQUIVOS = [
  { arquivo: 'anexo_I_comercio.json', permitido: true },
  { arquivo: 'anexo_II_industria.json', permitido: true },
  { arquivo: 'anexo_III_servicos_locacao.json', permitido: true },
  { arquivo: 'anexo_IV_servicos.json', permitido: true },
  { arquivo: 'anexo_V_servicos_especializados.json', permitido: true },
  { arquivo: 'cnaes_impedidos.json', permitido: false }
];

const ARQUIVO_FATOR_R = 'cnaes_com_fator_r.json';

async function run() {
  const client = await pool.connect();
  let totalProcessados = 0;

  try {
    await client.query('BEGIN');

    for (const { arquivo, permitido } of ARQUIVOS) {
      const caminhoArquivo = path.join(PASTA_DADOS, arquivo);
      
      if (!fs.existsSync(caminhoArquivo)) {
        console.warn(`⚠️  Arquivo não encontrado: ${arquivo}`);
        continue;
      }

      console.log(`\n📄 Processando: ${arquivo}`);

      const raw = fs.readFileSync(caminhoArquivo, 'utf8');
      let data;
      
      try {
        data = JSON.parse(raw);
      } catch (e) {
        console.error(`❌ Erro ao ler JSON (${arquivo}):`, e.message);
        continue;
      }

      const itens = Array.isArray(data.itens) ? data.itens : (Array.isArray(data) ? data : []);
      
      if (itens.length === 0) {
        console.warn(`⚠️  Nenhum item encontrado em: ${arquivo}`);
        continue;
      }

      let processados = 0;
      let ignorados = 0;

      for (const row of itens) {
        const codigo_cnae = String(row.codigo_cnae || '').replace(/\D/g, '').trim() || null;
        const descricao_atividade = row.descricao_atividade != null ? String(row.descricao_atividade).trim() : '';
        const permitido_simples = permitido; // Define se é permitido com base no arquivo
        const anexo = permitido ? (data.anexo || null) : null;
        const nome_anexo = permitido ? (data.nome_anexo || null) : null;
        const observacoes = row.motivo != null ? String(row.motivo).trim() : null;

        if (!codigo_cnae || !descricao_atividade) {
          ignorados++;
          continue;
        }

        await client.query(
          `INSERT INTO cnae_simples_nacional (codigo_cnae, descricao_atividade, permitido_simples, anexo, nome_anexo, observacoes, tem_fator_r)
           VALUES ($1, $2, $3, $4, $5, $6, false)
           ON CONFLICT (codigo_cnae) DO UPDATE SET
             descricao_atividade = EXCLUDED.descricao_atividade,
             permitido_simples = EXCLUDED.permitido_simples,
             anexo = EXCLUDED.anexo,
             nome_anexo = EXCLUDED.nome_anexo,
             observacoes = EXCLUDED.observacoes`,
          [codigo_cnae, descricao_atividade, permitido_simples, anexo, nome_anexo, observacoes]
        );
        processados++;
      }

      console.log(`   ✅ ${processados} CNAEs inseridos`);
      if (ignorados > 0) console.log(`   ⚠️  ${ignorados} ignorados`);
      totalProcessados += processados;
    }

    // Processar CNAEs com Fator R
    console.log(`\n📄 Processando: ${ARQUIVO_FATOR_R}`);
    const caminhoFatorR = path.join(PASTA_DADOS, ARQUIVO_FATOR_R);
    
    if (fs.existsSync(caminhoFatorR)) {
      const rawFatorR = fs.readFileSync(caminhoFatorR, 'utf8');
      let dataFatorR;
      
      try {
        dataFatorR = JSON.parse(rawFatorR);
      } catch (e) {
        console.error(`❌ Erro ao ler JSON (${ARQUIVO_FATOR_R}):`, e.message);
        dataFatorR = null;
      }

      if (dataFatorR && Array.isArray(dataFatorR.itens)) {
        let atualizadosFatorR = 0;
        
        for (const row of dataFatorR.itens) {
          const codigo_cnae = String(row.codigo_cnae || '').replace(/\D/g, '').trim();
          const anexo_fator_r = row.anexo_fator_r || null;
          
          if (!codigo_cnae) continue;
          
          // Define o nome do anexo com Fator R
          const nome_anexo_fator_r = anexo_fator_r === 'III' ? 'Serviços e Locação de Bens Móveis' : 
                                     anexo_fator_r === 'IV' ? 'Serviços' : 
                                     anexo_fator_r === 'V' ? 'Serviços Especializados' : null;
          
          await client.query(
            `UPDATE cnae_simples_nacional 
             SET tem_fator_r = true,
                 anexo_fator_r = $2,
                 nome_anexo_fator_r = $3
             WHERE codigo_cnae = $1`,
            [codigo_cnae, anexo_fator_r, nome_anexo_fator_r]
          );
          atualizadosFatorR++;
        }
        
        console.log(`   ✅ ${atualizadosFatorR} CNAEs com Fator R atualizados`);
      }
    } else {
      console.warn(`⚠️  Arquivo de Fator R não encontrado: ${ARQUIVO_FATOR_R}`);
    }

    await client.query('COMMIT');
    
    const result = await client.query('SELECT COUNT(*) AS total FROM cnae_simples_nacional');
    const total = result.rows[0].total;
    
    const resultFatorR = await client.query('SELECT COUNT(*) AS total FROM cnae_simples_nacional WHERE tem_fator_r = true');
    const totalFatorR = resultFatorR.rows[0].total;
    
    console.log(`\n🎉 CONCLUÍDO!`);
    console.log(`   📊 Total processado: ${totalProcessados} CNAEs`);
    console.log(`   💾 Total no banco: ${total} CNAEs`);
    console.log(`   📐 CNAEs com Fator R: ${totalFatorR}`);
    
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('❌ Erro:', err.message);
    process.exit(1);
  } finally {
    client.release();
    pool.end();
  }
}

run();
