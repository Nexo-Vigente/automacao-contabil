/**
 * Monta XML DPS v1.01 (namespace SPED NFS-e) a partir do payload JSON do front.
 * Não assina — ver nfse-dps-sign.js.
 */
const NS = 'http://www.sped.fazenda.gov.br/nfse';
const VER_APLIC = process.env.NFSE_VER_APLIC || 'Nexo Automação Contábil';

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function tag(name, value, attrs = '') {
  if (value == null || value === '') return '';
  return `<${name}${attrs}>${esc(value)}</${name}>`;
}

function padSerie(serie) {
  const s = onlyDigits(serie) || '1';
  return s.slice(-5).padStart(5, '0');
}

function padNdps(n) {
  const s = onlyDigits(n);
  if (!s) return null;
  return s.slice(-15).padStart(15, '0');
}

/** Id = DPS + mun(7) + tipoInsc(1) + insc(14) + serie(5) + nDPS(15) */
function montarIdDps({ cMun, cnpj, serie, nDPS }) {
  const mun = String(cMun || '').padStart(7, '0').slice(-7);
  const insc = onlyDigits(cnpj).padStart(14, '0').slice(-14);
  const ser = padSerie(serie);
  const num = padNdps(nDPS);
  if (!mun || mun.length !== 7 || !insc || !num) {
    throw Object.assign(new Error('Não foi possível montar Id da DPS (município/CNPJ/nDPS).'), { status: 400 });
  }
  return `DPS${mun}1${insc}${ser}${num}`;
}

function gerarNumeroDps() {
  // [1-9][0-9]{0,14} — usa timestamp ms (13 dígitos) + 2 aleatórios
  const base = String(Date.now());
  const extra = String(Math.floor(Math.random() * 90) + 10);
  return (base + extra).slice(-15).replace(/^0+/, '') || '1';
}

