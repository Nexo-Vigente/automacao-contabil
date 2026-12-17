import { redirect } from 'next/navigation';
import { hubRedirectUrl } from '@/lib/hubRoutes';

export default async function EsocialRedirectPage({ searchParams }) {
  const sp = await searchParams;
  redirect(hubRedirectUrl('esocial', sp));
}
