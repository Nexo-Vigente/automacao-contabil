/**
 * Identidade da plataforma na tela.
 * Nome tem padrão. CNPJ, WhatsApp e e-mail só aparecem se estiverem no .env.local.
 */
const nome = process.env.NEXT_PUBLIC_PLATAFORMA_NOME || 'Nexo Automação Contábil';

export const plataforma = {
  nome,
  razao: process.env.NEXT_PUBLIC_PLATAFORMA_RAZAO || nome,
  cnpj: process.env.NEXT_PUBLIC_PLATAFORMA_CNPJ || '',
  whats: String(process.env.NEXT_PUBLIC_PLATAFORMA_WHATS || '').replace(/\D/g, ''),
  whatsLabel: process.env.NEXT_PUBLIC_PLATAFORMA_WHATS_LABEL || '',
  email: process.env.NEXT_PUBLIC_PLATAFORMA_EMAIL || '',
};

/** Link de WhatsApp, ou a página de suporte quando o número não foi configurado. */
export function linkWhatsapp(texto) {
  if (!plataforma.whats) return '/suporte';
  const q = texto ? `?text=${encodeURIComponent(texto)}` : '';
  return `https://wa.me/${plataforma.whats}${q}`;
}
