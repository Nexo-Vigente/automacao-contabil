/**
 * Pipeline DCTFWeb pós-MIT (com movimento): CONSXML → assinar → transmitir → recibo → guia.
 * A assinatura usa o certificado e-CNPJ do escritório (SERPRO_CERT_PATH), alinhado ao autorPedidoDados.
 */
const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const { pool } = require('../../config/database');
const empresasService = require('../../services/empresas.service');
const lpEntregaService = require('./lp-entrega.service');
const integraContador = require('./fiscal/integra-contador.service');
const { nomeArquivoCompetencia, TIPOS } = require('../../utils/nomeArquivoFiscal');
const { getConfig } = require('./fiscal/serpro-config');
const { extractSigningMaterial, signDctfXml } = require('../../utils/dctfXmlSign');
const { isLucroPresumido } = require('../../utils/regimeTributario');
const { getEscritorioBranding } = require('../cps/escritorio-branding.service');
const { resolvePdfBrandPalette, relativeLuminance } = require('../cps/pdf-brand-contrast');
const { prepararLogoFaixa } = require('../../utils/logoFaixaPng');
const {
  DCTF_IDS_SISTEMA_ORIGEM,
  ehSaldoAbaixoDoMinimoDarf,
  saldoMitNoXmlDctf,
  linhasMitNoXmlDctf,
  resumirSaldosAcumulados,
  mensagemSaldosAcumulados,
  textoAuditoriaGuiaAcumulada,
  labelCompetenciaDarf,
  centavosDarf,
  moedaDarf,
} = require('../../utils/dctfXmlParse');

function competenciaParam(ano, mes) {
  const y = Number(ano);
  const m = Number(mes);
  if (!y || m < 1 || m > 12) return null;
  return `${y}${String(m).padStart(2, '0')}`;
}

function extrairXmlBase64(dados) {
  if (!dados) return null;
  return dados.XMLStringBase64 || dados.xmlStringBase64 || dados.xml || null;
}

function extrairNumeroRecibo(dados) {
  if (!dados) return null;
  return (
    dados.NumeroRecibo
    || dados.numeroReciboEntrega
    || dados.numeroRecibo
    || dados.numRecibo
    || dados.idDeclaracao
    || null
  );
}

function extrairPdfBase64(dados) {
  if (!dados) return null;
  return dados.PDFByteArrayBase64 || dados.pdf || dados.recibo?.pdf || null;
}

function obterMaterialAssinaturaEscritorio() {
  const cfg = getConfig();
  const pfxBuffer =
    cfg.certPfxBuffer ||
    (cfg.certPath && fs.existsSync(cfg.certPath) ? fs.readFileSync(cfg.certPath) : null);
  if (!pfxBuffer || !cfg.certPassword) {
    const err = new Error('Certificado Serpro do escritório não configurado.');
    err.status = 503;
    throw err;
  }
  return extractSigningMaterial(pfxBuffer, cfg.certPassword);
}

async function assertEmpresa(userId, empresaId) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;
  if (!isLucroPresumido(empresa.regime_tributario)) {
    const err = new Error('DCTFWeb disponível apenas para Lucro Presumido.');
    err.status = 400;
    throw err;
  }
  return empresa;
}

async function buscarApuracaoRow(empresaId, competencia) {
  const r = await pool.query(
    `SELECT transmitido_em, dctf_transmitido_em, dctf_numero_recibo, mit_json, receita_mes
     FROM empresa_apuracao_lp
     WHERE empresa_id = $1 AND competencia = $2`,
    [empresaId, competencia]
  );
  return r.rows[0] || null;
}

function mitTemDebitos(mit) {
  if (!mit || !mit.Debitos) return false;
  try {
    const debitos = mit.Debitos;
    for (const chave in debitos) {
      if (debitos[chave]?.ListaDebitos) {
        for (const debito of debitos[chave].ListaDebitos) {
          if (Number(debito.ValorDebito) > 0) return true;
        }
      }
    }
  } catch (e) {
    // Se erro ao vasculhar, assume como false
  }
  return false;
}

function inferirSemMovimento(row) {
  if (!row) return true;
  const mit = row.mit_json || {};
  if (mit.SemMovimento === true || mit.dadosIniciais?.semMovimento === true) return true;
  if (mit.SemMovimento === false) return false;
  // Confere débitos no MIT (trimestral pode ter receita_mes=0 mas débito trimestral).
  return !mitTemDebitos(mit) && Number(row.receita_mes) <= 0;
}

async function salvarPdf(dir, nome, pdfB64) {
  if (!pdfB64) return null;
  fs.mkdirSync(dir, { recursive: true });
  const fullPath = path.join(dir, nome);
  fs.writeFileSync(fullPath, Buffer.from(pdfB64, 'base64'));
  return fullPath;
}

