/**
 * Fail-closed para integrações externas em tenant demonstrativo.
 *
 * `serproMock: true` marca rotas cujo único destino externo é o Serpro Integra
 * Contador. No demo o ambiente Serpro é imposto como `mock` (resolveAmbienteTenant)
 * e o cliente HTTP ainda recusa rede (nucleo/tenant/demo-guard). Só nessa
 * condição a rota segue e executa o fluxo real com respostas fictícias.
 * Demais integrações (SIEG, NFS-e Sefin/ADN, eSocial gov, IA, mensageria)
 * continuam bloqueadas aqui.
 */
const { resolveAmbienteTenant } = require('../nucleo/serpro/resolver-serpro-config');

const BLOQUEIOS = [
  { re: /^\/fiscal\/(?:situacao|caixa-postal|das-painel|pgdas-(?:declaracao|preparar|declarar|guia)|das(?:\/|-)|apuracao\/[^/]+\/(?:mit-lista|mit-consulta|transmitir|dctfweb|gerar-guia)|pgdas\/[^/]+\/(?:receitas-brutas|regime-apuracao|defis)|mei\/[^/]+\/(?:gerar-guia|ccmei|dasn))/, motivo: 'Receita/Serpro', serproMock: true },
  // Emissão: DPS real assinado com certificado fictício; resposta SEFIN simulada no service.
  { re: /^\/fiscal\/nfse/, motivo: 'NFS-e Nacional', simuladoNoDemo: true },
  { re: /^\/fiscal\/faturamento\/[^/]+\/sync-pgdas/, motivo: 'Receita/Serpro', serproMock: true },
  { re: /^\/fiscal\/faturamento\/[^/]+\/(?:preview-api|importar-api|preview-sieg|importar-sieg)/, motivo: 'NFS-e Nacional/SIEG' },
  { re: /^\/fiscal\/auditoria\/(?:sn\/sincronizar-todos|.+\/(?:sincronizar|sincronizar-mit|gerar-guia))/, motivo: 'Receita/Serpro', serproMock: true },
  // DCTFWeb da folha vai ao Serpro (mock no demo); avançar etapa do pró-labore é
  // estado local. Envio ao ambiente eSocial do governo segue bloqueado.
  { re: /^\/esocial\/empresas\/[^/]+\/dctf-folha\/(?:transmitir|gerar-guia)$/, motivo: 'Receita/Serpro', serproMock: true },
  { re: /^\/esocial\/.+\/(?:pipeline\/executar|transmitir|gerar-guia)/, motivo: 'eSocial/Receita' },
  { re: /^\/escritorio\/(?:sieg(?:\/testar)?|testar)$/, motivo: 'integração externa' },
  { re: /^\/receita\/cnpj-pdf$/, motivo: 'Receita' },
  { re: /^\/telegram\/test$/, motivo: 'Telegram' },
  { re: /^\/notificacoes\/digest\/enviar$/, motivo: 'notificação externa' },
  { re: /^\/noticias\/digest$/, motivo: 'notificação externa' },
  { re: /^\/noticias\/atualizar$/, motivo: 'coleta externa' },
  { re: /^\/agenda\/solicitar$/, motivo: 'coleta externa' },
  { re: /^\/consultor\/mensagem$/, motivo: 'IA externa' },
  { re: /^\/leitor-lei\/leis\/[^/]+\/artigos\/[^/]+\/explicacao$/, motivo: 'IA externa' },
  { re: /^\/leitor-lei\/atualizar$/, motivo: 'coleta externa' },
  { re: /^\/empresas\/[^/]+\/(?:pgdas-perfil\/(?:gerar-estudo|refinar-estudo)|pgdas-atividade\/analisar)$/, motivo: 'IA externa' },
  { re: /^\/escritorio\/consultor\/testar$/, motivo: 'IA externa' },
  { re: /^\/comunicados\/[^/]+\/ia$/, motivo: 'IA externa' },
];

function classificarBloqueioDemo(req) {
  if (req?.tenant?.ambiente_tipo !== 'demo') return null;
  const path = String(req.path || '');
  const method = String(req.method || 'GET').toUpperCase();
  if (method === 'GET' && /^\/fiscal\/situacao\/\d+$/.test(path)) return null;
  // Estas rotas têm implementação demonstrativa local no controller/service.
  if (/^\/fiscal\/caixa-postal\/\d+(?:\/|$)/.test(path)) return null;
  if (method === 'GET' && /^\/fiscal\/das-painel\/\d+$/.test(path)) return null;
  if (method === 'GET' && /^\/fiscal\/(?:pgdas-declaracao|pgdas-guia)\/\d+$/.test(path)) return null;
  if (method === 'GET' && /^\/fiscal\/das\/\d+(?:\/extrato)?$/.test(path)) return null;
  // O pipeline sandbox gera XML/recibos fictícios localmente. Produção continua
  // fail-closed mesmo que um cliente tente forjar a opção no HTTP.
  if (method === 'POST' && /^\/esocial\/socios\/\d+\/pipeline\/(?:executar|reset)$/.test(path)
    && String(req.body?.modoOperacao || 'sandbox').toLowerCase() === 'sandbox') return null;
  if (method === 'GET' && path === '/escritorio/sieg') return null;
  const bloqueio = BLOQUEIOS.find((item) => item.re.test(path)) || null;
  if (bloqueio?.serproMock && resolveAmbienteTenant(req.tenant) === 'mock') return null;
  if (bloqueio?.simuladoNoDemo) return null;
  return bloqueio;
}

function demoSafetyMiddleware(req, res, next) {
  const bloqueio = classificarBloqueioDemo(req);
  if (!bloqueio) return next();
  return res.status(403).json({
    error: 'Ação externa bloqueada no ambiente de demonstração.',
    codigo: 'DEMO_EXTERNAL_ACTION_BLOCKED',
    integracao: bloqueio.motivo,
  });
}

module.exports = { demoSafetyMiddleware, classificarBloqueioDemo, BLOQUEIOS };
