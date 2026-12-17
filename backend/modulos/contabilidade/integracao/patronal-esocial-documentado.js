const { DOMParser } = require('@xmldom/xmldom');

// S-5011: usar o consolidado do contribuinte, nunca somar novamente estabelecimentos.
// CR 113804 = CP patronal contribuintes individuais (Manual DCTFWeb/RFB).
const ORIGEM = 'inss_patronal_esocial';
const nodes = (node, tag) => Array.from(node.getElementsByTagNameNS('*', tag));
const value = (node, tag) => nodes(node, tag)[0]?.textContent?.trim() || '';
const pendente = motivo => ({ documentado: false, valor: null, motivo });

function resolver(eventos, cnpj, comp) {
  const aceitos = eventos.filter(e => e.ambiente === 'producao' && e.status === 'sucesso_201'
    && e.nr_recibo && String(e.competencia).replace('-', '') === comp)
    .sort((a, b) => Number(b.id) - Number(a.id));
  const ultimo = aceitos.find(e => ['S-1298', 'S-1299'].includes(e.tipo_evento));
  if (!ultimo || ultimo.tipo_evento === 'S-1298') return pendente('Sem fechamento vigente com totalizador salvo.');
  const candidatos = aceitos.filter(e => e.tipo_evento === 'S-1299' && e.nr_recibo === ultimo.nr_recibo && e.resposta_consulta);
  if (!candidatos.length) return pendente('S-5011 do último fechamento não está salvo.');
  const resultados = [];
  for (const e of candidatos) {
    let xml = e.resposta_consulta;
    if (typeof xml === 'string' && xml.startsWith('"')) { try { xml = JSON.parse(xml); } catch { return pendente('Retorno S-5011 inválido.'); } }
    if (typeof xml !== 'string' || /<!DOCTYPE|<!ENTITY/i.test(xml)) return pendente('Retorno S-5011 inválido.');
    let d;
    try { d = new DOMParser({ onError: () => { throw Error('XML inválido'); } }).parseFromString(xml, 'text/xml'); }
    catch { return pendente('Retorno S-5011 inválido.'); }
    for (const ev of nodes(d, 'evtCS')) {
      const inscricao = value(ev, 'nrInsc');
      if (![8, 14].includes(inscricao.length) || !String(cnpj).replace(/\D/g, '').startsWith(inscricao)
        || value(ev, 'perApur').replace('-', '') !== comp || value(ev, 'indApuracao') !== '1'
        || value(ev, 'nrRecArqBase') !== ultimo.nr_recibo) continue;
      const cr = nodes(ev, 'infoCRContrib').filter(n => value(n, 'tpCR') === '113804');
      if (cr.length !== 1) return pendente('CR 113804 ausente ou ambíguo no S-5011; ausência não significa zero.');
      const texto = value(cr[0], 'vrCR');
      if (!/^\d+\.\d{2}$/.test(texto) || Number(texto) <= 0 || !Number.isSafeInteger(Math.round(Number(texto) * 100))) return pendente('Valor patronal inválido.');
      if (Number(value(cr[0], 'vrCRSusp') || 0) !== 0) return pendente('Contribuição com suspensão exige revisão documental.');
      resultados.push({ documentado: true, valor: Number(texto), recibo: ultimo.nr_recibo,
        origem: ORIGEM, origemId: `${comp}:113804`, competencia: comp, codigo: '113804',
        eventoId: ev.getAttribute('Id'), fonte: 'S-5011 · CP patronal contribuintes individuais', motivo: null });
    }
  }
  if (!resultados.length) return pendente('Totalizador sem vínculo válido com empresa, competência e recibo.');
  if (new Set(resultados.map(r => r.valor)).size !== 1) return pendente('Totalizadores divergentes para o mesmo fechamento.');
  return resultados[0];
}

async function buscar(pool, empresaId, comp) {
  const [eventos, empresa] = await Promise.all([
    pool.query(`SELECT id,competencia,tipo_evento,status,ambiente,nr_recibo,resposta_consulta
      FROM esocial_eventos WHERE empresa_id=$1 AND competencia=$2
      AND tipo_evento IN ('S-1298','S-1299') ORDER BY id`, [empresaId, `${comp.slice(0,4)}-${comp.slice(4)}`]),
    pool.query('SELECT cnpj FROM empresas WHERE id=$1', [empresaId]),
  ]);
  return resolver(eventos.rows, empresa.rows[0]?.cnpj || '', comp);
}

module.exports = { buscar, resolver, ORIGEM };
