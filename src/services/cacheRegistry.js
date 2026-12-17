/**
 * Registro de namespaces e invalidação do cache de leitura (contabilService).
 * Padrão: stale-while-revalidate — ver documentacao-sistema/CACHE.md
 */

export const CACHE_SOFT_TTL_MS = 45 * 1000;
export const CACHE_HARD_TTL_MS = 24 * 60 * 60 * 1000;

/** Prefixos de chave — manter estáveis (localStorage persiste entre sessões). */
export const CachePrefix = {
  QUADRO: 'quadro',
  EMPRESA: 'empresa:',
  FATURAMENTO: 'fat:',
  REFORMA: 'reforma:',
  DAS: 'das:',
  APURACAO: 'apur:',
  SITFIS: 'sitfis:',
  CAIXA_POSTAL: 'caixa:',
  CONTAB: 'contab:',
  CARTEIRA_FISCAL: 'carteira-ano:',
  CARTEIRA_CONTAB: 'contab-carteira:',
  ESOCIAL: 'esocial:',
  PGDAS_PERFIL: 'pgdas-perfil:',
  VISAO: 'visao:',
};

export function keyQuadro() {
  return CachePrefix.QUADRO;
}

export function keyEmpresaDetalhes(empresaId) {
  return `${CachePrefix.EMPRESA}${empresaId}:detalhes`;
}

export function keyEmpresaCertificado(empresaId) {
  return `${CachePrefix.EMPRESA}${empresaId}:certificado`;
}

export function keyFaturamentoMes(empresaId, ano, mes) {
  return `${CachePrefix.FATURAMENTO}${empresaId}:mes:${ano}:${mes}`;
}

export function keyFaturamentoAnalitico(empresaId, ano, mes) {
  return `${CachePrefix.FATURAMENTO}${empresaId}:analitico:${ano}:${mes}`;
}

export function keyFaturamentoCurvas(empresaId, meses, ano) {
  return `${CachePrefix.FATURAMENTO}${empresaId}:curvas:${meses}:${ano}`;
}

/** HTML do relatório reforma (hub) — chave por empresa + anexo(s) + mês. */
export function keyReformaDocumentoHtml(empresaId, anexoRelatorio = 'auto', mesReferencia = null, includeAuditoria = false) {
  const raw = Array.isArray(anexoRelatorio)
    ? anexoRelatorio.join(',')
    : String(anexoRelatorio || 'auto');
  const anexo = raw === 'auto' || !raw
    ? 'auto'
    : raw.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean).sort().join(',') || 'auto';
  const mes = mesReferencia != null ? String(mesReferencia).replace(/\D/g, '') : '';
  const mesKey = /^\d{6}$/.test(mes) ? mes : 'auto';
  return `${CachePrefix.REFORMA}${empresaId}:doc-html:${anexo}:${mesKey}:aud-${includeAuditoria ? 1 : 0}`;
}

/** HTML da 3.001. Tela e Preview são documentos diferentes — cada modo tem sua chave. */
export function keyReformaDocumentoV3Html(empresaId, modo = 'tela', mesReferencia = null, formato = 'detalhado',
  empresaFilialId = null, includeLucroPresumido = false) {
  const mes = mesReferencia != null ? String(mesReferencia).replace(/\D/g, '') : '';
  const mesKey = /^\d{6}$/.test(mes) ? mes : 'auto';
  const filial = Number(empresaFilialId);
  const filialKey = Number.isInteger(filial) && filial > 0 ? `:f${filial}` : '';
  const lpKey = includeLucroPresumido ? ':lp' : '';
  // v4: o servidor passou a ser a autoridade do cache persistente e fabrica a
  // análise em worker. Não reaproveitar no browser um HTML anterior a essa fila.
  return `${CachePrefix.REFORMA}${empresaId}:doc-v3:v6:${formato}:${modo}:${mesKey}${filialKey}${lpKey}`;
}

/** HTML do comunicado MEI. */
export function keyReformaMeiDocumentoHtml(empresaId) {
  return `${CachePrefix.REFORMA}${empresaId}:mei-doc-html`;
}

/** HTML do comunicado Simples (estratégias híbrido). */
export function keyReformaComunicadoHtml(empresaId) {
  return `${CachePrefix.REFORMA}${empresaId}:comunicado-html`;
}

export function keyDasPainel(empresaId, ano) {
  return `${CachePrefix.DAS}${empresaId}:painel:${ano}`;
}

export function keyDasExtrato(empresaId, numeroDas, periodoApuracao) {
  return `${CachePrefix.DAS}${empresaId}:extrato:${numeroDas}:${periodoApuracao || ''}`;
}

export function keyPgdasDeclaracao(empresaId, periodo) {
  return `${CachePrefix.DAS}${empresaId}:decl:${periodo}`;
}

export function keyApuracaoSalva(empresaId, ano, mes) {
  return `${CachePrefix.APURACAO}${empresaId}:salva:${ano}:${mes}`;
}

export function keyDctfwebStatus(empresaId, ano, mes) {
  return `${CachePrefix.APURACAO}${empresaId}:dctf:${ano}:${mes}`;
}

export function keyMitLista(empresaId, ano, mes) {
  return `${CachePrefix.APURACAO}${empresaId}:mit-lista:${ano}:${mes || ''}`;
}

export function keyMitConsulta(empresaId, idApuracao) {
  return `${CachePrefix.APURACAO}${empresaId}:mit-consulta:${idApuracao}`;
}

export function keyAuditoriaLp(empresaId, ano, mes) {
  return `${CachePrefix.APURACAO}${empresaId}:aud-lp:${ano}:${mes}`;
}

export function keyAuditoriaSn(empresaId, ano, mes) {
  return `${CachePrefix.DAS}${empresaId}:aud-sn:${ano}:${mes}`;
}

