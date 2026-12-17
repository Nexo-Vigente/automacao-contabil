import { redirect } from 'next/navigation';
import { hubRedirectUrl } from '@/lib/hubRoutes';

export default async function ApuracaoRedirectPage({ searchParams }) {
  const sp = await searchParams;
  redirect(hubRedirectUrl('lucro', sp));
}
