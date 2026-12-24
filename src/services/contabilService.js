/**
 * 🔐 SERVIÇO CENTRALIZADO DE API
 * Todas as requisições passam por aqui
 * Em produção usa same-origin; em dev local usa localhost:1201 (start.sh)
 */

import { resolveApiBaseUrl } from '@/utils/apiUrl';
import { parseFilenameFromContentDisposition } from '@/utils/nomeArquivoFiscal';
import { notificarGastoSerproDaResposta } from '@/lib/serproGastoToast';
import { notificarToast } from '@/components/Toast/Toast';
import {
  CACHE_SOFT_TTL_MS,
  CACHE_HARD_TTL_MS,
  CachePrefix,
  keyQuadro,
  keyEmpresaDetalhes,
  keyEmpresaCertificado,
  keyFaturamentoMes,
  keyFaturamentoAnalitico,
  keyFaturamentoCurvas,
  keyReformaDocumentoHtml,
  keyReformaDocumentoV3Html,
  keyReformaMeiDocumentoHtml,
  keyReformaComunicadoHtml,
  keyDasPainel,
  keyDasExtrato,
  keyPgdasDeclaracao,
  keyApuracaoSalva,
  keyDctfwebStatus,
  keyMitLista,
  keyMitConsulta,
  keyAuditoriaLp,
  keyAuditoriaSn,
  keySitfis,
  keyCaixaPostalResumo,
  keyCaixaPostalLista,
  keyCaixaPostalDetalhe,
  keyContab,
  keyPgdasPerfil,
  keyEsocialSocios,
  keyEsocialSocio,
  keyEsocialProlabore,
  keyEsocialPipeline,
  keyObrigacoesMes,
  keyDashboardAgenda,
  keyFaturamentoResumoCarteira,
  invalidateAfterEmpresaMutation,
  invalidateAfterFaturamentoMutation,
  invalidateAfterDasMutation,
  invalidateAfterApuracaoMutation,
  invalidateAfterContabilidadeMutation,
  invalidateAfterQuadroMutation,
  invalidateAfterEsocialMutation,
  invalidateCarteiras,
} from '@/services/cacheRegistry';

// 🗄️ Cache local da lista de empresas (stale-while-revalidate).
// Empresas mudam pouco — servimos do cache na hora e revalidamos em background,
// evitando rebater /api/empresas (e a API Serpro por trás) a cada troca de tela.
const EMPRESAS_CACHE_KEY = 'ci-empresas-cache';
const EMPRESAS_TTL_SOFT = 45 * 1000;            // > 45s: revalida em background
const EMPRESAS_TTL_HARD = 24 * 60 * 60 * 1000;  // > 24h: busca e espera (muito velho)

class ContabilService {
  constructor() {
    this._empresasCache = null;     // { data: Array, ts: number }
    this._empresasInflight = null;  // dedupe de fetch concorrente
    this._cache = {};               // cache genérico de leitura: key -> { data, ts }
    this._inflight = {};            // dedupe por key
  }

  get baseURL() {
    return resolveApiBaseUrl();
  }

  _tenantCacheScope() {
    if (typeof window === 'undefined') return 'server';
    try {
      if (/^(localhost|127\.0\.0\.1)$/.test(window.location.hostname)) {
        return localStorage.getItem('ci-dev-tenant-slug') || 'local';
      }
      return window.location.hostname || 'browser';
    } catch (_) {
      return 'browser';
    }
  }

  /**
   * Header do tenant escolhido no seletor de dev (localhost).
   *
   * Fora de localhost o backend resolve o tenant pelo subdomínio; em dev o host
   * é `localhost`, então sem este header `resolverTenant` cai no `DEV_TENANT` do
   * `.env` e a requisição chega a OUTRO escritório — o auth responde 403
   * `AUTH_TENANT_MISMATCH`. Todo fetch autenticado precisa passar por aqui.
   */
  _devTenantHeader() {
    if (typeof window === 'undefined') return {};
    try {
      if (!/^(localhost|127\.0\.0\.1)$/.test(window.location.hostname)) return {};
      const slug = localStorage.getItem('ci-dev-tenant-slug');
      return slug ? { 'X-Tenant-Slug': slug } : {};
    } catch (_) {
      return {};
    }
  }

  /** Authorization + tenant de dev. Base de qualquer fetch autenticado. */
  _authHeaders(extra = {}) {
    const token = this.getAuthToken();
    return {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...this._devTenantHeader(),
      ...(this._ambienteFiscal ? { 'X-CI-Ambiente': this._ambienteFiscal } : {}),
      ...extra,
    };
  }

  registrarAmbienteFiscal(ambiente) {
    if (!['mock', 'trial', 'producao'].includes(ambiente)) return;
    if (this._ambienteFiscal && this._ambienteFiscal !== ambiente) {
      this.clearTenantRuntimeCaches();
      window.location.reload();
      return;
    }
    this._ambienteFiscal = ambiente;
  }

  _storageCacheKey(key) {
    return `ci-cache:${this._tenantCacheScope()}:${this._ambienteFiscal || "inicial"}:${key}`;
  }

  _empresasStorageKey() {
    return `${EMPRESAS_CACHE_KEY}:${this._tenantCacheScope()}`;
  }

  // 🗄️ Cache genérico de leitura (stale-while-revalidate), por chave.
  _readCacheEntry(key) {
    if (this._cache[key]) return this._cache[key];
    if (typeof window === 'undefined' || !this._ambienteFiscal) return null;
    if (this._somenteMemoria(key)) {
      // Resíduo de versões anteriores que gravavam estas chaves em disco.
      try { localStorage.removeItem(this._storageCacheKey(key)); } catch (_) {}
      return null;
    }
    try {
      const raw = localStorage.getItem(this._storageCacheKey(key));
      if (raw) {
        const p = JSON.parse(raw);
        if (p && typeof p.ts === 'number' && 'data' in p) { this._cache[key] = p; return p; }
      }
    } catch (_) {}
    return null;
  }

  /**
   * Chaves que NÃO vão para o localStorage.
   *
   * São listas de trabalho grandes: extrato de um ano inteiro passa de 0,7 MB
   * e o limite da origem é ~5 MB. Pior que o tamanho é a persistência: se a
   * tela travar renderizando a lista, recarregar relê o mesmo payload do disco
   * e trava de novo — por 24 h, que é o TTL duro. Estas ficam só em memória.
   */
  _somenteMemoria(key) {
    return /:(extrato-sug|extrato-mov|lancamentos):/.test(`:${key}:`)
      || key.includes('extrato-sug')
      || key.includes('extrato-mov');
  }

  _writeCacheEntry(key, data) {
    const entry = { data, ts: Date.now() };
    this._cache[key] = entry;
    if (typeof window !== 'undefined' && this._ambienteFiscal && !this._somenteMemoria(key)) {
      try { localStorage.setItem(this._storageCacheKey(key), JSON.stringify(entry)); } catch (_) {}
    }
  }

  _removeCacheEntry(key) {
    delete this._cache[key];
    if (typeof window !== 'undefined') {
      try { localStorage.removeItem(this._storageCacheKey(key)); } catch (_) {}
    }
  }

  /** Leitura síncrona SÓ da memória — segura p/ inicializar useState (sem mismatch de hidratação). */
  getCachedMemory(key) {
    return this._cache[key] ? this._cache[key].data : null;
  }

  /** Leitura síncrona memória + localStorage — usar só em componentes client-side. */
  getCacheData(key) {
    const entry = this._readCacheEntry(key);
    return entry ? entry.data : null;
  }

  /** Empresas em cache (memória) — getter síncrono p/ render instantâneo. */
  getEmpresasMemory() {
    return this._empresasCache ? this._empresasCache.data : null;
  }