async function persistirResultado(userId, empresaId, competencia, cnpj, {
  numeroRecibo,
  transmitidoEm,
  reciboPath,
  guiaPath,
  xmlPath,
  serpro,
}) {
  await pool.query(
    `UPDATE empresa_apuracao_lp
     SET dctf_transmitido_em = NOW(), dctf_numero_recibo = $3, atualizado_em = NOW()
     WHERE empresa_id = $1 AND competencia = $2`,
    [empresaId, competencia, String(numeroRecibo)]
  );

  await lpEntregaService.registrarDctfTransmissaoSerpro(userId, empresaId, competencia, {
    cnpj,
    numeroRecibo,
    transmitidoEm,
    reciboPath,
    guiaPath,
    xmlPath,
    serpro,
  });
}

/**
 * Transmite DCTFWeb, salva recibo e gera guia DARF.
 */
async function transmitirDctfWeb(userId, empresaId, ano, mes) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  const competencia = competenciaParam(ano, mes);
  if (!competencia) {
    const err = new Error('Competência inválida.');
    err.status = 400;
    throw err;
  }

  const row = await buscarApuracaoRow(empresaId, competencia);
  if (!row?.transmitido_em) {
    const err = new Error('Transmita o MIT desta competência antes da DCTFWeb.');
    err.status = 400;
    throw err;
  }
  if (inferirSemMovimento(row)) {
    const err = new Error('Competência sem movimento — a DCTFWeb é transmitida automaticamente pelo Serpro.');
    err.status = 400;
    throw err;
  }
  if (row.dctf_transmitido_em) {
    const err = new Error('DCTFWeb já transmitida nesta competência.');
    err.status = 400;
    throw err;
  }

  const { privateKeyPem, certPem } = obterMaterialAssinaturaEscritorio();

  const mitOpts = { categoria: 40 };

  const xmlResp = await integraContador.consultarXmlDeclaracaoDctf(empresa.cnpj, ano, mes, mitOpts);
  const xmlB64 = extrairXmlBase64(xmlResp.dadosParsed);
  if (!xmlB64) {
    throw new Error('Serpro não retornou XML da DCTFWeb (CONSXMLDECLARACAO38).');
  }

  const xmlUtf8 = Buffer.from(xmlB64, 'base64').toString('utf8');
  const xmlAssinado = signDctfXml(xmlUtf8, { privateKeyPem, certPem });
  const xmlAssinadoB64 = Buffer.from(xmlAssinado, 'utf8').toString('base64');

  const transResp = await integraContador.transmitirDeclaracaoDctf(
    empresa.cnpj,
    ano,
    mes,
    xmlAssinadoB64
  );
  const numeroRecibo = extrairNumeroRecibo(transResp.dadosParsed);
  if (!numeroRecibo) {
    throw new Error('Serpro não retornou número do recibo após transmissão DCTFWeb.');
  }

  const reciboResp = await integraContador.consultarReciboDctf(
    empresa.cnpj,
    ano,
    mes,
    numeroRecibo,
    mitOpts
  );
  const reciboPdfB64 = extrairPdfBase64(reciboResp.dadosParsed);

  const dir = path.join(lpEntregaService.storageRoot(), String(empresaId), competencia);
  const reciboPath = await salvarPdf(dir, `dctfweb-recibo-${competencia}.pdf`, reciboPdfB64);
  const guiaPath = null;

  const xmlPath = path.join(dir, `dctfweb-xml-assinado-${competencia}.xml`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(xmlPath, xmlAssinado, 'utf8');

  const transmitidoEm = new Date().toISOString();

  await persistirResultado(userId, empresaId, competencia, empresa.cnpj, {
    numeroRecibo,
    transmitidoEm,
    reciboPath,
    guiaPath,
    xmlPath,
    serpro: {
      xml: xmlResp,
      transmissao: transResp,
      recibo: reciboResp,
    },
  });

  return {
    empresaId,
    competencia,
    transmitidoEm,
    numeroRecibo: String(numeroRecibo),
    mock: !!(xmlResp.mock || transResp.mock),
    mensagens: [
      ...(xmlResp.mensagens || []),
      ...(transResp.mensagens || []),
      ...(reciboResp.mensagens || []),
    ],
    arquivos: {
      recibo: reciboPath ? path.basename(reciboPath) : null,
      guia: null,
      xml: path.basename(xmlPath),
    },
    dctfAuditoriaOk: true,
  };
}

function caminhosArquivosDctf(empresaId, competencia) {
  const dir = path.join(lpEntregaService.storageRoot(), String(empresaId), competencia);
  const reciboPath = path.join(dir, `dctfweb-recibo-${competencia}.pdf`);
  const guiaPath = path.join(dir, `dctfweb-darf-${competencia}.pdf`);
  const acumuladoPath = path.join(dir, `dctfweb-saldo-acumulado-${competencia}.pdf`);
  return {
    recibo: fs.existsSync(reciboPath) ? reciboPath : null,
    guia: fs.existsSync(guiaPath) ? guiaPath : null,
    acumulado: fs.existsSync(acumuladoPath) ? acumuladoPath : null,
  };
}

function moedaBr(valor) {
  const centavos = centavosDarf(valor);
  if (centavos == null) return null;
  return moedaDarf(centavos);
}

