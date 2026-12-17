/**
 * Prompt Formatter Service
 * 
 * Formata contexto JSON em texto natural para a IA entender melhor.
 */

/**
 * Formata base de conhecimento em texto natural
 */
function formatarBaseConhecimento(base) {
  if (!base) return '';
  
  let texto = '';
  
  // REGIMES
  if (base.regimes) {
    texto += '\n📊 REGIMES TRIBUTÁRIOS:\n\n';
    
    Object.entries(base.regimes).forEach(([key, regime]) => {
      if (!regime) return;
      texto += `## ${regime.nome || key.toUpperCase()}\n`;
      texto += `${regime.descricao || ''}\n`;
      if (regime.limites) {
        texto += `Limites: ${regime.limites.faturamento_anual || 'N/A'}\n`;
      }
      if (regime.aliquotas) {
        texto += `Alíquotas: ${regime.aliquotas.descricao || ''}\n`;
      }
      texto += '\n';
    });
  }
  
  // REFORMA TRIBUTÁRIA (resumida)
  if (base.reforma_tributaria) {
    texto += '\n🏛️ REFORMA TRIBUTÁRIA:\n\n';
    
    if (base.reforma_tributaria.visao_geral) {
      texto += `${base.reforma_tributaria.visao_geral.descricao || ''}\n\n`;
    }
    
    if (base.reforma_tributaria.cbs) {
      texto += `## CBS:\n${base.reforma_tributaria.cbs.descricao || ''}\n\n`;
    }
    
    if (base.reforma_tributaria.ibs) {
      texto += `## IBS:\n${base.reforma_tributaria.ibs.descricao || ''}\n\n`;
    }
  }
  
  // AGENDA (resumida - só próximos 7 dias)
  if (base.agenda_mes_atual?.obrigacoes) {
    const hoje = new Date();
    const proximos7dias = new Date(hoje.getTime() + 7 * 24 * 60 * 60 * 1000);
    
    const obrigacoesProximas = base.agenda_mes_atual.obrigacoes.filter(obg => {
      if (!obg.data_entrega) return false;
      const data = new Date(obg.data_entrega);
      return data >= hoje && data <= proximos7dias;
    });
    
    if (obrigacoesProximas.length > 0) {
      texto += '\n📅 OBRIGAÇÕES PRÓXIMAS (7 dias):\n\n';
      obrigacoesProximas.forEach(obg => {
        const data = new Date(obg.data_entrega).toLocaleDateString('pt-BR');
        texto += `• ${data} - ${obg.documento_arrecadacao || obg.codigo_receita}: ${obg.descricao}\n`;
      });
    }
  }
  
  return texto;
}

/**
 * Formata dados da empresa em texto natural
 */
function formatarEmpresa(empresa) {
  if (!empresa) return '';
  
  let texto = '\n🏢 DADOS DA EMPRESA:\n\n';
  
  // Identificação
  texto += `CNPJ: ${empresa.identificacao?.cnpj}\n`;
  texto += `Razão Social: ${empresa.identificacao?.razao_social}\n`;
  if (empresa.identificacao?.nome_fantasia) {
    texto += `Nome Fantasia: ${empresa.identificacao.nome_fantasia}\n`;
  }
  texto += `Porte: ${empresa.identificacao?.porte}\n`;
  texto += `Situação: ${empresa.identificacao?.situacao_cadastral}\n`;
  
  // Regime
  texto += `\n📊 REGIME TRIBUTÁRIO:\n`;
  texto += `Regime Atual: ${empresa.regime_tributario?.regime_atual}\n`;
  texto += `Opção Simples: ${empresa.regime_tributario?.opcao_simples ? 'Sim' : 'Não'}\n`;
  
  // CNAE
  texto += `\n📋 ATIVIDADE ECONÔMICA:\n`;
  texto += `CNAE Principal: ${empresa.cnae?.principal?.subclasse?.codigo} - ${empresa.cnae?.principal?.subclasse?.descricao}\n`;
  
  if (empresa.cnae?.secundarios?.length > 0) {
    texto += `\nCNAEs Secundários:\n`;
    empresa.cnae.secundarios.forEach(sec => {
      texto += `- ${sec.subclasse?.codigo} - ${sec.subclasse?.descricao}\n`;
    });
  }
  
  // Localização
  if (empresa.endereco) {
    texto += `\n📍 LOCALIZAÇÃO:\n`;
    texto += `${empresa.endereco.municipio} - ${empresa.endereco.uf}\n`;
  }
  
  // QSA
  if (empresa.qsa && empresa.qsa.length > 0) {
    texto += `\n👥 SÓCIOS: ${empresa.qsa.length}\n`;
  }
  
  return texto;
}

