import { redirect } from 'next/navigation';
import { hubRedirectUrl } from '@/lib/hubRoutes';

export default async function FaturamentoRedirectPage({ searchParams }) {
  const sp = await searchParams;
  redirect(hubRedirectUrl('faturamento', sp));
}
