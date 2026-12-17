import { redirect } from 'next/navigation';
import { hubRedirectUrl } from '@/lib/hubRoutes';

export default async function CaixaPostalRfbRedirectPage({ searchParams }) {
  const sp = await searchParams;
  redirect(hubRedirectUrl('caixa-postal', sp));
}
