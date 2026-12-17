import { redirect } from 'next/navigation';
import { hubRedirectUrl } from '@/lib/hubRoutes';

export default async function SituacaoFiscalRedirectPage({ searchParams }) {
  const sp = await searchParams;
  redirect(hubRedirectUrl('situacao', sp));
}
