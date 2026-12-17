import { redirect } from 'next/navigation';
import { hubRedirectUrl } from '@/lib/hubRoutes';

export default async function MeiRedirectPage({ searchParams }) {
  const sp = await searchParams;
  redirect(hubRedirectUrl('mei', sp));
}