/**
 * Formata fórmulas e cenários do regime em texto (para a IA usar em simulações e respostas).
 * Incluído apenas o regime do usuário.
 */
function formatarFormulasCenariosRegime(dados) {
  if (!dados || typeof dados !== 'object') return '';
  let texto = `\n📐 FÓRMULAS E CENÁRIOS DO REGIME (${dados.nome || dados.regime}):\n\n`;
  if (dados.inputs_required && dados.inputs_required.length) {
    texto += `Inputs: ${dados.inputs_required.join(', ')}\n\n`;
  }
  if (dados.formulas && typeof dados.formulas === 'object') {
    texto += 'Fórmulas:\n';
    Object.entries(dados.formulas).forEach(([k, v]) => {
      texto += `  ${k}: ${v}\n`;
    });
    texto += '\n';
  }
  if (dados.tables && typeof dados.tables === 'object') {
    texto += 'Tabelas (faixas): ';
    texto += Object.keys(dados.tables).join(', ') + '\n\n';
  }
  if (dados.scenarios && Array.isArray(dados.scenarios) && dados.scenarios.length) {
    texto += 'Cenários de exemplo:\n';
    dados.scenarios.slice(0, 6).forEach((s, i) => {
      texto += `  ${i + 1}. ${s.name}: ${s.result ? JSON.stringify(s.result) : ''}\n`;
    });
    texto += '\n';
  }
  if (dados.notes && Array.isArray(dados.notes)) {
    texto += 'Observações: ' + dados.notes.join(' | ') + '\n';
  }
  return texto;
}

/**
 * Formata obrigações do regime em texto natural
 */
function formatarObrigacoesRegime(obrigacoes) {
  if (!obrigacoes || !obrigacoes.lista || obrigacoes.lista.length === 0) {
    return '';
  }
  
  let texto = `\n📋 OBRIGAÇÕES DO ${obrigacoes.regime}:\n\n`;
  
  obrigacoes.lista.forEach((obg, index) => {
    texto += `${index + 1}. ${obg.nome}\n`;
    texto += `   ${obg.descricao_curta || obg.descricao || ''}\n`;
    if (obg.periodicidade) {
      texto += `   Periodicidade: ${obg.periodicidade}\n`;
    }
    texto += '\n';
  });
  
  return texto;
}

/**
 * Formata contexto completo em texto natural (não JSON)
 */
