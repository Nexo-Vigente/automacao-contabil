import { redirect } from 'next/navigation';
import { hubRedirectUrl } from '@/lib/hubRoutes';

export default async function GeracaoDasRedirectPage({ searchParams }) {
  const sp = await searchParams;
  redirect(hubRedirectUrl('simples', sp));
}