function cnpjFormatado(valor) {
  const d = String(valor || '').replace(/\D/g, '');
  if (d.length !== 14) return valor || '-';
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

const PDF_MM = 2.834645669;

function tintBranco(hex, forca) {
  const h = String(hex || '#15223f').replace('#', '');
  const n = (i) => parseInt(h.slice(i, i + 2), 16);
  const canal = (v) => Math.round(v + (255 - v) * forca);
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return '#f4f7fb';
  return `#${[n(0), n(2), n(4)].map((v) => canal(v).toString(16).padStart(2, '0')).join('')}`;
}

function desenharFaixaComprovante(doc, tema, logo) {
  const pageW = doc.page.width;
  const left = 16 * PDF_MM;
  const headerH = 28 * PDF_MM;
  const ruleH = 1.2 * PDF_MM;
  doc.save();
  doc.rect(0, 0, pageW, headerH).fill(tema.headBg);
  doc.rect(0, headerH, pageW, ruleH).fill(tema.gold);

  let textX = left;
  if (logo) {
    try {
      const img = doc.openImage(logo);
      const maxH = 16 * PDF_MM;
      const maxW = 42 * PDF_MM;
      let drawW = maxH * (img.width / Math.max(img.height, 1));
      let drawH = maxH;
      if (drawW > maxW) {
        drawW = maxW;
        drawH = maxW * (img.height / Math.max(img.width, 1));
      }
      doc.image(img, left, (headerH - drawH) / 2, { width: drawW, height: drawH });
      textX = left + drawW + 3.2 * PDF_MM;
    } catch {
      textX = left;
    }
  }

  const tagW = 45 * PDF_MM;
  const tagH = 16.5 * PDF_MM;
  const tagX = pageW - left - tagW;
  const tagY = (headerH - tagH) / 2;
  const textW = Math.max(40, tagX - textX - 4 * PDF_MM);
  doc.fillColor(tema.headFg).font('Helvetica-Bold').fontSize(9.5);
  doc.text(tema.marca || 'ESCRITÓRIO', textX, headerH / 2 - 11, {
    width: textW, lineBreak: false, ellipsis: true,
  });
  if (tema.subtitulo) {
    doc.fillColor(tema.goldText).font('Helvetica-Bold').fontSize(7);
    doc.text(String(tema.subtitulo).toUpperCase(), textX, headerH / 2 + 2, {
      width: textW, lineBreak: false, ellipsis: true,
    });
  }

  doc.roundedRect(tagX, tagY, tagW, tagH, 2.2 * PDF_MM).fill(tema.tagBg);
  doc.fillColor(tema.tagFg).font('Helvetica-Bold').fontSize(10);
  doc.text('COMUNICADO', tagX, tagY + 4.2 * PDF_MM, { width: tagW, align: 'center', lineBreak: false });
  doc.font('Helvetica').fontSize(7);
  doc.text('TRIBUTOS FEDERAIS', tagX, tagY + 9.4 * PDF_MM, { width: tagW, align: 'center', lineBreak: false });
  doc.restore();
  return headerH + ruleH;
}

function desenharRodapeComprovante(doc, tema, assunto) {
  const left = 16 * PDF_MM;
  const y = doc.page.height - 14 * PDF_MM;
  doc.save();
  doc.strokeColor(tema.headBg).lineWidth(0.6);
  doc.moveTo(left, y).lineTo(doc.page.width - left, y).stroke();
  doc.fillColor('#5a6473').font('Helvetica').fontSize(7.2);
  doc.text(`${tema.nome || tema.marca || 'Escritorio'}  |  ${assunto}`, left, y + 3.2, {
    width: doc.page.width - left * 2 - 52, lineBreak: false, ellipsis: true,
  });
  doc.text('Página 1', doc.page.width - left - 48, y + 3.2, { width: 48, align: 'right', lineBreak: false });
  doc.restore();
}

function desenharTabelaImpostos(doc, y, tema, linhas, total) {
  const left = 16 * PDF_MM;
  const width = doc.page.width - left * 2;
  const cols = [width * 0.52, width * 0.22, width * 0.26];
  const rowH = 18;
  const headerBg = tema.surface;
  const headerFg = tema.onSurface;
  const zebra = tintBranco(tema.headBg, 0.94);
  doc.font('Helvetica-Bold').fontSize(11).fillColor(tema.titleSafe);
  doc.text('Impostos da competência', left, y, { width });
  y += 18;

  const drawRow = (cells, opts) => {
    let x = left;
    doc.rect(left, y, width, rowH).fill(opts.bg);
    cells.forEach((cell, i) => {
      doc.fillColor(opts.fg).font(opts.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9);
      doc.text(String(cell), x + 6, y + 4.5, {
        width: cols[i] - 10,
        lineBreak: false,
        ellipsis: true,
        align: i === 2 ? 'right' : 'left',
      });
      x += cols[i];
    });
    y += rowH;
  };

  drawRow(['Tributo', 'Código', 'Valor'], { bg: headerBg, fg: headerFg, bold: true });
  linhas.forEach((linha, index) => {
    drawRow(
      [linha.tributo, linha.codigo, moedaBr(linha.valor) || '-'],
      { bg: index % 2 === 0 ? '#ffffff' : zebra, fg: '#1f2733', bold: false },
    );
  });
  drawRow(
    ['Total em aberto', '-', moedaBr(total) || 'não identificado no XML'],
    { bg: '#ffffff', fg: '#1f2733', bold: true },
  );
  return y + 8;
}

function desenharAviso(doc, y, texto) {
  const left = 16 * PDF_MM;
  const width = doc.page.width - left * 2;
  doc.font('Helvetica').fontSize(10);
  const h = doc.heightOfString(texto, { width: width - 12 });
  doc.save();
  doc.strokeColor('#b7c4bc').lineWidth(1.6);
  doc.moveTo(left, y).lineTo(left, y + h + 4).stroke();
  doc.fillColor('#1f2733').text(texto, left + 10, y, { width: width - 12 });
  doc.restore();
  return y + h + 14;
}

/** Comprovante para o cliente. Não é DARF e não quita o débito. */
function escreverPdfSaldoAcumulado(filePath, {
  empresa, competencia, numeroRecibo, valor, abertos, linhas, marca,
}) {
  const nome = empresa?.razao_social || empresa?.nome_fantasia || 'Empresa';
  const quando = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  const paleta = resolvePdfBrandPalette({
    navy: marca?.navy,
    gold: marca?.gold,
    title: marca?.title,
  });
  const tema = {
    ...paleta,
    marca: marca?.marca || 'ESCRITÓRIO',
    subtitulo: marca?.subtitulo || '',
    nome: marca?.nome || marca?.marca || 'Escritório',
  };
  tema.tagFg = relativeLuminance(tema.tagBg) < 0.179 ? '#ffffff' : '#17202b';
  if (relativeLuminance(tema.titleSafe) > 0.183) {
    tema.titleSafe = relativeLuminance(tema.headBg) <= 0.183 ? tema.headBg : '#1f2733';
  }
  const logo = prepararLogoFaixa(marca?.logo_path) || marca?.logo_path || null;
  const linhasTabela = Array.isArray(linhas) && linhas.length
    ? linhas
    : [{
      tributo: 'Saldo em aberto na DCTFWeb',
      codigo: '-',
      valor: valor == null ? null : Number(valor),
    }];
  const centavosLinhas = linhasTabela.reduce((acc, linha) => acc + (centavosDarf(linha.valor) || 0), 0);
  const total = linhasTabela.some((linha) => linha.valor != null) ? centavosLinhas / 100 : valor;
  const assunto = `${nome} - ${labelCompetenciaDarf(competencia)}`;

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 0 });
    const stream = fs.createWriteStream(filePath);
    doc.pipe(stream);
    desenharFaixaComprovante(doc, tema, logo);

    const left = 16 * PDF_MM;
    const width = doc.page.width - left * 2;
    let y = 28 * PDF_MM + 1.2 * PDF_MM + 14;
    doc.fillColor(tema.titleSafe).font('Helvetica-Bold').fontSize(16);
    doc.text('Saldo federal acumulado - sem DARF', left, y, { width });
    y = doc.y + 8;
    doc.fillColor('#5a6473').font('Helvetica').fontSize(8.2);
    doc.text(
      `${nome}  ·  CNPJ ${cnpjFormatado(empresa?.cnpj)}  ·  Competência ${labelCompetenciaDarf(competencia)}  ·  Recibo DCTFWeb ${numeroRecibo || '-'}`,
      left, y, { width },
    );
    y = doc.y + 12;
    y = desenharTabelaImpostos(doc, y, tema, linhasTabela, total);

    const outros = (abertos?.itens || []).filter((item) => item.competencia !== competencia);
    if (outros.length && abertos.mensagem) {
      y = desenharAviso(doc, y, abertos.mensagem);
    }
    y = desenharAviso(
      doc,
      y,
      'A Receita Federal não emite DARF quando o saldo a pagar fica abaixo de R$ 10,00. A declaração desta competência foi transmitida e o débito continua em aberto na DCTFWeb. Não há multa nem juros enquanto a soma não atingir R$ 10,00. O recolhimento será feito na competência em que a soma chegar a esse valor, pela emissão da guia em lote no e-CAC. Base: Lei nº 9.430/1996, art. 68.',
    );
    y = desenharAviso(
      doc,
      y,
      'Não pague com este documento. Ele apenas mostra os impostos do mês e registra por que a DARF não foi gerada.',
    );
    doc.fillColor('#5a6473').font('Helvetica').fontSize(8);
    doc.text(`Gerado em ${quando}.`, left, y, { width });
    desenharRodapeComprovante(doc, tema, assunto);

    doc.end();
    stream.on('finish', () => resolve(filePath));
    stream.on('error', reject);
    doc.on('error', reject);
  });
}