function formatarContextoCompleto(contexto) {
  if (!contexto) return '';
  
  let texto = '';
  
  // Empresa
  if (contexto.empresa) {
    texto += formatarEmpresa(contexto.empresa);
  }
  
  // Obrigações do regime
  if (contexto.obrigacoes_do_regime) {
    texto += formatarObrigacoesRegime(contexto.obrigacoes_do_regime);
  }

  // Base de conhecimento completa (já inclui fórmulas/cenários dos 3 regimes)
  if (contexto.base_conhecimento) {
    const base = contexto.base_conhecimento;
    
    // 📊 REGIMES TRIBUTÁRIOS
    if (base.regimes) {
      texto += '\n\n📊 REGIMES TRIBUTÁRIOS DISPONÍVEIS NO BRASIL:\n\n';
      
      if (base.regimes.mei) {
        texto += `**MEI (Microempreendedor Individual)**\n`;
        texto += `${base.regimes.mei.descricao || ''}\n`;
        texto += `Limite: ${base.regimes.mei.limite_faturamento_anual || ''}\n`;
        texto += `Tributação: ${base.regimes.mei.tributacao || ''}\n\n`;
      }
      
      if (base.regimes.simples_nacional) {
        texto += `**Simples Nacional**\n`;
        texto += `${base.regimes.simples_nacional.descricao || ''}\n`;
        texto += `Limite: ${base.regimes.simples_nacional.limite_faturamento_anual || ''}\n`;
        texto += `Tributação: ${base.regimes.simples_nacional.tributacao || ''}\n\n`;
      }
      
      // Tabela do Simples Nacional (resumida)
      if (base.regimes.simples_nacional_tabela?.anexos) {
        texto += `**Tabela do Simples Nacional:**\n`;
        base.regimes.simples_nacional_tabela.anexos.forEach(anexo => {
          texto += `- Anexo ${anexo.anexo} (${anexo.nome}): ${anexo.faixas[0].aliquota_nominal} a ${anexo.faixas[5].aliquota_nominal}\n`;
        });
        texto += '\n';
      }
      
      if (base.regimes.lucro_presumido) {
        texto += `**Lucro Presumido**\n`;
        texto += `${base.regimes.lucro_presumido.descricao || ''}\n`;
        texto += `Limite: ${base.regimes.lucro_presumido.limite_faturamento_anual || ''}\n`;
        texto += `Tributação: ${base.regimes.lucro_presumido.tributacao || ''}\n\n`;
      }
      
      if (base.regimes.lucro_real) {
        texto += `**Lucro Real**\n`;
        texto += `${base.regimes.lucro_real.descricao || ''}\n`;
        texto += `Limite: ${base.regimes.lucro_real.limite_faturamento_anual || ''}\n`;
        texto += `Tributação: ${base.regimes.lucro_real.tributacao || ''}\n\n`;
      }

      // Fórmulas e cenários de cálculo (Simples, Presumido, Real)
      const calcKeys = ['simples_nacional_formulas_cenarios', 'lucro_presumido_formulas_cenarios', 'lucro_real_formulas_cenarios'];
      calcKeys.forEach(k => {
        if (base.regimes[k]) texto += formatarFormulasCenariosRegime(base.regimes[k]);
      });
    }

    // 🏛️ REFORMA TRIBUTÁRIA
    if (base.reforma_tributaria) {
      texto += '\n\n🏛️ REFORMA TRIBUTÁRIA:\n\n';
      
      if (base.reforma_tributaria.visao_geral) {
        const visao = base.reforma_tributaria.visao_geral;
        texto += `**Visão Geral:**\n`;
        texto += `${visao.descricao || ''}\n`;
        if (visao.objetivos_principais) {
          texto += `\nObjetivos: ${visao.objetivos_principais.join(', ')}\n`;
        }
        texto += '\n';
      }
      
      if (base.reforma_tributaria.cbs) {
        const cbs = base.reforma_tributaria.cbs;
        texto += `**CBS (Contribuição sobre Bens e Serviços):**\n`;
        texto += `${cbs.descricao || ''}\n`;
        if (cbs.aliquota_padrao) {
          texto += `Alíquota: ${cbs.aliquota_padrao}\n`;
        }
        texto += '\n';
      }
      
      if (base.reforma_tributaria.ibs) {
        const ibs = base.reforma_tributaria.ibs;
        texto += `**IBS (Imposto sobre Bens e Serviços):**\n`;
        texto += `${ibs.descricao || ''}\n`;
        if (ibs.gestao) {
          texto += `Gestão: ${ibs.gestao}\n`;
        }
        texto += '\n';
      }
      
      if (base.reforma_tributaria.transicao) {
        const trans = base.reforma_tributaria.transicao;
        texto += `**Período de Transição:**\n`;
        if (trans.inicio) texto += `Início: ${trans.inicio}\n`;
        if (trans.conclusao) texto += `Conclusão: ${trans.conclusao}\n`;
        texto += '\n';
      }
    }
    
    // 📅 AGENDA FISCAL (próximos 15 dias)
    if (base.agenda_mes_atual?.obrigacoes) {
      const hoje = new Date();
      const proximos15dias = new Date(hoje.getTime() + 15 * 24 * 60 * 60 * 1000);
      
      const obrigacoesProximas = base.agenda_mes_atual.obrigacoes.filter(obg => {
        if (!obg.data_entrega) return false;
        const data = new Date(obg.data_entrega);
        return data >= hoje && data <= proximos15dias;
      });
      
      if (obrigacoesProximas.length > 0) {
        texto += '\n\n📅 AGENDA FISCAL - PRÓXIMOS 15 DIAS:\n\n';
        
        // Agrupar por data
        const porData = {};
        obrigacoesProximas.forEach(obg => {
          const data = new Date(obg.data_entrega).toLocaleDateString('pt-BR');
          if (!porData[data]) porData[data] = [];
          porData[data].push(obg);
        });
        
        // Listar por data
        Object.entries(porData)
          .sort(([dataA], [dataB]) => new Date(dataA.split('/').reverse()) - new Date(dataB.split('/').reverse()))
          .forEach(([data, obrigacoes]) => {
            texto += `**${data}:**\n`;
            obrigacoes.forEach(obg => {
              texto += `- ${obg.documento_arrecadacao || obg.codigo_receita}: ${obg.descricao}\n`;
            });
            texto += '\n';
          });
      }
    }
  }
  
  return texto;
}

module.exports = {
  formatarContextoCompleto,
  formatarBaseConhecimento,
  formatarEmpresa,
  formatarObrigacoesRegime,
  formatarFormulasCenariosRegime,
};
