import { generateMetadata } from '@/lib/seo';

export const metadata = generateMetadata('termos');

export default function TermosLayout({ children }) {
  return children;
}