export function keySitfis(empresaId) {
  return `${CachePrefix.SITFIS}${empresaId}`;
}

export function keyCaixaPostalResumo(empresaId) {
  return `${CachePrefix.CAIXA_POSTAL}${empresaId}:resumo`;
}

export function keyCaixaPostalLista(empresaId, filtro) {
  return `${CachePrefix.CAIXA_POSTAL}${empresaId}:lista:${filtro || 'nao_lida'}`;
}

export function keyCaixaPostalDetalhe(empresaId, isn) {
  return `${CachePrefix.CAIXA_POSTAL}${empresaId}:det:v2:${isn}`;
}

export function keyContab(empresaId, resource, ...parts) {
  const suffix = parts.map((p) => (p == null ? '' : String(p))).join(':');
  return `${CachePrefix.CONTAB}${empresaId}:${resource}${suffix ? `:${suffix}` : ''}`;
}

export function keyPgdasPerfil(empresaId) {
  return `${CachePrefix.PGDAS_PERFIL}${empresaId}`;
}

export function keyEsocialSocios({ competencia, busca, soAtivos } = {}) {
  return `${CachePrefix.ESOCIAL}socios:${competencia || ''}:${busca || ''}:${soAtivos ? '1' : '0'}`;
}

export function keyEsocialSocio(id) {
  return `${CachePrefix.ESOCIAL}socio:${id}`;
}

export function keyEsocialProlabore(socioId, competencia) {
  return `${CachePrefix.ESOCIAL}prolabore:${socioId}:${competencia || ''}`;
}

export function keyEsocialPipeline(socioId, competencia) {
  return `${CachePrefix.ESOCIAL}pipeline:${socioId}:${competencia || ''}`;
}

function parteChave(valor) {
  if (valor == null || valor === '') return '';
  return encodeURIComponent(String(valor));
}

/** Obrigações do mês da carteira. Filtro, busca e regime entram na chave. */
export function keyObrigacoesMes(ano, mes, { filtro = 'todos', busca = '', regime = null } = {}) {
  return `${CachePrefix.VISAO}obrigacoes:${parteChave(ano)}:${parteChave(mes)}:${parteChave(filtro)}:${parteChave(busca)}:${parteChave(regime)}`;
}

/** Agenda de prazos da visão geral. */
export function keyDashboardAgenda(ano, mes) {
  return `${CachePrefix.VISAO}agenda:${parteChave(ano)}:${parteChave(mes)}`;
}

/** Resumo de faturamento e impostos. Sem empresaId, é a carteira inteira. */
export function keyFaturamentoResumoCarteira(ano, mes, empresaId = null) {
  return `${CachePrefix.VISAO}fat-resumo:${parteChave(ano)}:${parteChave(mes)}:${parteChave(empresaId || 'carteira')}`;
}

/** Invalidação por empresa (fiscal + contábil + situação). */
export function invalidateEmpresaScoped(service, empresaId) {
  if (empresaId == null || empresaId === '') return;
  const id = String(empresaId);
  service.invalidateCache(`${CachePrefix.EMPRESA}${id}:`);
  service.invalidateCache(`${CachePrefix.FATURAMENTO}${id}:`);
  service.invalidateCache(`${CachePrefix.REFORMA}${id}:`);
  service.invalidateCache(`${CachePrefix.DAS}${id}:`);
  service.invalidateCache(`${CachePrefix.APURACAO}${id}:`);
  service.invalidateCache(`${CachePrefix.SITFIS}${id}`);
  service.invalidateCache(`${CachePrefix.CAIXA_POSTAL}${id}:`);
  service.invalidateCache(`${CachePrefix.CONTAB}${id}:`);
  service.invalidateCache(`${CachePrefix.PGDAS_PERFIL}${id}`);
}

export function invalidateCarteiras(service) {
  service.invalidateCache(CachePrefix.CARTEIRA_FISCAL);
  service.invalidateCache(CachePrefix.CARTEIRA_CONTAB);
  service.invalidateCache(CachePrefix.VISAO);
}

export function invalidateQuadro(service) {
  service.invalidateCache(CachePrefix.QUADRO);
}

/** Cadastro / exclusão / alteração de empresa. */
export function invalidateAfterEmpresaMutation(service, empresaId) {
  service.invalidateEmpresas();
  invalidateEmpresaScoped(service, empresaId);
  invalidateQuadro(service);
  invalidateCarteiras(service);
}

export function invalidateAfterFaturamentoMutation(service, empresaId) {
  service.invalidateCache(`${CachePrefix.FATURAMENTO}${empresaId}:`);
  service.invalidateCache(`${CachePrefix.REFORMA}${empresaId}:`);
  invalidateCarteiras(service);
  service.invalidateCache(`${CachePrefix.CONTAB}${empresaId}:integ`);
}

export function invalidateAfterDasMutation(service, empresaId) {
  service.invalidateCache(`${CachePrefix.DAS}${empresaId}:`);
  invalidateCarteiras(service);
  service.invalidateCache(`${CachePrefix.FATURAMENTO}${empresaId}:`);
}

export function invalidateAfterApuracaoMutation(service, empresaId) {
  service.invalidateCache(`${CachePrefix.APURACAO}${empresaId}:`);
  invalidateCarteiras(service);
}

export function invalidateAfterContabilidadeMutation(service, empresaId) {
  service.invalidateCache(`${CachePrefix.CONTAB}${empresaId}:`);
  invalidateCarteiras(service);
}

export function invalidateAfterQuadroMutation(service) {
  invalidateQuadro(service);
  invalidateCarteiras(service);
}

export function invalidateAfterEsocialMutation(service) {
  service.invalidateCache(CachePrefix.ESOCIAL);
  invalidateCarteiras(service);
}
