const { DOMParser } = require('@xmldom/xmldom');
const { createHash } = require('node:crypto');
const { decryptSocioRows, decryptEsocialEventoRows } = require('../../../utils/encryptFields');
const nodes = (node, tag) => Array.from(node.getElementsByTagName(tag));
const value = (node, tag) => nodes(node, tag)[0]?.textContent?.trim() || '';
const json = x => typeof x === 'string' ? JSON.parse(x) : x;
function parse(xml) {
  if (!xml || /<!DOCTYPE|<!ENTITY/i.test(xml)) return null;
  return new DOMParser({ onError: (level, message) => { throw Error(message); } }).parseFromString(xml, 'text/xml');
}

// Somente XML de remuneração cujo ID possui recibo individual aceito em produção.
// Não usa S-1299, recibo genérico do lote, DARF ou rascunho como valor da folha.
function resolver(eventos, socios, empresa, comp) {
  const aceitos = new Map();
  for (const e of eventos) {
    if (e.ambiente !== 'producao' || e.status !== 'sucesso_201') continue;
    for (const r of json(e.eventos_retorno || [])) {
      if (Number(r.cdResposta) === 201 && r.nrRecibo && r.id) aceitos.set(r.id, r.nrRecibo);
    }
    if (e.nr_recibo && e.xml) {
      const d = parse(e.xml);
      const id = (nodes(d, 'evtTabRubrica')[0] || (e.tipo_evento === 'S-1200' ? nodes(d,'evtRemun')[0] : null))?.getAttribute('Id');
      if (id) aceitos.set(id, e.nr_recibo);
    }
  }
  const documentos = new Map();
  for (const e of eventos) {
    if (e.ambiente !== 'producao') continue;
    for (const xml of [e.xml, ...json(e.xml_lista || []).map(x => x.xml)]) {
      const d = parse(xml);
      if (!d || value(d, 'tpAmb') !== '1') continue;
      const raiz = value(nodes(d, 'ideEmpregador')[0] || d, 'nrInsc');
      if (raiz !== String(empresa.cnpj).replace(/\D/g, '').slice(0, raiz.length) || ![8,14].includes(raiz.length)) continue;
      const ev = nodes(d, 'evtRemun')[0] || nodes(d, 'evtTabRubrica')[0];
      if (ev && aceitos.has(ev.getAttribute('Id'))) documentos.set(ev.getAttribute('Id'), d);
    }
  }
  const rubricas = [];
  for (const d of documentos.values()) {
    if (!nodes(d,'evtTabRubrica').length || !nodes(d,'inclusao').length) continue;
    rubricas.push({ codigo:value(d,'codRubr'), tabela:value(d,'ideTabRubr'), inicio:value(d,'iniValid'), fim:value(d,'fimValid'), natureza:value(d,'natRubr'), tipo:value(d,'tpRubr') });
  }
  const porCpf = new Map();
  for (const [id,d] of documentos) {
    if (!nodes(d,'evtRemun').length || value(d,'perApur').replace('-','') !== comp) continue;
    // Não confundir remuneração de empregado com pró-labore. Exige rubrica
    // explicitamente cadastrada como pró-labore no S-1010 aceito.
    if (!nodes(d,'itensRemun').some(item => rubricas.some(r => r.codigo === value(item,'codRubr')
      && r.tabela === value(item,'ideTabRubr') && r.natureza === '3508' && r.tipo === '1'))) continue;
    const cpf = value(d,'cpfTrab');
    const matches = socios.filter(s => String(s.cpf || '').replace(/\D/g,'') === cpf);
    if (matches.length !== 1) throw Error(`Pró-labore ${comp}: CPF do evento sem vínculo único no cadastro de sócios.`);
    let bruto = 0; let inss = 0;
    for (const item of nodes(d,'itensRemun')) {
      const candidatos = rubricas.filter(r => r.codigo === value(item,'codRubr') && r.tabela === value(item,'ideTabRubr')
        && r.inicio <= value(d,'perApur') && (!r.fim || r.fim >= value(d,'perApur'))).sort((a,b)=>b.inicio.localeCompare(a.inicio));
      const r = candidatos[0]; const v = Number(value(item,'vrRubr'));
      if (!r || !Number.isFinite(v) || v < 0) throw Error(`Pró-labore ${comp}: rubrica não comprovada ou valor inválido.`);
      if (r.natureza === '3508' && r.tipo === '1') bruto += v;
      else if (r.natureza === '9201' && r.tipo === '2') inss += v;
      else throw Error(`Pró-labore ${comp}: rubrica ${r.codigo} exige classificação contábil.`);
    }
    if (!(bruto > 0) || inss > bruto) throw Error(`Pró-labore ${comp}: composição inválida.`);
    if (porCpf.has(cpf)) throw Error(`Pró-labore ${comp}: mais de um evento aceito para o sócio; conferir retificações.`);
    const socio = matches[0];
    porCpf.set(cpf, { id: `esocial:${comp}:${createHash('sha256').update(cpf).digest('hex').slice(0,16)}`,
      socio_id:socio.id, socio_nome:socio.nome, competencia:value(d,'perApur'), valor:Math.round(bruto*100)/100,
      inss_socio:Math.round(inss*100)/100, liquido:Math.round((bruto-inss)*100)/100,
      recibo:aceitos.get(id), evidencia_tipo:'xml_s1200_aceito', evento_id:id });
  }
  return [...porCpf.values()];
}
async function buscar(pool, empresaId, comp) {
  const [eventos,socios,empresa] = await Promise.all([
    pool.query(`SELECT xml,xml_lista,eventos_retorno,status,ambiente,nr_recibo,tipo_evento FROM esocial_eventos
      WHERE empresa_id=$1 AND ambiente='producao' AND (competencia=$2 OR tipo_evento='S-1010') ORDER BY id`,[empresaId,`${comp.slice(0,4)}-${comp.slice(4)}`]),
    pool.query('SELECT * FROM empresa_socios WHERE empresa_id=$1',[empresaId]),
    pool.query('SELECT cnpj FROM empresas WHERE id=$1',[empresaId]),
  ]);
  // O `xml` de esocial_eventos é gravado cifrado: sem decifrar, a leitura do XML falha.
  return resolver(decryptEsocialEventoRows(eventos.rows),decryptSocioRows(socios.rows),empresa.rows[0],comp);
}
module.exports = { buscar, resolver };