function dhEmiUtcAgora() {
  const d = new Date();
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const ah = String(Math.floor(Math.abs(off) / 60)).padStart(2, '0');
  const am = String(Math.abs(off) % 60).padStart(2, '0');
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${sign}${ah}:${am}`;
}

function mapOpSimpNac(regime) {
  const r = String(regime || '').toLowerCase();
  if (r === 'mei') return '2';
  if (r === 'simples_nacional') return '3';
  return '1';
}

function money(v) {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(n)) return null;
  return n.toFixed(2);
}

function xmlEndereco(end) {
  if (!end) return '';
  const cMun = onlyDigits(end.cMun || end.cMunIbge);
  const cep = onlyDigits(end.CEP || end.cep);
  const xLgr = end.xLgr || end.logradouro;
  const nro = end.nro || end.numero || 'S/N';
  const xBairro = end.xBairro || end.bairro;
  const uf = end.UF || end.uf;
  if (!cMun || !cep || !xLgr || !xBairro) return '';
  return (
    `<end>` +
    `<endNac>${tag('cMun', cMun)}${tag('CEP', cep)}</endNac>` +
    tag('xLgr', xLgr) +
    tag('nro', nro) +
    (end.xCpl || end.complemento ? tag('xCpl', end.xCpl || end.complemento) : '') +
    tag('xBairro', xBairro) +
    (uf ? '' : '') + // UF fica em endNac? TCEnderNac tem cMun+CEP; xLgr/nro/bairro fora
    `</end>`
  );
}

/**
 * @param {object} payload — { versao, infDPS } do front
 * @param {object} empresa — row empresa
 * @returns {{ xml: string, idDps: string, nDPS: string, tpAmb: string, serie: string }}
 */
function buildDpsXml(payload, empresa) {
  const inf = payload?.infDPS || {};
  const cnpj = onlyDigits(empresa?.cnpj || inf.prest?.CNPJ);
  const cLocEmi = onlyDigits(inf.cLocEmi || empresa?.codigo_municipio_ibge || inf.serv?.locPrest?.cLocPrestacao);
  const serieRaw = String(inf.serie || '1');
  const serie = padSerie(serieRaw).replace(/^0+/, '') || '1'; // elemento serie sem zeros à esquerda excessivos
  const serieId = padSerie(serieRaw);
  let nDPS = onlyDigits(inf.nDPS);
  if (!nDPS) nDPS = gerarNumeroDps();
  if (!/^[1-9][0-9]{0,14}$/.test(nDPS)) {
    throw Object.assign(new Error('nDPS inválido.'), { status: 400 });
  }

  const tpAmb = String(inf.tpAmb === 1 || inf.tpAmb === '1' ? '1' : '2');
  const idDps = montarIdDps({ cMun: cLocEmi, cnpj, serie: serieId, nDPS });

  const dCompetRaw = onlyDigits(inf.dCompet).slice(0, 8);
  if (dCompetRaw.length !== 8) {
    throw Object.assign(new Error('dCompet inválida (use AAAA-MM-DD).'), { status: 400 });
  }
  const dCompet = `${dCompetRaw.slice(0, 4)}-${dCompetRaw.slice(4, 6)}-${dCompetRaw.slice(6, 8)}`;

  const opSimp = mapOpSimpNac(empresa?.regime_tributario);
  const regAp = opSimp === '3' ? tag('regApTribSN', '1') : '';

  const prestEnd = xmlEndereco({
    cMun: empresa?.codigo_municipio_ibge,
    CEP: empresa?.cep,
    xLgr: [empresa?.tipo_logradouro, empresa?.logradouro].filter(Boolean).join(' ') || empresa?.logradouro,
    nro: empresa?.numero,
    xCpl: empresa?.complemento,
    xBairro: empresa?.bairro,
    UF: empresa?.uf,
  });

  const toma = inf.toma || {};
  const tomaDocCnpj = onlyDigits(toma.CNPJ);
  const tomaDocCpf = onlyDigits(toma.CPF);
  let tomaXml = '';
  if (tomaDocCnpj || tomaDocCpf) {
    const docTag = tomaDocCnpj ? tag('CNPJ', tomaDocCnpj) : tag('CPF', tomaDocCpf.padStart(11, '0'));
    const tomaEnd = xmlEndereco(toma.end);
    tomaXml =
      `<toma>${docTag}${tag('xNome', toma.xNome)}${tomaEnd}${tag('email', toma.email)}</toma>`;
  }

  const cLocPrest = onlyDigits(inf.serv?.locPrest?.cLocPrestacao || cLocEmi);
  const cServ = inf.serv?.cServ || {};
  const cTribNac = onlyDigits(cServ.cTribNac);
  if (cTribNac.length !== 6) {
    throw Object.assign(new Error('cTribNac deve ter 6 dígitos.'), { status: 400 });
  }
  if (!cServ.xDescServ) {
    throw Object.assign(new Error('Descrição do serviço (xDescServ) é obrigatória.'), { status: 400 });
  }

  const vServ = money(inf.valores?.vServPrest?.vServ);
  if (!vServ || Number(vServ) <= 0) {
    throw Object.assign(new Error('Valor do serviço (vServ) inválido.'), { status: 400 });
  }

  const tribMun = inf.valores?.trib?.tribMun || {};
  const desc = inf.valores?.vDescCondIncond;
  let descXml = '';
  if (desc && (desc.vDescIncond || desc.vDescCond)) {
    descXml =
      `<vDescCondIncond>` +
      (desc.vDescIncond ? tag('vDescIncond', money(desc.vDescIncond)) : '') +
      (desc.vDescCond ? tag('vDescCond', money(desc.vDescCond)) : '') +
      `</vDescCondIncond>`;
  }

  // IBSCBS opcional em 2026 — só inclui se CST/cClassTrib preenchidos
  const ibs = inf.IBSCBS || {};
  const g = ibs.valores?.trib?.gIBSCBS || {};
  let ibsXml = '';
  if (g.CST || g.cClassTrib) {
    ibsXml =
      `<IBSCBS>` +
      tag('finNFSe', ibs.finNFSe ?? '0') +
      (ibs.cIndOp ? tag('cIndOp', ibs.cIndOp) : '') +
      tag('indDest', ibs.indDest ?? '0') +
      `<valores><trib><gIBSCBS>` +
      (g.CST ? tag('CST', g.CST) : '') +
      (g.cClassTrib ? tag('cClassTrib', g.cClassTrib) : '') +
      (g.cCredPres ? tag('cCredPres', g.cCredPres) : '') +
      `</gIBSCBS></trib></valores></IBSCBS>`;
  }

  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<DPS xmlns="${NS}" versao="1.01">` +
    `<infDPS Id="${idDps}">` +
    tag('tpAmb', tpAmb) +
    tag('dhEmi', dhEmiUtcAgora()) +
    tag('verAplic', VER_APLIC) +
    tag('serie', serie) +
    tag('nDPS', nDPS) +
    tag('dCompet', dCompet) +
    tag('tpEmit', String(inf.tpEmit || '1')) +
    tag('cLocEmi', cLocEmi) +
    `<prest>` +
    tag('CNPJ', cnpj) +
    (inf.prest?.IM || empresa?.inscricao_municipal
      ? tag('IM', onlyDigits(inf.prest?.IM || empresa?.inscricao_municipal))
      : '') +
    tag('xNome', (inf.prest?.xNome || empresa?.razao_social || '').slice(0, 300)) +
    prestEnd +
    `<regTrib>${tag('opSimpNac', opSimp)}${regAp}${tag('regEspTrib', '0')}</regTrib>` +
    `</prest>` +
    tomaXml +
    `<serv>` +
    `<locPrest>${tag('cLocPrestacao', cLocPrest)}</locPrest>` +
    `<cServ>` +
    tag('cTribNac', cTribNac) +
    (cServ.cTribMun ? tag('cTribMun', onlyDigits(cServ.cTribMun)) : '') +
    tag('xDescServ', cServ.xDescServ) +
    (cServ.cNBS ? tag('cNBS', onlyDigits(cServ.cNBS)) : '') +
    `</cServ></serv>` +
    `<valores>` +
    `<vServPrest>${tag('vServ', vServ)}</vServPrest>` +
    descXml +
    `<trib>` +
    `<tribMun>` +
    tag('tribISSQN', String(tribMun.tribISSQN || '1')) +
    tag('tpRetISSQN', String(tribMun.tpRetISSQN || '1')) +
    (tribMun.pAliq != null && tribMun.pAliq !== '' ? tag('pAliq', money(tribMun.pAliq)) : '') +
    `</tribMun>` +
    `<totTrib>${tag('indTotTrib', '0')}</totTrib>` +
    `</trib></valores>` +
    ibsXml +
    `</infDPS></DPS>`;

  return {
    xml: xml.replace(/>\s+</g, '><'),
    idDps,
    nDPS,
    tpAmb,
    serie,
  };
}

module.exports = {
  buildDpsXml,
  montarIdDps,
  gerarNumeroDps,
  NS,
};