async function garantirPdfSaldoAcumulado(empresa, empresaId, competencia, numeroRecibo, valor) {
  const marca = await getEscritorioBranding();
  const xml = lerXmlDctfSalvo(empresaId, competencia);
  const linhas = xml ? linhasMitNoXmlDctf(xml) : [];
  const abertos = await saldosDarfEmAberto(empresaId, competencia);
  const dir = path.join(lpEntregaService.storageRoot(), String(empresaId), competencia);
  fs.mkdirSync(dir, { recursive: true });
  const full = path.join(dir, `dctfweb-saldo-acumulado-${competencia}.pdf`);
  await escreverPdfSaldoAcumulado(full, {
    empresa, competencia, numeroRecibo, valor, abertos, linhas, marca,
  });
  return full;
}

/** PDF para o cliente quando o mês não tem faturamento. Não é DARF. */
function escreverPdfTransmissaoSemMovimento(filePath, {
  empresa, competencia, protocolo, transmitidoEm, marca,
}) {
  const nome = empresa?.razao_social || empresa?.nome_fantasia || 'Empresa';
  const quando = new Date(transmitidoEm || Date.now()).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  const paleta = resolvePdfBrandPalette({
    navy: marca?.navy,
    gold: marca?.gold,
    title: marca?.title,
  });
  const tema = {
    ...paleta,
    marca: marca?.marca || 'ESCRITÓRIO',
    subtitulo: marca?.subtitulo || '',
    nome: marca?.nome || marca?.marca || 'Escritório',
  };
  tema.tagFg = relativeLuminance(tema.tagBg) < 0.179 ? '#ffffff' : '#17202b';
  if (relativeLuminance(tema.titleSafe) > 0.183) {
    tema.titleSafe = relativeLuminance(tema.headBg) <= 0.183 ? tema.headBg : '#1f2733';
  }
  const logo = prepararLogoFaixa(marca?.logo_path) || marca?.logo_path || null;
  const assunto = `${nome} - ${labelCompetenciaDarf(competencia)}`;

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 0 });
    const stream = fs.createWriteStream(filePath);
    doc.pipe(stream);
    desenharFaixaComprovante(doc, tema, logo);

    const left = 16 * PDF_MM;
    const width = doc.page.width - left * 2;
    let y = 28 * PDF_MM + 1.2 * PDF_MM + 14;
    doc.fillColor(tema.titleSafe).font('Helvetica-Bold').fontSize(16);
    doc.text('Transmissão sem faturamento', left, y, { width });
    y = doc.y + 8;
    doc.fillColor('#5a6473').font('Helvetica').fontSize(8.2);
    doc.text(
      `${nome}  ·  CNPJ ${cnpjFormatado(empresa?.cnpj)}  ·  Competência ${labelCompetenciaDarf(competencia)}`,
      left, y, { width },
    );
    y = doc.y + 12;
    doc.fillColor(tema.titleSafe).font('Helvetica-Bold').fontSize(11);
    doc.text('O que foi transmitido', left, y, { width });
    y = doc.y + 6;

    const linhas = [
      ['Faturamento do mês', 'R$ 0,00'],
      ['MIT', protocolo ? `Transmitido. Protocolo ${protocolo}` : 'Transmitido ao e-CAC'],
      ['DCTFWeb', 'Sem movimento, automática com o MIT'],
      ['DARF', 'Não há guia'],
      ['ISS', 'Isento neste mês, sem guia na prefeitura'],
    ];
    const colA = width * 0.28;
    linhas.forEach((linha, index) => {
      doc.rect(left, y, width, 18).fill(index % 2 === 0 ? '#ffffff' : tintBranco(tema.headBg, 0.94));
      doc.fillColor('#1f2733').font('Helvetica-Bold').fontSize(9);
      doc.text(linha[0], left + 6, y + 4.5, { width: colA - 10, lineBreak: false, ellipsis: true });
      doc.font('Helvetica').text(linha[1], left + colA, y + 4.5, { width: width - colA - 8, lineBreak: false, ellipsis: true });
      y += 18;
    });
    y += 10;
    y = desenharAviso(
      doc,
      y,
      'Não houve faturamento nesta competência. O MIT foi encerrado no e-CAC e a DCTFWeb de sem movimento segue automática com esse encerramento. Não há imposto federal a recolher e não há ISS a pagar na prefeitura.',
    );
    y = desenharAviso(
      doc,
      y,
      'Este PDF registra a transmissão. Ele não é DARF e não serve para pagamento.',
    );
    doc.fillColor('#5a6473').font('Helvetica').fontSize(8);
    doc.text(`Transmitido em ${quando}.`, left, y, { width });
    desenharRodapeComprovante(doc, tema, assunto);
    doc.end();
    stream.on('finish', () => resolve(filePath));
    stream.on('error', reject);
    doc.on('error', reject);
  });
}