  invalidateCache(prefix) {
    Object.keys(this._cache).forEach((k) => { if (k.startsWith(prefix)) delete this._cache[k]; });
    if (typeof window !== 'undefined') {
      try {
        const rm = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.startsWith(this._storageCacheKey(prefix))) rm.push(k);
        }
        rm.forEach((k) => localStorage.removeItem(k));
      } catch (_) {}
    }
  }

  _fetchInto(key, fetcher, { replace = false } = {}) {
    if (!replace && this._inflight[key]) return this._inflight[key];
    const p = (async () => {
      try {
        const data = await fetcher();
        // Só grava se ainda for o fetch vigente (force não deixa o antigo sobrescrever).
        if (this._inflight[key] === p) this._writeCacheEntry(key, data);
        return data;
      } finally {
        if (this._inflight[key] === p) delete this._inflight[key];
      }
    })();
    this._inflight[key] = p;
    return p;
  }

  async _cachedGet(key, fetcher, { onRevalidate, softTtl = CACHE_SOFT_TTL_MS, hardTtl = CACHE_HARD_TTL_MS, force = false } = {}) {
    if (force) {
      this._removeCacheEntry(key);
      return this._fetchInto(key, fetcher, { replace: true });
    }
    const entry = this._readCacheEntry(key);
    if (!entry || (Date.now() - entry.ts) > hardTtl) {
      return this._fetchInto(key, fetcher);
    }
    if ((Date.now() - entry.ts) > softTtl && !this._inflight[key]) {
      const prev = entry.data;
      this._fetchInto(key, fetcher)
        .then((fresh) => {
          if (typeof onRevalidate === 'function' && JSON.stringify(prev) !== JSON.stringify(fresh)) onRevalidate(fresh);
        })
        .catch(() => {});
    }
    return entry.data;
  }

  // 🔐 Gerenciamento de Token JWT
  getAuthToken() {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('auth_token');
    }
    return null;
  }

  setAuthToken(token) {
    if (typeof window !== 'undefined') {
      localStorage.setItem('auth_token', token);
    }
  }

  removeAuthToken() {
    if (typeof window !== 'undefined') {
      localStorage.removeItem('auth_token');
      localStorage.removeItem('auth_user');
      localStorage.removeItem(this._empresasStorageKey());
    }
    this._empresasCache = null;
    this._empresasInflight = null;
  }

  /** Troca de tenant: nenhum payload do banco anterior pode sobreviver no browser. */
  clearTenantRuntimeCaches() {
    this._empresasCache = null;
    this._empresasInflight = null;
    this._cache = {};
    this._inflight = {};
    this._ambienteFiscal = null;
    if (typeof window === 'undefined') return;
    try {
      const remover = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (
          key
          && (
            key === EMPRESAS_CACHE_KEY
            || key.startsWith(`${EMPRESAS_CACHE_KEY}:`)
            || key.startsWith('ci-cache:')
            || key === 'ci-marca-cache'
            || key.startsWith('ci-marca-cache:')
          )
        ) {
          remover.push(key);
        }
      }
      remover.forEach((key) => localStorage.removeItem(key));
    } catch (_) {}
  }

  isAuthenticated() {
    return !!this.getAuthToken();
  }

  // 🛡️ Método base para requisições
  async makeRequest(endpoint, options = {}) {
    try {
      const url = `${this.baseURL}${endpoint}`;
      // Authorization e X-Tenant-Slug vêm por último: quem chama não os sobrescreve.
      const headers = {
        'Content-Type': 'application/json',
        ...options.headers,
        ...this._authHeaders(),
      };

      const response = await fetch(url, {
        ...options,
        headers,
      });

      // Toast de custo Serpro (headers X-Serpro-*) — além da badge do header.
      try {
        notificarGastoSerproDaResposta(response);
      } catch {
        /* nunca quebra a request */
      }
      
      // Se for 204 No Content, retornar objeto vazio
      if (response.status === 204) {
        return {};
      }

      const text = await response.text();
      let data = {};
      if (text && text.trim()) {
        try {
          data = JSON.parse(text);
        } catch (_) {
          if (response.status === 413) {
            throw new Error(
              'Arquivo/lote grande demais para o servidor (413). O sistema já grava em partes — tente de novo; se persistir, avise o suporte.'
            );
          }
          throw new Error(response.ok ? 'Resposta inválida do servidor' : `Erro ${response.status}: ${text.slice(0, 100)}`);
        }
      }
      
      if (!response.ok) {
        const msg = data.error || data.message || 'Erro na requisição';
        if (data.code === 'SERPRO_INDISPONIVEL') {
          notificarToast(msg, 'indisponivel');
        }
        const isTokenError =
          response.status === 401 ||
          /token\s*(expirado|inv[aá]lido)|n[aã]o\s*(fornecido|autenticado)|unauthorized/i.test(
            String(msg)
          );
        if (isTokenError) {
          this.removeAuthToken();
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('auth:logout'));
          }
          const err = new Error(msg);
          err.isAuthError = true;
          throw err;
        }
        const err = new Error(msg);
        if (data.validacao) err.validacao = data.validacao;
        if (data.code) err.code = data.code;
        if (data.codigo) err.codigo = data.codigo;
        err.data = data;
        err.status = response.status;
        err.notificadoGlobalmente = data.code === 'SERPRO_INDISPONIVEL';
        throw err;
      }
      
      return data;
      
    } catch (error) {
      const msg = error?.message || String(error);
      if (error?.name === 'TypeError' || msg?.includes('Failed to fetch')) {
        throw new Error('Erro de conexão. Verifique se o backend está rodando em ' + this.baseURL);
      }
      throw error;
    }
  }

  // ⚖️ Reforma Tributária — simulação Simples normal × híbrido
  async simularReforma(payload) {
    return this.makeRequest('/api/reforma/simular', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }
  async getReformaParametros() {
    return this.makeRequest('/api/reforma/parametros');
  }
  async simularReformaLucroPresumido(empresaId, payload = {}) {
    const params = new URLSearchParams();
    const mes = payload.mesReferencia != null
      ? String(payload.mesReferencia).replace(/\D/g, '') : '';
    if (/^\d{6}$/.test(mes)) params.set('mesReferencia', mes);
    const q = params.toString() ? `?${params.toString()}` : '';
    return this.makeRequest(`/api/reforma/empresa/${empresaId}/lucro-presumido/simular${q}`, {
      method: 'POST',
      body: JSON.stringify({
        issPercentual: payload.issPercentual ?? null,
        icmsValor: payload.icmsValor ?? null,
        ipiValor: payload.ipiValor ?? null,
      }),
    });
  }
  async getReformaDadosEmpresa(empresaId, anexo) {
    const q = anexo ? `?anexo=${encodeURIComponent(anexo)}` : '';
    return this.makeRequest(`/api/reforma/empresa/${empresaId}/dados${q}`);
  }
  async salvarReformaConfig(empresaId, payload) {
    return this.makeRequest(`/api/reforma/empresa/${empresaId}/config`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }
  async getCnpjTechConfig(empresaId) {
    return this.makeRequest(`/api/reforma/empresa/${empresaId}/cnpj-tech`);
  }
  async salvarCnpjTechConfig(empresaId, payload) {
    return this.makeRequest(`/api/reforma/empresa/${empresaId}/cnpj-tech`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }
  async getCnpjTecnicoCatalogos(empresaId) {
    return this.makeRequest(`/api/reforma/empresa/${empresaId}/cnpj-tecnico/catalogos`);
  }
  async simularCnpjTecnico(empresaId, payload) {
    return this.makeRequest(`/api/reforma/empresa/${empresaId}/cnpj-tecnico/simular`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }
  /** PDF "Carta + Análise" da reforma pronto para enviar ao cliente (Simples ou Lucro Presumido).
   * @param {string|string[]} [anexoRelatorio='auto'] — auto | II | II,III | ['II','III']
   * @param {{ mesReferencia?: string|null }} [opts]
   */
  async baixarReformaDocumento(empresaId, anexoRelatorio = 'auto', opts = {}) {
    const raw = Array.isArray(anexoRelatorio)
      ? anexoRelatorio.join(',')
      : String(anexoRelatorio || 'auto');
    const params = new URLSearchParams();
    params.set('_', String(Date.now()));
    if (raw && raw !== 'auto') params.set('anexoRelatorio', raw);
    const mes = opts.mesReferencia != null ? String(opts.mesReferencia).replace(/\D/g, '') : '';
    if (/^\d{6}$/.test(mes)) params.set('mesReferencia', mes);
    if (opts.includeAuditoria) params.set('includeAuditoria', '1');
    const url = `${this.baseURL}/api/reforma/empresa/${empresaId}/documento?${params.toString()}`;
    try {
      const { blob, nomeArquivo } = await this._fetchPdfBlob(url);
      return { blob, filename: nomeArquivo || `reforma-${empresaId}.pdf` };
    } catch (e) {
      const msg = String(e?.message || e || '');
      if (/failed to fetch|networkerror|load failed|erro de conexão/i.test(msg)) {
        throw new Error(
          `Falha de rede ao baixar o PDF (${this.baseURL}). Confirme o backend em :1201 e faça logout/login.`
        );
      }
      throw e;
    }
  }

  /** HTML do relatório Reforma. v2 = documento completo (preview em iframe); legado = fragmento .rt-doc. Cache SWR. */
  async getReformaDocumentoHtml(empresaId, anexoRelatorio = 'auto', opts = {}) {
    const { force = false, onRevalidate, mesReferencia = null, includeAuditoria = false } = opts;
    const raw = Array.isArray(anexoRelatorio)
      ? anexoRelatorio.join(',')
      : String(anexoRelatorio || 'auto');
    const params = new URLSearchParams();
    if (raw && raw !== 'auto') params.set('anexoRelatorio', raw);
    const mes = mesReferencia != null ? String(mesReferencia).replace(/\D/g, '') : '';
    if (/^\d{6}$/.test(mes)) params.set('mesReferencia', mes);
    if (includeAuditoria) params.set('includeAuditoria', '1');
    const q = params.toString() ? `?${params.toString()}` : '';
    return this._cachedGet(
      keyReformaDocumentoHtml(empresaId, raw, mesReferencia, includeAuditoria),
      () => this.makeRequest(`/api/reforma/empresa/${empresaId}/documento-html${q}`),
      { force, onRevalidate }
    );
  }

  getReformaDocumentoHtmlCache(empresaId, anexoRelatorio = 'auto', mesReferencia = null, includeAuditoria = false) {
    return this.getCacheData(keyReformaDocumentoHtml(empresaId, anexoRelatorio, mesReferencia, includeAuditoria));
  }

  /** Limpa cache do preview HTML da Reforma (todas as chaves da empresa). */
  invalidateReformaDocumentoHtml(empresaId) {
    this.invalidateCache(`${CachePrefix.REFORMA}${empresaId}:`);
  }

  /** HTML da 3.001. `modo` decide o que o servidor devolve: 'tela' = fragmento, 'pdf' = documento. */
  async getReformaDocumentoV3Html(empresaId, opts = {}) {
    const { modo = 'tela', formato = 'detalhado', mesReferencia = null, empresaFilialId = null,
      includeLucroPresumido = false, force = false, onRevalidate } = opts;
    const params = new URLSearchParams({ modo, formato });
    const mes = mesReferencia != null ? String(mesReferencia).replace(/\D/g, '') : '';
    if (/^\d{6}$/.test(mes)) params.set('mesReferencia', mes);
    const filial = Number(empresaFilialId);
    if (Number.isInteger(filial) && filial > 0) params.set('empresaFilialId', String(filial));
    if (includeLucroPresumido) params.set('includeLucroPresumido', '1');
    const key = keyReformaDocumentoV3Html(empresaId, modo, mesReferencia, formato, empresaFilialId,
      includeLucroPresumido);
    const endpoint = `/api/reforma/empresa/${empresaId}/documento-html-v3?${params.toString()}`;
    const endpointRecarregar = `/api/reforma/empresa/${empresaId}/documento-html-v3/recarregar?${params.toString()}`;
    const buscar = async () => {
      let rel = await this.makeRequest(force ? endpointRecarregar : endpoint, { method: force ? 'POST' : 'GET' });
      const limite = Date.now() + (30 * 60 * 1000);
      while (rel?.status === 'fila' || rel?.status === 'processando') {
        if (Date.now() > limite) throw new Error('A análise continua processando. Você pode sair da tela e voltar depois.');
        await new Promise((resolve) => setTimeout(resolve, 1500));
        rel = await this.makeRequest(endpoint);
      }
      if (rel?.status === 'erro') throw new Error(rel.erro || 'Falha ao fabricar a análise da Reforma.');
      // Validar antes de gravar no cache e antes do callback SWR, não só no retorno inicial.
      if (!this._reformaDocumentoV3ModoValido(rel, modo)) {
        throw new Error(`Documento V3 inválido para o modo ${modo}. Recarregue o relatório.`);
      }
      return rel;
    };
    // Descarta entradas antigas incompatíveis antes de iniciar a leitura/revalidação.
    this.getReformaDocumentoV3HtmlCache(empresaId, modo, mesReferencia, formato, empresaFilialId,
      includeLucroPresumido);
    return this._cachedGet(key, buscar, { force, onRevalidate });
  }

  getReformaDocumentoV3HtmlCache(empresaId, modo = 'tela', mesReferencia = null, formato = 'detalhado',
    empresaFilialId = null, includeLucroPresumido = false) {
    const key = keyReformaDocumentoV3Html(empresaId, modo, mesReferencia, formato, empresaFilialId,
      includeLucroPresumido);
    const rel = this.getCacheData(key);
    if (rel && !this._reformaDocumentoV3ModoValido(rel, modo)) {
      this._removeCacheEntry(key);
      return null;
    }
    return rel;
  }

  _reformaDocumentoV3ModoValido(rel, modo) {
    const html = String(rel?.html || '');
    if (!html) return false;
    if (modo === 'pdf') {
      return /<!doctype html>/i.test(html) && /<style[\s>]/i.test(html)
        && /class="rt3-marca-dagua"/i.test(html) && /class="rt3-doc rt3-doc--pdf"/i.test(html);
    }
    return !/<!doctype|<style|rt3-marca-dagua/i.test(html)
      && /class="rt3-doc"/i.test(html);
  }

  invalidateReformaDocumentoV3Html(empresaId) {
    this.invalidateCache(`${CachePrefix.REFORMA}${empresaId}:doc-v3:`);
  }

  async baixarReformaDocumentoV3(empresaId, opts = {}) {
    const params = new URLSearchParams({ _: String(Date.now()) });
    params.set('formato', opts.formato || 'detalhado');
    const mes = opts.mesReferencia != null ? String(opts.mesReferencia).replace(/\D/g, '') : '';
    if (/^\d{6}$/.test(mes)) params.set('mesReferencia', mes);
    const filial = Number(opts.empresaFilialId);
    if (Number.isInteger(filial) && filial > 0) params.set('empresaFilialId', String(filial));
    if (opts.includeLucroPresumido) params.set('includeLucroPresumido', '1');
    const url = `${this.baseURL}/api/reforma/empresa/${empresaId}/documento-v3?${params.toString()}`;
    const { blob, nomeArquivo } = await this._fetchPdfBlob(url);
    return { blob, filename: nomeArquivo || `diagnostico-reforma-tributaria-${empresaId}.pdf` };
  }

  async getReformaAuditoriaResumo(empresaId, opts = {}) {
    const params = new URLSearchParams();
    const mes = opts.mesReferencia != null ? String(opts.mesReferencia).replace(/\D/g, '') : '';
    if (/^\d{6}$/.test(mes)) params.set('mesReferencia', mes);
    const q = params.toString() ? `?${params.toString()}` : '';
    return this.makeRequest(`/api/reforma/empresa/${empresaId}/auditoria-resumo${q}`, {
      method: opts.preparar ? 'POST' : 'GET',
    });
  }

  /** Preview HTML do comunicado de estratégias (Simples híbrido). */
  async getReformaComunicadoHtml(empresaId, opts = {}) {
    const { force = false, onRevalidate } = opts;
    return this._cachedGet(
      keyReformaComunicadoHtml(empresaId),
      () => this.makeRequest(`/api/reforma/empresa/${empresaId}/comunicado-html`),
      { force, onRevalidate }
    );
  }

  getReformaComunicadoHtmlCache(empresaId) {
    return this.getCacheData(keyReformaComunicadoHtml(empresaId));
  }

  async baixarReformaComunicado(empresaId) {
    const url = `${this.baseURL}/api/reforma/empresa/${empresaId}/comunicado?_=${Date.now()}`;
    try {
      const { blob, nomeArquivo } = await this._fetchPdfBlob(url);
      return { blob, filename: nomeArquivo || `reforma-comunicado-${empresaId}.pdf` };
    } catch (e) {
      const msg = String(e?.message || e || '');
      if (/failed to fetch|networkerror|load failed|erro de conexão/i.test(msg)) {
        throw new Error(
          `Falha de rede ao baixar o comunicado (${this.baseURL}). Confirme o backend em :1201 e faça logout/login.`
        );
      }
      throw e;
    }
  }

  /** Comunicado MEI (preview HTML). */
  async getReformaMeiDocumentoHtml(empresaId, opts = {}) {
    const { force = false, onRevalidate } = opts;
    return this._cachedGet(
      keyReformaMeiDocumentoHtml(empresaId),
      () => this.makeRequest(`/api/reformamei/empresa/${empresaId}/documento-html`),
      { force, onRevalidate }
    );
  }

  getReformaMeiDocumentoHtmlCache(empresaId) {
    return this.getCacheData(keyReformaMeiDocumentoHtml(empresaId));
  }

  async baixarReformaMeiDocumento(empresaId) {
    const url = `${this.baseURL}/api/reformamei/empresa/${empresaId}/documento?_=${Date.now()}`;
    try {
      const { blob, nomeArquivo } = await this._fetchPdfBlob(url);
      return { blob, filename: nomeArquivo || `reforma-mei-${empresaId}.pdf` };
    } catch (e) {
      const msg = String(e?.message || e || '');
      if (/failed to fetch|networkerror|load failed|erro de conexão/i.test(msg)) {
        throw new Error('Falha de conexão ao gerar o PDF do comunicado MEI. Tente novamente.');
      }
      throw e;
    }
  }

  async getReformaMeiDados(empresaId) {
    return this.makeRequest(`/api/reformamei/empresa/${empresaId}/dados`);
  }

  /** JSON do mesmo motor do PDF — uso opcional / legado. */
  async getReformaRelatorio(empresaId, anexoRelatorio = 'auto', opts = {}) {
    const raw = Array.isArray(anexoRelatorio)
      ? anexoRelatorio.join(',')
      : String(anexoRelatorio || 'auto');
    const params = new URLSearchParams();
    params.set('_', String(Date.now()));
    if (raw && raw !== 'auto') params.set('anexoRelatorio', raw);
    const mes = opts.mesReferencia != null ? String(opts.mesReferencia).replace(/\D/g, '') : '';
    if (/^\d{6}$/.test(mes)) params.set('mesReferencia', mes);
    const q = params.toString() ? `?${params.toString()}` : '';
    return this.makeRequest(`/api/reforma/empresa/${empresaId}/relatorio${q}`);
  }

  // 🔎 Auditoria Fiscal — tipagem A/B/C das notas
  async getAuditoriaFiscal(empresaId) {
    return this.makeRequest(`/api/auditoria-fiscal/empresa/${empresaId}`);
  }

  /** PDF laudo Auditoria Fiscal (cores/marca do escritório). */
  async baixarAuditoriaFiscalDocumento(empresaId) {
    const url = `${this.baseURL}/api/auditoria-fiscal/empresa/${empresaId}/documento?_=${Date.now()}`;
    try {
      const { blob, nomeArquivo } = await this._fetchPdfBlob(url);
      return { blob, filename: nomeArquivo || `auditoria-fiscal-${empresaId}.pdf` };
    } catch (e) {
      const msg = String(e?.message || e || '');
      if (/failed to fetch|networkerror|load failed|erro de conexão/i.test(msg)) {
        throw new Error(
          `Falha de rede ao baixar o PDF (${this.baseURL}). Confirme o backend em :1201 e faça logout/login.`
        );
      }
      throw e;
    }
  }

  // 🤖 CHAT IA
  async getChatConsumo() {
    return this.makeRequest('/api/auth/consumo', { method: 'GET' });
  }

  // 🏢 EMPRESAS — com cache local (ver constantes no topo do arquivo)
  _hydrateEmpresasCache() {
    if (this._empresasCache || typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(this._empresasStorageKey());
      if (raw) {
        const p = JSON.parse(raw);
        if (p && Array.isArray(p.data) && typeof p.ts === 'number') {
          this._empresasCache = p;
        }
      }
    } catch (_) {}
  }

  _setEmpresasCache(data) {
    this._empresasCache = { data, ts: Date.now() };
    if (typeof window !== 'undefined') {
      try { localStorage.setItem(this._empresasStorageKey(), JSON.stringify(this._empresasCache)); } catch (_) {}
    }
  }

  invalidateEmpresas() {
    this._empresasCache = null;
    this._empresasInflight = null;
    if (typeof window !== 'undefined') {
      try { localStorage.removeItem(this._empresasStorageKey()); } catch (_) {}
    }
  }

  async _fetchEmpresasFresh() {
    if (this._empresasInflight) return this._empresasInflight;
    this._empresasInflight = (async () => {
      try {
        const data = await this.makeRequest('/api/empresas', { method: 'GET' });
        const arr = Array.isArray(data) ? data : (data?.empresas || []);
        this._setEmpresasCache(arr);
        return arr;
      } finally {
        this._empresasInflight = null;
      }
    })();
    return this._empresasInflight;
  }

  async _revalidateEmpresas(onRevalidate) {
    if (this._empresasInflight) return;
    try {
      const prev = this._empresasCache?.data;
      const fresh = await this._fetchEmpresasFresh();
      if (typeof onRevalidate === 'function' && JSON.stringify(prev) !== JSON.stringify(fresh)) {
        onRevalidate(fresh);
      }
    } catch (_) {}
  }

  /**
   * Lista de empresas com cache local.
   * - 1ª vez na sessão: busca e espera. Próximas navegações: instantâneo do cache.
   * - Cache > 45s: serve o cache na hora e revalida em background. Se `onRevalidate`
   *   for passado e os dados mudarem, ele recebe a lista nova (atualiza a tela).
   * - `force: true` ignora o cache.
   */
  async getEmpresas({ force = false, onRevalidate } = {}) {
    this._hydrateEmpresasCache();
    const cache = this._empresasCache;

    if (force || !cache) {
      return this._fetchEmpresasFresh();
    }

    const age = Date.now() - cache.ts;
    if (age > EMPRESAS_TTL_HARD) {
      return this._fetchEmpresasFresh();
    }
    if (age > EMPRESAS_TTL_SOFT) {
      this._revalidateEmpresas(onRevalidate); // não espera (stale-while-revalidate)
    }
    return cache.data;
  }

  async cadastrarEmpresa(payload) {
    const res = await this.makeRequest('/api/empresas', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    invalidateAfterEmpresaMutation(this, res?.id);
    return res;
  }

  /** Preview da relação de empresas (PDF) — não grava. */
  async empresasLotePreview(arquivoBase64, nome) {
    return this.makeRequest('/api/empresas/lote/preview', {
      method: 'POST',
      body: JSON.stringify({ arquivoBase64, nome }),
    });
  }

  /** Aplica lote: BrasilAPI + cadastro dos novos (+ nº pasta nos já existentes). */
  async empresasLoteAplicar(arquivoBase64, nome, { atualizarNumeros = true, quadro_id } = {}) {
    const res = await this.makeRequest('/api/empresas/lote/aplicar', {
      method: 'POST',
      body: JSON.stringify({ arquivoBase64, nome, atualizarNumeros, quadro_id }),
    });
    invalidateAfterEmpresaMutation(this, null);
    return res;
  }

  /** Cadastra uma empresa do preview (uma a uma).
   * fonte_cnpj: 'cnpja' (tempo real) | 'brasilapi' | 'cnpja_cache'
   */
  async empresasLoteAplicarUm({ cnpj, numero_empresa, nome_pdf, quadro_id, fonte_cnpj } = {}) {
    const res = await this.makeRequest('/api/empresas/lote/aplicar-um', {
      method: 'POST',
      body: JSON.stringify({ cnpj, numero_empresa, nome_pdf, quadro_id, fonte_cnpj }),
    });
    invalidateAfterEmpresaMutation(this, res?.empresa_id);
    return res;
  }

  async deleteEmpresa(id) {
    const res = await this.makeRequest(`/api/empresas/${id}`, {
      method: 'DELETE',
    });
    invalidateAfterEmpresaMutation(this, id);
    return res;
  }

  /**
   * Agregador do hub: 1 request traz empresa+certificado+apuração+dctfweb+auditoria+mit.
   * PRIMA o cache SWR sob as MESMAS chaves dos getters individuais → dentro do softTtl (45s)
   * os componentes leem daqui SEM rede (waterfall de ~13 requests cai para ~2). Se falhar,
   * não prima nada e cada componente busca individual como antes (fallback automático).
   * É best-effort: NUNCA lança para o chamador (um erro aqui não pode travar o hub).
   */
  async getEmpresaHubBootstrap(empresaId, ano, mes) {
    try {
      const q = ano && mes
        ? `?ano=${encodeURIComponent(ano)}&mes=${encodeURIComponent(mes)}`
        : (ano ? `?ano=${encodeURIComponent(ano)}` : '');
      const data = await this.makeRequest(`/api/fiscal/empresa-hub/${empresaId}${q}`, { method: 'GET' });
      if (!data || typeof data !== 'object') return null;
      const seed = (key, val) => { if (val !== undefined && val !== null) this._writeCacheEntry(key, val); };
      seed(keyEmpresaDetalhes(empresaId), data.empresa);
      seed(keyEmpresaCertificado(empresaId), data.certificado);
      if (ano) seed(keyMitLista(empresaId, ano, ''), data.mitLista);
      if (ano && mes) {
        seed(keyApuracaoSalva(empresaId, ano, mes), data.apuracaoSalva);
        seed(keyDctfwebStatus(empresaId, ano, mes), data.dctfwebStatus);
        seed(keyAuditoriaLp(empresaId, ano, mes), data.auditoriaLp);
      }
      return data;
    } catch (_) {
      return null; // fallback: componentes buscam individual
    }
  }

  async getEmpresaDetalhes(id, { force = false, onRevalidate } = {}) {
    return this._cachedGet(
      keyEmpresaDetalhes(id),
      () => this.makeRequest(`/api/empresas/${id}`, { method: 'GET' }),
      { force, onRevalidate }
    );
  }

  getEmpresaDetalhesCache(id) {
    return this.getCacheData(keyEmpresaDetalhes(id));
  }

  async updateEmpresa(id, payload) {
    const res = await this.makeRequest(`/api/empresas/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    invalidateAfterEmpresaMutation(this, id);
    return res;
  }

  async getCertificadoEmpresa(empresaId, { force = false, onRevalidate } = {}) {
    return this._cachedGet(
      keyEmpresaCertificado(empresaId),
      () => this.makeRequest(`/api/empresas/${empresaId}/certificado`, { method: 'GET' }),
      { force, onRevalidate }
    );
  }

  getCertificadoEmpresaCache(empresaId) {
    return this.getCacheData(keyEmpresaCertificado(empresaId));
  }

  async getModulosImplementacaoEmpresa(empresaId) {
    return this.makeRequest(`/api/empresas/${empresaId}/modulos-implementacao`, { method: 'GET' });
  }

  async salvarCertificadoEmpresa(empresaId, { pfxBase64, senha }) {
    const res = await this.makeRequest(`/api/empresas/${empresaId}/certificado`, {
      method: 'POST',
      body: JSON.stringify({ pfxBase64, senha }),
    });
    invalidateAfterEmpresaMutation(this, empresaId);
    return res;
  }

  async removerCertificadoEmpresa(empresaId) {
    const res = await this.makeRequest(`/api/empresas/${empresaId}/certificado`, { method: 'DELETE' });
    invalidateAfterEmpresaMutation(this, empresaId);
    return res;
  }

  async listarAnexosEmpresa(empresaId) {
    return this.makeRequest(`/api/empresas/${empresaId}/anexos`, { method: 'GET' });
  }

  async enviarAnexoEmpresa(empresaId, { filename, contentBase64, mimeType, descricao }) {
    return this.makeRequest(`/api/empresas/${empresaId}/anexos`, {
      method: 'POST',
      body: JSON.stringify({ filename, contentBase64, mimeType, descricao }),
    });
  }

  async downloadAnexoEmpresa(empresaId, anexoId) {
    const url = `${this.baseURL}/api/empresas/${empresaId}/anexos/${anexoId}/download`;
    const headers = this._authHeaders();
    const response = await fetch(url, { method: 'GET', headers });
    if (!response.ok) {
      let msg = 'Erro ao baixar anexo.';
      try {
        const j = await response.json();
        if (j.error) msg = j.error;
      } catch { /* ignore */ }
      throw new Error(msg);
    }
    const cd = response.headers.get('Content-Disposition') || '';
    const m = cd.match(/filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i);
    const filename = m ? decodeURIComponent(m[1] || m[2] || '') : 'anexo';
    return { blob: await response.blob(), filename };
  }

  async excluirAnexoEmpresa(empresaId, anexoId) {
    return this.makeRequest(`/api/empresas/${empresaId}/anexos/${anexoId}`, { method: 'DELETE' });
  }

  async getComentariosEmpresa(empresaId, { force = false, onRevalidate } = {}) {
    return this._cachedGet(
      `comentarios-empresa:${empresaId}`,
      () => this.makeRequest(`/api/empresas/${empresaId}/comentarios`, { method: 'GET' }),
      { force, onRevalidate }
    );
  }

  async getComentariosCartao(cartaoId, { force = false, onRevalidate } = {}) {
    return this._cachedGet(
      `comentarios-cartao:${cartaoId}`,
      () => this.makeRequest(`/api/quadro/cartoes/${cartaoId}/comentarios`, { method: 'GET' }),
      { force, onRevalidate }
    );
  }

  async getObrigacoesEmpresa(empresaId) {
    return this.makeRequest(`/api/empresas/${empresaId}/obrigacoes`, { method: 'GET' });
  }

  async getPgdasPerfil(empresaId, { force = false, onRevalidate } = {}) {
    return this._cachedGet(
      keyPgdasPerfil(empresaId),
      () => this.makeRequest(`/api/empresas/${empresaId}/pgdas-perfil`, { method: 'GET' }),
      { force, onRevalidate }
    );
  }

  getPgdasPerfilCache(empresaId) {
    return this.getCacheData(keyPgdasPerfil(empresaId));
  }

  async gerarEstudoPgdasPerfil(empresaId) {
    const res = await this.makeRequest(`/api/empresas/${empresaId}/pgdas-perfil/gerar-estudo`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    this.invalidateCache(keyPgdasPerfil(empresaId));
    return res;
  }

  async refinarEstudoPgdasPerfil(empresaId, observacao) {
    return this.makeRequest(`/api/empresas/${empresaId}/pgdas-perfil/refinar-estudo`, {
      method: 'POST',
      body: JSON.stringify({ observacao }),
    });
  }

  async salvarPgdasPerfil(empresaId, payload) {
    const res = await this.makeRequest(`/api/empresas/${empresaId}/pgdas-perfil`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    this.invalidateCache(keyPgdasPerfil(empresaId));
    return res;
  }

  /** IA: sugere idAtividade com base nas notas da competência. */
  async analisarPgdasAtividade(empresaId, periodoApuracao) {
    return this.makeRequest(`/api/empresas/${empresaId}/pgdas-atividade/analisar`, {
      method: 'POST',
      body: JSON.stringify({ periodoApuracao }),
    });
  }

  /** Aprova sugestão IA e salva no perfil PGDAS (tomadores + recorrência). */
  async aprovarPgdasAtividade(empresaId, periodoApuracao, sugestao) {
    return this.makeRequest(`/api/empresas/${empresaId}/pgdas-atividade/aprovar`, {
      method: 'POST',
      body: JSON.stringify({ periodoApuracao, sugestao }),
    });
  }

  async criarComentarioEmpresa(empresaId, conteudo) {
    const res = await this.makeRequest(`/api/empresas/${empresaId}/comentarios`, {
      method: 'POST',
      body: JSON.stringify({ conteudo }),
    });
    this.invalidateCache(`comentarios-empresa:${empresaId}`);
    return res;
  }

  async criarComentarioCartao(cartaoId, conteudo) {
    const res = await this.makeRequest(`/api/quadro/cartoes/${cartaoId}/comentarios`, {
      method: 'POST',
      body: JSON.stringify({ conteudo }),
    });
    this.invalidateCache(`comentarios-cartao:${cartaoId}`);
    return res;
  }

  async editarComentarioEmpresa(empresaId, comentarioId, conteudo) {
    const res = await this.makeRequest(`/api/empresas/${empresaId}/comentarios/${comentarioId}`, {
      method: 'PUT',
      body: JSON.stringify({ conteudo }),
    });
    this.invalidateCache(`comentarios-empresa:${empresaId}`);
    return res;
  }

  async editarComentarioCartao(cartaoId, comentarioId, conteudo) {
    const res = await this.makeRequest(`/api/quadro/cartoes/${cartaoId}/comentarios/${comentarioId}`, {
      method: 'PUT',
      body: JSON.stringify({ conteudo }),
    });
    this.invalidateCache(`comentarios-cartao:${cartaoId}`);
    return res;
  }

  async excluirComentarioEmpresa(empresaId, comentarioId) {
    const res = await this.makeRequest(`/api/empresas/${empresaId}/comentarios/${comentarioId}`, {
      method: 'DELETE',
    });
    this.invalidateCache(`comentarios-empresa:${empresaId}`);
    return res;
  }

  async excluirComentarioCartao(cartaoId, comentarioId) {
    const res = await this.makeRequest(`/api/quadro/cartoes/${cartaoId}/comentarios/${comentarioId}`, {
      method: 'DELETE',
    });
    this.invalidateCache(`comentarios-cartao:${cartaoId}`);
    return res;
  }

  // 📋 QUADRO EMPRESAS (Kanban)
  async getQuadro({ force = false, onRevalidate } = {}) {
    return this._cachedGet(
      keyQuadro(),
      () => this.makeRequest('/api/quadro', { method: 'GET' }),
      { force, onRevalidate }
    );
  }

  getQuadroCache() {
    return this.getCacheData(keyQuadro());
  }

  async moverCartaoQuadro(cartaoId, quadroId) {
    const res = await this.makeRequest('/api/quadro/mover', {
      method: 'PATCH',
      body: JSON.stringify({ cartao_id: cartaoId, quadro_id: quadroId }),
    });
    invalidateAfterQuadroMutation(this);
    return res;
  }

  async reordenarCartoes(quadroId, cartaoIds) {
    const res = await this.makeRequest(`/api/quadro/${quadroId}/cartoes`, {
      method: 'PATCH',
      body: JSON.stringify({ cartao_ids: cartaoIds }),
    });
    invalidateAfterQuadroMutation(this);
    return res;
  }

  async criarCartaoVazio(titulo, quadroId) {
    const res = await this.makeRequest('/api/quadro/cartoes', {
      method: 'POST',
      body: JSON.stringify({ titulo: titulo || 'Cartão sem título', quadro_id: quadroId }),
    });
    invalidateAfterQuadroMutation(this);
    return res;
  }

  async excluirCartao(cartaoId) {
    const res = await this.makeRequest(`/api/quadro/cartoes/${cartaoId}`, { method: 'DELETE' });
    invalidateAfterQuadroMutation(this);
    return res;
  }

  async getCartaoLivre(cartaoId) {
    return this.makeRequest(`/api/quadro/cartoes/${cartaoId}`, { method: 'GET' });
  }

  async atualizarCartaoLivre(cartaoId, dados) {
    const res = await this.makeRequest(`/api/quadro/cartoes/${cartaoId}`, {
      method: 'PATCH',
      body: JSON.stringify(dados || {}),
    });
    invalidateAfterQuadroMutation(this);
    return res;
  }

  async criarColuna(nome) {
    console.log('[ContabilService] criarColuna:', { nome });
    try {
      const result = await this.makeRequest('/api/quadro', {
        method: 'POST',
        body: JSON.stringify({ nome }),
      });
      console.log('[ContabilService] criarColuna OK:', result);
      invalidateAfterQuadroMutation(this);
      return result;
    } catch (err) {
      throw err;
    }
  }

  async atualizarColuna(colunaId, nome) {
    console.log('[ContabilService] atualizarColuna:', { colunaId, nome });
    try {
      const result = await this.makeRequest(`/api/quadro/${colunaId}`, {
        method: 'PATCH',
        body: JSON.stringify({ nome }),
      });
      console.log('[ContabilService] atualizarColuna OK:', result);
      invalidateAfterQuadroMutation(this);
      return result;
    } catch (err) {
      throw err;
    }
  }

  async reordenarColunas(ids) {
    const res = await this.makeRequest('/api/quadro/reordenar', {
      method: 'PATCH',
      body: JSON.stringify({ ids }),
    });
    invalidateAfterQuadroMutation(this);
    return res;
  }

  async getEtiquetas() {
    return this.makeRequest('/api/quadro/etiquetas', { method: 'GET' });
  }

  async criarEtiqueta(nome, cor = 'cinza') {
    return this.makeRequest('/api/quadro/etiquetas', {
      method: 'POST',
      body: JSON.stringify({ nome, cor }),
    });
  }

  async atualizarEtiqueta(id, nome, cor) {
    const body = {};
    if (nome !== undefined) body.nome = nome;
    if (cor !== undefined) body.cor = cor;
    return this.makeRequest(`/api/quadro/etiquetas/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  }

  async excluirEtiqueta(id) {
    return this.makeRequest(`/api/quadro/etiquetas/${id}`, { method: 'DELETE' });
  }

  async adicionarEtiquetaEmpresa(empresaId, etiquetaId) {
    const res = await this.makeRequest(`/api/quadro/empresas/${empresaId}/etiquetas/${etiquetaId}`, { method: 'POST' });
    invalidateAfterQuadroMutation(this);
    return res;
  }

  async adicionarEtiquetaCartao(cartaoId, etiquetaId) {
    const res = await this.makeRequest(`/api/quadro/cartoes/${cartaoId}/etiquetas/${etiquetaId}`, { method: 'POST' });
    invalidateAfterQuadroMutation(this);
    return res;
  }

  async removerEtiquetaEmpresa(empresaId, etiquetaId) {
    const res = await this.makeRequest(`/api/quadro/empresas/${empresaId}/etiquetas/${etiquetaId}`, { method: 'DELETE' });
    invalidateAfterQuadroMutation(this);
    return res;
  }

  async removerEtiquetaCartao(cartaoId, etiquetaId) {
    const res = await this.makeRequest(`/api/quadro/cartoes/${cartaoId}/etiquetas/${etiquetaId}`, { method: 'DELETE' });
    invalidateAfterQuadroMutation(this);
    return res;
  }

  async excluirColuna(colunaId) {
    console.log('[ContabilService] excluirColuna:', { colunaId });
    try {
      const result = await this.makeRequest(`/api/quadro/${colunaId}`, {
        method: 'DELETE',
      });
      console.log('[ContabilService] excluirColuna OK:', result);
      invalidateAfterQuadroMutation(this);
      return result;
    } catch (err) {
      throw err;
    }
  }

  // 🔍 RECEITA FEDERAL
  async consultarCNPJ(cnpj, { fonte_cnpj } = {}) {
    const q = fonte_cnpj ? `?fonte=${encodeURIComponent(fonte_cnpj)}` : '';
    return this.makeRequest(`/api/receita/cnpj/${cnpj}${q}`, {
      method: 'GET',
    });
  }

  /** Comprovante de Inscrição (PDF) — empresa nova sem consulta na BrasilAPI. */
  async consultarCnpjPdf(arquivoBase64, nome) {
    return this.makeRequest('/api/receita/cnpj-pdf', {
      method: 'POST',
      body: JSON.stringify({ arquivoBase64, nome }),
    });
  }

  // 📅 AGENDA
  async getAgenda() {
    return this.makeRequest('/api/agenda', {
      method: 'GET',
    });
  }

  /** Obrigações e/ou declarações do mês. origem: 'tributos' | 'declaracoes' | omitido (todos). */
  async getAgendaMes(year, month, origem) {
    const params = new URLSearchParams({ year: String(year), month: String(month) });
    if (origem) params.set('origem', origem);
    return this.makeRequest(`/api/agenda/mes?${params.toString()}`, { method: 'GET' });
  }

  // 🔍 CNAE
  async searchCNAE(query) {
    return this.makeRequest(`/api/cnae/search/${encodeURIComponent(query)}`, {
      method: 'GET',
    });
  }

  /** Anexos + Fator R por CNAE (base cnae_simples_completo). */
  async lookupCnaeAnexoSimples(codigos) {
    const lista = (Array.isArray(codigos) ? codigos : [codigos])
      .map((c) => String(c || '').replace(/\D/g, ''))
      .filter((c) => c.length >= 7);
    if (!lista.length) return { anexos: [], detalhes: [], semMatch: [] };
    const q = encodeURIComponent([...new Set(lista)].join(','));
    return this.makeRequest(`/api/cnae/anexo-simples?codigos=${q}`, { method: 'GET' });
  }

  // 🔐 AUTENTICAÇÃO
  async loginWithGoogle(idToken) {
    const data = await this.makeRequest('/api/auth/google/login', {
      method: 'POST',
      body: JSON.stringify({ idToken }),
    });
    
    if (data.token) {
      this.setAuthToken(data.token);
    }
    
    return data;
  }

  async logout() {
    try {
      await this.makeRequest('/api/auth/logout', {
        method: 'POST',
      });
    } catch (error) {
      // Ignorar erro de logout
    } finally {
      this.removeAuthToken();
    }
  }

  async getMe() {
    return this.makeRequest('/api/auth/me', {
      method: 'GET',
    });
  }

  async deleteAccount() {
    return this.makeRequest('/api/auth/delete-account', {
      method: 'DELETE',
    });
  }

  /** CPS — planos fixos */
  async getCpsPlans() {
    return this.makeRequest('/api/cps/plans', { method: 'GET' });
  }

  /** CPS — catálogo dos 5 serviços contratáveis pelo CPS Contador (cps_co). */
  async getCpsContadorServicos() {
    return this.makeRequest('/api/cps/contador-servicos', { method: 'GET' });
  }

  /** CPS — gera texto do contrato */
  async gerarCpsPreview(body) {
    return this.makeRequest('/api/cps/preview', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  /** CPS — PDF (blob) */
  async gerarCpsPdf(body) {
    const url = `${this.baseURL}/api/cps/pdf`;
    const headers = this._authHeaders({ 'Content-Type': 'application/json' });
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 90_000) : null;
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        ...(ctrl ? { signal: ctrl.signal } : {}),
      });
      const ct = response.headers.get('content-type') || '';
      if (!response.ok) {
        let msg = `Erro ${response.status}`;
        try {
          const t = await response.text();
          const j = t && JSON.parse(t);
          if (j?.error) msg = j.error;
        } catch (_) {
          /* ignore */
        }
        throw new Error(msg);
      }
      if (!ct.includes('application/pdf')) {
        const t = await response.text();
        try {
          const j = JSON.parse(t);
          throw new Error(j.error || 'Resposta inválida');
        } catch (e) {
          if (e.message && e.message !== 'Unexpected end of JSON input') throw e;
          throw new Error('O servidor não retornou PDF.');
        }
      }
      return response.blob();
    } catch (e) {
      if (e?.name === 'AbortError') {
        throw new Error('A exportação do PDF demorou demais. Tente de novo.');
      }
      throw e;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** Distrato (empresa × contador anterior) — texto */
  async gerarDistratoPreview(body) {
    return this.makeRequest('/api/distrato/preview', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  /** Distrato — PDF (blob) */
  async gerarDistratoPdf(body) {
    const url = `${this.baseURL}/api/distrato/pdf`;
    const headers = this._authHeaders({ 'Content-Type': 'application/json' });
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    const ct = response.headers.get('content-type') || '';
    if (!response.ok) {
      let msg = `Erro ${response.status}`;
      try {
        const t = await response.text();
        const j = t && JSON.parse(t);
        if (j?.error) msg = j.error;
      } catch (_) {
        /* ignore */
      }
      throw new Error(msg);
    }
    if (!ct.includes('application/pdf')) {
      const t = await response.text();
      try {
        const j = JSON.parse(t);
        throw new Error(j.error || 'Resposta inválida');
      } catch (e) {
        if (e.message && e.message !== 'Unexpected end of JSON input') throw e;
        throw new Error('O servidor não retornou PDF.');
      }
    }
    return response.blob();
  }

  /** Carta de solicitação de documentação (migração) — texto */
  async gerarCartaMigracaoPreview(body) {
    return this.makeRequest('/api/carta-migracao/preview', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  /** Carta documentação — PDF (blob) */
  async gerarCartaMigracaoPdf(body) {
    const url = `${this.baseURL}/api/carta-migracao/pdf`;
    const headers = this._authHeaders({ 'Content-Type': 'application/json' });
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    const ct = response.headers.get('content-type') || '';
    if (!response.ok) {
      let msg = `Erro ${response.status}`;
      try {
        const t = await response.text();
        const j = t && JSON.parse(t);
        if (j?.error) msg = j.error;
      } catch (_) {
        /* ignore */
      }
      throw new Error(msg);
    }
    if (!ct.includes('application/pdf')) {
      const t = await response.text();
      try {
        const j = JSON.parse(t);
        throw new Error(j.error || 'Resposta inválida');
      } catch (e) {
        if (e.message && e.message !== 'Unexpected end of JSON input') throw e;
        throw new Error('O servidor não retornou PDF.');
      }
    }
    return response.blob();
  }

  /** Serpro Integra Contador — configuração (sem chamar RFB). */
  async getFiscalSerproStatus() {
    return this.makeRequest('/api/fiscal/status', { method: 'GET' });
  }

  /** Situação fiscal (SITFIS) para empresa da carteira. */
  async consultarSituacaoFiscal(empresaId, { force = false, sync = false, onRevalidate } = {}) {
    return this._cachedGet(
      keySitfis(empresaId),
      () => this.makeRequest(`/api/fiscal/situacao/${empresaId}${sync ? '?sync=true' : ''}`, { method: 'GET' }),
      { force: force || sync, onRevalidate }
    );
  }

  getSituacaoFiscalCache(empresaId) {
    return this.getCacheData(keySitfis(empresaId));
  }

  /** Consumo estimado da API Serpro no dia (auditoria) — lê só o banco. */
  async getSerproConsumoHoje() {
    return this.makeRequest('/api/fiscal/serpro-consumo-hoje', { method: 'GET' });
  }

  /** Caixa Postal RFB — resumo (gate e-CAC). */
  async getCaixaPostalResumo(empresaId, { force = false, sync = false, onRevalidate } = {}) {
    return this._cachedGet(
      keyCaixaPostalResumo(empresaId),
      () => this.makeRequest(`/api/fiscal/caixa-postal/${empresaId}/resumo${sync ? '?sync=true' : ''}`, { method: 'GET' }),
      { force: force || sync, onRevalidate, softTtl: 15 * 1000 }
    );
  }

  invalidateCaixaPostal(empresaId) {
    this.invalidateCache(`${CachePrefix.CAIXA_POSTAL}${empresaId}:`);
  }

  async getCaixaPostalMensagens(empresaId, filtro = 'nao_lida', { force = false, sync = false, onRevalidate } = {}) {
    return this._cachedGet(
      keyCaixaPostalLista(empresaId, filtro),
      () => this.makeRequest(
        `/api/fiscal/caixa-postal/${empresaId}/mensagens?filtro=${encodeURIComponent(filtro)}${sync ? '&sync=true' : ''}`,
        { method: 'GET' }
      ),
      { force: force || sync, onRevalidate, softTtl: 15 * 1000 }
    );
  }

  async getCaixaPostalDetalhe(empresaId, isn, { force = true } = {}) {
    return this._cachedGet(
      keyCaixaPostalDetalhe(empresaId, isn),
      () => this.makeRequest(`/api/fiscal/caixa-postal/${empresaId}/mensagens/${encodeURIComponent(isn)}?cache=true`, {
        method: 'GET',
      }),
      { force, softTtl: 0, hardTtl: 5 * 60 * 1000 }
    );
  }

  async confirmarCaixaPostalLeitura(empresaId, isn) {
    const res = await this.makeRequest(
      `/api/fiscal/caixa-postal/${empresaId}/mensagens/${encodeURIComponent(isn)}/lida`,
      { method: 'POST' }
    );
    this.invalidateCache(`caixa:${empresaId}:`);
    return res;
  }

  /** Painel DAS Simples — declarações transmitidas + pagamentos por ano (AAAA). */
  async getDasPainel(empresaId, ano, { force = false, override = false, onRevalidate } = {}) {
    const qs =
      `ano=${encodeURIComponent(ano)}` +
      `${force ? '&sync=true' : ''}` +
      `${override ? '&confirmarSemProcuracao=true' : ''}`;
    return this._cachedGet(
      keyDasPainel(empresaId, ano),
      () => this.makeRequest(`/api/fiscal/das-painel/${empresaId}?${qs}`, { method: 'GET' }),
      { force, onRevalidate }
    );
  }

  /** Relê somente banco/cache do backend. Nunca envia sync=true e nunca chama o Serpro. */
  async atualizarDasPainelDoBanco(empresaId, ano) {
    return this._cachedGet(
      keyDasPainel(empresaId, ano),
      () => this.makeRequest(
        `/api/fiscal/das-painel/${empresaId}?ano=${encodeURIComponent(ano)}`,
        { method: 'GET' }
      ),
      { force: true }
    );
  }

  getDasPainelCache(empresaId, ano) {
    return this.getCacheData(keyDasPainel(empresaId, ano));
  }

  /** Extrato de um DAS pelo número do documento. */
  async getDasExtrato(empresaId, numeroDas, periodoApuracao = '', { force = false, onRevalidate } = {}) {
    const pa = periodoApuracao ? `&periodo=${encodeURIComponent(periodoApuracao)}` : '';
    return this._cachedGet(
      keyDasExtrato(empresaId, numeroDas, periodoApuracao),
      () => this.makeRequest(
        `/api/fiscal/das/${empresaId}/extrato?numeroDas=${encodeURIComponent(numeroDas)}${pa}&cache=true`,
        { method: 'GET' }
      ),
      { force, onRevalidate }
    );
  }

  /** Gera o DAS do Simples Nacional (PGDAS-D / GERARDAS12) — periodo no formato AAAAMM. */
  async gerarDas(empresaId, periodo) {
    // Ação explícita: reutiliza cache e permite emissão se a guia ainda não existe.
    const res = await this.makeRequest(`/api/fiscal/das/${empresaId}?periodo=${encodeURIComponent(periodo)}&cache=true`, { method: 'GET' });
    invalidateAfterDasMutation(this, empresaId);
    return res;
  }

  /** Declaração + recibo PGDAS-D do período (CONSULTIMADECREC14). */
  async getPgdasDeclaracaoRecibo(empresaId, periodo, { force = false, onRevalidate } = {}) {
    return this._cachedGet(
      keyPgdasDeclaracao(empresaId, periodo),
      () => this.makeRequest(
        `/api/fiscal/pgdas-declaracao/${empresaId}?periodo=${encodeURIComponent(periodo)}&cache=true`,
        { method: 'GET' }
      ),
      { force, onRevalidate }
    );
  }

  /** Guia DAS 1ª via — arquivo salvo na transmissão ou emissão Serpro. */
  async downloadPgdasGuia(empresaId, periodo) {
    const url = `${this.baseURL}/api/fiscal/pgdas-guia/${empresaId}?periodo=${encodeURIComponent(periodo)}&cache=true`;
    const response = await fetch(url, {
      method: 'GET',
      headers: this._authHeaders(),
    });
    if (!response.ok) {
      let msg = `Erro ${response.status}`;
      try {
        const t = await response.text();
        const j = t && JSON.parse(t);
        if (j?.error) msg = j.error;
      } catch (_) { /* ignore */ }
      throw new Error(msg);
    }
    const cd = response.headers.get('content-disposition') || '';
    const m = cd.match(/filename="?([^"]+)"?/i);
    const filename = m ? m[1] : null;
    return { blob: await response.blob(), filename };
  }

  /** Pré-preenche wizard PGDAS (faturamento do período e status). */
  async prepararPgdasDeclaracao(empresaId, periodo) {
    return this.makeRequest(
      `/api/fiscal/pgdas-preparar/${empresaId}?periodo=${encodeURIComponent(periodo)}`,
      { method: 'GET' }
    );
  }

  /** Receitas anteriores à opção pelo Simples — contexto + linhas salvas. */
  async getPgdasReceitasOpcao(empresaId) {
    return this.makeRequest(`/api/fiscal/pgdas/${empresaId}/receitas-opcao`, { method: 'GET' });
  }

  /** Salva receitas anteriores à opção (ano-calendário antes do SN). */
  async salvarPgdasReceitasOpcao(empresaId, linhas) {
    const res = await this.makeRequest(`/api/fiscal/pgdas/${empresaId}/receitas-opcao`, {
      method: 'PUT',
      body: JSON.stringify({ linhas }),
    });
    invalidateAfterDasMutation(this, empresaId);
    return res;
  }

  /** Folha (FS12) — 12 meses antes do PA (Fator R) — contexto + linhas salvas. */
  async getPgdasFolhaAnterior(empresaId, periodo) {
    return this.makeRequest(
      `/api/fiscal/pgdas/${empresaId}/folha-anterior?periodo=${encodeURIComponent(periodo)}`,
      { method: 'GET' }
    );
  }

  /** Salva a folha (FS12) dos 12 meses anteriores ao PA (Fator R). */
  async salvarPgdasFolhaAnterior(empresaId, linhas, periodo) {
    return this.makeRequest(`/api/fiscal/pgdas/${empresaId}/folha-anterior`, {
      method: 'PUT',
      body: JSON.stringify({ linhas, periodo }),
    });
  }

  /** Histórico de folha/pró-labore por ano-calendário (cadastro contínuo do Fator R). */
  async getPgdasFolhaHistorico(empresaId, ano) {
    const qs = ano ? `?ano=${encodeURIComponent(ano)}` : '';
    return this.makeRequest(`/api/fiscal/pgdas/${empresaId}/folha-historico${qs}`, { method: 'GET' });
  }

  /** Salva meses do histórico de folha/pró-labore (acumula, não apaga os demais). */
  async salvarPgdasFolhaHistorico(empresaId, linhas, ano) {
    return this.makeRequest(`/api/fiscal/pgdas/${empresaId}/folha-historico`, {
      method: 'PUT',
      body: JSON.stringify({ linhas, ano }),
    });
  }

  /** RBT12 — 12 meses antes do PA para TRANSDECLARACAO11. */
  async getPgdasReceitasBrutas(empresaId, periodo) {
    return this.makeRequest(
      `/api/fiscal/pgdas/${empresaId}/receitas-brutas?periodo=${encodeURIComponent(periodo)}`,
      { method: 'GET' }
    );
  }

  /** Regime de apuração SN — painel consulta (anos + opção vigente). Somente leitura. */
  async getPgdasRegimeApuracao(empresaId, ano, { sync = false } = {}) {
    const params = [];
    if (ano) params.push(`ano=${encodeURIComponent(ano)}`);
    if (sync) params.push('sync=true');
    const q = params.length ? `?${params.join('&')}` : '';
    return this.makeRequest(`/api/fiscal/pgdas/${empresaId}/regime-apuracao${q}`, { method: 'GET' });
  }

  /** Regime de apuração SN — consulta opção de um ano-calendário. Somente leitura. */
  async consultarPgdasRegimeApuracaoAno(empresaId, ano) {
    return this.makeRequest(
      `/api/fiscal/pgdas/${empresaId}/regime-apuracao/consulta?ano=${encodeURIComponent(ano)}`,
      { method: 'GET' }
    );
  }

  /** DEFIS — painel consulta (lista + última declaração do ano). Somente leitura. */
  async getPgdasDefis(empresaId, ano, { sync = false } = {}) {
    const params = [];
    if (ano) params.push(`ano=${encodeURIComponent(ano)}`);
    if (sync) params.push('sync=true');
    const q = params.length ? `?${params.join('&')}` : '';
    return this.makeRequest(`/api/fiscal/pgdas/${empresaId}/defis${q}`, { method: 'GET' });
  }

  /** DEFIS — recibo/declaração por ano ou número. Somente leitura. */
  async getPgdasDefisDocumentos(empresaId, { ano, numeroDeclaracao } = {}) {
    const params = new URLSearchParams();
    if (ano) params.set('ano', ano);
    if (numeroDeclaracao) params.set('numeroDeclaracao', numeroDeclaracao);
    params.set('cache', 'true'); // download: lê do banco; só chama Serpro no miss (repetições R$ 0)
    const q = params.toString();
    return this.makeRequest(
      `/api/fiscal/pgdas/${empresaId}/defis/documentos${q ? `?${q}` : ''}`,
      { method: 'GET' }
    );
  }

  /** DEFIS — rascunho automático (receita PGDAS/faturamento + pró-labore + sócios). */
  async prepararPgdasDefis(empresaId, ano) {
    const q = ano ? `?ano=${encodeURIComponent(ano)}` : '';
    return this.makeRequest(`/api/fiscal/pgdas/${empresaId}/defis/preparar${q}`, { method: 'GET' });
  }

  /** DEFIS — transmissão Serpro (TRANSDECLARACAO141). */
  async transmitirPgdasDefis(empresaId, rascunho) {
    return this.makeRequest(`/api/fiscal/pgdas/${empresaId}/defis/transmitir`, {
      method: 'POST',
      body: JSON.stringify({ rascunho }),
    });
  }

  /** Prévia ou transmissão PGDAS-D (TRANSDECLARACAO11). */
  async declararPgdas(empresaId, payload) {
    const res = await this.makeRequest(`/api/fiscal/pgdas-declarar/${empresaId}`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    invalidateAfterDasMutation(this, empresaId);
    return res;
  }

  /** PDF da prévia PGDAS-D (resumo + memória + valores devidos). */
  async gerarPgdasPreviaPdf(empresaId, payload) {
    const url = `${this.baseURL}/api/fiscal/pgdas-previa-pdf/${empresaId}`;
    const headers = this._authHeaders({ 'Content-Type': 'application/json' });
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const ct = response.headers.get('content-type') || '';
    if (!response.ok) {
      let msg = `Erro ${response.status}`;
      try {
        const t = await response.text();
        const j = t && JSON.parse(t);
        if (j?.error) msg = j.error;
      } catch (_) {
        /* ignore */
      }
      throw new Error(msg);
    }
    if (!ct.includes('application/pdf')) {
      throw new Error('Resposta inválida ao gerar PDF.');
    }
    const cd = response.headers.get('content-disposition') || '';
    const m = cd.match(/filename="?([^"]+)"?/i);
    const filename = m ? m[1] : null;
    return { blob: await response.blob(), filename };
  }

  /** DAS de período em cobrança (GERARDASCOBRANCA17). */
  async gerarDasCobranca(empresaId, periodoApuracao) {
    const res = await this.makeRequest(`/api/fiscal/das-cobranca/${empresaId}`, {
      method: 'POST',
      body: JSON.stringify({ periodoApuracao }),
    });
    invalidateAfterDasMutation(this, empresaId);
    return res;
  }

  /** DAS vinculado a processo (GERARDASPROCESSO18). */
  async gerarDasProcesso(empresaId, numeroProcesso) {
    const res = await this.makeRequest(`/api/fiscal/das-processo/${empresaId}`, {
      method: 'POST',
      body: JSON.stringify({ numeroProcesso }),
    });
    invalidateAfterDasMutation(this, empresaId);
    return res;
  }

  /** NFS-e Nacional — DPS v1.01 (emissão; ativo quando CNC liberar). */
  async emitirNfse(empresaId, dpsPayload) {
    return this.makeRequest(`/api/fiscal/nfse/${empresaId}`, {
      method: 'POST',
      body: JSON.stringify(dpsPayload),
    });
  }

  /** Última competência com nota (AAAAMM) — leve, sem listar XML. */
  async getFaturamentoUltimaCompetencia(empresaId) {
    return this.makeRequest(
      `/api/fiscal/faturamento/${empresaId}/ultima-competencia`,
      { method: 'GET' }
    );
  }

  /** Cobertura Cofre RBT12 no lote SIEG — meses já lidos (auditoria). */
  async getCoberturaRbt12Lote() {
    return this.makeRequest('/api/fiscal/faturamento/cobertura-rbt12', { method: 'GET' });
  }

  /** Faturamento mensal — listagem + totais. */
  async getFaturamentoMes(empresaId, ano, mes, { force = false, onRevalidate } = {}) {
    return this._cachedGet(
      keyFaturamentoMes(empresaId, ano, mes),
      () => this.makeRequest(
        `/api/fiscal/faturamento/${empresaId}?ano=${encodeURIComponent(ano)}&mes=${encodeURIComponent(mes)}`,
        { method: 'GET' }
      ),
      { force, onRevalidate }
    );
  }

  getFaturamentoMesCache(empresaId, ano, mes) {
    return this.getCacheData(keyFaturamentoMes(empresaId, ano, mes));
  }

  async getFaturamentoResumoCarteira(ano, mes, empresaId, { force = false, onRevalidate } = {}) {
    return this._cachedGet(
      keyFaturamentoResumoCarteira(ano, mes, empresaId),
      () => {
        const params = new URLSearchParams({
          ano: String(ano),
          mes: String(mes),
        });
        if (empresaId) params.set('empresaId', String(empresaId));
        return this.makeRequest(`/api/fiscal/faturamento/resumo-carteira?${params.toString()}`, { method: 'GET' });
      },
      { force, onRevalidate }
    );
  }

  getFaturamentoResumoCarteiraCache(ano, mes, empresaId) {
    return this.getCacheData(keyFaturamentoResumoCarteira(ano, mes, empresaId));
  }

  async getFaturamentoCurvas(empresaId, meses = 6, ano = 'todos', { force = false, onRevalidate } = {}) {
    return this._cachedGet(
      keyFaturamentoCurvas(empresaId, meses, ano),
      () => this.makeRequest(
        `/api/fiscal/faturamento/${empresaId}/curvas?meses=${encodeURIComponent(meses)}&ano=${encodeURIComponent(ano)}`,
        { method: 'GET' }
      ),
      { force, onRevalidate }
    );
  }

  getFaturamentoCurvasCache(empresaId, meses, ano) {
    return this.getCacheData(keyFaturamentoCurvas(empresaId, meses, ano));
  }

  /** KPIs, gráficos e resumo anual — mesma base do relatório PDF. */
  async getFaturamentoPainelAnalitico(empresaId, ano = 'todos', mes = 'todos', { force = false, onRevalidate } = {}) {
    return this._cachedGet(
      keyFaturamentoAnalitico(empresaId, ano, mes),
      () => this.makeRequest(
        `/api/fiscal/faturamento/${empresaId}/painel-analitico?ano=${encodeURIComponent(ano)}&mes=${encodeURIComponent(mes)}`,
        { method: 'GET' }
      ),
      { force, onRevalidate }
    );
  }

  getFaturamentoPainelAnaliticoCache(empresaId, ano, mes) {
    return this.getCacheData(keyFaturamentoAnalitico(empresaId, ano, mes));
  }

  async previewXmlFaturamento(empresaId, xml, arquivo) {
    return this.makeRequest(`/api/fiscal/faturamento/${empresaId}/preview-xml`, {
      method: 'POST',
      body: JSON.stringify({ xml, arquivo }),
    });
  }

  async previewImportFaturamento(empresaId, conteudo, arquivo, opts = {}) {
    return this.makeRequest(`/api/fiscal/faturamento/${empresaId}/preview-import`, {
      method: 'POST',
      body: JSON.stringify({
        conteudo,
        arquivo,
        formato: opts.formato || undefined,
        competenciaPasta: opts.competenciaPasta || undefined,
        anoHint: opts.anoHint || undefined,
        mesHint: opts.mesHint || undefined,
      }),
      signal: opts.signal,
    });
  }

  /** Chaves já no banco — import pasta pula duplicata pela chave no nome do arquivo. */
  async listarChavesFaturamento(empresaId, opts = {}) {
    return this.makeRequest(`/api/fiscal/faturamento/${empresaId}/chaves`, {
      method: 'GET',
      signal: opts.signal,
    });
  }

  /** Preview: o que a API (ADN) tem por competência — pra escolher o período antes de gravar. */
  async previewFaturamentoApi(empresaId, competencias = null) {
    return this.makeRequest(`/api/fiscal/faturamento/${empresaId}/preview-api`, {
      method: 'POST',
      body: JSON.stringify({ competencias }),
    });
  }

  /** Importa NFS-e da API (ADN grátis por padrão). `competencias` = AAAAMM[] selecionadas (vazio = todas). */
  async importarFaturamentoApi(empresaId, competencias = null) {
    return this.makeRequest(`/api/fiscal/faturamento/${empresaId}/importar-api`, {
      method: 'POST',
      body: JSON.stringify({ competencias }),
    });
  }

  async confirmarImportacaoFaturamento(empresaId, payload = {}, opts = {}) {
    const res = await this.makeRequest(`/api/fiscal/faturamento/${empresaId}/confirm-import`, {
      method: 'POST',
      body: JSON.stringify(payload),
      signal: opts.signal,
    });
    invalidateAfterFaturamentoMutation(this, empresaId);
    return res;
  }

  async revisaoImportacaoXml(empresaId, revisaoXml, itens, signal) {
    const res = await this.makeRequest(`/api/fiscal/faturamento/${empresaId}/confirm-import`, {
      method: 'POST',
      body: JSON.stringify({ revisaoXml, itens }),
      signal,
    });
    if (revisaoXml.acao === 'gravar') invalidateAfterFaturamentoMutation(this, empresaId);
    return res;
  }

  async importarXmlFaturamento(empresaId, xml) {
    const res = await this.makeRequest(`/api/fiscal/faturamento/${empresaId}/import-xml`, {
      method: 'POST',
      body: JSON.stringify({ xml }),
    });
    invalidateAfterFaturamentoMutation(this, empresaId);
    return res;
  }

  async lancamentoManualFaturamento(empresaId, payload) {
    const res = await this.makeRequest(`/api/fiscal/faturamento/${empresaId}/manual`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    invalidateAfterFaturamentoMutation(this, empresaId);
    return res;
  }

  /** Chip "Logs": histórico de importações (sessões), mês a mês. */
  async listarImportacoesFaturamento(empresaId, ano = 'todos', mes = 'todos') {
    return this.makeRequest(
      `/api/fiscal/faturamento/${empresaId}/importacoes?ano=${encodeURIComponent(ano)}&mes=${encodeURIComponent(mes)}`,
      { method: 'GET' }
    );
  }

  /** Detalhe de 1 sessão (arquivos), opcionalmente filtrado por resultado. */
  async obterImportacaoFaturamento(empresaId, sessaoId, resultado = null) {
    const qs = resultado ? `?resultado=${encodeURIComponent(resultado)}` : '';
    return this.makeRequest(
      `/api/fiscal/faturamento/${empresaId}/importacoes/${sessaoId}${qs}`,
      { method: 'GET' }
    );
  }

  /** Baixa o XML de 1 arquivo da sessão (da nota, ou do erro guardado). */
  async baixarXmlImportacaoFaturamento(empresaId, sessaoId, arquivoId) {
    const headers = this._authHeaders();
    const url = `${this.baseURL}/api/fiscal/faturamento/${empresaId}/importacoes/${sessaoId}/arquivo/${arquivoId}/xml`;
    const response = await fetch(url, { method: 'GET', headers, cache: 'no-store' });
    if (!response.ok) {
      let msg = `Erro ${response.status} ao baixar XML.`;
      try {
        const j = await response.json();
        if (j?.error) msg = j.error;
      } catch { /* ignore */ }
      throw new Error(msg);
    }
    const nomeArquivo = parseFilenameFromContentDisposition(
      response.headers.get('content-disposition'),
    ) || 'arquivo.xml';
    return { blob: await response.blob(), nomeArquivo };
  }

  /** Importa receita declarada PGDAS-D (Receita Federal) por competência. */
  async syncFaturamentoPgdas(empresaId, alcance = '12') {
    const res = await this.makeRequest(`/api/fiscal/faturamento/${empresaId}/sync-pgdas`, {
      method: 'POST',
      body: JSON.stringify({ alcance }),
    });
    invalidateAfterFaturamentoMutation(this, empresaId);
    return res;
  }

  async excluirNotaFaturamento(empresaId, notaId) {
    const res = await this.makeRequest(`/api/fiscal/faturamento/${empresaId}/notas/${notaId}`, {
      method: 'DELETE',
    });
    invalidateAfterFaturamentoMutation(this, empresaId);
    return res;
  }

  async buscarNotaFaturamento(empresaId, notaId) {
    return this.makeRequest(`/api/fiscal/faturamento/${empresaId}/notas/${notaId}`, {
      method: 'GET',
    });
  }

  // Marca/desmarca uma nota (ou o mês inteiro) como "só contábil" (fora da base fiscal).
  async marcarTributacaoNota(empresaId, notaId, { apenasContabil, motivo } = {}) {
    const res = await this.makeRequest(`/api/fiscal/faturamento/${empresaId}/notas/${notaId}/tributacao`, {
      method: 'PATCH',
      body: JSON.stringify({ apenasContabil, motivo }),
    });
    invalidateAfterFaturamentoMutation(this, empresaId);
    return res;
  }

  async marcarTributacaoMes(empresaId, competencia, { apenasContabil, motivo } = {}) {
    const res = await this.makeRequest(`/api/fiscal/faturamento/${empresaId}/tributacao-mes`, {
      method: 'PATCH',
      body: JSON.stringify({ competencia, apenasContabil, motivo }),
    });
    invalidateAfterFaturamentoMutation(this, empresaId);
    return res;
  }

  async _fetchPdfBlob(url) {
    const headers = this._authHeaders();
    let response;
    try {
      response = await fetch(url, { method: 'GET', headers, cache: 'no-store' });
    } catch (e) {
      throw new Error(
        `Falha de rede ao baixar PDF (${this.baseURL}). Backend em :1201? Tente logout/login.`
      );
    }
    const ct = response.headers.get('content-type') || '';
    if (!response.ok) {
      let msg = `Erro ${response.status}`;
      try {
        const t = await response.text();
        const j = t && JSON.parse(t);
        if (j?.error) msg = j.error;
        if (j?.erro === 'nao_mapeado') {
          const bits = [
            'Não mapeado — enquadramento pendente',
            j.cnae ? `CNAE ${j.cnae}` : null,
            j.atividade || null,
            j.sugestao || null,
          ].filter(Boolean);
          msg = bits.join(' · ');
        }
      } catch (_) {
        /* ignore */
      }
      throw new Error(msg);
    }
    if (!ct.includes('application/pdf')) {
      const t = await response.text();
      try {
        const j = JSON.parse(t);
        throw new Error(j.error || 'Resposta inválida');
      } catch (e) {
        if (e.message && !e.message.includes('JSON')) throw e;
        throw new Error('O servidor não retornou PDF.');
      }
    }
    const nomeArquivo = parseFilenameFromContentDisposition(
      response.headers.get('content-disposition'),
    );
    return { blob: await response.blob(), nomeArquivo };
  }

  /** Relatório de faturamento — PDF com receita/serviços por competência (sem impostos). */
  async gerarFaturamentoRelatorioPdf(empresaId, ano = 'todos', mes = 'todos') {
    const params = new URLSearchParams({
      ano: String(ano),
      mes: String(mes),
    });
    const url = `${this.baseURL}/api/fiscal/faturamento/${empresaId}/relatorio-pdf?${params.toString()}`;
    return this._fetchPdfBlob(url);
  }

  /** Simulação de impostos LP — PDF com a marca do escritório. */
  async gerarApuracaoRelatorioPdf(empresaId, ano, mes) {
    const url = `${this.baseURL}/api/fiscal/apuracao/${empresaId}/relatorio-pdf?ano=${encodeURIComponent(ano)}&mes=${encodeURIComponent(mes)}`;
    return this._fetchPdfBlob(url);
  }

  /** Apuração LP salva no banco (sem recalcular). */
  async getApuracaoSalva(empresaId, ano, mes, { force = false, onRevalidate } = {}) {
    return this._cachedGet(
      keyApuracaoSalva(empresaId, ano, mes),
      () => this.makeRequest(
        `/api/fiscal/apuracao/${empresaId}/salva?ano=${encodeURIComponent(ano)}&mes=${encodeURIComponent(mes)}`,
        { method: 'GET' }
      ),
      { force, onRevalidate }
    );
  }

  getApuracaoSalvaCache(empresaId, ano, mes) {
    return this.getCacheData(keyApuracaoSalva(empresaId, ano, mes));
  }

  /** Apuração LP — calcula impostos do mês (PIS/COFINS) + trimestre (IRPJ/CSLL). */
  async apurarLp(empresaId, ano, mes) {
    const res = await this.makeRequest(
      `/api/fiscal/apuracao/${empresaId}?ano=${encodeURIComponent(ano)}&mes=${encodeURIComponent(mes)}`,
      { method: 'POST' }
    );
    invalidateAfterApuracaoMutation(this, empresaId);
    return res;
  }

  async definirIssAliquotaLp(empresaId, aliquotaPercent) {
    const res = await this.makeRequest(
      `/api/fiscal/apuracao/${empresaId}/iss-aliquota`,
      { method: 'POST', body: JSON.stringify({ aliquotaPercent }) }
    );
    invalidateAfterApuracaoMutation(this, empresaId);
    return res;
  }

  async gerarMitJson(empresaId, ano, mes, cpfResponsavel = '', { force = false, onRevalidate } = {}) {
    let url = `/api/fiscal/apuracao/${empresaId}/mit-json?ano=${encodeURIComponent(ano)}&mes=${encodeURIComponent(mes)}`;
    if (cpfResponsavel) {
      url += `&cpfResponsavel=${encodeURIComponent(cpfResponsavel)}`;
    }
    const key = `${keyApuracaoSalva(empresaId, ano, mes)}:mit-json:${cpfResponsavel || ''}`;
    return this._cachedGet(key, () => this.makeRequest(url, { method: 'GET' }), { force, onRevalidate });
  }

  async transmitirMit(empresaId, ano, mes, cpfResponsavel) {
    const res = await this.makeRequest(`/api/fiscal/apuracao/${empresaId}/transmitir-mit`, {
      method: 'POST',
      body: JSON.stringify({ ano, mes, cpfResponsavel }),
    });
    invalidateAfterApuracaoMutation(this, empresaId);
    return res;
  }

  /** MIT LP — sincroniza comprovante da apuração encerrada no e-CAC (Serpro). */
  async sincronizarReciboMitLp(empresaId, ano, mes) {
    const res = await this.makeRequest(`/api/fiscal/auditoria/lp/${empresaId}/sincronizar-mit`, {
      method: 'POST',
      body: JSON.stringify({ ano, mes }),
    });
    invalidateAfterApuracaoMutation(this, empresaId);
    return res;
  }

  /** DCTFWeb LP — transmitir declaração (recibo; guia é passo separado). */
  async transmitirDctfweb(empresaId, ano, mes) {
    const res = await this.makeRequest(`/api/fiscal/apuracao/${empresaId}/transmitir-dctfweb`, {
      method: 'POST',
      body: JSON.stringify({ ano, mes }),
    });
    invalidateAfterApuracaoMutation(this, empresaId);
    return res;
  }

  async getDctfwebStatus(empresaId, ano, mes, { force = false, sync = false, onRevalidate } = {}) {
    return this._cachedGet(
      keyDctfwebStatus(empresaId, ano, mes),
      () => this.makeRequest(
        `/api/fiscal/apuracao/${empresaId}/dctfweb-status?ano=${encodeURIComponent(ano)}&mes=${encodeURIComponent(mes)}${sync ? '&sync=true' : ''}`,
        { method: 'GET' }
      ),
      { force: force || sync, onRevalidate }
    );
  }

  getDctfwebStatusCache(empresaId, ano, mes) {
    return this.getCacheData(keyDctfwebStatus(empresaId, ano, mes));
  }

  async gerarGuiaDctfweb(empresaId, ano, mes) {
    const res = await this.makeRequest(`/api/fiscal/apuracao/${empresaId}/gerar-guia-dctfweb`, {
      method: 'POST',
      body: JSON.stringify({ ano, mes }),
    });
    invalidateAfterApuracaoMutation(this, empresaId);
    return res;
  }

  async downloadDctfwebPdf(empresaId, ano, mes, tipo) {
    const url = `${this.baseURL}/api/fiscal/apuracao/${empresaId}/dctfweb-download?ano=${encodeURIComponent(ano)}&mes=${encodeURIComponent(mes)}&tipo=${encodeURIComponent(tipo)}`;
    const response = await fetch(url, {
      method: 'GET',
      headers: this._authHeaders(),
    });
    if (!response.ok) {
      let msg = `Erro ${response.status}`;
      try {
        const t = await response.text();
        const j = t && JSON.parse(t);
        if (j?.error) msg = j.error;
      } catch (_) { /* ignore */ }
      throw new Error(msg);
    }
    const cd = response.headers.get('content-disposition') || '';
    const m = cd.match(/filename="?([^"]+)"?/i);
    const filename = m ? m[1] : null;
    return { blob: await response.blob(), filename };
  }

  /** MIT — lista apurações no e-CAC (LISTAAPURACOES317). */
  async getMitLista(empresaId, ano, mes = '', { force = false, onRevalidate } = {}) {
    return this._cachedGet(
      keyMitLista(empresaId, ano, mes),
      () => {
        let url = `/api/fiscal/apuracao/${empresaId}/mit-lista?ano=${encodeURIComponent(ano)}`;
        if (mes) url += `&mes=${encodeURIComponent(mes)}`;
        if (force) url += '&sync=true';
        return this.makeRequest(url, { method: 'GET' });
      },
      { force, onRevalidate }
    );
  }

  getMitListaCache(empresaId, ano, mes = '') {
    return this.getCacheData(keyMitLista(empresaId, ano, mes));
  }

  /** MIT — detalhe de uma apuração (CONSAPURACAO316). */
  async getMitConsulta(empresaId, idApuracao, { force = false, onRevalidate } = {}) {
    return this._cachedGet(
      keyMitConsulta(empresaId, idApuracao),
      () => this.makeRequest(
        `/api/fiscal/apuracao/${empresaId}/mit-consulta?idApuracao=${encodeURIComponent(idApuracao)}&cache=true`,
        { method: 'GET' }
      ),
      { force, onRevalidate }
    );
  }

  getMitConsultaCache(empresaId, idApuracao) {
    return this.getCacheData(keyMitConsulta(empresaId, idApuracao));
  }

  /** EFD-Contribuições LP — gera TXT SPED (Bloco A + M, sem Reinf). */
  async gerarEfdContribuicoes(empresaId, ano, mes) {
    return this.makeRequest(
      `/api/fiscal/efd-contribuicoes/${empresaId}?ano=${encodeURIComponent(ano)}&mes=${encodeURIComponent(mes)}`,
      { method: 'GET' }
    );
  }

  /** Auditoria LP — status dos comprovantes (MIT, EFD, ISS, e-Social). */
  async getAuditoriaLp(empresaId, ano, mes, { force = false, onRevalidate } = {}) {
    return this._cachedGet(
      keyAuditoriaLp(empresaId, ano, mes),
      () => this.makeRequest(
        `/api/fiscal/auditoria/lp/${empresaId}?ano=${encodeURIComponent(ano)}&mes=${encodeURIComponent(mes)}`,
        { method: 'GET' }
      ),
      { force, onRevalidate }
    );
  }

  getAuditoriaLpCache(empresaId, ano, mes) {
    return this.getCacheData(keyAuditoriaLp(empresaId, ano, mes));
  }

  /** Baixa comprovante da auditoria LP (mit | efd | iss | esocial | dctfweb). */
  async downloadAuditoriaLp(empresaId, ano, mes, tipo) {
    const url = `${this.baseURL}/api/fiscal/auditoria/lp/${empresaId}/download?ano=${encodeURIComponent(ano)}&mes=${encodeURIComponent(mes)}&tipo=${encodeURIComponent(tipo)}`;
    const response = await fetch(url, {
      method: 'GET',
      headers: this._authHeaders(),
    });
    if (!response.ok) {
      let msg = `Erro ${response.status}`;
      try {
        const t = await response.text();
        const j = t && JSON.parse(t);
        if (j?.error) msg = j.error;
      } catch (_) { /* ignore */ }
      throw new Error(msg);
    }
    const cd = response.headers.get('content-disposition') || '';
    const m = cd.match(/filename="?([^";]+)"?/i);
    let filename = m ? decodeURIComponent(m[1].trim()) : null;
    if (!filename) {
      const xName = response.headers.get('x-filename');
      if (xName) filename = decodeURIComponent(xName);
    }
    const blob = await response.blob();
    if (!filename) {
      throw new Error('Nome do arquivo não retornado pelo servidor. Recarregue e tente novamente.');
    }
    return { blob, filename };
  }

  async triggerDownloadBlob({ blob, filename, fallback = 'comprovante.pdf' }) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename || fallback;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async registrarImpedimentoGuia(regime, empresaId, dados) {
    const res = await this.makeRequest(`/api/fiscal/auditoria/${regime}/${empresaId}/impedimento`, {
      method: 'POST', body: JSON.stringify(dados),
    });
    invalidateAfterApuracaoMutation(this, empresaId);
    invalidateAfterDasMutation(this, empresaId);
    return res;
  }

  async uploadDocLp(empresaId, { ano, mes, tipo, filename, contentBase64 }) {
    const res = await this.makeRequest(`/api/fiscal/auditoria/lp/${empresaId}/upload`, {
      method: 'POST',
      body: JSON.stringify({ ano, mes, tipo, filename, contentBase64 }),
    });
    invalidateAfterApuracaoMutation(this, empresaId);
    return res;
  }

  /** Marca e-Social como dispensado — sem pró-labore na competência. */
  async dispensarEsocialLp(empresaId, ano, mes) {
    const res = await this.makeRequest(`/api/fiscal/auditoria/lp/${empresaId}/dispensar-esocial`, {
      method: 'POST',
      body: JSON.stringify({ ano, mes }),
    });
    invalidateAfterApuracaoMutation(this, empresaId);
    return res;
  }

  async fecharApuracaoLp(empresaId, ano, mes) {
    const res = await this.makeRequest(`/api/fiscal/auditoria/lp/${empresaId}/fechar`, {
      method: 'POST',
      body: JSON.stringify({ ano, mes }),
    });
    invalidateAfterApuracaoMutation(this, empresaId);
    return res;
  }

  async dispensarParcelamentoLp(empresaId, ano, mes) {
    const res = await this.makeRequest(`/api/fiscal/auditoria/lp/${empresaId}/dispensar-parcelamento`, {
      method: 'POST',
      body: JSON.stringify({ ano, mes }),
    });
    invalidateAfterApuracaoMutation(this, empresaId);
    return res;
  }

  /** Auditoria SN — status PGDAS/DAS, e-Social, parcelamento. */
  async getAuditoriaSn(empresaId, ano, mes, { force = false, onRevalidate } = {}) {
    return this._cachedGet(
      keyAuditoriaSn(empresaId, ano, mes),
      () => this.makeRequest(
        `/api/fiscal/auditoria/sn/${empresaId}?ano=${encodeURIComponent(ano)}&mes=${encodeURIComponent(mes)}`,
        { method: 'GET' }
      ),
      { force, onRevalidate }
    );
  }

  getAuditoriaSnCache(empresaId, ano, mes) {
    return this.getCacheData(keyAuditoriaSn(empresaId, ano, mes));
  }

  async downloadAuditoriaSn(empresaId, ano, mes, tipo) {
    const url = `${this.baseURL}/api/fiscal/auditoria/sn/${empresaId}/download?ano=${encodeURIComponent(ano)}&mes=${encodeURIComponent(mes)}&tipo=${encodeURIComponent(tipo)}`;
    const response = await fetch(url, {
      method: 'GET',
      headers: this._authHeaders(),
    });
    if (!response.ok) {
      let msg = `Erro ${response.status}`;
      try {
        const t = await response.text();
        const j = t && JSON.parse(t);
        if (j?.error) msg = j.error;
      } catch (_) { /* ignore */ }
      throw new Error(msg);
    }
    const cd = response.headers.get('content-disposition') || '';
    const m = cd.match(/filename="?([^";]+)"?/i);
    let filename = m ? decodeURIComponent(m[1].trim()) : null;
    if (!filename) {
      const xName = response.headers.get('x-filename');
      if (xName) filename = decodeURIComponent(xName);
    }
    const blob = await response.blob();
    if (!filename) {
      throw new Error('Nome do arquivo não retornado pelo servidor. Recarregue e tente novamente.');
    }
    return { blob, filename };
  }

  async uploadDocSn(empresaId, { ano, mes, tipo, filename, contentBase64 }) {
    const res = await this.makeRequest(`/api/fiscal/auditoria/sn/${empresaId}/upload`, {
      method: 'POST',
      body: JSON.stringify({ ano, mes, tipo, filename, contentBase64 }),
    });
    invalidateAfterDasMutation(this, empresaId);
    return res;
  }

  async sincronizarPgdasSn(empresaId, ano, mes) {
    const res = await this.makeRequest(`/api/fiscal/auditoria/sn/${empresaId}/sincronizar`, {
      method: 'POST',
      body: JSON.stringify({ ano, mes }),
    });
    invalidateAfterDasMutation(this, empresaId);
    return res;
  }

  /** Sincroniza todas as competências declaradas no Serpro (ano inteiro ou histórico). */
  async sincronizarPgdasLoteSn({ ano, empresaId = null, historicoCompleto = false }) {
    const res = await this.makeRequest('/api/fiscal/auditoria/sn/sincronizar-todos', {
      method: 'POST',
      body: JSON.stringify({ ano, empresaId, historicoCompleto }),
    });
    if (empresaId) invalidateAfterDasMutation(this, empresaId);
    else this.invalidateCache('das:');
    invalidateCarteiras(this);
    return res;
  }

  async dispensarEsocialSn(empresaId, ano, mes) {
    const res = await this.makeRequest(`/api/fiscal/auditoria/sn/${empresaId}/dispensar-esocial`, {
      method: 'POST',
      body: JSON.stringify({ ano, mes }),
    });
    invalidateAfterDasMutation(this, empresaId);
    return res;
  }

  async dispensarDasSemFaturamentoSn(empresaId, ano, mes) {
    const res = await this.makeRequest(`/api/fiscal/auditoria/sn/${empresaId}/dispensar-das-sem-faturamento`, {
      method: 'POST',
      body: JSON.stringify({ ano, mes }),
    });
    invalidateAfterDasMutation(this, empresaId);
    return res;
  }

  async dispensarParcelamentoSn(empresaId, ano, mes) {
    const res = await this.makeRequest(`/api/fiscal/auditoria/sn/${empresaId}/dispensar-parcelamento`, {
      method: 'POST',
      body: JSON.stringify({ ano, mes }),
    });
    invalidateAfterDasMutation(this, empresaId);
    return res;
  }

  /** MEI — auditoria mensal (guia PGMEI). */
  async getMeiAuditoria(empresaId, ano, mes) {
    return this.makeRequest(
      `/api/fiscal/auditoria/mei/${empresaId}?ano=${encodeURIComponent(ano)}&mes=${encodeURIComponent(mes)}`,
      { method: 'GET' }
    );
  }

  async gerarMeiGuia(empresaId, { ano, mes }) {
    const res = await this.makeRequest(`/api/fiscal/mei/${empresaId}/gerar-guia`, {
      method: 'POST',
      body: JSON.stringify({ ano, mes }),
    });
    invalidateCarteiras(this);
    return res;
  }

  /** Gerar guia DAS MEI pela aba Auditoria (entitlement `auditoria`, pacote Cérebro). */
  async gerarMeiGuiaAuditoria(empresaId, { ano, mes }) {
    const res = await this.makeRequest(`/api/fiscal/auditoria/mei/${empresaId}/gerar-guia`, {
      method: 'POST',
      body: JSON.stringify({ ano, mes }),
    });
    invalidateCarteiras(this);
    return res;
  }

  async downloadMeiAuditoria(empresaId, ano, mes, tipo) {
    const url = `${this.baseURL}/api/fiscal/auditoria/mei/${empresaId}/download?ano=${encodeURIComponent(ano)}&mes=${encodeURIComponent(mes)}&tipo=${encodeURIComponent(tipo)}`;
    const response = await fetch(url, {
      method: 'GET',
      headers: this._authHeaders(),
    });
    if (!response.ok) {
      let msg = `Erro ${response.status}`;
      try {
        const t = await response.text();
        const j = t && JSON.parse(t);
        if (j?.error) msg = j.error;
      } catch (_) { /* ignore */ }
      throw new Error(msg);
    }
    const cd = response.headers.get('content-disposition') || '';
    const m = cd.match(/filename="?([^";]+)"?/i);
    let filename = m ? decodeURIComponent(m[1].trim()) : null;
    if (!filename) {
      const xName = response.headers.get('x-filename');
      if (xName) filename = decodeURIComponent(xName);
    }
    const blob = await response.blob();
    if (!filename) {
      throw new Error('Nome do arquivo não retornado pelo servidor.');
    }
    return { blob, filename };
  }

  async uploadMeiDoc(empresaId, { ano, mes, tipo, filename, contentBase64 }) {
    const res = await this.makeRequest(`/api/fiscal/auditoria/mei/${empresaId}/upload`, {
      method: 'POST',
      body: JSON.stringify({ ano, mes, tipo, filename, contentBase64 }),
    });
    invalidateCarteiras(this);
    return res;
  }

  async emitirMeiCcmei(empresaId) {
    return this.makeRequest(`/api/fiscal/mei/${empresaId}/ccmei`, { method: 'POST', body: '{}' });
  }

  async getMeiDasn(empresaId, ano) {
    return this.makeRequest(
      `/api/fiscal/mei/${empresaId}/dasn?ano=${encodeURIComponent(ano)}`,
      { method: 'GET' }
    );
  }

  async transmitirMeiDasn(empresaId, { ano, payload = {} }) {
    return this.makeRequest(`/api/fiscal/mei/${empresaId}/dasn/transmitir`, {
      method: 'POST',
      body: JSON.stringify({ ano, payload }),
    });
  }

  /** Obrigações do mês — painel da carteira. */
  async getObrigacoesMes(ano, mes, { filtro = 'todos', busca = '', regime = null, force = false, onRevalidate } = {}) {
    return this._cachedGet(
      keyObrigacoesMes(ano, mes, { filtro, busca, regime }),
      () => {
        const params = new URLSearchParams({
          ano: String(ano),
          mes: String(mes),
          filtro,
        });
        if (busca) params.set('busca', busca);
        if (regime) params.set('regime', regime);
        return this.makeRequest(`/api/fiscal/obrigacoes-mes?${params.toString()}`, { method: 'GET' });
      },
      { force, onRevalidate }
    );
  }

  getObrigacoesMesCache(ano, mes, opcoes) {
    return this.getCacheData(keyObrigacoesMes(ano, mes, opcoes));
  }

  /** Dashboard — agenda Receita × entregas da carteira. */
  async getDashboardAgenda(ano, mes, { force = false, onRevalidate } = {}) {
    return this._cachedGet(
      keyDashboardAgenda(ano, mes),
      () => {
        const params = new URLSearchParams({
          ano: String(ano),
          mes: String(mes),
        });
        return this.makeRequest(`/api/fiscal/dashboard-agenda?${params.toString()}`, { method: 'GET' });
      },
      { force, onRevalidate }
    );
  }

  getDashboardAgendaCache(ano, mes) {
    return this.getCacheData(keyDashboardAgenda(ano, mes));
  }

  /** Carteira anual Simples — bolinhas via empresa_pgdas_transmissao. */
  _carteiraAnoKey(ano, regime, refMes) {
    return `carteira-ano:${ano}:${regime}:${refMes ?? ''}`;
  }

  /** Cache síncrono (memória) da carteira fiscal — p/ inicializar o rail instantâneo. */
  getCarteiraAnoCache(ano, { regime = 'sn', refMes = null } = {}) {
    return this.getCacheData(this._carteiraAnoKey(ano, regime, refMes));
  }

  async getCarteiraAno(ano, { regime = 'sn', refMes = null, refAno = null, onRevalidate, force = false } = {}) {
    const key = this._carteiraAnoKey(ano, regime, refMes);
    return this._cachedGet(key, () => {
      const params = new URLSearchParams({ ano: String(ano), regime });
      if (refMes != null) params.set('refMes', String(refMes));
      if (refAno != null) params.set('refAno', String(refAno));
      return this.makeRequest(`/api/fiscal/carteira-ano?${params.toString()}`, { method: 'GET' });
    }, { onRevalidate, force });
  }

  async getCarteiraEnrich(empresaIds) {
    const ids = (empresaIds || []).filter(Boolean).join(',');
    if (!ids) return { empresas: {} };
    return this.makeRequest(`/api/fiscal/carteira-enrich?ids=${encodeURIComponent(ids)}`, {
      method: 'GET',
    });
  }

  async atualizarObrigacaoMes(empresaId, { competencia, tipo, feito, protocolo, observacao }) {
    const res = await this.makeRequest(`/api/fiscal/obrigacoes-mes/${empresaId}`, {
      method: 'PATCH',
      body: JSON.stringify({ competencia, tipo, feito, protocolo, observacao }),
    });
    invalidateCarteiras(this);
    return res;
  }

  async getEsocialConfig({ force = false } = {}) {
    return this._cachedGet(
      'esocial:config',
      () => this.makeRequest('/api/esocial/config', { method: 'GET' }),
      { force, softTtl: 60 * 1000 }
    );
  }

  async getEsocialSocios({ competencia, busca, soAtivos } = {}, { force = false, onRevalidate } = {}) {
    const params = new URLSearchParams();
    if (competencia) params.set('competencia', competencia);
    if (busca) params.set('busca', busca);
    if (soAtivos) params.set('soAtivos', '1');
    const q = params.toString();
    const filtros = { competencia, busca, soAtivos };
    return this._cachedGet(
      keyEsocialSocios(filtros),
      () => this.makeRequest(`/api/esocial/socios${q ? `?${q}` : ''}`, { method: 'GET' }),
      { force, onRevalidate }
    );
  }

  getEsocialSociosCache(filtros = {}) {
    return this.getCacheData(keyEsocialSocios(filtros));
  }

  async getEsocialProlaboreHistorico(empresaId, ano, { force = false, sync = false, onRevalidate } = {}) {
    const params = [];
    if (ano) params.push(`ano=${encodeURIComponent(ano)}`);
    if (sync) params.push('sync=true');
    const q = params.length ? `?${params.join('&')}` : '';
    return this._cachedGet(
      `esocial-dctf:${empresaId}:${ano || ''}`,
      () => this.makeRequest(`/api/esocial/empresas/${empresaId}/prolabore-historico${q}`, { method: 'GET' }),
      { force: force || sync, onRevalidate }
    );
  }

  /** Config FPAS/Terceiros da empresa (sugestão por CNAE + confirmação). */
  async getEsocialEmpregadorConfig(empresaId) {
    return this.makeRequest(`/api/esocial/empresas/${empresaId}/empregador-config`, { method: 'GET' });
  }

  async salvarEsocialEmpregadorConfig(empresaId, payload) {
    return this.makeRequest(`/api/esocial/empresas/${empresaId}/empregador-config`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  /** Empresa no eSocial: cadastro do empregador (S-1000…S-1020) + fechamento do mês. */
  async getEsocialCadastroEmpresa(empresaId, { competencia, modoOperacao = 'sandbox' } = {}) {
    const qParts = [];
    if (competencia) qParts.push(`competencia=${encodeURIComponent(competencia)}`);
    if (modoOperacao) qParts.push(`modoOperacao=${encodeURIComponent(modoOperacao)}`);
    const q = qParts.length ? `?${qParts.join('&')}` : '';
    return this.makeRequest(`/api/esocial/empresas/${empresaId}/cadastro-esocial${q}`, { method: 'GET' });
  }

  async _postEsocialEmpresa(path, payload) {
    const res = await this.makeRequest(path, {
      method: 'POST',
      body: JSON.stringify({ ...payload, confirmar: true }),
    });
    invalidateAfterEsocialMutation(this);
    return res;
  }

  async verificarEsocialEmpresa(empresaId, { competencia, modoOperacao = 'sandbox' } = {}) {
    return this._postEsocialEmpresa(`/api/esocial/empresas/${empresaId}/cadastro-esocial/verificar`, { competencia, modoOperacao });
  }

  /** `passoId` envia só um evento (s1000, s1005, s1010, s1010_inss, s1020). */
  async enviarEsocialCadastroEmpresa(empresaId, { competencia, modoOperacao = 'sandbox', semVerificacao = false, passoId } = {}) {
    return this._postEsocialEmpresa(`/api/esocial/empresas/${empresaId}/cadastro-esocial/enviar`, {
      competencia, modoOperacao, semVerificacao, ...(passoId ? { passoId } : {}),
    });
  }

  /** Um evento do cadastro da empresa: campos, regra, situação e XML (sem cache). */
  async getEsocialEventoCadastro(empresaId, passoId, { competencia, modoOperacao = 'sandbox' } = {}) {
    const qs = new URLSearchParams();
    if (competencia) qs.set('competencia', competencia);
    if (modoOperacao) qs.set('modoOperacao', modoOperacao);
    return this.makeRequest(
      `/api/esocial/empresas/${empresaId}/cadastro-esocial/evento/${encodeURIComponent(passoId)}?${qs.toString()}`,
      { method: 'GET', cache: 'no-store' },
    );
  }

  /** Histórico de folha baixado do eSocial (sem cache: muda durante a consulta). */
  async getEsocialAvisos(empresaId) {
    return this.makeRequest(`/api/esocial/empresas/${empresaId}/avisos`, { method: 'GET', cache: 'no-store' });
  }

  async getEsocialHistoricoFolha(empresaId, { ini, fim } = {}) {
    const qs = new URLSearchParams();
    if (ini) qs.set('ini', ini);
    if (fim) qs.set('fim', fim);
    const q = qs.toString();
    return this.makeRequest(`/api/esocial/empresas/${empresaId}/historico-folha${q ? `?${q}` : ''}`, { method: 'GET' });
  }

  async consultarEsocialHistoricoFolha(empresaId, { competenciaIni, competenciaFim, modoOperacao = 'sandbox' } = {}) {
    return this.makeRequest(`/api/esocial/empresas/${empresaId}/historico-folha/consultar`, {
      method: 'POST',
      body: JSON.stringify({ competenciaIni, competenciaFim, modoOperacao, confirmar: true }),
    });
  }

  async fecharEsocialCompetenciaEmpresa(empresaId, { competencia, modoOperacao = 'sandbox', transDctfWeb = false } = {}) {
    return this._postEsocialEmpresa(`/api/esocial/empresas/${empresaId}/fechamento-esocial`, { competencia, modoOperacao, transDctfWeb });
  }

  async getEsocialSocio(id, { force = false, onRevalidate } = {}) {
    return this._cachedGet(
      keyEsocialSocio(id),
      () => this.makeRequest(`/api/esocial/socios/${id}`, { method: 'GET' }),
      { force, onRevalidate }
    );
  }

  getEsocialSocioCache(id) {
    return this.getCacheData(keyEsocialSocio(id));
  }

  async updateEsocialSocio(id, payload) {
    const res = await this.makeRequest(`/api/esocial/socios/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    invalidateAfterEsocialMutation(this);
    return res;
  }

  async getEsocialProlabore(socioId, competencia, { force = false, onRevalidate } = {}) {
    const q = competencia ? `?competencia=${encodeURIComponent(competencia)}` : '';
    return this._cachedGet(
      keyEsocialProlabore(socioId, competencia),
      () => this.makeRequest(`/api/esocial/socios/${socioId}/prolabore${q}`, { method: 'GET' }),
      { force, onRevalidate }
    );
  }

  getEsocialProlaboreCache(socioId, competencia) {
    return this.getCacheData(keyEsocialProlabore(socioId, competencia));
  }

  async calcularEsocialProlabore(socioId, { competencia, valor }) {
    const res = await this.makeRequest(`/api/esocial/socios/${socioId}/prolabore/calcular`, {
      method: 'POST',
      body: JSON.stringify({ competencia, valor }),
    });
    invalidateAfterEsocialMutation(this);
    return res;
  }

  async avancarEsocialProlabore(socioId, payload) {
    const res = await this.makeRequest(`/api/esocial/socios/${socioId}/prolabore/avancar`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    invalidateAfterEsocialMutation(this);
    return res;
  }

  async getEsocialPipeline(socioId, competencia, { force = false, onRevalidate, modoOperacao = 'sandbox' } = {}) {
    const qParts = [];
    if (competencia) qParts.push(`competencia=${encodeURIComponent(competencia)}`);
    if (modoOperacao) qParts.push(`modoOperacao=${encodeURIComponent(modoOperacao)}`);
    const q = qParts.length ? `?${qParts.join('&')}` : '';
    return this._cachedGet(
      `${keyEsocialPipeline(socioId, competencia)}:${modoOperacao}`,
      () => this.makeRequest(`/api/esocial/socios/${socioId}/pipeline${q}`, { method: 'GET' }),
      { force, onRevalidate }
    );
  }

  getEsocialPipelineCache(socioId, competencia) {
    return this.getCacheData(keyEsocialPipeline(socioId, competencia));
  }

  async executarEsocialPipeline(socioId, payload) {
    const res = await this.makeRequest(`/api/esocial/socios/${socioId}/pipeline/executar`, {
      method: 'POST',
      body: JSON.stringify({ ...payload, confirmar: true }),
    });
    invalidateAfterEsocialMutation(this);
    return res;
  }

  async resetEsocialPipelineCompetencia(socioId, { competencia, incluirCadastro = false, modoOperacao = 'sandbox' }) {
    const res = await this.makeRequest(`/api/esocial/socios/${socioId}/pipeline/reset`, {
      method: 'POST',
      body: JSON.stringify({ competencia, incluirCadastro, modoOperacao, confirmar: true }),
    });
    invalidateAfterEsocialMutation(this);
    return res;
  }

  async getEsocialDctfFolhaStatus(empresaId, ano, mes, { force = false } = {}) {
    const q = `?ano=${encodeURIComponent(ano)}&mes=${encodeURIComponent(mes)}`;
    return this._cachedGet(
      `esocial-dctf-folha:${empresaId}:${ano}:${mes}`,
      () => this.makeRequest(`/api/esocial/empresas/${empresaId}/dctf-folha/status${q}`, { method: 'GET' }),
      { force, softTtl: 30 * 1000 },
    );
  }

  async getEsocialSemMovimento(empresaId, competencia) {
    const q = `?competencia=${encodeURIComponent(competencia)}`;
    return this.makeRequest(`/api/esocial/empresas/${empresaId}/sem-movimento${q}`, { method: 'GET' });
  }

  async simularEsocialSemMovimento(empresaId, competencia) {
    return this.makeRequest(`/api/esocial/empresas/${empresaId}/sem-movimento/simular`, {
      method: 'POST',
      body: JSON.stringify({ competencia, modoOperacao: 'sandbox', confirmar: true }),
    });
  }

  async transmitirEsocialSemMovimento(empresaId, competencia, { repetir = false } = {}) {
    const res = await this.makeRequest(`/api/esocial/empresas/${empresaId}/sem-movimento/transmitir`, {
      method: 'POST',
      body: JSON.stringify({
        competencia,
        modoOperacao: 'producao',
        confirmar: true,
        repetir,
      }),
    });
    invalidateAfterEsocialMutation(this);
    return res;
  }

  async downloadEsocialSemMovimentoRecibo(empresaId, competencia) {
    const url = `${this.baseURL}/api/esocial/empresas/${empresaId}/sem-movimento/recibo?competencia=${encodeURIComponent(competencia)}`;
    const response = await fetch(url, {
      method: 'GET',
      headers: this._authHeaders(),
    });
    if (!response.ok) {
      let mensagem = `Erro ${response.status}`;
      try {
        const texto = await response.text();
        const json = texto && JSON.parse(texto);
        if (json?.error) mensagem = json.error;
      } catch (_) { /* resposta sem JSON */ }
      throw new Error(mensagem);
    }
    const disposition = response.headers.get('content-disposition') || '';
    const match = disposition.match(/filename="?([^";]+)"?/i);
    return {
      blob: await response.blob(),
      filename: match?.[1] || `esocial-recibo-s1299-${competencia}.xml`,
    };
  }

  async downloadEsocialSemMovimentoComprovante(empresaId, competencia) {
    const url = `${this.baseURL}/api/esocial/empresas/${empresaId}/sem-movimento/comprovante-pdf?competencia=${encodeURIComponent(competencia)}`;
    const response = await fetch(url, {
      method: 'GET',
      headers: this._authHeaders(),
    });
    if (!response.ok) {
      let mensagem = `Erro ${response.status}`;
      try {
        const texto = await response.text();
        const json = texto && JSON.parse(texto);
        if (json?.error) mensagem = json.error;
      } catch (_) { /* resposta sem JSON */ }
      throw new Error(mensagem);
    }
    const disposition = response.headers.get('content-disposition') || '';
    const match = disposition.match(/filename="?([^";]+)"?/i);
    return {
      blob: await response.blob(),
      filename: match?.[1] || `comprovante-esocial-s1299-${competencia}.pdf`,
    };
  }

  async transmitirEsocialDctfFolha(empresaId, ano, mes) {
    const res = await this.makeRequest(`/api/esocial/empresas/${empresaId}/dctf-folha/transmitir`, {
      method: 'POST',
      body: JSON.stringify({ ano, mes }),
    });
    this.invalidateCache(`esocial-dctf-folha:${empresaId}:${ano}:${mes}`);
    return res;
  }

  async gerarGuiaEsocialDctfFolha(empresaId, ano, mes) {
    const res = await this.makeRequest(`/api/esocial/empresas/${empresaId}/dctf-folha/gerar-guia`, {
      method: 'POST',
      body: JSON.stringify({ ano, mes }),
    });
    this.invalidateCache(`esocial-dctf-folha:${empresaId}:${ano}:${mes}`);
    return res;
  }

  downloadEsocialDctfFolhaUrl(empresaId, ano, mes, tipo = 'guia') {
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : '';
    const q = new URLSearchParams({
      ano: String(ano),
      mes: String(mes),
      tipo,
      token: token || '',
    });
    return `${this.baseURL}/api/esocial/empresas/${empresaId}/dctf-folha/download?${q.toString()}`;
  }

  async downloadEsocialDctfFolhaPdf(empresaId, ano, mes, tipo = 'guia') {
    const url = `${this.baseURL}/api/esocial/empresas/${empresaId}/dctf-folha/download?ano=${encodeURIComponent(ano)}&mes=${encodeURIComponent(mes)}&tipo=${encodeURIComponent(tipo)}`;
    const response = await fetch(url, {
      method: 'GET',
      headers: this._authHeaders(),
    });
    if (!response.ok) {
      let msg = `Erro ${response.status}`;
      try {
        const t = await response.text();
        const j = t && JSON.parse(t);
        if (j?.error) msg = j.error;
      } catch (_) { /* ignore */ }
      throw new Error(msg);
    }
    const cd = response.headers.get('content-disposition') || '';
    const m = cd.match(/filename="?([^"]+)"?/i);
    const filename = m ? m[1] : null;
    return { blob: await response.blob(), filename };
  }

  // 💰 FINANCEIRO — receita recorrente do escritório (honorários do CPS por empresa)
  async getFinanceiroResumo() {
    return this.makeRequest('/api/financeiro/resumo', { method: 'GET' });
  }

  async getFinanceiroRecebiveis(inicio, fim) {
    const params = new URLSearchParams();
    if (inicio) params.set('inicio', inicio);
    if (fim) params.set('fim', fim);
    return this.makeRequest(`/api/financeiro/recebiveis?${params.toString()}`, { method: 'GET' });
  }

  async atualizarFinanceiroRecebivel(chave, dados) {
    return this.makeRequest(`/api/financeiro/recebiveis/${encodeURIComponent(chave)}`, {
      method: 'PATCH',
      body: JSON.stringify(dados),
    });
  }

  async criarFinanceiroRecebivel(dados) {
    return this.makeRequest('/api/financeiro/recebiveis', { method: 'POST', body: JSON.stringify(dados) });
  }

  async excluirFinanceiroRecebivel(chave) {
    return this.makeRequest(`/api/financeiro/recebiveis/${encodeURIComponent(chave)}`, { method: 'DELETE' });
  }

  // Contas a pagar
  async getFinanceiroPagaveis(inicio, fim) {
    const params = new URLSearchParams({ inicio, fim });
    return this.makeRequest(`/api/financeiro/pagaveis?${params.toString()}`, { method: 'GET' });
  }

  async baixarFinanceiroLote(dados) {
    return this.makeRequest('/api/financeiro/pagaveis/baixar-lote', { method: 'POST', body: JSON.stringify(dados) });
  }

  async atualizarFinanceiroPagavel(chave, dados) {
    return this.makeRequest(`/api/financeiro/pagaveis/${encodeURIComponent(chave)}`, { method: 'PATCH', body: JSON.stringify(dados) });
  }

  async salvarFinanceiroDespesa(id, dados) {
    return this.makeRequest(id ? `/api/financeiro/despesas/${id}` : '/api/financeiro/despesas', {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(dados),
    });
  }

  async excluirFinanceiroDespesa(id) {
    return this.makeRequest(`/api/financeiro/despesas/${id}`, { method: 'DELETE' });
  }

  async configurarFinanceiroCliente(empresaId, dados) {
    return this.makeRequest(`/api/financeiro/clientes/${empresaId}/config`, {
      method: 'PUT',
      body: JSON.stringify(dados),
    });
  }

  // 📒 CONTABILIDADE — pipeline, extrato, lançamentos, relatórios
  _contabCarteiraKey(ano, empresaIds, refMes) {
    const ids = (empresaIds || []).filter(Boolean).join(',');
    return `contab-carteira:${ano}:${refMes ?? ''}:${ids}`;
  }

  /** Cache síncrono (memória) da carteira contábil — p/ inicializar o rail instantâneo. */
  getContabilidadeCarteiraAnoCache(ano, empresaIds, refMes) {
    return this.getCacheData(this._contabCarteiraKey(ano, empresaIds, refMes));
  }

  async getContabilidadeCarteiraAno(ano, empresaIds, refMes, { onRevalidate, force = false } = {}) {
    const key = this._contabCarteiraKey(ano, empresaIds, refMes);
    return this._cachedGet(key, () => {
      const ids = (empresaIds || []).filter(Boolean).join(',');
      const params = new URLSearchParams({ ano: String(ano) });
      if (ids) params.set('ids', ids);
      if (refMes != null) params.set('refMes', String(refMes));
      return this.makeRequest(`/api/contabilidade/carteira-ano?${params.toString()}`, { method: 'GET' });
    }, { onRevalidate, force });
  }

  async getContabilidadePipeline(empresaId, ano, refMes, { force = false, onRevalidate } = {}) {
    const params = new URLSearchParams({ ano: String(ano) });
    if (refMes != null) params.set('refMes', String(refMes));
    return this._cachedGet(
      keyContab(empresaId, 'pipeline', ano, refMes ?? ''),
      () => this.makeRequest(`/api/contabilidade/${empresaId}/pipeline?${params.toString()}`, { method: 'GET' }),
      { force, onRevalidate }
    );
  }

  getContabilidadePipelineCache(empresaId, ano, refMes) {
    return this.getCacheData(keyContab(empresaId, 'pipeline', ano, refMes ?? ''));
  }

  async getContabilidadePlanoContas(empresaId, { force = false, onRevalidate } = {}) {
    return this._cachedGet(
      keyContab(empresaId, 'plano-contas'),
      () => this.makeRequest(`/api/contabilidade/${empresaId}/plano-contas`, { method: 'GET' }),
      { force, onRevalidate }
    );
  }

  getContabilidadePlanoContasCache(empresaId) {
    return this.getCacheData(keyContab(empresaId, 'plano-contas'));
  }

  async criarContabilidadeContaPlano(empresaId, payload) {
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/plano-contas`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async atualizarContabilidadeContaPlano(empresaId, contaId, payload) {
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/plano-contas/${contaId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  /* ============================================================
     Plano de contas — árvore editável
     As 4 rotas abaixo ainda estão sendo escritas no backend. Elas
     ficam isoladas aqui de propósito: a tela chama sempre o mesmo
     nome de função e, quando a rota entrar no ar, nada muda no
     componente. Enquanto não existir, a chamada rejeita e a tela
     mostra o erro na própria linha (sem quebrar a árvore).
     ============================================================ */

  /**
   * Pergunta ao backend qual código a conta nova deve receber.
   * É o backend quem manda: só ele conhece as lacunas de numeração
   * e a regra de renumeração ao inserir no meio da faixa.
   */
  async sugerirCodigoPlano(empresaId, params = {}) {
    const qs = new URLSearchParams();
    if (params.paiId != null && params.paiId !== '') qs.set('paiId', String(params.paiId));
    if (params.paiCodigo) qs.set('paiCodigo', String(params.paiCodigo));
    if (params.posicao) qs.set('posicao', String(params.posicao));
    // O contrato do backend usa `referencialCodigo` (conta oficial SPED).
    // Aceita o nome antigo apenas para não quebrar chamadas ainda em cache.
    const referencialCodigo = params.referencialCodigo || params.referenciaCodigo;
    if (referencialCodigo) qs.set('referencialCodigo', String(referencialCodigo));
    const sufixo = qs.toString() ? `?${qs.toString()}` : '';
    return this.makeRequest(
      `/api/contabilidade/${empresaId}/plano-contas/sugerir-codigo${sufixo}`,
      { method: 'GET' }
    );
  }

  async criarSubcontaPlano(empresaId, payload) {
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/plano-contas/subconta`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async renomearContaPlano(empresaId, contaId, descricao) {
    // Rota `/renomear`, não o PATCH genérico: a regra dela (`origem !==
    // 'referencial'`) é a mesma que a árvore aplica ao habilitar o botão. O
    // PATCH antigo exige `contaEhSubconta`, que é mais restrito — front e
    // back discordariam em conta sintética de extensão.
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/plano-contas/${contaId}/renomear`, {
      method: 'PATCH',
      body: JSON.stringify({ descricao }),
    });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async inativarContaPlano(empresaId, contaId) {
    const res = await this.makeRequest(
      `/api/contabilidade/${empresaId}/plano-contas/${contaId}/inativar`,
      { method: 'POST' }
    );
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async getContabilidadeContasBanco(empresaId, { force = false, onRevalidate } = {}) {
    return this._cachedGet(
      keyContab(empresaId, 'contas-banco'),
      () => this.makeRequest(`/api/contabilidade/${empresaId}/contas-bancarias`, { method: 'GET' }),
      { force, onRevalidate }
    );
  }

  getContabilidadeContasBancoCache(empresaId) {
    return this.getCacheData(keyContab(empresaId, 'contas-banco'));
  }

  async criarContabilidadeContaBanco(empresaId, payload) {
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/contas-bancarias`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async getContabilidadeLancamentos(empresaId, { ano, mes, q } = {}, { force = false, onRevalidate } = {}) {
    const params = new URLSearchParams();
    if (ano) params.set('ano', String(ano));
    if (mes) params.set('mes', String(mes));
    if (q) params.set('q', String(q));
    const qs = params.toString();
    return this._cachedGet(
      keyContab(empresaId, 'lancamentos', ano ?? '', mes ?? '', q ?? ''),
      () => this.makeRequest(`/api/contabilidade/${empresaId}/lancamentos${qs ? `?${qs}` : ''}`, { method: 'GET' }),
      { force, onRevalidate }
    );
  }

  getContabilidadeLancamentosCache(empresaId, { ano, mes, q } = {}) {
    return this.getCacheData(keyContab(empresaId, 'lancamentos', ano ?? '', mes ?? '', q ?? ''));
  }

  /**
   * Fluxo contábil com acompanhamento: lê NDJSON e entrega cada passo assim
   * que o backend termina — a barra mede execução real, não tempo estimado.
   * @param {(evento:object)=>void} onEvento `inicio` | `passo` | `fim` | `erro`
   */
  async executarContabilidadeFluxoStream(empresaId, { ano, mes }, onEvento) {
    const resposta = await fetch(
      `${this.baseURL}/api/contabilidade/${empresaId}/integracao/fluxo-completo/stream`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...this._authHeaders(),
        },
        body: JSON.stringify({ ano, mes }),
      }
    );
    if (!resposta.ok || !resposta.body) {
      const texto = await resposta.text().catch(() => '');
      throw new Error(texto || `Falha ao iniciar o fluxo (HTTP ${resposta.status}).`);
    }

    const leitor = resposta.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let final = null;

    const consumir = (linha) => {
      const texto = linha.trim();
      if (!texto) return;
      let evento;
      try {
        evento = JSON.parse(texto);
      } catch {
        return; // linha partida entre chunks já foi tratada pelo buffer
      }
      if (evento.tipo === 'fim') final = evento.resultado;
      if (evento.tipo === 'erro') throw new Error(evento.error || 'Erro no fluxo.');
      onEvento?.(evento);
    };

    for (;;) {
      const { done, value } = await leitor.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const linhas = buffer.split('\n');
      buffer = linhas.pop() ?? '';
      for (const linha of linhas) consumir(linha);
    }
    consumir(buffer);

    invalidateAfterContabilidadeMutation(this, empresaId);
    return final;
  }

  /** Auditoria de um lançamento: documento de origem, lote, eventos e títulos. */
  async getContabilidadeLancamentoOrigem(empresaId, lancamentoId) {
    return this.makeRequest(
      `/api/contabilidade/${empresaId}/lancamentos/${lancamentoId}/origem`,
      { method: 'GET' }
    );
  }

  async criarContabilidadeLancamento(empresaId, payload) {
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/lancamentos`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async atualizarContabilidadeLancamento(empresaId, lancamentoId, payload) {
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/lancamentos/${lancamentoId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async pagarContabilidadeLancamento(empresaId, lancamentoId, payload) {
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/lancamentos/${lancamentoId}/pagar`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async pagarTodosContabilidadeLancamentos(empresaId, payload) {
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/lancamentos/pagar-todos`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async importarContabilidadeExtrato(empresaId, { contaBancariaId, conteudo, conteudoBase64, arquivoNome, formato }) {
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/extrato/import`, {
      method: 'POST',
      body: JSON.stringify({ contaBancariaId, conteudo, conteudoBase64, arquivoNome, formato }),
    });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async getContabilidadeExtratoResumo(empresaId, { ano } = {}, { force = false, onRevalidate } = {}) {
    const params = new URLSearchParams();
    if (ano) params.set('ano', String(ano));
    const q = params.toString();
    return this._cachedGet(
      keyContab(empresaId, 'extrato-resumo', ano ?? ''),
      () => this.makeRequest(`/api/contabilidade/${empresaId}/extrato/resumo${q ? `?${q}` : ''}`, { method: 'GET' }),
      { force, onRevalidate }
    );
  }

  getContabilidadeExtratoResumoCache(empresaId, { ano } = {}) {
    return this.getCacheData(keyContab(empresaId, 'extrato-resumo', ano ?? ''));
  }

  async getContabilidadeExtratoMovimentos(empresaId, { ano, mes, status, todos } = {}, { force = false, onRevalidate } = {}) {
    const params = new URLSearchParams();
    if (ano) params.set('ano', String(ano));
    if (todos || mes === 'todos' || mes === 0) {
      params.set('mes', 'todos');
    } else if (mes) {
      params.set('mes', String(mes));
    }
    if (status) params.set('status', status);
    const q = params.toString();
    const mesKey = todos || mes === 'todos' || mes === 0 ? 'todos' : (mes ?? '');
    return this._cachedGet(
      keyContab(empresaId, 'extrato-mov', ano ?? '', mesKey, status ?? ''),
      () => this.makeRequest(`/api/contabilidade/${empresaId}/extrato/movimentos${q ? `?${q}` : ''}`, { method: 'GET' }),
      { force, onRevalidate }
    );
  }

  getContabilidadeExtratoMovimentosCache(empresaId, params = {}) {
    const { ano, mes, status, todos } = params;
    const mesKey = todos || mes === 'todos' || mes === 0 ? 'todos' : (mes ?? '');
    return this.getCacheData(keyContab(empresaId, 'extrato-mov', ano ?? '', mesKey, status ?? ''));
  }

  /** Dispara a classificação em segundo plano (planilha viva). Não bloqueia. */
  async iniciarContabilidadeExtratoClassificacao(empresaId, { ano } = {}) {
    const params = new URLSearchParams();
    if (ano) params.set('ano', String(ano));
    const q = params.toString();
    return this.makeRequest(`/api/contabilidade/${empresaId}/extrato/classificar/iniciar${q ? `?${q}` : ''}`, { method: 'POST' });
  }

  /** Estado atual do job de classificação (para polling ao vivo). Sem cache. */
  async progressoContabilidadeExtratoClassificacao(empresaId) {
    return this.makeRequest(`/api/contabilidade/${empresaId}/extrato/classificar/progresso`, { method: 'GET' });
  }

  /** Interrompe o job de classificação em andamento. */
  async pararContabilidadeExtratoClassificacao(empresaId) {
    return this.makeRequest(`/api/contabilidade/${empresaId}/extrato/classificar/parar`, { method: 'POST' });
  }

  async processarContabilidadeExtratoPendentes(empresaId, { ano } = {}) {
    const params = new URLSearchParams();
    if (ano) params.set('ano', String(ano));
    const q = params.toString();
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/extrato/processar-pendentes${q ? `?${q}` : ''}`, { method: 'POST' });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async getContabilidadeExtratoSugestoes(empresaId, { ano, mes } = {}, { force = false, onRevalidate } = {}) {
    const params = new URLSearchParams();
    if (ano) params.set('ano', String(ano));
    if (mes) params.set('mes', String(mes));
    const q = params.toString();
    return this._cachedGet(
      keyContab(empresaId, 'extrato-sug', ano ?? '', mes ?? ''),
      () => this.makeRequest(`/api/contabilidade/${empresaId}/extrato/sugestoes${q ? `?${q}` : ''}`, { method: 'GET' }),
      { force, onRevalidate }
    );
  }

  getContabilidadeExtratoSugestoesCache(empresaId, { ano, mes } = {}) {
    return this.getCacheData(keyContab(empresaId, 'extrato-sug', ano ?? '', mes ?? ''));
  }

  async confirmarContabilidadeExtratoSugestao(empresaId, movId, { contaDebitoId, contaCreditoId } = {}) {
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/extrato/sugestoes/${movId}/confirmar`, {
      method: 'POST',
      body: JSON.stringify({ contaDebitoId, contaCreditoId }),
    });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async confirmarTodasContabilidadeExtratoSugestoes(empresaId, { ano, mes } = {}) {
    const params = new URLSearchParams();
    if (ano) params.set('ano', String(ano));
    if (mes) params.set('mes', String(mes));
    const q = params.toString();
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/extrato/sugestoes/confirmar-todos${q ? `?${q}` : ''}`, { method: 'POST' });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async aplicarContaContabilidadeExtratoSelecionados(empresaId, {
    movimentoIds, contaClassificacaoId, confirmar = false,
  } = {}) {
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/extrato/selecionados/aplicar-conta`, {
      method: 'POST',
      body: JSON.stringify({ movimentoIds, contaClassificacaoId, confirmar }),
    });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async confirmarContabilidadeExtratoSelecionados(empresaId, { movimentoIds, overrides } = {}) {
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/extrato/selecionados/confirmar`, {
      method: 'POST',
      body: JSON.stringify({ movimentoIds, overrides }),
    });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async definirValuationContabilidadeExtratoSelecionados(empresaId, {
    movimentoIds, incluirValuation,
  } = {}) {
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/extrato/selecionados/valuation`, {
      method: 'PATCH',
      body: JSON.stringify({ movimentoIds, incluirValuation }),
    });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  /** Classifica todos os pendentes do ano (sem filtrar um mês). */
  async classificarContabilidadeExtrato(empresaId, { ano, mes } = {}) {
    const params = new URLSearchParams();
    if (ano) params.set('ano', String(ano));
    if (mes) params.set('mes', String(mes));
    const q = params.toString();
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/extrato/classificar${q ? `?${q}` : ''}`, { method: 'POST' });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  /** Gera lançamentos na data de cada movimento (competência automática). */
  async gerarLancamentosContabilidadeExtrato(empresaId, { ano, mes } = {}) {
    const params = new URLSearchParams();
    if (ano) params.set('ano', String(ano));
    if (mes) params.set('mes', String(mes));
    const q = params.toString();
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/extrato/gerar-lancamentos${q ? `?${q}` : ''}`, { method: 'POST' });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async fecharContabilidadePeriodo(empresaId, { ano, mes }) {
    const params = new URLSearchParams({ ano: String(ano), mes: String(mes) });
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/periodo/fechar?${params.toString()}`, { method: 'POST' });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async getContabilidadeBalancete(empresaId, { ano, mes }, opts = {}) {
    const params = new URLSearchParams({ ano: String(ano), mes: String(mes) });
    return this._cachedGet(
      keyContab(empresaId, 'rel-balancete', ano, mes),
      () => this.makeRequest(`/api/contabilidade/${empresaId}/relatorios/balancete?${params.toString()}`, { method: 'GET' }),
      opts
    );
  }

  async getContabilidadeBalanceteCliente(empresaId, { ano, mes }, opts = {}) {
    const params = new URLSearchParams({ ano: String(ano), mes: String(mes) });
    return this._cachedGet(
      keyContab(empresaId, 'rel-bal-cliente', ano, mes),
      () => this.makeRequest(`/api/contabilidade/${empresaId}/relatorios/balancete-cliente?${params.toString()}`, { method: 'GET' }),
      opts
    );
  }

  async getContabilidadeBalanceteSped(empresaId, { ano, mes }, opts = {}) {
    const params = new URLSearchParams({ ano: String(ano), mes: String(mes) });
    return this._cachedGet(
      keyContab(empresaId, 'rel-bal-sped', ano, mes),
      () => this.makeRequest(`/api/contabilidade/${empresaId}/relatorios/balancete-sped?${params.toString()}`, { method: 'GET' }),
      opts
    );
  }

  async getContabilidadeResumoDespesas(empresaId, { ano, mes }, opts = {}) {
    const params = new URLSearchParams({ ano: String(ano), mes: String(mes) });
    return this._cachedGet(
      keyContab(empresaId, 'rel-despesas', ano, mes),
      () => this.makeRequest(`/api/contabilidade/${empresaId}/relatorios/resumo-despesas?${params.toString()}`, { method: 'GET' }),
      opts
    );
  }

  async getContabilidadeDre(empresaId, { ano, anoInicio, anoFim, mes, mesFim, formato } = {}, opts = {}) {
    const params = new URLSearchParams({ ano: String(ano) });
    if (anoInicio) params.set('anoInicio', String(anoInicio));
    if (anoFim) params.set('anoFim', String(anoFim));
    if (formato) params.set('formato', formato);
    if (mes != null) params.set('mes', String(mes));
    if (mesFim != null) params.set('mesFim', String(mesFim));
    return this._cachedGet(
      keyContab(empresaId, 'rel-dre', anoInicio ?? ano, anoFim ?? '', mes ?? '', mesFim ?? '', formato ?? ''),
      () => this.makeRequest(`/api/contabilidade/${empresaId}/relatorios/dre?${params.toString()}`, { method: 'GET' }),
      opts
    );
  }

  async getContabilidadeBalanceteDominio(empresaId, { ano, anoInicio, anoFim, mes, mesFim, formato } = {}, opts = {}) {
    const params = new URLSearchParams({ ano: String(ano) });
    if (anoInicio) params.set('anoInicio', String(anoInicio));
    if (anoFim) params.set('anoFim', String(anoFim));
    if (formato) params.set('formato', formato);
    if (mes != null) params.set('mes', String(mes));
    if (mesFim != null) params.set('mesFim', String(mesFim));
    return this._cachedGet(
      keyContab(empresaId, 'rel-bal-dom', anoInicio ?? ano, anoFim ?? '', mes ?? '', mesFim ?? '', formato ?? ''),
      () => this.makeRequest(`/api/contabilidade/${empresaId}/relatorios/balancete-dominio?${params.toString()}`, { method: 'GET' }),
      opts
    );
  }

  async getContabilidadeBalanco(empresaId, { ano, anoInicio, anoFim, mes, mesFim, formato } = {}, opts = {}) {
    const params = new URLSearchParams({ ano: String(ano) });
    if (anoInicio) params.set('anoInicio', String(anoInicio));
    if (anoFim) params.set('anoFim', String(anoFim));
    if (formato) params.set('formato', formato);
    if (mes != null) params.set('mes', String(mes));
    if (mesFim != null) params.set('mesFim', String(mesFim));
    return this._cachedGet(
      keyContab(empresaId, 'rel-balanco', anoInicio ?? ano, anoFim ?? '', mes ?? '', mesFim ?? '', formato ?? ''),
      () => this.makeRequest(`/api/contabilidade/${empresaId}/relatorios/balanco?${params.toString()}`, { method: 'GET' }),
      opts
    );
  }

  async getContabilidadeRazao(empresaId, { ano, anoInicio, anoFim, mes, mesFim, conta, formato } = {}, opts = {}) {
    const params = new URLSearchParams({ ano: String(ano) });
    if (anoInicio) params.set('anoInicio', String(anoInicio));
    if (anoFim) params.set('anoFim', String(anoFim));
    if (formato) params.set('formato', formato);
    if (mes != null) params.set('mes', String(mes));
    if (mesFim != null) params.set('mesFim', String(mesFim));
    if (conta) params.set('conta', conta);
    return this._cachedGet(
      keyContab(empresaId, 'rel-razao', anoInicio ?? ano, anoFim ?? '', mes ?? '', mesFim ?? '', conta ?? '', formato ?? ''),
      () => this.makeRequest(`/api/contabilidade/${empresaId}/relatorios/razao?${params.toString()}`, { method: 'GET' }),
      opts
    );
  }

  async gerarContabilidadeRelatorioPdf(empresaId, tipo, { ano, anoInicio, anoFim, mes, mesFim, conta, modelo, formato } = {}) {
    const params = new URLSearchParams({ ano: String(ano) });
    params.set('_', String(Date.now()));
    if (anoInicio) params.set('anoInicio', String(anoInicio));
    if (anoFim) params.set('anoFim', String(anoFim));
    if (formato) params.set('formato', formato);
    if (mes != null) params.set('mes', String(mes));
    if (mesFim != null) params.set('mesFim', String(mesFim));
    if (conta) params.set('conta', conta);
    if (modelo) params.set('modelo', modelo);
    const url = `${this.baseURL}/api/contabilidade/${empresaId}/relatorios/pdf/${tipo}?${params.toString()}`;
    return this._fetchPdfBlob(url);
  }

  async getContabilidadeRelatorioHtml(empresaId, tipo, { ano, anoInicio, anoFim, mes, mesFim, conta, modelo, formato } = {}) {
    const params = new URLSearchParams({ ano: String(ano) });
    params.set('_', String(Date.now()));
    if (anoInicio) params.set('anoInicio', String(anoInicio));
    if (anoFim) params.set('anoFim', String(anoFim));
    if (formato) params.set('formato', formato);
    if (mes != null) params.set('mes', String(mes));
    if (mesFim != null) params.set('mesFim', String(mesFim));
    if (conta) params.set('conta', conta);
    if (modelo) params.set('modelo', modelo);
    return this.makeRequest(
      `/api/contabilidade/${empresaId}/relatorios/html/${tipo}?${params.toString()}`,
      { method: 'GET', cache: 'no-store' },
    );
  }

  async limparContabilidadeDados(empresaId, {
    escopo = 'mes', ano, mes, reinicializarPlano = false,
  } = {}) {
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/dados`, {
      method: 'DELETE',
      body: JSON.stringify({ escopo, ano, mes, reinicializarPlano }),
    });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async limparContabilidadeExtratoOfx(empresaId, { escopo = 'ano', ano, mes } = {}) {
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/extrato`, {
      method: 'DELETE',
      body: JSON.stringify({ escopo, ano, mes }),
    });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async getContabilidadeIntegracaoStatus(empresaId, { ano, mes }, { force = false, onRevalidate } = {}) {
    const params = new URLSearchParams({ ano: String(ano), mes: String(mes ?? 1) });
    return this._cachedGet(
      keyContab(empresaId, 'integ', ano, mes ?? 1),
      () => this.makeRequest(`/api/contabilidade/${empresaId}/integracao/status?${params.toString()}`, { method: 'GET' }),
      { force, onRevalidate }
    );
  }

  getContabilidadeIntegracaoStatusCache(empresaId, { ano, mes }) {
    return this.getCacheData(keyContab(empresaId, 'integ', ano, mes ?? 1));
  }

  async importarContabilidadeFaturamento(empresaId, { ano, mes }) {
    const params = new URLSearchParams({ ano: String(ano), mes: String(mes ?? 1) });
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/integracao/faturamento?${params.toString()}`, { method: 'POST' });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async importarContabilidadeEntradas(empresaId, { ano, mes }) {
    const params = new URLSearchParams({ ano: String(ano), mes: String(mes ?? 1) });
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/integracao/entradas?${params.toString()}`, { method: 'POST' });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async importarContabilidadeNotasPorFonte(empresaId, { ano, mes, sentido, fonte }) {
    const params = new URLSearchParams({ ano: String(ano), mes: String(mes ?? 1) });
    const sentidoSeguro = sentido === 'emitida' ? 'emitida' : 'tomada';
    if (!['xml', 'sieg', 'txt', 'csv', 'api', 'manual', 'pgdas', 'nao_identificada', 'todas'].includes(fonte)) {
      throw new Error('Fonte de importação inválida.');
    }
    const fonteSegura = fonte;
    const res = await this.makeRequest(
      `/api/contabilidade/${empresaId}/integracao/notas/${sentidoSeguro}/${fonteSegura}?${params.toString()}`,
      { method: 'POST' }
    );
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async importarContabilidadeAuditoria(empresaId, { ano, mes, fonte }) {
    const params = new URLSearchParams({ ano: String(ano), mes: String(mes ?? 1) });
    const fonteSegura = ['pgdas', 'das_guia', 'prolabore', 'parcelamentos', 'completa'].includes(fonte)
      ? fonte
      : 'completa';
    const res = await this.makeRequest(
      `/api/contabilidade/${empresaId}/integracao/auditoria/${fonteSegura}?${params.toString()}`,
      { method: 'POST' }
    );
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async executarContabilidadeFluxoDocumental(empresaId, { ano, mes }) {
    const params = new URLSearchParams({ ano: String(ano), mes: String(mes ?? 1) });
    const res = await this.makeRequest(
      `/api/contabilidade/${empresaId}/integracao/documental-completo?${params.toString()}`,
      { method: 'POST' }
    );
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async importarContabilidadeDasEstimado(empresaId, { ano, mes }) {
    const params = new URLSearchParams({ ano: String(ano), mes: String(mes ?? 1) });
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/integracao/das-estimado?${params.toString()}`, { method: 'POST' });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async importarContabilidadeProlaboreEstimado(empresaId, { ano, mes }) {
    const params = new URLSearchParams({ ano: String(ano), mes: String(mes ?? 1) });
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/integracao/prolabore-estimado?${params.toString()}`, { method: 'POST' });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async importarContabilidadeProlaboreConfigurado(empresaId, { ano, mes }) {
    const params = new URLSearchParams({ ano: String(ano), mes: String(mes ?? 1) });
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/integracao/prolabore-configurado?${params.toString()}`, { method: 'POST' });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async importarContabilidadeFiscal(empresaId, { ano, mes }) {
    const params = new URLSearchParams({ ano: String(ano), mes: String(mes) });
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/integracao/fiscal?${params.toString()}`, { method: 'POST' });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async importarContabilidadeProlabore(empresaId, { ano, mes }) {
    const params = new URLSearchParams({ ano: String(ano), mes: String(mes) });
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/integracao/prolabore?${params.toString()}`, { method: 'POST' });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async cadastrarContabilidadeDespesaFixa(empresaId, dados) {
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/integracao/despesas-fixas`, {
      method: 'POST',
      body: JSON.stringify(dados),
    });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async provisionarContabilidadeDespesaFixa(empresaId, { ano, mes, chave }) {
    const params = new URLSearchParams({ ano: String(ano), mes: String(mes) });
    const res = await this.makeRequest(
      `/api/contabilidade/${empresaId}/integracao/despesas-fixas/${encodeURIComponent(chave)}/lancar?${params.toString()}`,
      { method: 'POST' }
    );
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async executarContabilidadeFluxoCompleto(empresaId, { ano, mes }) {
    const params = new URLSearchParams({ ano: String(ano), mes: String(mes ?? 1) });
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/integracao/fluxo-completo?${params.toString()}`, { method: 'POST' });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  async conciliarContabilidade(empresaId, { ano, mes }) {
    const params = new URLSearchParams({ ano: String(ano), mes: String(mes) });
    const res = await this.makeRequest(`/api/contabilidade/${empresaId}/conciliacao/executar?${params.toString()}`, { method: 'POST' });
    invalidateAfterContabilidadeMutation(this, empresaId);
    return res;
  }

  /** Escritório responsável (contratante Serpro / white-label). */
  async getTenantInfo() {
    return this.makeRequest('/api/tenant/info', { method: 'GET' });
  }

  async getTenantDemoDestino(origem = '') {
    const q = origem ? `?origem=${encodeURIComponent(origem)}` : '';
    return this.makeRequest(`/api/tenant/demo${q}`, { method: 'GET' });
  }

  async getEscritorioStatus(testar = false) {
    const q = testar ? '?testar=1' : '';
    return this.makeRequest(`/api/escritorio${q}`, { method: 'GET' });
  }

  async getEscritorioFormulario() {
    return this.makeRequest('/api/escritorio/formulario', { method: 'GET' });
  }

  async salvarEscritorio(payload) {
    return this.makeRequest('/api/escritorio', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async testarEscritorioConexao() {
    return this.makeRequest('/api/escritorio/testar', { method: 'POST' });
  }

  async salvarEscritorioAmbiente(ambiente, testar = false) {
    return this.makeRequest('/api/escritorio/ambiente', {
      method: 'PUT',
      body: JSON.stringify({ ambiente, testar }),
    });
  }

  async removerEscritorio() {
    return this.makeRequest('/api/escritorio', { method: 'DELETE' });
  }

  async getEscritorioConfig() {
    return this.makeRequest('/api/escritorio/config', { method: 'GET' });
  }

  /* ── Cofre de XMLs da SIEG ────────────────────────────────────────────── */

  /** Status da integração. A chave NUNCA volta — só máscara + 4 últimos. */
  async getSiegStatus() {
    return this.makeRequest('/api/escritorio/sieg', { method: 'GET' });
  }

  async salvarSiegChave({ apiKey, nivelAcesso, expiraEm }) {
    return this.makeRequest('/api/escritorio/sieg', {
      method: 'POST',
      body: JSON.stringify({ apiKey, nivelAcesso, expiraEm }),
    });
  }

  async removerSiegChave() {
    return this.makeRequest('/api/escritorio/sieg', { method: 'DELETE' });
  }

  async testarSiegConexao() {
    return this.makeRequest('/api/escritorio/sieg/testar', { method: 'POST' });
  }

  /** Quantos documentos existem no Cofre × quantos já temos (não baixa nada). */
  async previewSieg(empresaId, { inicio, fim, sentidos }) {
    return this.makeRequest(`/api/fiscal/faturamento/${empresaId}/preview-sieg`, {
      method: 'POST',
      body: JSON.stringify({ inicio, fim, sentidos }),
    });
  }

  /** Dispara a importação e devolve { jobId } — acompanhar por progressoSieg. */
  async importarSieg(empresaId, { inicio, fim, tipos, sentidos, eventos }) {
    return this.makeRequest(`/api/fiscal/faturamento/${empresaId}/importar-sieg`, {
      method: 'POST',
      body: JSON.stringify({ inicio, fim, tipos, sentidos, eventos }),
    });
  }

  async progressoSieg(empresaId, jobId) {
    return this.makeRequest(`/api/fiscal/faturamento/${empresaId}/sieg-progresso/${jobId}`, { method: 'GET' });
  }

  async abortarSieg(empresaId, jobId) {
    return this.makeRequest(`/api/fiscal/faturamento/${empresaId}/sieg-abortar/${jobId}`, { method: 'POST' });
  }

  /** Lote SIEG executado no servidor. `detalhe` = ids cujo log vem completo. */
  async getSiegLoteAtual({ detalhe = [] } = {}) {
    const qs = detalhe.length ? `?detalhe=${encodeURIComponent(detalhe.join(','))}` : '';
    return this.makeRequest(`/api/fiscal/faturamento/sieg-lote/atual${qs}`, { method: 'GET' });
  }

  async getSiegLote(loteId, { detalhe = [] } = {}) {
    const qs = detalhe.length ? `?detalhe=${encodeURIComponent(detalhe.join(','))}` : '';
    return this.makeRequest(`/api/fiscal/faturamento/sieg-lote/${loteId}${qs}`, { method: 'GET' });
  }

  async listarSiegLotes() {
    return this.makeRequest('/api/fiscal/faturamento/sieg-lote/historico', { method: 'GET' });
  }

  async iniciarSiegLote({ empresaIds, pedido }) {
    return this.makeRequest('/api/fiscal/faturamento/sieg-lote', {
      method: 'POST',
      body: JSON.stringify({ empresaIds, pedido }),
    });
  }

  async pararSiegLote(loteId) {
    return this.makeRequest(`/api/fiscal/faturamento/sieg-lote/${loteId}/parar`, { method: 'POST' });
  }

  async corrigirSiegLote(loteId, { empresaId, pedido, linhasBase }) {
    return this.makeRequest(`/api/fiscal/faturamento/sieg-lote/${loteId}/corrigir`, {
      method: 'POST',
      body: JSON.stringify({ empresaId, pedido, linhasBase }),
    });
  }

  async excluirSiegLote(loteId) {
    return this.makeRequest(`/api/fiscal/faturamento/sieg-lote/${loteId}`, { method: 'DELETE' });
  }

  /** Sessões gravadas em sieg_audit_passo (lista ou detalhe com tela reconstruída). */
  async auditoriaSieg(empresaId, { jobId, limite, preview } = {}) {
    const q = new URLSearchParams();
    if (jobId) q.set('jobId', jobId);
    if (limite) q.set('limite', String(limite));
    if (preview) q.set('preview', '1');
    const qs = q.toString();
    return this.makeRequest(
      `/api/fiscal/faturamento/${empresaId}/sieg-auditoria${qs ? `?${qs}` : ''}`,
      { method: 'GET' },
    );
  }

  /** Marca dos documentos (PDFs) — logo, cores, PIX, linhas do cabeçalho. */
  async getEscritorioMarca() {
    return this.makeRequest('/api/escritorio/marca', { method: 'GET' });
  }

  /** Logo do escritório (tema Personalizado) — blob autenticado. */
  async getEscritorioMarcaLogoBlob() {
    const response = await fetch(`${this.baseURL}/api/escritorio/marca/logo`, {
      method: 'GET',
      headers: this._authHeaders(),
    });
    if (response.status === 404) return null;
    if (!response.ok) {
      let msg = `Erro ${response.status}`;
      try {
        const j = JSON.parse(await response.text());
        if (j?.error) msg = j.error;
      } catch (_) { /* ignore */ }
      throw new Error(msg);
    }
    return response.blob();
  }

  async salvarEscritorioMarca(payload) {
    return this.makeRequest('/api/escritorio/marca', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  /** Preview PDF da marca (rascunho do formulário). Abre blob no browser. */
  async previewEscritorioMarca(payload) {
    const response = await fetch(`${this.baseURL}/api/escritorio/marca/preview`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...this._authHeaders(),
      },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      let msg = `Erro ${response.status}`;
      try {
        const j = JSON.parse(await response.text());
        if (j?.error) msg = j.error;
      } catch (_) { /* ignore */ }
      throw new Error(msg);
    }
    return { blob: await response.blob(), filename: 'preview-marca-escritorio.pdf' };
  }

  async salvarEscritorioConsultor(payload) {
    return this.makeRequest('/api/escritorio/consultor', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  /** Testa chave Anthropic ou OpenAI. body: { provedor, apiKey? } */
  async testarEscritorioConsultorChave(payload) {
    return this.makeRequest('/api/escritorio/consultor/testar', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  // Central de Comunicados — V1 (dados sempre isolados no banco do tenant).
  async listarComunicados(tipo = 'rascunhos') {
    return this.makeRequest(`/api/comunicados?tipo=${encodeURIComponent(tipo)}`, { method: 'GET' });
  }

  async buscarComunicado(id) {
    return this.makeRequest(`/api/comunicados/${id}`, { method: 'GET' });
  }

  async criarComunicado(payload) {
    return this.makeRequest('/api/comunicados', { method: 'POST', body: JSON.stringify(payload) });
  }

  async salvarComunicado(id, payload) {
    return this.makeRequest(`/api/comunicados/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
  }

  async gravarModeloComunicado(id, payload) {
    const url = id ? `/api/comunicados/modelos/${id}` : '/api/comunicados/modelos';
    return this.makeRequest(url, { method: id ? 'PUT' : 'POST', body: JSON.stringify(payload) });
  }

  async salvarComunicadoComoModelo(id, payload) {
    return this.makeRequest(`/api/comunicados/${id}/salvar-modelo`, { method: 'POST', body: JSON.stringify(payload) });
  }

  async aplicarModeloComunicado(id, payload) {
    return this.makeRequest(`/api/comunicados/modelos/${id}/aplicar`, { method: 'POST', body: JSON.stringify(payload) });
  }

  async duplicarModeloComunicado(id) {
    return this.makeRequest(`/api/comunicados/modelos/${id}/duplicar`, { method: 'POST' });
  }

  async restaurarVersaoComunicado(id, versaoId) {
    return this.makeRequest(`/api/comunicados/${id}/restaurar/${versaoId}`, { method: 'POST' });
  }

  async sugerirComunicadoIa(id, payload) {
    return this.makeRequest(`/api/comunicados/${id}/ia`, { method: 'POST', body: JSON.stringify(payload) });
  }

  async previewComunicado(payload) {
    const response = await fetch(`${this.baseURL}/api/comunicados/preview`, {
      method: 'POST',
      headers: this._authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body?.error || `Erro ${response.status}`);
    }
    return response.text();
  }

  async gerarPdfComunicado(id) {
    const response = await fetch(`${this.baseURL}/api/comunicados/${id}/pdf`, {
      method: 'POST', headers: this._authHeaders(),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body?.error || `Erro ${response.status}`);
    }
    return { blob: await response.blob(), filename: parseFilenameFromContentDisposition(response.headers.get('content-disposition')) || 'comunicado.pdf' };
  }

  async baixarPdfComunicadoGerado(geracaoId) {
    const response = await fetch(`${this.baseURL}/api/comunicados/geracoes/${geracaoId}/pdf`, {
      headers: this._authHeaders(),
    });
    if (!response.ok) throw new Error(`Erro ${response.status} ao baixar o comunicado.`);
    return { blob: await response.blob(), filename: parseFilenameFromContentDisposition(response.headers.get('content-disposition')) || 'comunicado.pdf' };
  }

  async getTelegramConfig() {
    return this.makeRequest('/api/telegram/config', { method: 'GET' });
  }

  async salvarTelegramConfig(payload) {
    return this.makeRequest('/api/telegram/config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  async testarTelegramRobo() {
    return this.makeRequest('/api/telegram/test', { method: 'POST' });
  }
}

// Exportar instância única
const contabilService = new ContabilService();
export default contabilService;
