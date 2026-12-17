/**
 * Caixa Postal RFB — Serpro CAIXAPOSTAL + controle local de leitura (gate estilo e-CAC).
 */
const { pool } = require('../../config/database');
const empresasService = require('../../services/empresas.service');
const integraContador = require('./fiscal/integra-contador.service');
const { getConfig } = require('./fiscal/serpro-config');
const { getStore } = require('../../utils/serproRequestContext');

async function assertEmpresa(userId, empresaId) {
  return empresasService.buscarPorId(empresaId, userId);
}

function assertSerproReady() {
  const cfg = getConfig();
  if (!cfg.ready && !cfg.mock) {
    const err = new Error('Integração Serpro não configurada.');
    err.status = 503;
    throw err;
  }
}

async function buscarIsnsLidasLocal(empresaId) {
  const r = await pool.query(
    'SELECT isn FROM empresa_caixa_postal_leitura WHERE empresa_id = $1',
    [empresaId]
  );
  return new Set(r.rows.map((row) => String(row.isn)));
}

async function marcarLidaLocal(empresaId, userId, isn) {
  const id = String(isn || '').replace(/\D/g, '').slice(0, 20);
  if (!id) throw new Error('ISN inválido.');
  await pool.query(
    `INSERT INTO empresa_caixa_postal_leitura (empresa_id, user_id, isn)
     VALUES ($1, $2, $3)
     ON CONFLICT (empresa_id, isn) DO UPDATE SET lida_em = NOW(), user_id = EXCLUDED.user_id`,
    [empresaId, userId, id]
  );
  return id;
}

function mensagemPendente(msg, lidasLocal) {
  if (!msg?.isn) return false;
  if (lidasLocal.has(String(msg.isn))) return false;
  return !msg.lida;
}

function dataBr(diasAtras = 0) {
  const d = new Date();
  d.setDate(d.getDate() - diasAtras);
  const iso = d.toISOString().slice(0, 10);
  return {
    raw: iso,
    br: `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`,
  };
}

/** Caixa inteiramente local do laboratório; nenhum conteúdo imita documento oficial. */
function mensagensDemo(empresa) {
  const base = String(empresa?.id || 0).padStart(6, '0');
  const modelos = [
    {
      isn: `${base}01`, dias: 3, assunto: 'Aviso demonstrativo de obrigação mensal',
      origem: 'Nexo Automação Contábil · demonstração',
      texto: 'Mensagem fictícia para apresentar o fluxo da Caixa Postal. Confira a competência, revise os documentos e registre a conclusão. Nenhuma consulta foi realizada na Receita Federal.',
    },
    {
      isn: `${base}02`, dias: 18, assunto: 'Comunicado demonstrativo sobre divergência cadastral',
      origem: 'Nexo Automação Contábil · demonstração',
      texto: 'Cenário fictício: foi identificada uma divergência cadastral para revisão do escritório. Este conteúdo não representa pendência real, intimação ou comunicação governamental.',
    },
    {
      isn: `${base}03`, dias: 42, assunto: 'Histórico demonstrativo concluído',
      origem: 'Nexo Automação Contábil · demonstração',
      texto: 'Exemplo de mensagem já tratada pela equipe. Os dados existem somente no banco demonstrativo e podem ser usados livremente durante a apresentação.',
      lidaOriginal: true,
    },
  ];
  return modelos.map((m) => {
    const data = dataBr(m.dias);
    return {
      isn: m.isn,
      assunto: m.assunto,
      descricaoOrigem: m.origem,
      dataEnvio: data.br,
      dataEnvioRaw: data.raw,
      numeroControle: `DEMO-${m.isn}`,
      texto: m.texto,
      lida: !!m.lidaOriginal,
      demonstracao: true,
    };
  });
}

async function listarDemoComEstado(empresa) {
  const lidasLocal = await buscarIsnsLidasLocal(empresa.id);
  return mensagensDemo(empresa).map((m) => ({
    ...m,
    lidaLocal: lidasLocal.has(String(m.isn)),
    pendente: mensagemPendente(m, lidasLocal),
  }));
}

async function obterResumoDemo(userId, empresaId) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const mensagens = await listarDemoComEstado(empresa);
  const pendentes = mensagens.filter((m) => m.pendente);
  return {
    empresaId: empresa.id,
    razaoSocial: empresa.razao_social,
    cnpj: empresa.cnpj,
    bloqueado: false,
    totalNaoLidas: pendentes.length,
    mensagens: pendentes.slice(0, 5),
    sincronizado: true,
    demonstracao: true,
    procuracao: 'Demonstração local — sem conexão governamental',
  };
}

async function listarMensagensDemo(userId, empresaId, filtro = 'nao_lida') {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const todas = await listarDemoComEstado(empresa);
  const mensagens = filtro === 'lida'
    ? todas.filter((m) => !m.pendente)
    : filtro === 'nao_lida' ? todas.filter((m) => m.pendente) : todas;
  return {
    empresaId: empresa.id,
    cnpj: empresa.cnpj,
    filtro,
    mensagens,
    total: mensagens.length,
    totalPendentes: todas.filter((m) => m.pendente).length,
    demonstracao: true,
  };
}

async function obterDetalheDemo(userId, empresaId, isn) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const mensagens = await listarDemoComEstado(empresa);
  const mensagem = mensagens.find((m) => String(m.isn) === String(isn));
  if (!mensagem) {
    const err = new Error('Mensagem demonstrativa não encontrada.');
    err.status = 404;
    throw err;
  }
  return { empresaId: empresa.id, cnpj: empresa.cnpj, mock: true, demonstracao: true, mensagem };
}

