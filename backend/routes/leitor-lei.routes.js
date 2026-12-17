/**
 * 📖 LEITOR DE LEI — ler a lei como se lê um livro.
 * Montada em /api/leitor-lei.
 *
 * Leitura (GET) é pública, igual /api/leis — o texto vem dos .txt oficiais que já
 * estão no repo, sem chamada externa e sem custo.
 * Gerar a explicação (POST) chama a IA e custa dinheiro: exige login (JWT).
 *
 * O ESTUDO AUDITADO (`/estudo`) é a terceira faixa: conteúdo nosso, do cliente, sempre
 * atrás do JWT. A marca `temEstudo` no índice continua pública — dizer QUE existe estudo
 * do art. 127 não é entregar o estudo, e é o que dá ao visitante o que destravar.
 */
'use strict';

const express = require('express');
const router = express.Router();

const catalogo = require('../modulos/leitor-lei/catalogo');
const { parseArquivo, tituloCurto } = require('../modulos/leitor-lei/parser-lei');
const explicacao = require('../modulos/leitor-lei/explicacao');
const correlacoes = require('../modulos/leitor-lei/correlacoes');
const grafoJuridico = require('../modulos/leitor-lei/grafo-juridico');
const catalogoEstudos = require('../modulos/leitor-lei/estudos/catalogo-estudos');
const fichaEstudo = require('../modulos/leitor-lei/estudos/ficha-estudo');
const mapaEstudo = require('../modulos/leitor-lei/estudos/mapa-estudo');
const publicarEstudo = require('../modulos/leitor-lei/estudos/publicar');
const markdownEstudo = require('../modulos/leitor-lei/estudos/markdown-estudo');
const cltEstudos = require('../modulos/leitor-lei/estudos/clt-estudos');
const atualizador = require('../modulos/leitor-lei/atualizador');
const { validateJWT } = require('../middleware/auth.middleware');

/**
 * Aquece o cache do parser fora do caminho da requisição (uma lei por tick). Sem isso,
 * o primeiro `GET /leis` pagaria ~1,3 s parseando as 22 leis de uma vez.
 */
function aquecerCache() {
  const leis = catalogo.listar();
  let i = 0;
  const proxima = () => {
    if (i >= leis.length) return;
    try {
      parseArquivo(leis[i].caminho);
    } catch (_) {
      /* lei ilegível não derruba o aquecimento */
    }
    i += 1;
    setTimeout(proxima, 50);
  };
  setTimeout(proxima, 3000);
}
aquecerCache();

/** Carrega e parseia a lei do slug; devolve null se não existe. */
function abrirLei(slug) {
  const lei = catalogo.porSlug(slug);
  if (!lei) return null;
  try {
    return { lei, doc: parseArquivo(lei.caminho) };
  } catch (erro) {
    console.error(`❌ [leitor-lei] falha ao ler ${lei.arquivo}:`, erro.message);
    return null;
  }
}

/** Índice enxuto do artigo (o corpo só vai na rota do artigo). */
function itemIndice(artigo, comFicha, comEstudo) {
  const estudo = comEstudo.get(String(artigo.numero).toUpperCase()) || null;
  return {
    numero: artigo.numero,
    rotulo: artigo.rotulo,
    titulo: tituloCurto(artigo),
    caminho: artigo.caminho,
    temFicha: comFicha.has(String(artigo.numero)),
    temEstudo: !!estudo,
    /* Bloco temático da auditoria — é por ele que o índice agrupa no modo Estudos. */
    estudoBloco: estudo ? estudo.bloco : null,
  };
}

/** Números com estudo auditado nesta lei. Vazio para as leis ainda não estudadas. */
function numerosComEstudo(slug) {
  return new Set(catalogoEstudos.numerosEstudados(slug));
}

/**
 * Resolve lei + artigo + estudo, ou responde o erro certo.
 * Devolve null quando já respondeu — o chamador só precisa sair.
 */
