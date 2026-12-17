/**
 * Controller do Consultor — chat SSE + sessões estilo Claude Code.
 */

const consultorService = require('../services/consultor.service');
const segredos = require('../nucleo/seguranca/segredos');
const conversasService = require('../services/consultor-conversas.service');
const contextoService = require('../services/consultor-contexto.service');
const modelosConsultor = require('../nucleo/ia/modelos-consultor');
const modelosDisponiveis = require('../nucleo/ia/modelos-disponiveis');
const { rotuloFerramenta, extrairConfirmacaoPendente } = require('../nucleo/ia/ferramentas');
const { resumoCard } = require('../nucleo/consultor/sanitiza-andaime');
const { extrairPlano } = require('../nucleo/consultor/plano-consultor');
const { randomUUID } = require('crypto');
const { registrar } = require('../nucleo/ia/registro-conversa');
const usoService = require('../services/consultor-uso.service');
const consultorDocumento = require('../services/consultor-documento.service');
const { resolverBrandingPublico } = require('../services/tenant-public.service');
const logger = require('../utils/logger');
const { criarMaestro } = require('../nucleo/consultor/consultor-maestro-log');

function tituloDePergunta(texto) {
  const limpo = String(texto || '').replace(/\s+/g, ' ').trim();
  if (!limpo) return 'Nova conversa';
  return limpo.length > 42 ? `${limpo.slice(0, 42).trim()}?` : limpo;
}