async function confirmarLeituraDemo(userId, empresaId, isn) {
  const detalhe = await obterDetalheDemo(userId, empresaId, isn);
  const isnNorm = await marcarLidaLocal(empresaId, userId, isn);
  return { isn: isnNorm, mensagem: { ...detalhe.mensagem, pendente: false }, resumo: await obterResumoDemo(userId, empresaId), demonstracao: true };
}

async function listarNaoLidasSerpro(cnpj) {
  const resp = await integraContador.listarMensagensCaixaPostal(cnpj, '2');
  return { mensagens: resp.mensagens || [], naoSincronizado: !!resp.naoSincronizado };
}

async function calcularPendencias(empresaId, cnpj) {
  const [naoLidasResp, lidasLocal] = await Promise.all([
    listarNaoLidasSerpro(cnpj),
    buscarIsnsLidasLocal(empresaId),
  ]);
  const naoLidas = naoLidasResp.mensagens;
  const pendentes = naoLidas.filter((m) => mensagemPendente(m, lidasLocal));
  return {
    pendentes,
    lidasLocal,
    totalSerproNaoLidas: naoLidas.length,
    naoSincronizado: naoLidasResp.naoSincronizado,
  };
}

/**
 * Resumo da caixa postal para o load do hub.
 * No load (GET sem sync) o middleware serproContext deixa permitirSerpro=false → a consulta
 * é servida do cache/DB (integra-contador), SEM chamar o Serpro externo e SEM bloquear (503).
 * Sem dado em cache → `sincronizado:false` (a tela mostra "não sincronizado" até o usuário atualizar).
 * Só quando o usuário sincroniza (permitirSerpro=true) exigimos o Serpro pronto e chamamos de verdade.
 */
async function obterResumo(userId, empresaId) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  // Sem Conexão Receita: não dá pra ler/confirmar mensagens → nunca trava o Hub.
  // (Senão mock/cache antigo deixava bloqueado:true e as outras abas ficavam inacessíveis.)
  const cfg = getConfig();
  if (!cfg.ready && !cfg.mock) {
    return {
      empresaId: empresa.id,
      razaoSocial: empresa.razao_social,
      cnpj: empresa.cnpj,
      bloqueado: false,
      totalNaoLidas: 0,
      mensagens: [],
      sincronizado: false,
      serproNaoConfigurado: true,
      procuracao: '00006 — Caixa Postal - Mensagens',
    };
  }

  const permitirSerpro = getStore()?.permitirSerpro === true;
  if (permitirSerpro) assertSerproReady();

  const { pendentes, naoSincronizado } = await calcularPendencias(empresaId, empresa.cnpj);
  return {
    empresaId: empresa.id,
    razaoSocial: empresa.razao_social,
    cnpj: empresa.cnpj,
    bloqueado: pendentes.length > 0,
    totalNaoLidas: pendentes.length,
    mensagens: pendentes.slice(0, 5),
    sincronizado: !naoSincronizado,
    procuracao: '00006 — Caixa Postal - Mensagens',
  };
}

async function listarMensagens(userId, empresaId, filtro = 'nao_lida') {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  assertSerproReady();

  const statusMap = { todas: '0', lida: '1', nao_lida: '2' };
  const statusLeitura = statusMap[filtro] || '2';
  const resp = await integraContador.listarMensagensCaixaPostal(empresa.cnpj, statusLeitura);
  const lidasLocal = await buscarIsnsLidasLocal(empresaId);
  const mensagens = (resp.mensagens || []).map((m) => ({
    ...m,
    lidaLocal: lidasLocal.has(String(m.isn)),
    pendente: mensagemPendente(m, lidasLocal),
  }));

  return {
    empresaId: empresa.id,
    cnpj: empresa.cnpj,
    filtro,
    mensagens,
    total: mensagens.length,
    totalPendentes: mensagens.filter((m) => m.pendente).length,
  };
}

async function obterDetalhe(userId, empresaId, isn) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  assertSerproReady();

  const resp = await integraContador.consultarDetalheMensagemCaixaPostal(empresa.cnpj, isn);
  const lidasLocal = await buscarIsnsLidasLocal(empresaId);
  const msg = resp.mensagem || {};
  return {
    empresaId: empresa.id,
    cnpj: empresa.cnpj,
    mock: !!resp.mock,
    mensagem: {
      ...msg,
      lidaLocal: lidasLocal.has(String(msg.isn)),
      pendente: mensagemPendente(msg, lidasLocal),
    },
    mensagensSerpro: resp.mensagens || [],
  };
}

async function confirmarLeitura(userId, empresaId, isn) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  assertSerproReady();

  const detalhe = await integraContador.consultarDetalheMensagemCaixaPostal(empresa.cnpj, isn);
  const isnNorm = await marcarLidaLocal(empresaId, userId, isn);
  const resumo = await obterResumo(userId, empresaId);

  return {
    isn: isnNorm,
    mensagem: detalhe.mensagem,
    resumo,
  };
}

module.exports = {
  obterResumo,
  listarMensagens,
  obterDetalhe,
  confirmarLeitura,
  obterResumoDemo,
  listarMensagensDemo,
  obterDetalheDemo,
  confirmarLeituraDemo,
  mensagensDemo,
};
