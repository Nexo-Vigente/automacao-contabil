/**
 * Marcadores de reconhecimento — "que tipo de documento é este?".
 * marcadores POSITIVOS e mutuamente exclusivos, derivados do texto real de
 * cada tipo (não do filename, que confundia recibo↔DAS). Cada validador usa isto no
 * `reconhece()`; o roteador usa pra barrar documento no slot errado.
 *
 * Distinção-chave (texto real, 14/07):
 *   - Recibo   → "recibo de entrega" / "recepção da apuração"  (ÚNICO do recibo)
 *   - Extrato  → apuração detalhada (rbt12 / receita bruta)     — SEM guia, SEM recibo
 *   - Guia DAS → "valor total do documento" / "valor a recolher" + vencimento
 *   - Guia MEI → guia + marcador PGMEI/microempreendedor
 * "número do recibo" NÃO distingue (o extrato também tem) — por isso saiu da trava.
 */

function low(v) {
  return String(v || '').toLowerCase();
}

/** Guia de arrecadação (boleto a pagar): DAS/PGMEI/DARF. Recibo e extrato NÃO têm. */
function marcadorGuiaArrecadacao(texto) {
  const t = low(texto);
  return (
    t.includes('valor total do documento')
    || t.includes('valor a recolher')
    || (t.includes('documento de arrecada') && t.includes('vencimento'))
  );
}

/** Marcador PGMEI (MEI) — distingue a guia do MEI da guia do Simples. */
function marcadorMei(texto, filename) {
  const t = low(texto);
  const f = low(filename);
  return (
    t.includes('pgmei')
    || t.includes('microempreendedor')
    || t.includes('simei')
    || f.includes('pgmei')
    || f.includes('mei-guia')
    || f.includes('mei_guia')
  );
}

// Recibo de Entrega do PGDAS-D — marcadores ÚNICOS do recibo (fortes, não
// "número do recibo", que a declaração/extrato também traz).
function pareceReciboPgdas(texto) {
  const t = low(texto);
  return (
    t.includes('recibo de entrega')
    || t.includes('recepção da apura')
    || t.includes('recepcao da apura')
    || t.includes('comprovante de recep')
  );
}

/** Documento PGDAS-D (família Simples Nacional) — recibo, extrato ou guia. */
function parecePgdasSn(texto, filename) {
  const t = low(texto);
  const f = low(filename);
  return (
    f.includes('pgdas')
    || t.includes('pgdas')
    || t.includes('programa gerador do simples nacional')
    || t.includes('declaração do simples nacional')
    || t.includes('declaracao do simples nacional')
    || t.includes('simples nacional')
  );
}

/**
 * Extrato / Declaração do PGDAS-D — apuração detalhada (RBT12 / receita bruta /
 * valores devidos), que NÃO é guia de pagamento nem recibo de entrega.
 * (marcador próprio pra não barrar declaração legítima pela trava do recibo.)
 */
function pareceExtratoPgdas(texto) {
  const t = low(texto);
  const temApuracao = (
    t.includes('rbt12')
    || t.includes('receita bruta acumulada')
    || t.includes('receita bruta dos')
    || t.includes('valores devidos')
    || t.includes('valor devido por tributo')
    || ((t.includes('total do débito') || t.includes('total do debito')) && t.includes('simples nacional'))
  );
  return temApuracao && !marcadorGuiaArrecadacao(texto) && !pareceReciboPgdas(texto);
}

/** Guia DAS do Simples Nacional — guia de arrecadação, Simples, NÃO MEI, NÃO recibo/extrato. */
function pareceGuiaDasSn(texto, filename) {
  const t = low(texto);
  const f = low(filename);
  if (pareceReciboPgdas(texto) || pareceExtratoPgdas(texto)) return false;
  if (marcadorMei(texto, filename)) return false;
  if (marcadorGuiaArrecadacao(texto)) {
    return t.includes('simples nacional') || t.includes('documento de arrecada');
  }
  // Sem texto legível (OCR fraco): só aceita filename claramente de guia DAS.
  return /das[-_ ]?guia|guia[-_ ]?das|pgdas[-_ ]?das/.test(f);
}

/** Guia DAS do MEI (PGMEI) — guia de arrecadação com marcador MEI, NÃO recibo/extrato. */
function pareceGuiaDasMei(texto, filename) {
  const f = low(filename);
  if (pareceReciboPgdas(texto) || pareceExtratoPgdas(texto)) return false;
  if (marcadorGuiaArrecadacao(texto) && marcadorMei(texto, filename)) return true;
  // Sem texto legível: filename claramente de guia MEI.
  return /pgmei|mei[-_ ]?guia|guia[-_ ]?mei/.test(f);
}

function pareceGuiaDas(texto, filename, regime = 'sn') {
  if (regime === 'mei') return pareceGuiaDasMei(texto, filename);
  return pareceGuiaDasSn(texto, filename);
}

module.exports = {
  marcadorGuiaArrecadacao,
  marcadorMei,
  pareceReciboPgdas,
  pareceExtratoPgdas,
  parecePgdasSn,
  pareceGuiaDasSn,
  pareceGuiaDasMei,
  pareceGuiaDas,
};