async function garantirPdfTransmissaoSemMovimento(empresa, empresaId, competencia, { protocolo, transmitidoEm } = {}) {
  const marca = await getEscritorioBranding();
  const dir = path.join(lpEntregaService.storageRoot(), String(empresaId), competencia);
  fs.mkdirSync(dir, { recursive: true });
  const full = path.join(dir, `mit-dctfweb-sem-movimento-${competencia}.pdf`);
  await escreverPdfTransmissaoSemMovimento(full, {
    empresa, competencia, protocolo, transmitidoEm, marca,
  });
  return full;
}

function lerXmlDctfSalvo(empresaId, competencia) {
  const full = path.join(
    lpEntregaService.storageRoot(),
    String(empresaId),
    String(competencia),
    `dctfweb-xml-assinado-${competencia}.xml`
  );
  if (!fs.existsSync(full)) return null;
  return fs.readFileSync(full, 'utf8');
}

/** Competências desta empresa, até a atual, com saldo abaixo de R$ 10 e sem PDF de DARF. */
async function saldosDarfEmAberto(empresaId, competenciaAtual) {
  const rows = await lpEntregaService.listarGuiasAcumuladasDctfweb(empresaId);
  const itens = [];
  for (const row of rows) {
    if (!row.guiaAcumulada || row.guia) continue;
    if (!row.competencia || row.competencia > competenciaAtual) continue;
    if (caminhosArquivosDctf(empresaId, row.competencia).guia) continue;
    const valor = row.guiaAcumulada.valor == null ? null : Number(row.guiaAcumulada.valor);
    itens.push({
      competencia: row.competencia,
      valor: Number.isFinite(valor) ? valor : null,
    });
  }
  itens.sort((a, b) => a.competencia.localeCompare(b.competencia));
  const resumo = resumirSaldosAcumulados(itens);
  return { ...resumo, mensagem: mensagemSaldosAcumulados(resumo) };
}

