import { redirect } from 'next/navigation';
import { hubRedirectUrl } from '@/lib/hubRoutes';

export default async function ContabilidadeRedirectPage({ searchParams }) {
  const sp = await searchParams;
  redirect(hubRedirectUrl('contabilidade', sp));
}