function truncarPergunta(texto, max = 100) {
  const t = String(texto || '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  return `${t.slice(0, max - 1)}…`;
}

async function mensagem(req, res) {
  const { conversaId, pergunta, mensagens, modelo: modeloBody, pesquisa } = req.body || {};
  const userId = req.userId;
  let idsPorProvedor = {};
  try {
    idsPorProvedor = await modelosDisponiveis.buscarIdsPorProvedor(req.tenant?.slug);
  } catch (_) { /* usa catalogo sem filtro */ }
  const modeloInfo = modelosConsultor.resolverComChaves(
    modeloBody,
    req.tenant?.consultor_modelo,
    req.tenant?.slug,
    idsPorProvedor
  );
  const modeloId = modeloInfo.id;

  let historico;
  let perguntaFinal = '';
  let modoPersistencia = false;

  if (conversaId && pergunta && userId) {
    perguntaFinal = String(pergunta).trim();
    if (!perguntaFinal) return res.status(400).json({ error: 'Envie a pergunta.' });
    try {
      historico = await contextoService.montarHistorico({
        db: req.db,
        tenant: req.tenant,
        userId,
        conversaId,
        pergunta: perguntaFinal,
        modelo: modeloId,
      });
      modoPersistencia = true;
    } catch (e) {
      return res.status(404).json({ error: e.message || 'Conversa não encontrada.' });
    }
  } else if (Array.isArray(mensagens) && mensagens.length > 0) {
    historico = contextoService.montarHistoricoLegado(mensagens);
    const ultima = mensagens[mensagens.length - 1];
    perguntaFinal = String(ultima?.content ?? ultima?.texto ?? '').trim();
  } else {
    return res.status(400).json({ error: 'Envie conversaId+pergunta ou mensagens.' });
  }

  try {
    const u = await usoService.obter(req.db, req.tenant);
    if (!u.chavePropria && u.limiteUsd > 0 && u.mes.custoUsd >= u.limiteUsd) {
      return res.status(402).json({
        error: 'Limite mensal de IA atingido.',
        codigo: 'CONSULTOR_LIMITE',
        limiteUsd: u.limiteUsd,
        custoMesUsd: u.mes.custoUsd,
      });
    }
  } catch (_) { /* não trava */ }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  let ultimaEtapaMs = Date.now();

  const enviar = (evento, dado) => {
    if (evento === 'texto') {
      maestro.sseTexto(dado?.delta);
    } else {
      const resumo = resumirEventoSse(evento, dado);
      if (resumo) maestro.sse(evento, resumo);
    }
    res.write(`event: ${evento}\n`);
    res.write(`data: ${JSON.stringify(dado)}\n\n`);
    if (typeof res.flush === 'function') res.flush();
    else if (res.socket && !res.socket.destroyed) res.socket.uncork();
  };

  function resumirEventoSse(evento, dado) {
    if (evento === 'texto') return null;
    if (evento === 'ferramenta') {
      const f = dado?.fase === 'inicio' ? 'INICIO' : 'FIM';
      return `${f} ${dado?.nome || '?'}`;
    }
    if (evento === 'status') return `${dado?.pct ?? '-'}% ${dado?.texto || ''}`;
    if (evento === 'documento') return `${dado?.filename || dado?.titulo || 'doc'} (${dado?.tamanhoBytes || 0} bytes)`;
    if (evento === 'documento_erro') return truncarPergunta(dado?.mensagem, 80);
    if (evento === 'fim') return `tokens=${(dado?.tokensEntrada || 0)}+${(dado?.tokensSaida || 0)}`;
    if (evento === 'erro') return dado?.mensagem || 'erro';
    return '';
  }

  logger.acesso(req);

  const maestro = criarMaestro({
    tenant: req.tenant?.slug,
    modelo: modeloId,
    usuario: req.user?.email,
  });
  maestro.usuario(perguntaFinal, { historico: historico?.length || 0 });

  const intencaoInicial = consultorService.classificarIntencaoDocumento(
    [{ role: 'user', content: perguntaFinal }],
  );
  const intencaoHistorico = consultorService.classificarIntencaoDocumento(
    historico.map((m) => ({ role: m.role, content: String(m.content ?? m.texto ?? '') })),
  );
  if (intencaoInicial) {
    maestro.etapa('classificarIntencao', `acao=${intencaoInicial.acao}${intencaoInicial.tipo ? ` tipo=${intencaoInicial.tipo}` : ''}${intencaoInicial.formato ? ` formato=${intencaoInicial.formato}` : ''}`);
  } else {
    maestro.etapa('classificarIntencao', 'acao=null (chat normal)');
  }
  if (JSON.stringify(intencaoHistorico) !== JSON.stringify(intencaoInicial)) {
    maestro.ramo('!', `historico completo → ${intencaoHistorico ? JSON.stringify(intencaoHistorico) : 'null'}`);
  }
  let respostaTexto = '';
  const ferramentasLog = [];
  let buscasWeb = 0;
  const buscasLog = [];
  let ultimaQueryWeb = '';
  const passosGravacao = [];
  let textoSegmento = '';

  const flushTexto = (comoResposta = false) => {
    const t = textoSegmento.trim();
    if (!t) return;
    passosGravacao.push({
      tipo: comoResposta ? 'resposta' : 'texto',
      markdown: textoSegmento,
      leis: [],
    });
    textoSegmento = '';
  };

  // Sem chave do provedor escolhido, a resposta falharia lá dentro e a tela só
  // veria "não consegui". Avisa o motivo de uma vez, sem chamar a IA.
  if (!segredos.chaveParaModelo(req.tenant?.slug, modeloId)) {
    enviar('erro', {
      mensagem: 'Consultor IA não configurado: falta a chave do provedor deste modelo (OpenAI ou Anthropic). '
        + 'É uma função opcional e paga; peça para configurar a chave ou escolha outro modelo.',
      codigo: 'CONSULTOR_SEM_CHAVE',
    });
    res.end();
    return;
  }

  try {
    const uso = await consultorService.responder({
      tenant: req.tenant,
      db: req.db,
      mensagens: historico,
      usuario: req.user?.email,
      userId,
      conversaId: modoPersistencia ? conversaId : null,
      modelo: modeloId,
      pesquisa,
      maestro,
      onTexto: (delta) => {
        respostaTexto += delta;
        textoSegmento += delta;
        enviar('texto', { delta });
      },
      onFerramenta: (ev) => {
        const rotulo = rotuloFerramenta(ev.nome, ev.input);
        const comando = `${ev.nome}(${Object.values(ev.input || {}).map((v) => JSON.stringify(v)).join(', ')})`;
        if (ev.nome === 'buscar_web') {
          if (ev.fase === 'inicio') ultimaQueryWeb = ev.input?.query || '';
          else {
            buscasWeb += 1;
            buscasLog.push({ termo: ultimaQueryWeb, resultado: ev.saida });
          }
        }
        if (ev.fase === 'inicio') {
          flushTexto(false);
          passosGravacao.push({
            tipo: 'ferramenta',
            nome: ev.nome,
            input: ev.input || {},
            rotulo,
            comando,
            saida: null,
          });
        } else if (ev.fase === 'fim') {
          const f = [...passosGravacao].reverse().find((x) => x.tipo === 'ferramenta' && x.saida === null);
          if (f) f.saida = ev.saida || '';
          ferramentasLog.push({ nome: ev.nome, input: ev.input, saida: ev.saida });
          const conf = extrairConfirmacaoPendente(ev.nome, ev.input, ev.saida);
          if (conf) {
            const confId = randomUUID();
            const payload = { id: confId, ...conf };
            passosGravacao.push({ tipo: 'confirmacao', ...payload });
            enviar('confirmacao', payload);
          }
          if (
            (ev.nome === 'gerar_estudo' || ev.nome === 'gerar_documento')
            && /^(Erro|Nao consegui)/i.test(String(ev.saida || '').trim())
          ) {
            passosGravacao.push({
              tipo: 'documento_erro',
              mensagem: ev.saida,
              ferramenta: ev.nome,
            });
            enviar('documento_erro', { mensagem: ev.saida, ferramenta: ev.nome });
          }
        }
        enviar('ferramenta', {
          fase: ev.fase,
          nome: ev.nome,
          input: ev.input || {},
          rotulo,
          comando,
          saida: ev.fase === 'fim' ? (resumoCard(ev.nome, ev.saida) ?? ev.saida) : ev.saida,
        });
      },
      onDocumento: (doc) => {
        console.log(`[CONSULTOR][documento] gerado · id=${doc.id} · ${doc.filename} · ${doc.tamanhoBytes} bytes`);
        flushTexto(false);
        passosGravacao.push({
          tipo: 'documento',
          id: doc.id,
          titulo: doc.titulo,
          filename: doc.filename,
          mime: doc.mime,
          tamanhoBytes: doc.tamanhoBytes,
          url: doc.url,
        });
        enviar('documento', doc);
      },
      onProgresso: (ev) => {
        if (ev?.fase === 'compactando') {
          enviar('status', { texto: 'Compactando contexto para continuar a pesquisa\u2026' });
        } else if (ev?.fase === 'conclusao') {
          enviar('status', { texto: 'Finalizando resposta com o que j\u00e1 foi consultado\u2026' });
        } else {
          enviar('status', { texto: 'Continuando pesquisa\u2026' });
        }
      },
      onEtapa: (ev) => {
        const agora = Date.now();
        const delta = agora - ultimaEtapaMs;
        ultimaEtapaMs = agora;
        maestro.doc(ev.etapa || 'etapa', ev.texto || '', ev.pct, delta);
        enviar('status', { texto: ev.texto || 'processando\u2026', etapa: ev.etapa, pct: ev.pct });
      },
    });

    flushTexto(true);
    for (let i = passosGravacao.length - 1; i >= 0; i -= 1) {
      if (passosGravacao[i].tipo === 'texto') {
        passosGravacao[i].tipo = 'resposta';
        break;
      }
      if (passosGravacao[i].tipo === 'resposta') break;
    }

    // Modo consultivo: pedidos de arquivo recebem resposta local no service.
    // Não existe recuperação, promessa ou erro de PDF a acrescentar ao turno.

    const planoExtraido = extrairPlano(respostaTexto);
    if (planoExtraido && modoPersistencia && userId) {
      enviar('plano', planoExtraido);
      conversasService.salvarPlano(req.db, userId, conversaId, planoExtraido)
        .catch((e) => logger.error('CONSULTOR_PLANO', e.message, req));
    }

    enviar('fim', {
      tokens: (uso.tokensEntrada || 0) + (uso.tokensSaida || 0),
      tokensEntrada: uso.tokensEntrada || 0,
      tokensSaida: uso.tokensSaida || 0,
      cortou: uso.cortou || null,
    });

    maestro.encerrar({
      detalhe: `documento=${passosGravacao.some((p) => p.tipo === 'documento')}`,
      ferramentas: ferramentasLog.map((f) => f.nome),
      tokensEntrada: uso.tokensEntrada || 0,
      tokensSaida: uso.tokensSaida || 0,
    });
    registrar({
      escritorioSlug: req.tenant?.slug,
      escritorioNome: req.tenant?.nome,
      usuario: req.user?.email,
      pergunta: perguntaFinal,
      resposta: respostaTexto,
      ferramentas: ferramentasLog,
      tokens: { entrada: uso.tokensEntrada || 0, saida: uso.tokensSaida || 0 },
    });

    if (modoPersistencia && userId) {
      const conv = await conversasService.obterRaw(req.db, userId, conversaId);
      const titulo = conv?.titulo === 'Nova conversa' ? tituloDePergunta(perguntaFinal) : undefined;
      await conversasService.gravarTurno(req.db, userId, conversaId, {
        pergunta: perguntaFinal,
        passos: passosGravacao,
        tokensEntrada: uso.tokensEntrada || 0,
        tokensSaida: uso.tokensSaida || 0,
        titulo,
      }).catch((e) => logger.error('CONSULTOR_CONV', e.message, req));

      if ((uso.tokensEntrada || 0) >= modeloInfo.contexto * contextoService.LIMIAR_RESUMO) {
        contextoService.resumirConversa({
          db: req.db,
          tenant: req.tenant,
          userId,
          conversaId,
          modelo: modeloId,
        }).catch((e) => logger.error('CONSULTOR_RESUMO', e.message, req));
      }
    }

    await usoService.registrar({
      db: req.db,
      modelo: modeloId,
      tokensEntrada: uso.tokensEntrada || 0,
      tokensSaida: uso.tokensSaida || 0,
      buscas: buscasWeb,
      termosBusca: buscasLog,
    }).catch((e) => logger.error('CONSULTOR_USO', e.message, req));
  } catch (err) {
    logger.error('CONSULTOR', err.message, req);
    enviar('erro', { mensagem: 'Não consegui gerar a resposta agora.' });
  } finally {
    res.end();
  }
}

async function uso(req, res) {
  try {
    res.json(await usoService.obter(req.db, req.tenant));
  } catch (err) {
    logger.error('CONSULTOR_USO', err.message, req);
    res.status(500).json({ error: 'Não consegui obter o consumo.' });
  }
}

async function config(req, res) {
  try {
    let idsPorProvedor = {};
    let filtradoApi = false;
    try {
      idsPorProvedor = await modelosDisponiveis.buscarIdsPorProvedor(req.tenant?.slug);
      filtradoApi = (idsPorProvedor.anthropic?.size || 0) + (idsPorProvedor.openai?.size || 0) > 0;
    } catch (e) {
      logger.error('CONSULTOR_MODELOS', e.message, req);
    }

    const slug = req.tenant?.slug;
    const debugModelos = modelosConsultor.modoDebugModelos();
    const modelos = modelosConsultor.listarComChaves(slug, idsPorProvedor, { debug: debugModelos });
    const modeloRecomendado = modelosConsultor.modeloRecomendadoPorFaixa(req.tenant?.max_companies);
    const modeloPadrao = modelosConsultor.resolverComChaves(
      null,
      req.tenant?.consultor_modelo || modeloRecomendado,
      slug,
      idsPorProvedor
    );
    const ui = modelosConsultor.metaUi(modeloPadrao.id);
    const u = await usoService.obter(req.db, req.tenant);
    const branding = resolverBrandingPublico(req.tenant);
    res.json({
      modelo: modeloPadrao.id,
      modeloNome: modeloPadrao.nome,
      modeloRotulo: ui.rotulo,
      modeloRotuloCurto: ui.rotuloCurto,
      modeloRecomendado,
      contextoMax: modeloPadrao.contexto,
      modelos,
      modelosFiltrados: filtradoApi,
      debugModelos,
      limiteUsd: u.limiteUsd,
      chavePropria: u.chavePropria,
      nomeEscritorio: branding?.nomeEscritorio || '',
    });
  } catch (err) {
    logger.error('CONSULTOR_CFG', err.message, req);
    res.status(500).json({ error: 'Nao consegui carregar configuracao.' });
  }
}

async function listarConversas(req, res) {
  try {
    const conversas = await conversasService.listar(req.db, req.userId);
    const resumosUsuario = await conversasService.totalResumosUsuario(req.db, req.userId);
    res.json({ conversas, resumosUsuario });
  } catch (err) {
    logger.error('CONSULTOR_CONV', err.message, req);
    res.status(500).json({ error: 'Não consegui listar as conversas.' });
  }
}

async function criarConversa(req, res) {
  try {
    const conversa = await conversasService.criar(req.db, req.userId, req.body || {});
    res.status(201).json({ conversa });
  } catch (err) {
    logger.error('CONSULTOR_CONV', err.message, req);
    res.status(500).json({ error: 'Não consegui criar a conversa.' });
  }
}

async function obterMensagensConversa(req, res) {
  try {
    const mensagens = await conversasService.listarMensagens(req.db, req.userId, req.params.id);
    if (mensagens === null) return res.status(404).json({ error: 'Conversa não encontrada.' });
    const plano = await conversasService.obterPlano(req.db, req.userId, req.params.id);
    res.json({ mensagens, plano });
  } catch (err) {
    logger.error('CONSULTOR_CONV', err.message, req);
    res.status(500).json({ error: 'Não consegui carregar a conversa.' });
  }
}

async function renomearConversa(req, res) {
  try {
    const ok = await conversasService.renomear(req.db, req.userId, req.params.id, req.body?.titulo);
    if (!ok) return res.status(404).json({ error: 'Conversa não encontrada.' });
    res.json({ ok: true });
  } catch (err) {
    logger.error('CONSULTOR_CONV', err.message, req);
    res.status(500).json({ error: 'Não consegui renomear.' });
  }
}

async function apagarConversa(req, res) {
  try {
    const ok = await conversasService.apagar(req.db, req.userId, req.params.id);
    if (!ok) return res.status(404).json({ error: 'Conversa não encontrada.' });
    res.json({ ok: true });
  } catch (err) {
    logger.error('CONSULTOR_CONV', err.message, req);
    res.status(500).json({ error: 'Não consegui apagar.' });
  }
}

async function listarDocumentos(req, res) {
  try {
    const limite = req.query.limite;
    const conversaId = req.query.conversaId || null;
    const docs = await consultorDocumento.listar({
      db: req.db,
      tenant: req.tenant,
      userId: req.userId,
      conversaId,
    }, limite);
    res.json({ documentos: docs });
  } catch (err) {
    logger.error('CONSULTOR_DOC', err.message, req);
    res.status(500).json({ error: 'Nao consegui listar documentos.' });
  }
}

async function downloadDocumento(req, res) {
  try {
    const pack = await consultorDocumento.obterParaDownload({
      db: req.db,
      tenant: req.tenant,
      userId: req.userId,
    }, req.params.id);
    if (!pack) return res.status(404).json({ error: 'Documento nao encontrado.' });
    const { row, buffer } = pack;
    res.setHeader('Content-Type', row.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${row.filename.replace(/"/g, '')}"`);
    res.setHeader('Content-Length', buffer.length);
    return res.send(buffer);
  } catch (err) {
    logger.error('CONSULTOR_DOC', err.message, req);
    res.status(500).json({ error: 'Erro ao baixar documento.' });
  }
}

async function auditoriaMes(req, res) {
  const userId = req.userId;
  if (!userId) return res.status(401).json({ error: 'Não autenticado.' });
  const { ano, mes, competencia, obrigacao, filtro, busca } = req.query;
  const consultorAuditoria = require('../services/consultor-auditoria.service');
  try {
    const comp = competencia || (ano && mes ? `${ano}${String(mes).padStart(2, '0')}` : null);
    const texto = await consultorAuditoria.formatarAuditoriaMes(userId, {
      competencia: comp,
      obrigacao,
      filtro: filtro || 'todos',
      busca,
    });
    return res.json({ texto });
  } catch (err) {
    logger.error('CONSULTOR_AUDIT', err.message, req);
    return res.status(err.status || 500).json({ error: err.message || 'Erro ao consultar auditoria.' });
  }
}

module.exports = {
  mensagem,
  uso,
  config,
  listarConversas,
  criarConversa,
  obterMensagensConversa,
  renomearConversa,
  apagarConversa,
  listarDocumentos,
  downloadDocumento,
  auditoriaMes,
};