function abrirEstudo(req, res) {
  const aberta = abrirLei(req.params.slug);
  if (!aberta) {
    res.status(404).json({ error: 'Lei não encontrada' });
    return null;
  }
  const alvo = String(req.params.numero).toUpperCase();
  const existe = aberta.doc.artigos.some((a) => String(a.numero).toUpperCase() === alvo);
  if (!existe) {
    res.status(404).json({ error: 'Artigo não encontrado nesta lei' });
    return null;
  }
  if (!catalogoEstudos.temEstudo(aberta.lei.slug, alvo)) {
    res.status(404).json({ error: 'Esta lei ainda não tem estudo auditado' });
    return null;
  }
  const entrada = aberta.lei.slug === catalogoEstudos.slugDoEstudo()
    ? catalogoEstudos.porArtigo(alvo)
    : { artigo: alvo };
  if (!entrada) {
    res.status(404).json({ error: 'Este artigo ainda não tem estudo auditado' });
    return null;
  }
  return { lei: aberta.lei, artigo: alvo, entrada };
}

/**
 * GET /api/leitor-lei/leis
 * Catálogo das leis disponíveis, agrupado como aparece na tela.
 */
router.get('/leis', (req, res) => {
  try {
    const leis = catalogo.listar().map((lei) => {
      let artigos = null;
      try {
        artigos = parseArquivo(lei.caminho).artigos.length;
      } catch (_) {
        artigos = null;
      }
      return {
        slug: lei.slug,
        titulo: lei.titulo,
        nome: lei.nome,
        ementa: lei.ementa,
        url: lei.url,
        destaque: lei.destaque,
        area: lei.area,
        grupo: lei.grupo,
        grupoRotulo: lei.grupoRotulo,
        categoria: lei.categoria,
        categoriaRotulo: lei.categoriaRotulo,
        data: lei.data,
        artigos,
        fichas: explicacao.fichasDaLei(lei.slug).length,
      };
    });

    /* Mais nova primeiro; sem data cai para o fim. */
    const porData = (a, b) => String(b.data || '').localeCompare(String(a.data || ''));

    res.json({
      total: leis.length,
      /* O que mudou por último — é o que o contador precisa ver antes de tudo. */
      recentes: [...leis].sort(porData).slice(0, 6),
      grupos: catalogo.CATEGORIAS.map((c) => ({
        chave: c.chave,
        rotulo: c.rotulo,
        leis: leis.filter((l) => l.categoria === c.chave).sort(porData),
      })).filter((g) => g.leis.length),
    });
  } catch (erro) {
    console.error('❌ [leitor-lei] catálogo:', erro);
    res.status(500).json({ error: 'Erro ao listar as leis' });
  }
});

/** Consulta índices oficiais fechados, importa normas novas e recarrega o catálogo. */
router.post('/atualizar', validateJWT, async (req, res) => {
  try {
    const resultado = await atualizador.executar();
    catalogo.listar({ recarregar: true });
    res.json(resultado);
  } catch (erro) {
    console.error('❌ [leitor-lei] atualização oficial:', erro);
    res.status(502).json({ error: 'Não foi possível consultar as fontes oficiais.' });
  }
});

/** Diagnóstico público do índice legal global; não contém qualquer dado de tenant. */
router.get('/grafo/status', (req, res) => {
  res.json(grafoJuridico.status());
});

/** Texto integral de uma relação, carregado só quando o leitor a abre. */
router.get('/grafo/relacoes/:id', (req, res) => {
  const lei = String(req.query.lei || '');
  const artigo = String(req.query.art || '');
  if (!lei || !artigo) return res.status(400).json({ error: 'Lei e artigo são obrigatórios' });
  const relacao = grafoJuridico.buscarDetalhe(lei, artigo, String(req.params.id || ''));
  if (!relacao) return res.status(404).json({ error: 'Relação não encontrada no índice atual' });
  res.json({ relacao });
});

/**
 * GET /api/leitor-lei/leis/:slug
 * Sumário (Livro/Título/Capítulo/Seção) + índice de artigos.
 */