async function responderGuiaAcumulada(userId, empresa, empresaId, competencia, numeroRecibo, valor) {
  const texto = textoAuditoriaGuiaAcumulada(valor);
  await lpEntregaService.registrarGuiaAcumuladaDctfweb(userId, empresaId, competencia, {
    valor,
    numeroRecibo,
    texto,
  });
  let comprovanteDisponivel = false;
  try {
    await garantirPdfSaldoAcumulado(empresa, empresaId, competencia, numeroRecibo, valor);
    comprovanteDisponivel = true;
  } catch {
    comprovanteDisponivel = false;
  }
  const abertos = await saldosDarfEmAberto(empresaId, competencia);
  return {
    empresaId,
    competencia,
    numeroRecibo: String(numeroRecibo),
    acumulada: true,
    valor,
    comprovanteDisponivel,
    mensagemUsuario: abertos.mensagem || texto,
    saldosAbertos: abertos.itens,
  };
}

async function statusDctfWeb(userId, empresaId, ano, mes) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  const competencia = competenciaParam(ano, mes);
  if (!competencia) {
    const err = new Error('Competência inválida.');
    err.status = 400;
    throw err;
  }

  const row = await buscarApuracaoRow(empresaId, competencia);
  const semMovimento = inferirSemMovimento(row);
  const mitTransmitido = !!row?.transmitido_em;
  const aplica = mitTransmitido && !semMovimento;
  const arquivos = caminhosArquivosDctf(empresaId, competencia);
  const abertos = await saldosDarfEmAberto(empresaId, competencia);
  const atualAberto = abertos.itens.find((item) => item.competencia === competencia) || null;
  let previaAcumulado = null;
  if (
    !arquivos.guia
    && !atualAberto
    && row?.dctf_transmitido_em
    && row.dctf_numero_recibo
    && row.dctf_numero_recibo !== 'AUTO'
  ) {
    const xmlSalvo = lerXmlDctfSalvo(empresaId, competencia);
    const saldoXml = xmlSalvo ? saldoMitNoXmlDctf(xmlSalvo) : { valor: null };
    if (saldoXml.valor != null) {
      previaAcumulado = {
        valor: saldoXml.valor,
        texto: textoAuditoriaGuiaAcumulada(saldoXml.valor),
      };
    }
  }

  return {
    empresaId,
    competencia,
    aplica,
    mitTransmitido,
    semMovimento,
    dctfTransmitido: !!row?.dctf_transmitido_em,
    dctfTransmitidoEm: row?.dctf_transmitido_em || null,
    numeroRecibo: row?.dctf_numero_recibo || null,
    arquivos: {
      recibo: arquivos.recibo
        ? {
            disponivel: true,
            nome: path.basename(arquivos.recibo),
            nomeDownload: nomeArquivoCompetencia(TIPOS.IMPOSTO_RECIBO, empresa, competencia),
          }
        : { disponivel: false, nome: null, nomeDownload: null },
      guia: arquivos.guia
        ? {
            disponivel: true,
            nome: path.basename(arquivos.guia),
            nomeDownload: nomeArquivoCompetencia(TIPOS.IMPOSTO_GUIA, empresa, competencia),
          }
        : { disponivel: false, nome: null, nomeDownload: null },
      acumulado: arquivos.acumulado
        ? {
            disponivel: true,
            nome: path.basename(arquivos.acumulado),
            nomeDownload: nomeArquivoCompetencia('impostolucro-saldo-acumulado', empresa, competencia),
          }
        : { disponivel: false, nome: null, nomeDownload: null },
    },
    guiaAcumulada: (arquivos.guia || !atualAberto) ? null : {
      valor: atualAberto.valor,
      texto: textoAuditoriaGuiaAcumulada(atualAberto.valor),
    },
    previaAcumulado,
    saldosAbertos: abertos.itens,
    mensagemSaldos: abertos.mensagem,
  };
}

