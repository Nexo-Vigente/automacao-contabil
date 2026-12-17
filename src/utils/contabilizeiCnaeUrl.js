/**
 * Link Contabilizei — página individual do CNAE (consulta-cnae).
 * `/consulta-cnae/buscar/{7 dígitos}` redireciona para o slug completo.
 */
export function formatarCnaeIbge(codigo) {
  const d = String(codigo || '').replace(/\D/g, '');
  if (d.length < 7) return d || '';
  const c = d.slice(0, 7);
  return `${c.slice(0, 4)}-${c.slice(4, 5)}/${c.slice(5)}`;
}

/** URL Contabilizei da ficha do CNAE (anexo / alíquota). */
export function urlContabilizeiCnae(codigo) {
  const d = String(codigo || '').replace(/\D/g, '');
  if (d.length < 7) return null;
  const cod = d.slice(0, 7);
  return `https://www.contabilizei.com.br/consulta-cnae/buscar/${cod}`;
}
