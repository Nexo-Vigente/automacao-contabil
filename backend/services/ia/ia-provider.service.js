/**
 * IA Provider Service
 *
 * Provedor de IA: OpenAI.
 */

const { formatarContextoCompleto } = require('./prompt-formatter.service');
const segredos = require('../../nucleo/seguranca/segredos');

/** Modelos que usam raciocínio interno e podem devolver message.content vazio se não houver effort/tokens. */
function modeloOpenaiComRaciocinio(model) {
  const m = String(model || '').toLowerCase();
  return m.startsWith('gpt-5') || /^o[0-9]/.test(m);
}

/** Extrai texto de message.content (string, null ou array de partes { type, text }). */
function normalizarConteudoMensagemOpenAI(content) {
  if (content == null) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && part.type === 'text' && part.text) return String(part.text);
        return '';
      })
      .join('');
  }
  return '';
}

/**
 * Lista os nomes dos itens da base enviados no contexto (para a IA saber o que recebeu).
 */
function listarBaseEnviada(contexto) {
  if (!contexto?.base_conhecimento?.regimes) return '—';
  const r = contexto.base_conhecimento.regimes;
  const itens = [];
  if (r.mei) itens.push('MEI');
  if (r.simples_nacional) itens.push('Simples Nacional');
  if (r.simples_nacional_tabela) itens.push('Simples Nacional (tabela)');
  if (r.lucro_presumido) itens.push('Lucro Presumido');
  if (r.lucro_real) itens.push('Lucro Real');
  if (r.simples_nacional_formulas_cenarios) itens.push('Simples Nacional (fórmulas e cenários)');
  if (r.lucro_presumido_formulas_cenarios) itens.push('Lucro Presumido (fórmulas e cenários)');
  if (r.lucro_real_formulas_cenarios) itens.push('Lucro Real (fórmulas e cenários)');
  // A base CNAE × Simples saiu do contexto da IA porque errava permitido/impedido e anexo.
  const reforma = contexto.base_conhecimento.reforma_tributaria || {};
  const reformaKeys = Object.keys(reforma).filter(k => reforma[k] != null);
  if (reformaKeys.length) itens.push('Reforma tributária (' + reformaKeys.join(', ') + ')');
  if (contexto.base_conhecimento.agenda_mes_atual) itens.push('Agenda mês atual');
  if (contexto.base_conhecimento.metadados) itens.push('Metadados');
  return itens.length ? itens.join(', ') : '—';
}

class IAProvider {
  constructor() {
    const apiKey = segredos.chaveOpenai() || '';
    this.providers = {
      openai: {
        apiKey,
        model: segredos.obter('OPENAI_MODEL', 'gpt-4o-mini'),
        maxTokens: parseInt(segredos.obter('OPENAI_MAX_TOKENS', '2000'), 10) || 2000,
        enabled: !!apiKey,
      },
    };

    this.defaultProvider = 'openai';
  }

  /**
   * Chat principal (OpenAI)
   */
  async chat(provider, systemPrompt, userMessage, history = [], contexto = null, options = {}) {
    return await this.chatOpenAI(systemPrompt, userMessage, history, contexto, options);
  }

  /**
   * Chat com OpenAI
   * @param {object} [options] - maxCompletionTokens, model (opcional, sobrescreve só esta chamada)
   */
  async chatOpenAI(systemPrompt, userMessage, history = [], contexto = null, options = {}) {
    const config = this.providers.openai;

    if (!config.apiKey) {
      throw new Error('OPENAI_API_KEY não configurada');
    }

    try {
      const messages = [];

      // 1. SYSTEM
      let promptCompleto = systemPrompt;
      
      if (contexto) {
        promptCompleto += `\n\nBase de conhecimento enviada nesta conversa: ${listarBaseEnviada(contexto)}`;
        const contextoTexto = formatarContextoCompleto(contexto);
        if (contextoTexto) {
          promptCompleto += `\n\n# DADOS DA EMPRESA:\n`;
          promptCompleto += contextoTexto;
        }
      }

      messages.push({
        role: 'system',
        content: promptCompleto,
      });

      // 2. HISTÓRICO
      if (history && history.length > 0) {
        messages.push(...history);
      }

      // 3. USER
      messages.push({
        role: 'user',
        content: userMessage,
      });

      const model =
        typeof options.model === 'string' && options.model.trim()
          ? options.model.trim()
          : config.model;
      const maxCompletionTokens =
        typeof options.maxCompletionTokens === 'number' && options.maxCompletionTokens > 0
          ? options.maxCompletionTokens
          : config.maxTokens || 2000;

      const body = {
        model,
        messages,
        max_completion_tokens: maxCompletionTokens,
      };

      // Nota: o endpoint /v1/chat/completions não aceita o parâmetro "reasoning" (400 Unknown parameter).
      // Modelos gpt-5* podem usar parte do orçamento em raciocínio interno — quem chama deve pedir max_completion_tokens alto.

      // Enviar para OpenAI
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        const errorMessage = errorData.error?.message || errorData.message || 'Erro desconhecido';
        throw new Error(`OpenAI respondeu ${response.status}: ${errorMessage}`);
      }

      const data = await response.json();
      const choice = data?.choices?.[0];
      const msg = choice?.message;
      const resposta = normalizarConteudoMensagemOpenAI(msg?.content);
      const usage = data?.usage || null;

      if (!String(resposta || '').trim()) {
        const refusal = msg?.refusal;
        const fr = choice?.finish_reason;
        if (refusal) {
          throw new Error(`IA recusou a resposta: ${refusal}`);
        }
        let extra = '';
        if (modeloOpenaiComRaciocinio(model)) {
          extra =
            ' Em gpt-5*, reasoning_tokens podem consumir todo o limite: suba OPENAI_LEIS_MAPA_GPT5_MIN_TOKENS (padrao 56000 no treino) ou OPENAI_LEIS_MAPA_MAX_TOKENS; ou use OPENAI_LEIS_MAPA_MODEL=gpt-4o-mini.';
        }
        throw new Error(
          `Resposta vazia da IA (finish_reason=${fr || '?'}, modelo=${model}).${extra} usage=${JSON.stringify(usage)}`
        );
      }

      return { content: resposta, usage };
    } catch (error) {
      throw error;
    }
  }

  /**
   * Lista providers disponíveis
   */
  getProvidersDisponiveis() {
    return Object.entries(this.providers)
      .filter(([_, config]) => config.enabled)
      .map(([name, config]) => ({
        name,
        model: config.model || 'configurado',
        enabled: config.enabled,
      }));
  }

  /**
   * Valida se provider está disponível
   */
  isProviderDisponivel(provider) {
    return this.providers[provider]?.enabled || false;
  }

  /**
   * Retorna provider padrão
   */
  getDefaultProvider() {
    return this.defaultProvider;
  }

  /**
   * Define provider padrão
   */
  setDefaultProvider(provider) {
    if (!this.isProviderDisponivel(provider)) {
      throw new Error(`Provider "${provider}" não está disponível`);
    }
    this.defaultProvider = provider;
  }
}

// Singleton
const iaProvider = new IAProvider();
iaProvider.listarBaseEnviada = listarBaseEnviada;
module.exports = iaProvider;
