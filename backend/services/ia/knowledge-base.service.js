/**
 * Knowledge Base Service
 * 
 * Carrega e mantém em memória toda a base de conhecimento do Nexo Automação Contábil.
 * Sistema escalável: fácil adicionar novos JSONs e contextos.
 */

const fs = require('fs');
const path = require('path');
const { pool } = require('../../config/database');

class KnowledgeBase {
  constructor() {
    this.data = null;
    this.lastUpdate = null;
  }

  /**
   * Carrega toda a base de conhecimento em memória.
   * Executado uma vez ao iniciar o servidor.
   */
  async carregar() {
    try {
      this.data = {
        // REGIMES TRIBUTÁRIOS (4 JSONs + tabela Simples + fórmulas/cenários por regime)
        regimes: {
          mei: this.carregarJSON('regimes/mei.json'),
          simples_nacional: this.carregarJSON('regimes/simples_nacional.json'),
          simples_nacional_tabela: this.carregarJSON('regimes/simples_nacional_tabela.json'),
          lucro_presumido: this.carregarJSON('regimes/lucro_presumido.json'),
          lucro_real: this.carregarJSON('regimes/lucro_real.json'),
          // Fórmulas e cenários por regime (enviar só o do usuário no contexto da IA)
          simples_nacional_formulas_cenarios: this.carregarJSON('regimes/simples_nacional_formulas_cenarios.json'),
          lucro_presumido_formulas_cenarios: this.carregarJSON('regimes/lucro_presumido_formulas_cenarios.json'),
          lucro_real_formulas_cenarios: this.carregarJSON('regimes/lucro_real_formulas_cenarios.json'),
        },

        // CNAE × SIMPLES NACIONAL — removido por produzir classificações incorretas.
        // Os 8 JSONs de `data/cnaes_permitidos_sn/` iam inteiros para o contexto do modelo e
        // erravam nas duas pontas (permitido/impedido E anexo), fazendo a IA afirmar
        // classificação errada com segurança. Enquanto não houver base confiável, a IA não
        // Não recebe mapa CNAE→Anexo; ver a documentação do módulo CNAE.

        // REFORMA TRIBUTÁRIA (6 JSONs)
        reforma_tributaria: {
          visao_geral: this.carregarJSON('reforma_tributaria/visao_geral.json'),
          cbs: this.carregarJSON('reforma_tributaria/CBS.json'),
          ibs: this.carregarJSON('reforma_tributaria/IBS.json'),
          imposto_seletivo: this.carregarJSON('reforma_tributaria/IS_imposto_seletivo.json'),
          transicao: this.carregarJSON('reforma_tributaria/transicao.json'),
          referencias_legais: this.carregarJSON('reforma_tributaria/referencias_legais.json'),
        },

        // AGENDA DO MÊS ATUAL (banco de dados)
        agenda_mes_atual: await this.carregarAgendaMesAtual(),

        // METADADOS
        metadados: {
          data_carregamento: new Date().toISOString(),
          mes_referencia: this.getMesAtual(),
          ano_referencia: new Date().getFullYear(),
          total_regimes: 4,
          total_jsons_reforma: 6,
        },
      };

      this.lastUpdate = new Date();
      return true;
    } catch (error) {
      throw error;
    }
  }

  /**
   * Carrega um arquivo JSON da pasta data
   */
  carregarJSON(relativePath) {
    const fullPath = path.join(__dirname, '../../data', relativePath);
    
    try {
      const content = fs.readFileSync(fullPath, 'utf8');
      return JSON.parse(content);
    } catch (error) {
      return null;
    }
  }

  /**
   * Carrega agenda do mês atual do banco de dados
   */
  async carregarAgendaMesAtual() {
    try {
      const now = new Date();
      const year = now.getFullYear();
      const month = now.getMonth() + 1;
      
      const { rows } = await pool.query(
        `SELECT * FROM agenda_mensal 
         WHERE year = $1 AND month = $2 
         ORDER BY data_entrega ASC NULLS LAST, dia_vencimento ASC`,
        [year, month]
      );

      return {
        mes_referencia: `${String(month).padStart(2, '0')}_${year}`,
        total_obrigacoes: rows.length,
        obrigacoes: rows,
      };
    } catch (error) {
      const now = new Date();
      return { 
        mes_referencia: `${String(now.getMonth() + 1).padStart(2, '0')}_${now.getFullYear()}`, 
        total_obrigacoes: 0, 
        obrigacoes: [] 
      };
    }
  }

  /**
   * Retorna mês atual no formato MM_YYYY
   */
  getMesAtual() {
    const now = new Date();
    const mes = String(now.getMonth() + 1).padStart(2, '0');
    const ano = now.getFullYear();
    return `${mes}_${ano}`;
  }

  /**
   * Retorna toda a base de conhecimento
   */
  getTudo() {
    if (!this.data) {
      throw new Error('Knowledge Base não foi carregada. Execute carregar() primeiro.');
    }
    return this.data;
  }

  /**
   * Retorna apenas regimes
   */
  getRegimes() {
    return this.data?.regimes || {};
  }

  /**
   * Retorna apenas reforma tributária
   */
  getReforma() {
    return this.data?.reforma_tributaria || {};
  }

  /**
   * Retorna apenas agenda
   */
  getAgenda() {
    return this.data?.agenda_mes_atual || {};
  }

  /**
   * Retorna obrigações de um regime específico
   */
  getObrigacoesRegime(regime) {
    const regimeKey = regime?.toLowerCase().replace(/\s+/g, '_');
    const regimeData = this.data?.regimes?.[regimeKey];
    
    if (!regimeData) {
      console.warn(`⚠️  [Knowledge Base] Regime não encontrado: ${regime}`);
      return [];
    }
    
    return regimeData.obrigacoes || [];
  }


  /**
   * Recarrega a base de conhecimento (útil para atualizar dados)
   */
  async recarregar() {
    console.log('🔄 [Knowledge Base] Recarregando base...');
    return await this.carregar();
  }

  /**
   * Verifica se a base está carregada
   */
  isCarregada() {
    return this.data !== null;
  }

  /**
   * Retorna informações sobre a base
   */
  getInfo() {
    return {
      carregada: this.isCarregada(),
      ultima_atualizacao: this.lastUpdate?.toISOString(),
      total_regimes: Object.keys(this.data?.regimes || {}).length,
      total_reforma: Object.keys(this.data?.reforma_tributaria || {}).length,
      total_obrigacoes_mes: this.data?.agenda_mes_atual?.total_obrigacoes || 0,
    };
  }
}

// Singleton: apenas uma instância
const knowledgeBase = new KnowledgeBase();

module.exports = knowledgeBase;