async function gerarGuiaDctfWeb(userId, empresaId, ano, mes) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  const competencia = competenciaParam(ano, mes);
  if (!competencia) {
    const err = new Error('Competência inválida.');
    err.status = 400;
    throw err;
  }

  const row = await buscarApuracaoRow(empresaId, competencia);
  if (!row?.dctf_transmitido_em) {
    const err = new Error('Transmita a DCTFWeb antes de gerar a guia.');
    err.status = 400;
    throw err;
  }

  const numeroRecibo = row.dctf_numero_recibo;
  if (!numeroRecibo || numeroRecibo === 'AUTO') {
    const err = new Error('Número do recibo DCTFWeb indisponível para gerar guia.');
    err.status = 400;
    throw err;
  }

  const pdfJaExiste = !!caminhosArquivosDctf(empresaId, competencia).guia;
  if (!pdfJaExiste) {
    const jaSalvas = await lpEntregaService.listarGuiasAcumuladasDctfweb(empresaId);
    const ja = jaSalvas.find((item) => item.competencia === competencia)?.guiaAcumulada;
    if (ja && String(ja.numeroRecibo || '') === String(numeroRecibo)) {
      let comprovanteDisponivel = !!caminhosArquivosDctf(empresaId, competencia).acumulado;
      if (!comprovanteDisponivel) {
        try {
          await garantirPdfSaldoAcumulado(empresa, empresaId, competencia, numeroRecibo, ja.valor ?? null);
          comprovanteDisponivel = true;
        } catch {
          comprovanteDisponivel = false;
        }
      }
      const abertos = await saldosDarfEmAberto(empresaId, competencia);
      return {
        empresaId,
        competencia,
        numeroRecibo: String(numeroRecibo),
        acumulada: true,
        jaRegistrada: true,
        valor: ja.valor ?? null,
        comprovanteDisponivel,
        mensagemUsuario: abertos.mensagem || ja.texto || textoAuditoriaGuiaAcumulada(ja.valor ?? null),
        saldosAbertos: abertos.itens,
      };
    }

    const xmlSalvo = lerXmlDctfSalvo(empresaId, competencia);
    const saldoXml = xmlSalvo ? saldoMitNoXmlDctf(xmlSalvo) : { valor: null };
    // O GERARGUIA31 desta tela filtra o MIT. Com o saldo do MIT abaixo de R$ 10
    // a Receita recusa a guia. O XML já salvo basta; não gasta outra emissão.
    if (saldoXml.valor != null) {
      return responderGuiaAcumulada(userId, empresa, empresaId, competencia, numeroRecibo, saldoXml.valor);
    }
  }

  let guiaResp;
  try {
    guiaResp = await integraContador.gerarGuiaDctf(empresa.cnpj, ano, mes, numeroRecibo, {
      idsSistemaOrigem: [DCTF_IDS_SISTEMA_ORIGEM.MIT],
    });
  } catch (err) {
    if (!pdfJaExiste && ehSaldoAbaixoDoMinimoDarf(err.message)) {
      const xmlSalvo = lerXmlDctfSalvo(empresaId, competencia);
      const saldoXml = xmlSalvo ? saldoMitNoXmlDctf(xmlSalvo) : { valor: null };
      return responderGuiaAcumulada(
        userId,
        empresa,
        empresaId,
        competencia,
        numeroRecibo,
        saldoXml.valor
      );
    }
    throw err;
  }
  const guiaPdfB64 = extrairPdfBase64(guiaResp.dadosParsed);
  if (!guiaPdfB64) {
    const textos = (guiaResp.mensagens || []).map((m) => m.texto || m.codigo || '').join(' ');
    if (!pdfJaExiste && ehSaldoAbaixoDoMinimoDarf(textos)) {
      const xmlSalvo = lerXmlDctfSalvo(empresaId, competencia);
      const saldoXml = xmlSalvo ? saldoMitNoXmlDctf(xmlSalvo) : { valor: null };
      return responderGuiaAcumulada(
        userId,
        empresa,
        empresaId,
        competencia,
        numeroRecibo,
        saldoXml.valor
      );
    }
    throw new Error('Serpro não retornou PDF da guia DARF (GERARGUIA31).');
  }

  const dir = path.join(lpEntregaService.storageRoot(), String(empresaId), competencia);
  const guiaPath = await salvarPdf(dir, `dctfweb-darf-${competencia}.pdf`, guiaPdfB64);

  await lpEntregaService.atualizarGuiaDctfweb(userId, empresaId, competencia, guiaPath);

  return {
    empresaId,
    competencia,
    numeroRecibo: String(numeroRecibo),
    mock: !!guiaResp.mock,
    mensagens: guiaResp.mensagens || [],
    arquivo: {
      guia: guiaPath ? path.basename(guiaPath) : null,
      nomeDownload: nomeArquivoCompetencia(TIPOS.IMPOSTO_GUIA, empresa, competencia),
    },
  };
}