router.get('/leis/:slug', (req, res) => {
  const aberta = abrirLei(req.params.slug);
  if (!aberta) return res.status(404).json({ error: 'Lei não encontrada' });

  const { lei, doc } = aberta;
  const comFicha = new Set(explicacao.fichasDaLei(lei.slug).map(String));
  const comEstudo = catalogoEstudos.blocoPorArtigo(lei.slug);

  res.json({
    lei: {
      slug: lei.slug,
      titulo: lei.titulo,
      nome: lei.nome,
      ementa: lei.ementa,
      url: lei.url,
      grupoRotulo: lei.grupoRotulo,
      categoriaRotulo: lei.categoriaRotulo,
      data: lei.data,
    },
    abertura: doc.abertura,
    sumario: doc.sumario.map((n) => ({
      id: n.id,
      tipo: n.tipo,
      rotulo: n.rotulo,
      titulo: n.titulo,
      nivel: n.nivel,
      artigos: n.artigos,
    })),
    artigos: doc.artigos.map((a) => itemIndice(a, comFicha, comEstudo)),
    anexos: (doc.anexos || []).map((anexo) => ({
      numero: anexo.numero,
      rotulo: anexo.rotulo,
      titulo: anexo.titulo,
      totalItens: anexo.itens.length,
    })),
    totalArtigos: doc.artigos.length,
    totalFichas: comFicha.size,
    /* Quantos artigos desta lei têm estudo auditado — a contagem é pública. */
    totalEstudos: doc.artigos.filter((a) => comEstudo.has(String(a.numero).toUpperCase())).length,
    estudo: catalogoEstudos.resumo(lei.slug),
  });
});

/**
 * GET /api/leitor-lei/leis/:slug/anexos/:numero
 * Unidade legal integral: nenhuma linha do anexo é resumida ou descartada.
 */
router.get('/leis/:slug/anexos/:numero', (req, res) => {
  const aberta = abrirLei(req.params.slug);
  if (!aberta) return res.status(404).json({ error: 'Lei não encontrada' });

  const alvo = String(req.params.numero || '').toUpperCase();
  const anexos = aberta.doc.anexos || [];
  const idx = anexos.findIndex((anexo) => String(anexo.numero).toUpperCase() === alvo);
  if (idx < 0) return res.status(404).json({ error: 'Anexo não encontrado nesta lei' });

  const resumo = (anexo) => anexo ? {
    numero: anexo.numero,
    rotulo: anexo.rotulo,
    titulo: anexo.titulo,
  } : null;

  res.json({
    lei: {
      slug: aberta.lei.slug,
      titulo: aberta.lei.titulo,
      nome: aberta.lei.nome,
      url: aberta.lei.url,
    },
    anexo: anexos[idx],
    anterior: resumo(anexos[idx - 1]),
    proximo: resumo(anexos[idx + 1]),
  });
});

/**
 * GET /api/leitor-lei/leis/:slug/artigos/:numero
 * Um artigo: blocos da lei + ficha (se já existir) + vizinhos pra navegação.
 */
router.get('/leis/:slug/artigos/:numero', (req, res) => {
  const aberta = abrirLei(req.params.slug);
  if (!aberta) return res.status(404).json({ error: 'Lei não encontrada' });

  const { lei, doc } = aberta;
  const alvo = String(req.params.numero).toUpperCase();
  const idx = doc.artigos.findIndex((a) => String(a.numero).toUpperCase() === alvo);
  if (idx < 0) return res.status(404).json({ error: 'Artigo não encontrado nesta lei' });

  const artigo = doc.artigos[idx];
  const vizinho = (i) =>
    doc.artigos[i] ? { numero: doc.artigos[i].numero, rotulo: doc.artigos[i].rotulo, titulo: tituloCurto(doc.artigos[i], 48) } : null;

  res.json({
    lei: { slug: lei.slug, titulo: lei.titulo, nome: lei.nome, url: lei.url },
    artigo,
    anterior: vizinho(idx - 1),
    proximo: vizinho(idx + 1),
    ficha: explicacao.lerFicha(lei.slug, artigo.numero),
    /* Só o sinal: o conteúdo do estudo exige login e sai na rota própria. */
    temEstudo: numerosComEstudo(lei.slug).has(String(artigo.numero).toUpperCase()),
    conexoes: grafoJuridico.buscar(lei.slug, artigo.numero),
    // Compatibilidade com a primeira versão curada; agora é só camada complementar.
    continuarEstudo: correlacoes.buscar(lei.slug, artigo.numero),
  });
});