async function baixarArquivoDctf(userId, empresaId, ano, mes, tipo) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  const competencia = competenciaParam(ano, mes);
  if (!competencia) {
    const err = new Error('Competência inválida.');
    err.status = 400;
    throw err;
  }

  const tipoNorm = String(tipo || '').toLowerCase();
  if (tipoNorm !== 'recibo' && tipoNorm !== 'guia' && tipoNorm !== 'acumulado') {
    const err = new Error('Tipo inválido. Use recibo, guia ou acumulado.');
    err.status = 400;
    throw err;
  }

  if (tipoNorm === 'acumulado') {
    const lista = await lpEntregaService.listarGuiasAcumuladasDctfweb(empresaId);
    const item = lista.find((row) => row.competencia === competencia);
    const jaNoDisco = !!caminhosArquivosDctf(empresaId, competencia).acumulado;
    if (item?.guiaAcumulada || jaNoDisco) {
      const apuracao = await buscarApuracaoRow(empresaId, competencia);
      const acumulada = item?.guiaAcumulada || null;
      await garantirPdfSaldoAcumulado(
        empresa,
        empresaId,
        competencia,
        acumulada?.numeroRecibo || apuracao?.dctf_numero_recibo || null,
        acumulada ? acumulada.valor : null,
      );
    }
  }

  const arquivos = caminhosArquivosDctf(empresaId, competencia);
  const fullPath = arquivos[tipoNorm];
  if (!fullPath || !fs.existsSync(fullPath)) {
    const err = new Error(
      tipoNorm === 'guia'
        ? 'Guia DARF ainda não gerada. Clique em "Gerar guia DARF".'
        : tipoNorm === 'acumulado'
          ? 'Comprovante de saldo acumulado ainda não gerado.'
          : 'Recibo DCTFWeb não encontrado.'
    );
    err.status = 404;
    throw err;
  }

  const filename = tipoNorm === 'guia'
    ? nomeArquivoCompetencia(TIPOS.IMPOSTO_GUIA, empresa, competencia)
    : tipoNorm === 'acumulado'
      ? nomeArquivoCompetencia('impostolucro-saldo-acumulado', empresa, competencia)
      : nomeArquivoCompetencia(TIPOS.IMPOSTO_RECIBO, empresa, competencia);

  return {
    fullPath,
    filename,
    contentType: 'application/pdf',
  };
}

/** Registra DCTFWeb automática (MIT sem movimento). */
async function registrarDctfAutomatica(userId, empresaId, competencia, { cnpj, protocoloMit }) {
  const dir = path.join(lpEntregaService.storageRoot(), String(empresaId), competencia);
  fs.mkdirSync(dir, { recursive: true });

  const comprovante = {
    transmitidoEm: new Date().toISOString(),
    origem: 'mit_sem_movimento_automatico',
    competencia,
    cnpj,
    protocoloMit: protocoloMit || null,
    observacao: 'DCTFWeb transmitida automaticamente pelo Serpro (MIT sem movimento).',
  };
  const comprovantePath = path.join(dir, 'dctfweb-automatica-mit.json');
  fs.writeFileSync(comprovantePath, JSON.stringify(comprovante, null, 2), 'utf8');

  let reciboCliente = comprovantePath;
  try {
    const empresa = await empresasService.buscarPorId(empresaId, userId);
    reciboCliente = await garantirPdfTransmissaoSemMovimento(empresa, empresaId, competencia, {
      protocolo: protocoloMit,
      transmitidoEm: comprovante.transmitidoEm,
    });
    await lpEntregaService.trocarReciboPorPdf(userId, empresaId, competencia, 'mit', reciboCliente);
  } catch {
    reciboCliente = comprovantePath;
  }

  await pool.query(
    `UPDATE empresa_apuracao_lp
     SET dctf_transmitido_em = COALESCE(dctf_transmitido_em, NOW()),
         dctf_numero_recibo = COALESCE(dctf_numero_recibo, 'AUTO'),
         atualizado_em = NOW()
     WHERE empresa_id = $1 AND competencia = $2`,
    [empresaId, competencia]
  );

  await lpEntregaService.registrarDctfTransmissaoSerpro(userId, empresaId, competencia, {
    cnpj,
    numeroRecibo: 'AUTO',
    transmitidoEm: comprovante.transmitidoEm,
    reciboPath: reciboCliente,
    guiaPath: null,
    xmlPath: null,
    automatica: true,
    serpro: { automatica: true, protocoloMit },
  });
  return reciboCliente;
}

module.exports = {
  transmitirDctfWeb,
  registrarDctfAutomatica,
  statusDctfWeb,
  gerarGuiaDctfWeb,
  baixarArquivoDctf,
  garantirPdfTransmissaoSemMovimento,
  inferirSemMovimento,
  persistirResultado,
  extrairNumeroRecibo,
  extrairPdfBase64,
};