/**
 * POST /api/leitor-lei/leis/:slug/artigos/:numero/explicacao
 * Gera a tradução + exemplo na IA e salva em arquivo. `?forcar=1` regera por cima.
 * Exige login — é a única parte do módulo que custa dinheiro.
 */
router.post('/leis/:slug/artigos/:numero/explicacao', validateJWT, async (req, res) => {
  const aberta = abrirLei(req.params.slug);
  if (!aberta) return res.status(404).json({ error: 'Lei não encontrada' });

  const { lei, doc } = aberta;
  const alvo = String(req.params.numero).toUpperCase();
  const artigo = doc.artigos.find((a) => String(a.numero).toUpperCase() === alvo);
  if (!artigo) return res.status(404).json({ error: 'Artigo não encontrado nesta lei' });

  const forcar = req.query.forcar === '1' || req.query.forcar === 'true';
  if (!forcar) {
    const jaTem = explicacao.lerFicha(lei.slug, artigo.numero);
    if (jaTem) return res.json({ ficha: jaTem });
  }

  try {
    const ficha = await explicacao.gerarFicha({ lei, artigo });
    res.json({ ficha });
  } catch (erro) {
    console.error(`❌ [leitor-lei] gerar ficha ${lei.slug} art. ${artigo.numero}:`, erro.message);
    // Mensagem já vem em português de `interpretarErroIa`; sem crédito é 402, não 502.
    res.status(erro.codigo === 'SEM_CREDITO' ? 402 : 502).json({
      error: erro.mensagem || erro.message || 'Não foi possível gerar a explicação agora',
      codigo: erro.codigo || 'FALHA',
      detalhe: erro.detalhe || null,
    });
  }
});

/* ══════════════════════════════════════════════════════════════════════════
   ESTUDO AUDITADO — as três rotas do cliente.

   Tudo aqui exige JWT. É conteúdo nosso: a tese, o mapa de CNAE por inciso e as
   listas de NCM por anexo. A lei continua livre; o estudo dela, não.

   Nenhuma delas toca banco de tenant: a base auditada é global e não tem dado de
   empresa. Também não importam o `motor-v3` — leem os mesmos JSONs, e só.
   ══════════════════════════════════════════════════════════════════════════ */

/**
 * GET /api/leitor-lei/leis/:slug/artigos/:numero/estudo
 * A ficha: as até 4 camadas do artigo normalizadas. Sem as listas pesadas — delas vem
 * só a descrição, em `mapas`, e o conteúdo sai na rota abaixo.
 */
router.get('/leis/:slug/artigos/:numero/estudo', validateJWT, (req, res) => {
  const alvo = abrirEstudo(req, res);
  if (!alvo) return;
  try {
    if (alvo.lei.slug === cltEstudos.SLUG) {
      const markdown = cltEstudos.gerarMarkdown(alvo.artigo);
      if (!markdown) return res.status(404).json({ error: 'Estudo indisponível para este artigo' });
      return res.json({ estudo: { artigo: alvo.artigo, lei: alvo.lei.slug, tipo: 'estrutural' }, markdown });
    }
    const ficha = fichaEstudo.montar(alvo.artigo);
    if (!ficha) return res.status(404).json({ error: 'Estudo indisponível para este artigo' });
    /* Mesmo padrão da Tela da Reforma: o servidor monta o documento, o painel exibe.
       Aqui ele sai em Markdown — o mesmo texto serve para ler e para copiar. */
    res.json({ estudo: ficha, markdown: markdownEstudo.gerar(ficha) });
  } catch (erro) {
    console.error(`❌ [estudos] ficha ${alvo.artigo}:`, erro.message);
    res.status(500).json({ error: 'Não foi possível abrir o estudo deste artigo' });
  }
});

/**
 * GET …/estudo/mapa?camada=servico&caminho=mapa_operacional.profissoes&q=&pagina=&tamanho=
 * Uma fatia de lista pesada. `caminho` vem sempre de um `mapas[].caminho` devolvido antes
 * pela ficha (ou de uma sub-coleção descrita numa fatia) — o cliente não o inventa, e o
 * módulo recusa caminho que não seja identificador e índice.
 */
router.get('/leis/:slug/artigos/:numero/estudo/mapa', validateJWT, (req, res) => {
  const alvo = abrirEstudo(req, res);
  if (!alvo) return;
  if (alvo.lei.slug !== catalogoEstudos.slugDoEstudo()) {
    return res.status(404).json({ error: 'Este estudo não possui listas complementares' });
  }

  const camada = String(req.query.camada || '');
  const caminho = String(req.query.caminho || '');
  if (!caminho) return res.status(400).json({ error: 'Informe o caminho da lista' });

  try {
    const json = fichaEstudo.arquivoDaCamada(alvo.artigo, camada);
    if (!json) return res.status(404).json({ error: 'Camada não existe neste artigo' });

    const fatia = mapaEstudo.fatiar(json, caminho, {
      q: req.query.q || '',
      pagina: req.query.pagina,
      tamanho: req.query.tamanho,
      /* `texto=1` estende a busca à prosa; sem ele procura só no que a tabela mostra. */
      emTexto: req.query.texto === '1' || req.query.texto === 'true',
    });
    if (!fatia) return res.status(404).json({ error: 'Lista não encontrada neste estudo' });
    /* Só as colunas publicáveis: a tabela mostra a conclusão, não o rito da auditoria. */
    res.json({
      camada,
      ...fatia,
      colunas: publicarEstudo.colunasPublicas(fatia.colunas),
      linhas: fatia.linhas.map(publicarEstudo.linhaPublica),
    });
  } catch (erro) {
    console.error(`❌ [estudos] mapa ${alvo.artigo} ${camada} ${caminho}:`, erro.message);
    res.status(500).json({ error: 'Não foi possível abrir esta lista' });
  }
});

/**
 * GET …/estudo/mapa/linha?camada=&caminho=&indice=
 * Uma linha inteira, com a prosa que a tabela não carrega — a tese do CNAE tem 2.600
 * caracteres, e mandá-la truncada dentro da célula daria a impressão de que cabe ali.
 */
router.get('/leis/:slug/artigos/:numero/estudo/mapa/linha', validateJWT, (req, res) => {
  const alvo = abrirEstudo(req, res);
  if (!alvo) return;
  if (alvo.lei.slug !== catalogoEstudos.slugDoEstudo()) {
    return res.status(404).json({ error: 'Este estudo não possui linhas complementares' });
  }

  const camada = String(req.query.camada || '');
  const caminho = String(req.query.caminho || '');
  if (!caminho) return res.status(400).json({ error: 'Informe o caminho da lista' });

  try {
    const json = fichaEstudo.arquivoDaCamada(alvo.artigo, camada);
    if (!json) return res.status(404).json({ error: 'Camada não existe neste artigo' });
    const linha = mapaEstudo.linha(json, caminho, req.query.indice);
    if (!linha) return res.status(404).json({ error: 'Linha não encontrada nesta lista' });
    res.json({ camada, caminho, linha: publicarEstudo.linhaAbertaPublica(linha) });
  } catch (erro) {
    console.error(`❌ [estudos] linha ${alvo.artigo} ${camada} ${caminho}:`, erro.message);
    res.status(500).json({ error: 'Não foi possível abrir esta linha' });
  }
});

module.exports = router;
